import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Photo } from '@/types';
import TimelineCard from './TimelineCard';
import Glyph from '@/components/common/Glyph';
import { buildDayStartLabels, prefersReducedMotion } from './timelineModel';
import { useCardVisibility } from './useCardVisibility';

const ChevronRightSmallIcon = () => (
  <Glyph size={14} strokeWidth={2.2}>
    <polyline points="9 6 15 12 9 18"></polyline>
  </Glyph>
);

const ChevronLeftSmallIcon = () => (
  <Glyph size={14} strokeWidth={2.2}>
    <polyline points="15 6 9 12 15 18"></polyline>
  </Glyph>
);

interface FilmStripProps {
  photos: Photo[];
  height: number;
  label: string;
  /** 记住每月横条的横向滚动位置：月份卸载再挂载（纵向滚回来）时不丢进度 */
  storageKey?: string;
  onQuickLook: (photo: Photo) => void;
}

/** 会话级的胶片条横向位置缓存（按月 key；图库清空后旧值无碍，月份不存在就不会命中） */
const stripScrollMemory = new Map<string, number>();

/**
 * 单个月份的水平滚动胶片条（长卷之外的第二阅读姿势）。
 * 边缘渐隐提示「还有更多」，悬停出现滚动箭头；proximity 吸附不抢手感。
 *
 * 横向滚动条是 overlay 的：原生滚动条会占掉 9px 布局高度（等于每月少一截图片），
 * 所以关掉原生滚动条，用一条浮在卡片底边上的细条替代 —— 几何直接写进 DOM style，
 * 不走 state，滚动时不会牵动整条胶片条重渲染。
 */
const FilmStrip: React.FC<FilmStripProps> = ({
  photos,
  height,
  label,
  storageKey,
  onQuickLook,
}) => {
  const stripRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const edgeRef = useRef({ left: false, right: false });
  const rafRef = useRef(0);
  const [edge, setEdge] = useState({ left: false, right: false });
  // 纵向靠近屏幕 + 横向左右各预载 60%：横条可能很长，别等卡片真的进视口才开机
  const { activeIds, registerRef } = useCardVisibility('240px 60%');
  const dayLabels = useMemo(() => buildDayStartLabels(photos), [photos]);

  const updateEdge = useCallback(() => {
    const el = stripRef.current;
    if (!el) return;
    const { scrollLeft, clientWidth, scrollWidth } = el;
    // 只在真正越过边缘阈值时才 setState：横向滚动每帧都会触发这里，
    // 无脑 setEdge 会让整条胶片（含所有卡片）跟着重渲染。
    const nextLeft = scrollLeft > 4;
    const nextRight = scrollLeft + clientWidth < scrollWidth - 4;
    if (nextLeft !== edgeRef.current.left || nextRight !== edgeRef.current.right) {
      edgeRef.current = { left: nextLeft, right: nextRight };
      setEdge(edgeRef.current);
    }

    // overlay 滚动条几何：内容不溢出时整条隐藏（display，而不是 opacity ——
    // 否则会盖掉 CSS 里「悬停 / 滚动才显现」的 opacity 规则）
    if (storageKey) stripScrollMemory.set(storageKey, el.scrollLeft);

    const thumb = thumbRef.current;
    if (!thumb) return;
    const maxScroll = scrollWidth - clientWidth;
    if (maxScroll <= 1) {
      thumb.style.display = 'none';
      return;
    }
    thumb.style.display = '';
    const width = Math.max(28, Math.round((clientWidth / scrollWidth) * clientWidth));
    const offset = (scrollLeft / maxScroll) * (clientWidth - width);
    thumb.style.width = `${width}px`;
    thumb.style.transform = `translateX(${offset}px)`;
  }, [storageKey]);

  // 恢复横向位置必须在首帧绘制前完成，否则会先闪一下条首再跳回来
  useLayoutEffect(() => {
    if (!storageKey) return;
    const el = stripRef.current;
    if (!el) return;
    const saved = stripScrollMemory.get(storageKey);
    if (saved && saved > 0) el.scrollLeft = saved;
  }, [storageKey]);

  useEffect(() => {
    updateEdge();
    const el = stripRef.current;
    if (!el) return;
    const onScroll = () => {
      if (rafRef.current) return;
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = 0;
        updateEdge();
      });
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    const ro = new ResizeObserver(updateEdge);
    ro.observe(el);
    return () => {
      el.removeEventListener('scroll', onScroll);
      ro.disconnect();
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
    };
  }, [updateEdge, photos, height]);

  const scrollByPage = (dir: 1 | -1) => {
    const el = stripRef.current;
    if (!el) return;
    el.scrollBy({
      left: dir * el.clientWidth * 0.75,
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    });
  };

  return (
    <div className="film-strip group/strip relative">
      <div
        ref={stripRef}
        role="group"
        aria-label={label}
        className="film-strip-scroll flex snap-x snap-proximity gap-3 overflow-x-auto overscroll-x-contain"
      >
        {photos.map((photo) => (
          <TimelineCard
            key={photo.id}
            photo={photo}
            height={height}
            active={activeIds.has(photo.id)}
            onOpen={onQuickLook}
            registerRef={registerRef}
            dayLabel={dayLabels.get(photo.id)}
          />
        ))}
      </div>

      {/* overlay 横向滚动条：浮在卡片底边上，不占布局高度 */}
      <div
        ref={thumbRef}
        aria-hidden
        className="film-strip-thumb pointer-events-none absolute bottom-[3px] left-0 h-[3px] rounded-full"
      />

      {/* 边缘渐隐：只在对应方向还有内容时显示 */}
      <div
        aria-hidden
        className={`pointer-events-none absolute left-0 top-0 bottom-0 w-7 bg-gradient-to-r from-[var(--bg-primary)] to-transparent transition-opacity duration-180 ${
          edge.left ? 'opacity-100' : 'opacity-0'
        }`}
      />
      <div
        aria-hidden
        className={`pointer-events-none absolute right-0 top-0 bottom-0 w-7 bg-gradient-to-l from-[var(--bg-primary)] to-transparent transition-opacity duration-180 ${
          edge.right ? 'opacity-100' : 'opacity-0'
        }`}
      />

      {/* 悬停滚动箭头 */}
      {edge.left && (
        <button
          type="button"
          aria-label={`向左查看更多（${label}）`}
          onClick={() => scrollByPage(-1)}
          className="absolute left-1 top-1/2 z-20 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full border border-[var(--border-default)] bg-[var(--bg-overlay)] text-white/80 opacity-0 shadow-md backdrop-blur-md transition-opacity duration-180 hover:text-white group-hover/strip:opacity-100 focus-visible:opacity-100"
        >
          <ChevronLeftSmallIcon />
        </button>
      )}
      {edge.right && (
        <button
          type="button"
          aria-label={`向右查看更多（${label}）`}
          onClick={() => scrollByPage(1)}
          className="absolute right-1 top-1/2 z-20 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full border border-[var(--border-default)] bg-[var(--bg-overlay)] text-white/80 opacity-0 shadow-md backdrop-blur-md transition-opacity duration-180 hover:text-white group-hover/strip:opacity-100 focus-visible:opacity-100"
        >
          <ChevronRightSmallIcon />
        </button>
      )}
    </div>
  );
};

export default FilmStrip;
