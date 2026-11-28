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

/** 悬停预览：一眼看清这个地点拍到了什么 */
export default function HoverCard({ hover, viewport }: HoverCardProps) {
  const preview = useMemo(() => hover.photos.slice(0, 4), [hover]);

  const style = useMemo((): CSSProperties => {
    // 宽度反推：p-1.5（6*2）+ 4 张 50px 缩略图 + 3 个 4px gap = 224；
    // 高度 = 图区 62 + 底部双行信息 ~56。此前 216/158 配 68px 图，第四张必被裁。
    const cardWidth = 224;
    const cardHeight = 122;
    const gap = 16;
    let left = hover.x + gap;
    let top = hover.y - cardHeight / 2;
    if (left + cardWidth > viewport.width - 12) left = hover.x - cardWidth - gap;
    left = Math.max(12, Math.min(left, Math.max(12, viewport.width - cardWidth - 12)));
    top = Math.max(12, Math.min(top, Math.max(12, viewport.height - cardHeight - 12)));
    return { left, top, width: cardWidth };
  }, [hover, viewport]);

  return (
    <div className="pointer-events-none absolute z-30 animate-scaleIn" style={style}>
      <div className="overflow-hidden rounded-2xl border border-[var(--border-default)] bg-[var(--bg-elevated)] shadow-[var(--shadow-lg)] backdrop-blur-xl">
        <div className="flex gap-1 p-1.5">
          {preview.map((photo) => (
            <div
              key={photo.id}
              className="relative h-[50px] w-[50px] shrink-0 overflow-hidden rounded-lg bg-[var(--bg-card)]"
            >
              <ThumbImage
                photo={photo}
                size={136}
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
            <span className="truncate text-[11.5px] font-medium text-[var(--text-secondary)]">
              {hover.placeHint}
            </span>
            <span className="shrink-0 text-[10.5px] text-[var(--text-quaternary)]">
              {hover.photos.length} 张
            </span>
          </div>
          <div className="font-numeric text-xs tabular-nums text-[var(--text-quaternary)]">
            {formatLatLng(hover.latitude, hover.longitude)}
          </div>
        </div>
      </div>
    </div>
  );
}
