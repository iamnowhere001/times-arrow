import { useEffect, useRef, useState } from 'react';
import { Photo } from '@/types';
import { isVideoPhoto } from '@/utils';
import {
  cacheThumbUrl,
  fetchDiskThumbnail,
  peekThumbUrl,
  quantizeThumbSize,
  storeThumbnail,
} from '@/lib/cache/thumbCache';
import { reportVideoMetaFromElement, videoMetaKeyOf } from '@/lib/media/videoMeta';

// ---------------------------------------------------------------------------
// 视频首帧缩略图
// 主进程无法解码视频：渲染进程用 <video> 定位到首帧位置 → canvas 抓帧 →
// 回写主进程落盘缓存（下次启动直接命中 pm:// 缩略图，无需再解码）。
// ---------------------------------------------------------------------------

/** 视频首帧解析中的任务：同 key 去重，避免快速滚动重复抓帧 */
const posterInflight = new Map<string, Promise<string | null>>();

/** 抓帧位置：太靠 0 容易是黑帧/片头，取 0.1s */
export const VIDEO_POSTER_TIME = 0.1;
/** 抓帧超时：损坏或无法解码的容器不应让卡片一直转圈 */
const VIDEO_POSTER_TIMEOUT = 6000;

/**
 * 视频抓帧**不走**缩略图队列（v0.7.2 修复）。
 *
 * 抓帧的主要成本是等 `<video>` 解码，最坏要等到超时；以前它和图片缩略图共用
 * 12 个槽位，几个卡住的视频就能把整个队列占满，同屏的普通照片一个都出不来 ——
 * 这正是「几十张照片也加载不出来」的来源之一。现在给抓帧单独的 2 路并发，
 * 图片缩略图永远不会被它挡住。
 */
const MAX_CONCURRENT_POSTERS = 2;
let activePosters = 0;
const posterWaiters: Array<() => void> = [];

function acquirePosterSlot(): Promise<void> {
  if (activePosters < MAX_CONCURRENT_POSTERS) {
    activePosters += 1;
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    posterWaiters.push(() => {
      activePosters += 1;
      resolve();
    });
  });
}

function releasePosterSlot(): void {
  activePosters = Math.max(0, activePosters - 1);
  const next = posterWaiters.shift();
  if (next) next();
}

async function withPosterSlot<T>(task: () => Promise<T>): Promise<T> {
  await acquirePosterSlot();
  try {
    return await task();
  } finally {
    releasePosterSlot();
  }
}

async function captureVideoPoster(photo: Photo, size: number): Promise<string | null> {
  const source = photo.url;
  if (!source) return null;

  return new Promise<string | null>((resolve) => {
    const video = document.createElement('video');
    let settled = false;
    let timer = 0;

    const cleanup = () => {
      window.clearTimeout(timer);
      video.removeAttribute('src');
      try {
        video.load();
      } catch {
        /* 忽略 */
      }
      video.remove();
    };

    const finish = (result: string | null) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const drawFrame = async () => {
      if (settled) return;
      try {
        // 抓帧的同时顺手上报时长 / 分辨率：网格卡片的时长角标与详情面板据此展示
        reportVideoMetaFromElement(videoMetaKeyOf(photo), video);

        const width = video.videoWidth;
        const height = video.videoHeight;
        if (!width || !height) {
          finish(null);
          return;
        }

        const ratio = Math.min(1, size / Math.max(width, height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(width * ratio));
        canvas.height = Math.max(1, Math.round(height * ratio));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          finish(null);
          return;
        }

        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        // 跨源视频会污染 canvas，此时 toDataURL 抛 SecurityError → 走内存兜底失败
        const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
        canvas.width = 0;
        canvas.height = 0;

        const base64 = dataUrl.split(',')[1];
        if (!photo.path || !base64) {
          finish(dataUrl);
          return;
        }

        // 落盘失败（接口不可用 / 写盘失败）时退回内存 data URL，至少当次能显示
        const saved = await storeThumbnail(photo.path, size, base64);
        finish(saved ?? dataUrl);
      } catch {
        finish(null);
      }
    };

    video.preload = 'auto';
    video.muted = true;
    video.playsInline = true;
    // 只有 pm:// 这类跨源地址需要 CORS；blob: / data: 本身同源，
    // 强行设置 crossOrigin 反而会让请求变成 CORS 模式而失败
    if (!/^(blob|data):/i.test(source)) {
      video.crossOrigin = 'anonymous';
    }
    video.style.position = 'fixed';
    video.style.left = '-9999px';
    video.style.width = '1px';
    video.style.height = '1px';
    video.style.opacity = '0';
    video.style.pointerEvents = 'none';

    video.onloadeddata = () => void drawFrame();
    video.onseeked = () => void drawFrame();
    video.onerror = () => finish(null);

    timer = window.setTimeout(() => finish(null), VIDEO_POSTER_TIMEOUT);

    document.body.appendChild(video);
    video.src = `${source}#t=${VIDEO_POSTER_TIME}`;
    // 部分容器不会触发 loadeddata，主动 seek 一次保证有 seeked 回调
    try {
      video.currentTime = VIDEO_POSTER_TIME;
    } catch {
      /* 忽略 */
    }
  });
}

/** 视频首帧在共享缓存里的键：与图片缩略图共用同一份地址缓存，前缀区分来源 */
function videoPosterKey(photo: Photo, size: number): string {
  return `video|${photo.path || photo.id}|${quantizeThumbSize(size)}`;
}

/**
 * 同步读取已抓好的视频首帧。
 *
 * 卡片被虚拟化卸载再挂载时，先同步拿到缓存的地址直接渲染，
 * 不要先经历一帧「null = 占位」再等 effect 补上 —— 那就是滚动时的闪烁。
 */
export function peekVideoPoster(photo: Photo, size: number): string | null {
  return peekThumbUrl(videoPosterKey(photo, size)) ?? null;
}

/** 与图片缩略图共用同一份 pm:// 地址缓存，键前缀区分来源 */
async function resolveVideoPoster(photo: Photo, size: number): Promise<string | null> {
  const target = quantizeThumbSize(size);
  const key = videoPosterKey(photo, size);

  const cached = peekThumbUrl(key);
  if (cached) return cached;

  const pending = posterInflight.get(key);
  if (pending) return pending;

  const task = withPosterSlot(async () => {
    try {
      // 1) 磁盘缓存优先（上一轮已抓过的帧无需重复解码）
      if (photo.path) {
        const url = await fetchDiskThumbnail(photo.path, target);
        if (url) {
          cacheThumbUrl(key, url, photo.path);
          return url;
        }
      }
      // 2) 渲染进程抓帧（同时回写磁盘缓存）
      const poster = await captureVideoPoster(photo, target);
      if (poster) {
        // data: URL 由 thumbCache 单独限量，避免大量视频首帧的 base64 常驻内存
        cacheThumbUrl(key, poster, photo.path);
        return poster;
      }
      return null;
    } catch {
      return null;
    }
  });

  const tracked = task.finally(() => {
    posterInflight.delete(key);
  });

  posterInflight.set(key, tracked);
  return tracked;
}

/**
 * 视频首帧：`src` 就绪前不应回退到原视频（列表/网格里大量 <video> 代价极高），
 * 因此额外暴露 `failed`，由调用方决定是否用 <video> 兜底显示画面。
 */
export function useVideoPoster(
  photo: Photo,
  targetSize: number
): {
  src: string | null;
  failed: boolean;
} {
  const isVideo = isVideoPhoto(photo);
  // 首帧同样同步取缓存：虚拟化重挂载时直接有画面，不闪一下占位
  const [state, setState] = useState<{ src: string | null; failed: boolean }>(() => ({
    src: isVideo ? peekVideoPoster(photo, targetSize) : null,
    failed: false,
  }));
  /** 上一次解析归属的照片：区分「换了一张」与「同一张只是缩放尺寸变了」 */
  const identityRef = useRef(`${photo.id}|${photo.path ?? ''}`);

  useEffect(() => {
    if (!isVideo) {
      // 图片卡片也调用本 hook（拿不到首帧即可）——用函数式更新在「已经是空态」时
      // 返回同一个对象，避免每张图片卡片挂载都白跑一次重渲染。
      setState((prev) => (prev.src === null && !prev.failed ? prev : { src: null, failed: false }));
      return;
    }

    const identity = `${photo.id}|${photo.path ?? ''}`;
    const photoChanged = identityRef.current !== identity;
    identityRef.current = identity;

    const cached = peekVideoPoster(photo, targetSize);
    if (cached) {
      setState((prev) => (prev.src === cached ? prev : { src: cached, failed: false }));
    } else {
      // 换了一张才清空；尺寸变化保留旧首帧继续显示，避免拖动缩放时每张卡片闪一帧
      setState((prev) => (photoChanged || !prev.src ? { src: null, failed: false } : prev));
    }

    let cancelled = false;
    const run = async () => {
      const src = await resolveVideoPoster(photo, targetSize);
      if (cancelled) return;
      setState((prev) => (prev.src === src && prev.failed === !src ? prev : { src, failed: !src }));
    };

    void run();
    return () => {
      cancelled = true;
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps — 解析只依赖 id/path/url，photo 对象身份变化不应触发重新抓帧
  }, [photo.id, photo.path, photo.url, targetSize, isVideo]);

  return state;
}
