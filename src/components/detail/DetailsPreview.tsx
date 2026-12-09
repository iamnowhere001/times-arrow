import React, { useMemo, useState, useEffect } from 'react';
import { Photo } from '@/types';
import { useThumbnailSrc } from '@/hooks/useThumbnailSrc';
import { usePhotoFullSrc } from '@/hooks/usePhotoFullSrc';
import { findCachedThumbUrl } from '@/lib/cache/thumbCache';

/**
 * 详情预览图：先用磁盘缩略图把画面立刻铺出来，原图在后台解码完成后再无缝替换。
 * 面板通栏只有 380px，按 2x 截屏也只需要 ~760px 的像素，
 * 直接上原图意味着每切一张就要解码一张全尺寸大图 —— 切换照片因此发顿。
 * 缩略图路径与网格共用同一份磁盘缓存，通常已命中，切换是即时的。
 */
const DETAIL_PREVIEW_SIZE = 760;
/** 预览图统一：宽度占满、高度封顶（长截图/竖幅不会把面板撑爆），等比缩放不裁切 */
export const PREVIEW_IMG_CLASS = 'w-full h-auto max-h-[44vh] object-contain';

export const DetailsPreview: React.FC<{ photo: Photo; alt: string }> = ({ photo, alt }) => {
  const thumbSrc = useThumbnailSrc(photo, DETAIL_PREVIEW_SIZE);
  /**
   * 目标尺寸还没生成时，先用网格里已缓存的任意尺寸缩略图垫底：
   * 面板很窄，略糊的一张也好过先空一帧。
   */
  const fallbackThumb = useMemo(
    () => (photo.thumbnail ? '' : photo.path ? (findCachedThumbUrl(photo.path) ?? '') : ''),
    [photo.thumbnail, photo.path]
  );
  const coverSrc = thumbSrc || fallbackThumb;
  // HEIC 走渲染层硬解（失败回退主进程转码），其余格式仍是 pm:// 原图地址
  const fullSrc = usePhotoFullSrc(photo);
  /**
   * 记住「哪一张的原图已经解码完成」，而不是一个裸布尔（R7-12）。
   *
   * 裸布尔的问题是复位发生在 effect 里，而 effect 在绘制之后才跑：
   * 切到下一张的首帧会沿用上一张的 `true`，于是先请求一张全尺寸原图，
   * 下一帧再退回缩略图 —— 画面由清晰变糊，且每切一张多解码一次大图，
   * 正是这个组件本来要避免的开销。
   * 用 id 比较后，渲染期就能判定「这张还没准备好」，不依赖任何复位时序。
   */
  const [fullReadyId, setFullReadyId] = useState<string | null>(null);

  useEffect(() => {
    // 没有任何缩略图（或缩略图就是原图）时无需预解码，直接显示原图即可
    if (!coverSrc || !fullSrc || coverSrc === fullSrc) return;

    let cancelled = false;
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      if (!cancelled) setFullReadyId(photo.id);
    };
    img.onerror = () => {
      if (!cancelled) setFullReadyId(null);
    };
    img.src = fullSrc;
    return () => {
      cancelled = true;
      img.onload = null;
      img.onerror = null;
      // 清空 src 让浏览器立刻放弃这张全尺寸图的解码缓存
      img.src = '';
    };
  }, [photo.id, fullSrc, coverSrc]);

  const showFull =
    Boolean(fullSrc) && (!coverSrc || coverSrc === fullSrc || fullReadyId === photo.id);
  const src = showFull ? fullSrc : coverSrc;

  return src ? <img src={src} alt={alt} className={PREVIEW_IMG_CLASS} /> : null;
};
