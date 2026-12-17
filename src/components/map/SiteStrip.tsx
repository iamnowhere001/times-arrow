import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Photo } from '@/types';
import { ThumbImage } from '@/components/grid/ThumbnailImage';
import { formatVideoDuration, isVideoPhoto } from '@/utils';
import { formatLatLng } from '@/lib/geo/mapMath';
import { hasUsableTime, photoTakenTime } from '@/lib/media/photoTime';
import { DurationBadge, MapPinIcon } from './mapIcons';
import { type ActiveSite, STRIP_LIMIT } from './mapModel';

interface SiteStripProps {
  site: ActiveSite;
  onClose: () => void;
  onOpenPhoto: (photo: Photo) => void;
}

const formatYearMonth = (timestamp: number): string => {
  const date = new Date(timestamp);
  return `${date.getFullYear()}.${String(date.getMonth() + 1).padStart(2, '0')}`;
};

/**
 * 选中地点：底部拉出照片条。
 *
 * 缩略图按每批 120 张渲染，滚到右端自动追加下一批 —— 大地点也能翻到最后一张，
 * 不再停在「仅显示前 120 张」。左右两端渐隐与滚动位置、窗口宽度联动。
 */
export default function SiteStrip({ site, onClose, onOpenPhoto }: SiteStripProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [visibleLimit, setVisibleLimit] = useState(STRIP_LIMIT);
  const [stripEdge, setStripEdge] = useState({ left: false, right: false });

  // 换一个地点时回到第一批、滚动位置归零；同一地点因照片删除而更新时保持现状
  useEffect(() => {
    setVisibleLimit(STRIP_LIMIT);
    if (scrollRef.current) scrollRef.current.scrollLeft = 0;
  }, [site.longitude, site.latitude, site.placeHint]);

  const measureStripEdge = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setStripEdge((prev) => {
      const next = {
        left: el.scrollLeft > 4,
        right: el.scrollLeft + el.clientWidth < el.scrollWidth - 4,
      };
      return prev.left === next.left && prev.right === next.right ? prev : next;
    });
  }, []);

  useEffect(() => {
    const raf = requestAnimationFrame(measureStripEdge);
    const observer = new ResizeObserver(measureStripEdge);
    if (scrollRef.current) observer.observe(scrollRef.current);
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, [site, visibleLimit, measureStripEdge]);

  const total = site.photos.length;
  const shown = useMemo(
    () => site.photos.slice(0, Math.min(visibleLimit, total)),
    [site.photos, visibleLimit, total]
  );
  const hasMore = visibleLimit < total;

  const handleScroll = useCallback(() => {
    measureStripEdge();
    const el = scrollRef.current;
    if (!el || !hasMore) return;
    // 提前一屏左右开始追加，滚动不中断在看到「正在加载」的空档
    if (el.scrollLeft + el.clientWidth >= el.scrollWidth - 320) {
      setVisibleLimit((value) => Math.min(total, value + STRIP_LIMIT));
    }
  }, [hasMore, measureStripEdge, total]);

  const dateRange = useMemo(() => {
    let min = Infinity;
    let max = -Infinity;
    for (const photo of site.photos) {
      const timestamp = photoTakenTime(photo);
      if (!hasUsableTime(timestamp)) continue;
      if (timestamp < min) min = timestamp;
      if (timestamp > max) max = timestamp;
    }
    if (!Number.isFinite(min)) return '';
    const start = formatYearMonth(min);
    const end = formatYearMonth(max);
    return start === end ? start : `${start} – ${end}`;
  }, [site.photos]);

  return (
    <div
      data-map-overlay
      className="absolute inset-x-0 bottom-0 z-30 animate-fadeInUp px-4 pb-4"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="glass-surface glass-surface--strong mx-auto max-w-5xl overflow-hidden rounded-2xl">
        <div className="flex items-center gap-3 border-b border-[var(--border-subtle)] px-4 py-2">
          <span className="flex min-w-0 items-center gap-1.5 text-[var(--accent-blue)]">
            <MapPinIcon size={13} />
            <span className="truncate text-body font-medium">{site.placeHint}</span>
          </span>
          {dateRange && (
            <span className="hidden shrink-0 font-numeric text-caption tabular-nums text-[var(--text-tertiary)] md:inline">
              {dateRange}
            </span>
          )}
          <span className="hidden shrink-0 font-numeric text-caption tabular-nums text-[var(--text-quaternary)] sm:inline">
            {formatLatLng(site.latitude, site.longitude)}
          </span>
          <span className="shrink-0 text-micro tabular-nums text-[var(--text-tertiary)]">
            共 {total} 张{hasMore && ` · 已显示 ${shown.length}`}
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
            onScroll={handleScroll}
            className="custom-scrollbar flex gap-2 overflow-x-auto p-3"
          >
            {shown.map((photo) => (
              <button
                key={photo.id}
                type="button"
                onClick={() => onOpenPhoto(photo)}
                title={photo.name}
                className="group relative h-[84px] w-[84px] shrink-0 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] transition-[transform,border-color,box-shadow] duration-180 ease-entrance hover:-translate-y-0.5 hover:border-[var(--border-hover)] hover:shadow-[var(--shadow-md)] focus-visible:ring-2 focus-visible:ring-[var(--accent-blue)] active:translate-y-0"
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
            className={`pointer-events-none absolute inset-y-0 left-0 w-7 bg-gradient-to-r from-[var(--bg-elevated)] to-transparent transition-opacity duration-180 ${stripEdge.left ? 'opacity-100' : 'opacity-0'}`}
          />
          <div
            aria-hidden
            className={`pointer-events-none absolute inset-y-0 right-0 w-7 bg-gradient-to-l from-[var(--bg-elevated)] to-transparent transition-opacity duration-180 ${stripEdge.right ? 'opacity-100' : 'opacity-0'}`}
          />
        </div>
      </div>
    </div>
  );
}
