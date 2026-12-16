import React, { useLayoutEffect, useRef } from 'react';
import { Photo } from '@/types';
import { useThumbnailSrc } from '@/hooks/useThumbnailSrc';
import { recordPerfSample } from '@/lib/perf/perfMetrics';

/**
 * 详情预览图：只取磁盘缩略图的中间档。
 *
 * 面板通栏只有 380px，按 2x 截屏也只需要 ~760px 的像素。此前这里会在缩略图之后
 * 再解码一张全尺寸原图（`usePhotoFullSrc`）——一张 4000×3000 的图在渲染进程里
 * 要占约 46MB 位图，连续翻看就是几十上百 MB 的瞬时分配，而屏幕上根本看不出差别。
 * 现在「看」只走 1024 档（与网格共用磁盘缓存，通常已命中），
 * 「放大 / 100% 查看」交给 QuickLook，它才需要原图。
 */
const DETAIL_PREVIEW_SIZE = 1024;
/** 预览图统一：宽度占满、高度封顶（长截图/竖幅不会把面板撑爆），等比缩放不裁切。
    封顶从 44vh 收到 34vh：预览已固定在面板顶部，不参与正文滚动，必须给下面的
    信息 / 标签 / AI 留出可读的高度，否则窄窗口里正文只剩一条缝。 */
export const PREVIEW_IMG_CLASS = 'w-full h-auto max-h-[34vh] object-contain';

export const DetailsPreview: React.FC<{ photo: Photo; alt: string }> = ({ photo, alt }) => {
  const src = useThumbnailSrc(photo, DETAIL_PREVIEW_SIZE);
  /** 选中 → 预览图加载完成：布局阶段起表，img onLoad 收表（只留本机样本） */
  const startedAtRef = useRef<number | null>(null);
  useLayoutEffect(() => {
    startedAtRef.current = performance.now();
  }, [photo.id]);
  return src ? (
    <img
      key={photo.id}
      src={src}
      alt={alt}
      className={PREVIEW_IMG_CLASS}
      onLoad={() => {
        const startedAt = startedAtRef.current;
        if (startedAt === null) return;
        startedAtRef.current = null;
        recordPerfSample('details', performance.now() - startedAt);
      }}
    />
  ) : null;
};
