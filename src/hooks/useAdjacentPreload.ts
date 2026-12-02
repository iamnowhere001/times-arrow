/**
 * QuickLook 相邻条目的预加载。
 *
 * 提前把前后各一张的原图挂到 `Image` 上解码，翻页时直接命中已解码位图，
 * 不再看到「从黑到亮」的过程。视频由播放器自行管理，不预热。
 *
 * 用地址串（而非数组本身）作为依赖：调用方每次渲染都可能给出新数组，
 * 只有内容真的变了才该重新预热。
 */

import { useEffect } from 'react';

export interface UseAdjacentPreloadParams {
  isVideo: boolean;
  /** 相邻条目的原图地址（通常只有前后各一张） */
  preloadSources?: string[];
}

export function useAdjacentPreload({ isVideo, preloadSources }: UseAdjacentPreloadParams): void {
  const preloadKey = (preloadSources ?? []).join('|');
  useEffect(() => {
    if (isVideo || !preloadKey) return;
    const images = preloadKey
      .split('|')
      .filter(Boolean)
      .map((src) => {
        const img = new Image();
        img.decoding = 'async';
        img.src = src;
        return img;
      });
    return () => {
      // 显式断引用与取消挂载，避免为「已翻过去」的图片保留解码结果
      images.forEach((img) => {
        img.onload = null;
        img.onerror = null;
        img.src = '';
      });
    };
  }, [isVideo, preloadKey]);
}
