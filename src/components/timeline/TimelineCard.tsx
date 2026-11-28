import React, { memo, useCallback, useEffect, useState } from 'react';
import { Photo } from '@/types';
import { ThumbImage } from '@/components/grid/ThumbnailImage';
import { formatVideoDuration, isVideoPhoto } from '@/utils';
import { cardWidth, formatMonthDay } from './timelineModel';

/** 视频：画面中央一个克制的播放标识，保证「这是视频」一眼可辨 */
const PlayOverlay = () => (
  <span
    aria-hidden
    className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center"
  >
    <span className="flex items-center justify-center w-9 h-9 rounded-full bg-black/45 text-white/95 ring-1 ring-white/20 backdrop-blur-[1px] transition-transform duration-300 ease-entrance group-hover:scale-110">
      <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor">
        <polygon points="6 3 20 12 6 21 6 3"></polygon>
      </svg>
    </span>
  </span>
);

const DurationBadge = ({ text }: { text: string }) => (
  <span className="absolute bottom-1.5 right-1.5 z-20 rounded-md bg-black/62 px-1.5 py-0.5 font-numeric text-xs leading-none tabular-nums text-white/92">
    {text}
  </span>
);

const FavoriteBadge = () => (
  <span
    className="absolute left-1.5 top-1.5 z-20 flex items-center justify-center w-5 h-5 rounded-full bg-black/50 backdrop-blur-xs"
    title="收藏"
  >
    <svg width="10" height="10" viewBox="0 0 24 24" fill="var(--accent-blue)">
      <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path>
    </svg>
  </span>
);

interface TimelineCardProps {
  photo: Photo;
  height: number;
  /** 是否已进入视口邻域：只有它变 true 才开始解析缩略图 */
  active: boolean;
  onOpen: (photo: Photo) => void;
  registerRef: (id: string, el: HTMLButtonElement | null) => void;
}

/**
 * 时间线上的单张照片卡片：高度随密度，宽度按原始比例自适应。
 *
 * 缩略图按需加载——卡片初次进入视口邻域（含一屏预载）时才真正请求并解码，
 * 之后保持挂载，避免来回滚动反复解码。可视区域外的卡片只保留等高占位，
 * 因此一个包含数百张照片的月份也不会一次性压垮内存与 CPU。
 */
const TimelineCard = memo(function TimelineCard({
  photo,
  height,
  active,
  onOpen,
  registerRef,
}: TimelineCardProps) {
  const isVideo = isVideoPhoto(photo);
  const width = cardWidth(photo, height);
  const [everActive, setEverActive] = useState(active);

  useEffect(() => {
    // 一次性闩锁：离开视口后不必再卸载，省下重新解码
    if (active && !everActive) setEverActive(true);
  }, [active, everActive]);

  const setRef = useCallback(
    (el: HTMLButtonElement | null) => registerRef(photo.id, el),
    [registerRef, photo.id]
  );

  const duration = isVideo ? formatVideoDuration(photo.duration) : '';
  const dateLabel = photo.dateTaken ? formatMonthDay(photo.dateTaken) : '';

  return (
    <button
      ref={setRef}
      data-photo-id={photo.id}
      type="button"
      onClick={() => onOpen(photo)}
      title={photo.name}
      style={{ width, height }}
      className="group relative shrink-0 snap-start overflow-hidden rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-card)] shadow-[var(--shadow-photo)] outline-hidden transition-[transform,box-shadow,border-color] duration-300 ease-entrance hover:-translate-y-1 hover:border-[var(--border-hover)] hover:shadow-[var(--shadow-lg)] focus-visible:z-20 focus-visible:ring-2 focus-visible:ring-[var(--accent-blue)] focus-visible:ring-offset-0 active:translate-y-0"
    >
      {everActive ? (
        <ThumbImage
          photo={photo}
          size={height}
          className="h-full w-full object-cover transition-transform duration-500 ease-entrance group-hover:scale-[1.03]"
          alt={photo.name}
        />
      ) : (
        <span aria-hidden className="skeleton block h-full w-full" />
      )}

      {isVideo && <PlayOverlay />}
      {duration && <DurationBadge text={duration} />}
      {photo.isFavorite && <FavoriteBadge />}

      {/* 悬停 / 聚焦信息层：文件名 + 拍摄日 */}
      <span className="pointer-events-none absolute inset-0 z-10 flex flex-col justify-end bg-gradient-to-t from-black/72 via-black/10 to-transparent p-2.5 text-left opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-visible:opacity-100">
        <span className="truncate text-[11px] font-medium text-white/95">{photo.name}</span>
        {dateLabel && (
          <span className="font-numeric text-xs tabular-nums text-white/65">{dateLabel}</span>
        )}
      </span>
    </button>
  );
});

export default TimelineCard;
