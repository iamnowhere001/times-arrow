/**
 * QuickLook 首帧的预览地址（两段式取图的第一段）。
 *
 * 只解析 2560 档缩略图（`thumbCache` 的通用请求队列 / 磁盘缓存 / HEIC 硬解都复用），
 * 不碰原图；原图由 QuickLook 在放大过阈值后通过 `usePhotoFullSrc` 按需加载。
 *
 * 返回值按 `photo.id` 归属：翻页后的首帧宁可返回 null（由占位 / 转圈兜住），
 * 也不返回上一张的预览地址 —— 那会出现「先闪一下旧图」。
 */

import { useEffect, useState } from 'react';
import type { Photo } from '@/types';
import { peekAnyThumbUrl, peekThumbUrl, requestThumbnail } from '@/lib/cache/thumbCache';
import { QUICK_LOOK_PREVIEW_SIZE } from '@/lib/media/quickLookPreview';

export interface UseQuickLookPreviewSrcResult {
  /** 2560 档预览地址；解析中为 null */
  previewSrc: string | null;
}

interface PreviewState {
  id: string;
  src: string | null;
}

const initialPreview = (photo: Photo, enabled: boolean): PreviewState => {
  if (!enabled || !photo.path) return { id: photo.id, src: null };
  const key = `${photo.path}|${QUICK_LOOK_PREVIEW_SIZE}`;
  return {
    id: photo.id,
    // 未命中 2560 档时先铺已有小图（photo.thumbnail / 网格解析过的任意档），
    // 首帧不出现空白；2560 就绪后再无缝替换。
    src: peekThumbUrl(key) ?? photo.thumbnail ?? peekAnyThumbUrl(photo.path) ?? null,
  };
};

export function useQuickLookPreviewSrc(
  photo: Photo,
  enabled: boolean
): UseQuickLookPreviewSrcResult {
  const [preview, setPreview] = useState<PreviewState>(() => initialPreview(photo, enabled));

  useEffect(() => {
    if (!enabled || !photo.path) {
      setPreview((prev) =>
        prev.id === photo.id && prev.src === null ? prev : { id: photo.id, src: null }
      );
      return;
    }
    const filePath = photo.path;
    const key = `${filePath}|${QUICK_LOOK_PREVIEW_SIZE}`;
    const cached = peekThumbUrl(key);
    if (cached) {
      setPreview((prev) =>
        prev.id === photo.id && prev.src === cached ? prev : { id: photo.id, src: cached }
      );
      return;
    }

    // 已有任意档位（或 photo.thumbnail）先铺底；没有就交给占位转圈
    setPreview((prev) => {
      if (prev.id === photo.id) return prev;
      return { id: photo.id, src: photo.thumbnail || peekAnyThumbUrl(filePath) || null };
    });

    let cancelled = false;
    const request = requestThumbnail(filePath, QUICK_LOOK_PREVIEW_SIZE, { priority: 'high' });
    void request.promise.then((url) => {
      if (cancelled) return;
      // 生成失败回退原图：避免详情 / 预览永久停在转圈
      setPreview({ id: photo.id, src: url ?? photo.url });
    });
    return () => {
      cancelled = true;
      request.cancel();
    };
  }, [enabled, photo.id, photo.path, photo.thumbnail, photo.url]);

  return { previewSrc: preview.id === photo.id ? preview.src : null };
}
