import React from 'react';
import type { Photo } from '@/types';
import { useThumbnailSrc } from '@/hooks/useThumbnailSrc';

interface QuickLookCullingBasketProps {
  photos: Photo[];
  /** 点击某张缩略图：撤销它的待删标记 */
  onUnmark: (id: string) => void;
}

const BasketThumb: React.FC<{ photo: Photo; onUnmark: (id: string) => void }> = ({
  photo,
  onUnmark,
}) => {
  const src = useThumbnailSrc(photo, 160, { priority: 'low' });
  return (
    <button
      type="button"
      data-testid="culling-basket-item"
      onClick={() => onUnmark(photo.id)}
      title={`撤销待删：${photo.name}`}
      aria-label={`撤销待删：${photo.name}`}
      className="group relative h-12 w-12 shrink-0 overflow-hidden rounded-md border border-[rgba(255,255,255,0.18)] bg-[rgba(255,255,255,0.06)] transition-colors hover:border-[rgba(255,255,255,0.4)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-pink)]"
    >
      {src ? (
        <img
          src={src}
          alt=""
          aria-hidden="true"
          draggable={false}
          loading="eager"
          decoding="async"
          className="h-full w-full object-cover"
        />
      ) : (
        <span className="block h-full w-full" aria-hidden="true" />
      )}
      <span className="absolute right-0.5 top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-[rgba(12,11,10,0.72)] text-caption leading-none text-[rgba(255,255,255,0.85)] opacity-0 transition-opacity group-hover:opacity-100">
        ✕
      </span>
    </button>
  );
};

/**
 * 挑片「待删篮」：底部一条已标删缩略图。
 *
 * 原来想复核某一张只能翻回那一张再按 Z；这里把本轮标记全部摊开，
 * 点任意一张即可撤销该张，计数与删除清单仍由同一份 markedIds 决定。
 */
const QuickLookCullingBasket: React.FC<QuickLookCullingBasketProps> = ({ photos, onUnmark }) => {
  if (photos.length === 0) return null;
  return (
    <div
      data-testid="culling-basket"
      className="flex max-w-[min(560px,calc(100vw-4rem))] items-center gap-2 rounded-xl border border-[rgba(255,255,255,0.14)] bg-[rgba(12,11,10,0.72)] px-2 py-1.5 backdrop-blur-xl"
      onClick={(e) => e.stopPropagation()}
    >
      <span className="shrink-0 whitespace-nowrap text-micro text-[rgba(255,255,255,0.6)]">
        待删 {photos.length}
      </span>
      <div
        role="list"
        aria-label="已标删照片"
        className="custom-scrollbar flex min-w-0 items-center gap-1.5 overflow-x-auto"
      >
        {photos.map((photo) => (
          <span key={photo.id} role="listitem" className="contents">
            <BasketThumb photo={photo} onUnmark={onUnmark} />
          </span>
        ))}
      </div>
      <span className="shrink-0 whitespace-nowrap text-micro text-[rgba(255,255,255,0.45)]">
        点缩略图撤销
      </span>
    </div>
  );
};

export default QuickLookCullingBasket;
