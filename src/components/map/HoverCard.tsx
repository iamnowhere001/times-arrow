import { useMemo, type CSSProperties } from 'react';
import { ThumbImage } from '@/components/grid/ThumbnailImage';
import { formatVideoDuration, isVideoPhoto } from '@/utils';
import { MapViewport, formatLatLng } from '@/lib/geo/mapMath';
import { DurationBadge } from './mapIcons';
import type { HoverSite } from './mapModel';

interface HoverCardProps {
  hover: HoverSite;
  viewport: MapViewport;
}

/** 悬停缩略图尺寸：只有一两张时放大，四张时用紧凑方格，避免右侧留白 */
const THUMB_SIZE_BY_COUNT: Record<number, number> = { 1: 92, 2: 70, 3: 54 };
const DEFAULT_THUMB_SIZE = 46;
const THUMB_GAP = 4;
const CARD_PADDING = 12;

/** 悬停预览：一眼看清这个地点拍到了什么 */
export default function HoverCard({ hover, viewport }: HoverCardProps) {
  const preview = useMemo(() => hover.photos.slice(0, 4), [hover]);
  const thumbSize = THUMB_SIZE_BY_COUNT[preview.length] ?? DEFAULT_THUMB_SIZE;

  const style = useMemo((): CSSProperties => {
    const thumbsWidth = preview.length * thumbSize + Math.max(0, preview.length - 1) * THUMB_GAP;
    // 信息行至少要 168px 才放得下「地名 + 张数」
    const cardWidth = Math.max(168, thumbsWidth + CARD_PADDING);
    const cardHeight = thumbSize + CARD_PADDING + 54;
    const gap = 16;
    let left = hover.x + gap;
    let top = hover.y - cardHeight / 2;
    if (left + cardWidth > viewport.width - 12) left = hover.x - cardWidth - gap;
    left = Math.max(12, Math.min(left, Math.max(12, viewport.width - cardWidth - 12)));
    top = Math.max(12, Math.min(top, Math.max(12, viewport.height - cardHeight - 12)));
    return { left, top, width: cardWidth };
  }, [hover, viewport, preview.length, thumbSize]);

  return (
    <div className="pointer-events-none absolute z-30 animate-scaleIn" style={style}>
      <div className="glass-surface overflow-hidden rounded-2xl">
        <div className="flex gap-1 p-1.5">
          {preview.map((photo) => (
            <div
              key={photo.id}
              className="relative shrink-0 overflow-hidden rounded-lg bg-[var(--bg-card)]"
              style={{ width: thumbSize, height: thumbSize }}
            >
              <ThumbImage
                photo={photo}
                size={thumbSize * 2}
                className="h-full w-full object-cover"
                alt={photo.name}
              />
              {isVideoPhoto(photo) && photo.duration ? (
                <DurationBadge text={formatVideoDuration(photo.duration)} />
              ) : null}
            </div>
          ))}
        </div>
        <div className="border-t border-[var(--border-subtle)] px-3 py-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-micro font-medium text-[var(--text-secondary)]">
              {hover.placeHint || formatLatLng(hover.latitude, hover.longitude)}
            </span>
            <span className="shrink-0 font-numeric text-micro tabular-nums text-[var(--text-tertiary)]">
              {hover.photos.length} 张
            </span>
          </div>
          <div className="font-numeric text-caption tabular-nums text-[var(--text-tertiary)]">
            {formatLatLng(hover.latitude, hover.longitude)}
          </div>
        </div>
      </div>
    </div>
  );
}
