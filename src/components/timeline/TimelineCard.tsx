import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Photo } from '@/types';
import { ThumbImage } from '@/components/grid/ThumbnailImage';
import { thumbRequestSize } from '@/lib/cache/thumbCache';
import { useDevicePixelRatio } from '@/hooks/useDevicePixelRatio';
import { formatVideoDuration, isVideoPhoto } from '@/utils';
import { MAX_CARD_ASPECT, photoAspect } from '@/lib/grid/justifiedLayout';
import { cardWidth, formatDayTime, photoTimestamp, prefersReducedMotion } from './timelineModel';

/** 视频：画面中央一个克制的播放标识，保证「这是视频」一眼可辨 */
const PlayOverlay = () => (
  <span
    aria-hidden
    className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center"
  >
    <span className="flex h-9 w-9 items-center justify-center rounded-full bg-black/45 text-white/95 ring-1 ring-white/20 backdrop-blur-[1px] transition-transform duration-240 ease-entrance group-hover:scale-110">
      <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor">
        <polygon points="6 3 20 12 6 21 6 3"></polygon>
      </svg>
    </span>
  </span>
);

const DurationBadge = ({ text }: { text: string }) => (
  <span className="absolute bottom-1.5 right-1.5 z-20 rounded-md bg-black/62 px-1.5 py-0.5 font-numeric text-caption leading-none tabular-nums text-white/92 ring-1 ring-white/10">
    {text}
  </span>
);

const FavoriteBadge = () => (
  <span
    className="absolute right-1.5 top-1.5 z-20 flex h-5 w-5 items-center justify-center rounded-full bg-black/50 backdrop-blur-xs"
    title="收藏"
  >
    <svg width="10" height="10" viewBox="0 0 24 24" fill="var(--accent-blue)">
      <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path>
    </svg>
  </span>
);

/** 视频悬停预览的延迟：快速扫过卡片时不启动解码，真的停下来才播放 */
const HOVER_PREVIEW_DELAY = 420;

interface TimelineCardProps {
  photo: Photo;
  height: number;
  /** 显式宽度：长卷由 justified 布局给出；胶片不传，按原始比例推 */
  width?: number;
  /** 是否已进入视口邻域：只有它变 true 才开始解析缩略图 */
  active: boolean;
  onOpen: (photo: Photo) => void;
  registerRef: (id: string, el: HTMLButtonElement | null) => void;
  /** 当天第一张照片的日期胶囊（如「4月12日」） */
  dayLabel?: string;
}

/**
 * 时间线上的单张照片卡片：高度随密度，宽度按原始比例或长卷布局决定。
 *
 * 缩略图按需加载——卡片初次进入视口邻域（含预载）时才真正请求并解码，
 * 之后保持挂载，避免来回滚动反复解码。视频停在卡片上约 0.4s 后会静音预览，
 * 让“这张是视频”从角标变成可感知的内容；减少动态偏好下不自动播放。
 */
const TimelineCard = memo(function TimelineCard({
  photo,
  height,
  width,
  active,
  onOpen,
  registerRef,
  dayLabel,
}: TimelineCardProps) {
  const isVideo = isVideoPhoto(photo);
  const resolvedWidth = width ?? cardWidth(photo, height);
  /**
   * 极端宽图（网页长截图、全景条）的卡片形状已被布局钳到 MAX_CARD_ASPECT（见 ADR-044），
   * 再用 object-cover 会沿两侧裁掉大半内容；改用 contain 完整显示，留白交给卡片底色。
   * 普通比例的照片卡片就是真实形状，两种写法视觉一致。
   */
  const fitClass = photoAspect(photo) > MAX_CARD_ASPECT ? 'object-contain' : 'object-cover';
  // 缩略图按显示尺寸 × 屏幕像素比请求：长卷里一张全景可能横跨两三倍行高，
  // 只按高度要图会在 Retina 上明显发糊。
  const dpr = useDevicePixelRatio();
  const thumbSize = Math.round(thumbRequestSize(resolvedWidth, height, dpr));
  const [everActive, setEverActive] = useState(active);
  const [previewActive, setPreviewActive] = useState(false);
  const [previewFailed, setPreviewFailed] = useState(false);
  const previewTimer = useRef(0);

  useEffect(() => {
    // 一次性闩锁：离开视口后不必再卸载，省下重新解码
    if (active && !everActive) setEverActive(true);
  }, [active, everActive]);

  useEffect(
    () => () => {
      if (previewTimer.current) window.clearTimeout(previewTimer.current);
    },
    []
  );

  const setRef = useCallback(
    (el: HTMLButtonElement | null) => registerRef(photo.id, el),
    [registerRef, photo.id]
  );

  const handlePointerEnter = useCallback(() => {
    if (!isVideo || previewFailed) return;
    if (prefersReducedMotion()) return;
    if (previewTimer.current) window.clearTimeout(previewTimer.current);
    previewTimer.current = window.setTimeout(() => setPreviewActive(true), HOVER_PREVIEW_DELAY);
  }, [isVideo, previewFailed]);

  const handlePointerLeave = useCallback(() => {
    if (previewTimer.current) {
      window.clearTimeout(previewTimer.current);
      previewTimer.current = 0;
    }
    setPreviewActive(false);
  }, []);

  const ts = photoTimestamp(photo);
  const dateLabel = ts ? formatDayTime(ts) : '';
  const deviceLabel = photo.exif?.model ?? '';
  const duration = isVideo ? formatVideoDuration(photo.duration) : '';

  return (
    <button
      ref={setRef}
      data-photo-id={photo.id}
      type="button"
      onClick={() => {
        // 打开预览时立刻停掉悬停片段，不让声音之外的解码继续跑在 QuickLook 背后
        handlePointerLeave();
        onOpen(photo);
      }}
      onPointerEnter={handlePointerEnter}
      onPointerLeave={handlePointerLeave}
      title={photo.name}
      style={{ width: resolvedWidth, height }}
      className="group relative shrink-0 snap-start overflow-hidden rounded-[6px] border border-[var(--photo-ring)] bg-[var(--bg-card)] shadow-[var(--shadow-photo)] outline-hidden transition-[transform,box-shadow,border-color] duration-240 ease-entrance hover:z-[9] hover:-translate-y-1 hover:border-[var(--border-hover)] hover:shadow-[var(--shadow-lg)] focus-visible:z-[25] focus-visible:ring-2 focus-visible:ring-[var(--accent-blue)] focus-visible:ring-offset-0 active:translate-y-0"
    >
      {everActive ? (
        <ThumbImage
          photo={photo}
          size={thumbSize}
          className={`animate-fadeIn h-full w-full ${fitClass} transition-transform duration-320 ease-entrance group-hover:scale-[1.03]`}
          alt={photo.name}
        />
      ) : (
        <span aria-hidden className="skeleton block h-full w-full" />
      )}

      {/* 静音预览盖在首帧上：同一张卡片、同一个位置，不做额外的浮层 */}
      {previewActive && isVideo && (
        <video
          src={photo.url}
          autoPlay
          muted
          loop
          playsInline
          preload="metadata"
          disablePictureInPicture
          onError={() => {
            setPreviewActive(false);
            setPreviewFailed(true);
          }}
          className="pointer-events-none absolute inset-0 z-10 h-full w-full object-cover"
          aria-hidden
        />
      )}

      {isVideo && !previewActive && <PlayOverlay />}
      {duration && <DurationBadge text={duration} />}
      {photo.isFavorite && <FavoriteBadge />}

      {dayLabel && (
        <span className="pointer-events-none absolute left-1.5 top-1.5 z-20 rounded-md bg-black/55 px-1.5 py-0.5 font-numeric text-body font-medium leading-none tabular-nums text-white/90 ring-1 ring-white/10 backdrop-blur-[1px]">
          {dayLabel}
        </span>
      )}

      {/* 悬停 / 聚焦信息层：文件名 + 拍摄时间 + 机型；文字轻轻上浮，别让整块遮罩硬切 */}
      <span className="pointer-events-none absolute inset-0 z-10 flex flex-col justify-end bg-gradient-to-t from-black/72 via-black/10 to-transparent p-2.5 text-left opacity-0 transition-opacity duration-180 group-hover:opacity-100 group-focus-visible:opacity-100">
        <span className="flex translate-y-1 flex-col transition-transform duration-180 ease-out group-hover:translate-y-0 group-focus-visible:translate-y-0">
          <span className="truncate text-micro font-medium text-white/95">{photo.name}</span>
          {(dateLabel || deviceLabel) && (
            <span className="truncate font-numeric text-caption tabular-nums text-white/65">
              {[dateLabel, deviceLabel].filter(Boolean).join(' · ')}
            </span>
          )}
        </span>
      </span>
    </button>
  );
});

export default TimelineCard;
