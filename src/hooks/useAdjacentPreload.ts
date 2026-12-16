/**
 * QuickLook 相邻条目的预加载。
 *
 * 提前把前后各一张的 **2560 档预览** 请求并挂到 `Image` 上解码，翻页时直接命中
 * 已解码位图，不再看到「从黑到亮」的过程；不再预加载原图 —— 相邻三张原图同时
 * 解码会让渲染进程峰值内存随像素线性放大（4000×3000 每张约 46 MB 位图）。
 * 视频由播放器自行管理，不预热。HEIC 在调用方就被排除（2560 档需要 WebCodecs
 * 解码，留给翻页时按需做）。
 *
 * `preloadSources` 是相邻照片的**磁盘路径**（不是 URL）：统一走 `requestThumbnail`
 * 的 low 优先级请求，既复用内存 / 磁盘缓存与去重，也不抢占视口内请求的槽位。
 *
 * 用路径串（而非数组本身）作为依赖：调用方每次渲染都可能给出新数组，
 * 只有内容真的变了才该重新预热。
 */

import { useEffect } from 'react';
import { requestThumbnail } from '@/lib/cache/thumbCache';
import { QUICK_LOOK_PREVIEW_SIZE } from '@/lib/media/quickLookPreview';

export interface UseAdjacentPreloadParams {
  isVideo: boolean;
  /** 相邻条目的磁盘路径（不是原图 URL） */
  preloadSources?: string[];
}

export function useAdjacentPreload({ isVideo, preloadSources }: UseAdjacentPreloadParams): void {
  const preloadKey = (preloadSources ?? []).join('|');
  useEffect(() => {
    if (isVideo || !preloadKey) return;
    const paths = preloadKey.split('|').filter(Boolean);
    let cancelled = false;
    const images: HTMLImageElement[] = [];

    const preloadImage = (url: string) => {
      if (cancelled) return;
      const img = new Image();
      img.decoding = 'async';
      img.src = url;
      images.push(img);
    };

    for (const filePath of paths) {
      // 低优先级专用通道：不取消（共享 inflight 的任务可能已被翻页后的视口请求提升为 high，
      // 取消它会把真正要看的图一起掐掉）；离开时只释放 Image 引用。
      const handle = requestThumbnail(filePath, QUICK_LOOK_PREVIEW_SIZE, { priority: 'low' });
      void handle.promise.then((url) => {
        if (url) preloadImage(url);
      });
    }

    return () => {
      cancelled = true;
      // 显式断引用与取消挂载，避免为「已翻过去」的图片保留解码结果
      images.forEach((img) => {
        img.onload = null;
        img.onerror = null;
        img.src = '';
      });
    };
  }, [isVideo, preloadKey]);
}
