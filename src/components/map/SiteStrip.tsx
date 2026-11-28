import { type RefObject } from 'react';
import { Photo } from '@/types';
import { ThumbImage } from '@/components/grid/ThumbnailImage';
import { formatVideoDuration, isVideoPhoto } from '@/utils';
import { formatLatLng } from '@/lib/geo/mapMath';
import { DurationBadge, MapPinIcon } from './mapIcons';
import { type ActiveSite, STRIP_LIMIT } from './mapModel';

interface SiteStripProps {
  site: ActiveSite;
  /** 左右两端是否还有内容：决定边缘渐隐是否显示 */
  stripEdge: { left: boolean; right: boolean };
  scrollRef: RefObject<HTMLDivElement | null>;
  onScroll: () => void;
  onClose: () => void;
  onOpenPhoto: (photo: Photo) => void;
}

/**
 * 选中地点：底部拉出照片条。
 *
 * stopPropagation：缩略图与关闭按钮都在地图容器内，不拦住冒泡的话
 * 点缩略图会先打开 QuickLook、再被容器的点击判定成「点空白处」把照片条关掉。
 */
export default function SiteStrip({
  site,
  stripEdge,
  scrollRef,
  onScroll,
  onClose,
  onOpenPhoto,
}: SiteStripProps) {
  return (
    <div
      className="absolute inset-x-0 bottom-0 z-30 animate-fadeInUp px-4 pb-4"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="mx-auto max-w-5xl overflow-hidden rounded-2xl border border-[var(--border-default)] bg-[var(--bg-elevated)] shadow-[var(--shadow-xl)] backdrop-blur-xl">
        <div className="flex items-center gap-3 border-b border-[var(--border-subtle)] px-4 py-2">
          <span className="flex min-w-0 items-center gap-1.5 text-[var(--accent-blue)]">
            <MapPinIcon size={13} />
            <span className="truncate text-[12.5px] font-medium">{site.placeHint}</span>
          </span>
          <span className="hidden shrink-0 font-numeric text-xs tabular-nums text-[var(--text-quaternary)] sm:inline">
            {formatLatLng(site.latitude, site.longitude)}
          </span>
          <span className="shrink-0 text-[11.5px] text-[var(--text-tertiary)]">
            共 {site.photos.length} 张
            {site.photos.length > STRIP_LIMIT && `（仅显示前 ${STRIP_LIMIT} 张）`}
          </span>
          <button
            type="button"
            onClick={onClose}
            title="关闭地点照片条"
            aria-label="关闭地点照片条"
            className="ml-auto flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-tertiary)] transition-colors hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)]"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            >
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
        </div>

        <div className="relative">
          <div
            ref={scrollRef}
            onScroll={onScroll}
            className="custom-scrollbar flex gap-2 overflow-x-auto p-3"
          >
            {site.photos.slice(0, STRIP_LIMIT).map((photo) => (
              <button
                key={photo.id}
                type="button"
                onClick={() => onOpenPhoto(photo)}
                title={photo.name}
                className="group relative h-[84px] w-[84px] shrink-0 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] transition-[transform,border-color,box-shadow] duration-200 ease-entrance hover:-translate-y-0.5 hover:border-[var(--border-hover)] hover:shadow-[var(--shadow-md)] focus-visible:ring-2 focus-visible:ring-[var(--accent-blue)] active:translate-y-0"
              >
                <ThumbImage
                  photo={photo}
                  size={168}
                  className="h-full w-full object-cover"
                  alt={photo.name}
                />
                {photo.isFavorite && (
                  <span className="absolute left-1.5 top-1.5 z-20 flex h-4 w-4 items-center justify-center rounded-full bg-black/50 backdrop-blur-xs">
                    <svg width="9" height="9" viewBox="0 0 24 24" fill="var(--accent-blue)">
                      <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path>
                    </svg>
                  </span>
                )}
                {isVideoPhoto(photo) && photo.duration ? (
                  <DurationBadge text={formatVideoDuration(photo.duration)} />
                ) : null}
              </button>
            ))}
          </div>

          {/* 边缘渐隐：哪一端还有照片，哪一端才亮 */}
          <div
            aria-hidden
            className={`pointer-events-none absolute inset-y-0 left-0 w-7 bg-gradient-to-r from-[var(--bg-elevated)] to-transparent transition-opacity duration-200 ${stripEdge.left ? 'opacity-100' : 'opacity-0'}`}
          />
          <div
            aria-hidden
            className={`pointer-events-none absolute inset-y-0 right-0 w-7 bg-gradient-to-l from-[var(--bg-elevated)] to-transparent transition-opacity duration-200 ${stripEdge.right ? 'opacity-100' : 'opacity-0'}`}
          />
        </div>
      </div>
    </div>
  );
}
