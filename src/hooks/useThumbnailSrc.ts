import { useEffect, useRef, useState } from 'react';
import { Photo } from '@/types';
import { isAudioPhoto, isVideoPhoto } from '@/utils';
import {
  BASE_THUMB_SIZE,
  hasNoThumbnail,
  markNoThumbnail,
  peekAnyThumbUrl,
  peekThumbUrl,
  quantizeThumbSize,
  requestThumbnail,
} from '@/lib/cache/thumbCache';
import type { ThumbPriority } from '@/lib/cache/thumbQueue';

/**
 * 磁盘缩略图的「按需解析」层。
 *
 * 设计要点：
 * - 导入时不再逐张预生成缩略图（几万张会耗掉数分钟并占满磁盘缓存），
 *   改为卡片真正进入视口时才请求；生成结果由主进程落盘缓存，二次访问零成本。
 * - 渲染进程侧有并发闸门 + 同 key 去重，快速滚动不会瞬间灌入大量任务。
 * - 缓存里的 pm:// 地址只是一串短字符串，而视频首帧兜底的 data: URL 是完整
 *   JPEG base64 —— 后者在 thumbCache 里被单独限量，不会被大库撑爆。
 */

/**
 * 解析「当前渲染尺寸下最合适」的缩略图地址：
 * - `photo.thumbnail` 已存在（小批量 / 拖放降级）→ 先立即显示，再按需升级清晰度；
 * - 不存在（大批量导入）→ 直接请求目标尺寸，一次到位。
 * 解析失败时回退到原图地址，保证 SVG 等无法生成缩略图的格式仍能显示。
 */
export interface UseThumbnailSrcOptions {
  /**
   * 视口内 = high，近视口预取 / 快速滚动期间 = low。
   * 优先级只影响出队顺序，不改变结果。
   */
  priority?: ThumbPriority;
  /**
   * 快速滚动期间延后请求（v0.7.2）。
   * 停稳后本参数翻回 false，effect 重新执行才真正发请求 ——
   * 这样「滚过去的几十张」不会挤占停下后真正要看的那几张。
   */
  defer?: boolean;
}

export function useThumbnailSrc(
  photo: Photo,
  targetSize: number,
  options: UseThumbnailSrcOptions = {}
): string | null {
  const { priority = 'high', defer = false } = options;
  const isVideo = isVideoPhoto(photo);
  /** 音频没有封面是常态：记住一次，别让卡片每次重挂载都再问一遍 */
  const isAudio = isAudioPhoto(photo);
  const want = quantizeThumbSize(targetSize);
  /**
   * 首帧同步命中内存里的解析结果。
   *
   * 只靠 effect 的话，虚拟化把卡片滚出再滚回来时会先渲染一帧 null（占位），
   * 下一帧才补上地址 —— 快速上下滚动时就是整屏卡片在「白一下、再亮一下」。
   * `peekThumbUrl` 是同步的，且这里每次渲染只查一次 Map，代价可以忽略。
   *
   * 精确尺寸没命中时再退一步取「这个文件任意尺寸的已解析地址」：
   * 缩放 / 换窗口宽度 / 重挂载都会让目标尺寸变化，但磁盘上的小图还在，
   * 先铺它、再在后台升级，比先给用户一块空白相纸更接近「已经加载好了」。
   */
  const cachedSrc = !isVideo && photo.path ? (peekThumbUrl(`${photo.path}|${want}`) ?? null) : null;
  const anyCachedSrc = !isVideo && photo.path ? (peekAnyThumbUrl(photo.path) ?? null) : null;
  const [src, setSrc] = useState<string | null>(() =>
    isVideo ? null : photo.thumbnail || cachedSrc || anyCachedSrc || null
  );
  /** 当前目标尺寸的最新值：只在「换了一张照片」时读取，不作为重置触发条件 */
  const wantRef = useRef(want);
  wantRef.current = want;

  useEffect(() => {
    if (isVideo) {
      setSrc(null);
      return;
    }
    const cached = photo.path ? (peekThumbUrl(`${photo.path}|${wantRef.current}`) ?? null) : null;
    // 换照片时同样接受「任意尺寸的旧图」铺底：避免缩放档位变化后重新挂载先白一帧
    const anyCached = photo.path ? (peekAnyThumbUrl(photo.path) ?? null) : null;
    setSrc(photo.thumbnail || cached || anyCached || null);
    // 尺寸变化时不重置：保留当前这张图（略糊）继续请求更清晰的版本，
    // 否则拖动缩放滑块时每张卡片都会先闪一帧空白。
  }, [photo.id, photo.path, photo.thumbnail, isVideo]);

  useEffect(() => {
    // 视频首帧有独立的解析路径（见 useVideoPoster）
    if (isVideo) return;
    // 快速滚动期间不发请求：卡片会立刻挂载 / 卸载，请求了也大概率马上被丢弃
    if (defer) return;
    const filePath = photo.path;
    if (!filePath) return;

    // 音频已确认没有内嵌封面：不再重复请求（结果只会是 null）
    if (isAudio && hasNoThumbnail(filePath)) {
      setSrc(null);
      return;
    }

    // 同步命中内存缓存：直接落定，不占用队列，也不再走一次 Image 预解码
    const cached = peekThumbUrl(`${filePath}|${want}`);
    if (cached) {
      setSrc(cached);
      return;
    }

    // 已有基础缩略图，且当前渲染尺寸不需要更大分辨率 → 无需请求
    if (photo.thumbnail && want <= BASE_THUMB_SIZE) return;

    let cancelled = false;
    // 预加载用的 Image 必须显式释放：清空 src 才能让浏览器立刻放弃这张图的解码缓存，
    // 否则快速滚动 / 缩放时会有大量“加载中即被弃用”的 Image 滞留在内存里。
    let preload: HTMLImageElement | null = null;

    const releasePreload = () => {
      if (!preload) return;
      preload.onload = null;
      preload.onerror = null;
      preload.src = '';
      preload = null;
    };

    const request = requestThumbnail(filePath, want, { priority });

    const run = async () => {
      const url = await request.promise;
      if (cancelled) return;
      if (!url) {
        // 音频没有封面是常态：记下来并保持空，由卡片的音轨底板兜住。
        // 绝不能像图片那样回退到源文件地址 —— `<img src="song.mp3">` 只会报错，
        // 然后把「没有封面」显示成「图片加载失败」。
        if (isAudio) {
          markNoThumbnail(filePath);
          setSrc(null);
          return;
        }
        // 无法生成缩略图（如 SVG）时回退原图，避免卡片一直空着
        setSrc((prev) => prev ?? photo.url);
        return;
      }
      // 先预加载，解码完成后再替换，避免出现空白闪烁
      const pre = new Image();
      preload = pre;
      pre.decoding = 'async';
      pre.onload = () => {
        if (cancelled) return;
        setSrc(url);
      };
      // 预加载失败（缩略图已被清理 / 文件被移走 / 协议偶发失败）必须回退到原图，
      // 交给 <img onError> 出占位与重试按钮；否则卡片会永久停在加载骨架上，
      // 而且因为失败不入缓存，每次滚回视口都会再请求一次，没有上限。
      pre.onerror = () => {
        if (cancelled) return;
        setSrc((prev) => prev ?? photo.url);
      };
      pre.src = url;
    };

    // 无占位图时立即请求（尽快填满网格，并发闸门已在 resolveThumbnail 内限流）；
    // 已有占位图时用空闲时间升级分辨率，不抢占首屏
    if (!photo.thumbnail) {
      run();
      return () => {
        cancelled = true;
        // 还没开始生成的请求直接摘掉；已开始的由 cancelled 丢弃结果
        request.cancel();
        releasePreload();
      };
    }

    const w = window as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (handle: number) => void;
    };
    const hasIdle = typeof w.requestIdleCallback === 'function';
    const idleHandle = hasIdle
      ? w.requestIdleCallback!(run, { timeout: 600 })
      : window.setTimeout(run, 120);

    return () => {
      cancelled = true;
      request.cancel();
      releasePreload();
      if (hasIdle && typeof w.cancelIdleCallback === 'function') {
        w.cancelIdleCallback(idleHandle);
      } else {
        window.clearTimeout(idleHandle);
      }
    };
  }, [
    photo.id,
    photo.path,
    photo.thumbnail,
    photo.url,
    targetSize,
    want,
    isVideo,
    isAudio,
    priority,
    defer,
  ]);

  return src;
}
