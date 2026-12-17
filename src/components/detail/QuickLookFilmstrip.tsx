import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Photo } from '@/types';
import { useThumbnailSrc } from '@/hooks/useThumbnailSrc';
import {
  FILMSTRIP_GAP,
  FILMSTRIP_ITEM_HEIGHT,
  FILMSTRIP_ITEM_WIDTH,
  FILMSTRIP_THUMB_SIZE,
  filmstripContentWidth,
  filmstripScrollLeftFor,
  filmstripWindow,
} from '@/lib/ui/quickLookFilmstrip';

export interface QuickLookFilmstripProps {
  photos: Photo[];
  currentIndex: number;
  onJump: (photo: Photo) => void;
  /** 挑片进度带占位时整体上移 */
  raised?: boolean;
}

const FilmstripThumb: React.FC<{
  photo: Photo;
  active: boolean;
  index: number;
  onJump: (photo: Photo) => void;
}> = ({ photo, active, index, onJump }) => {
  // 只取 160 档缩略图：够辨认前后内容，不触发更高档位的解码
  const src = useThumbnailSrc(photo, FILMSTRIP_THUMB_SIZE, { priority: 'low' });

  return (
    <button
      type="button"
      role="listitem"
      data-testid="filmstrip-item"
      aria-current={active ? 'true' : undefined}
      title={photo.name}
      onClick={() => onJump(photo)}
      className={`absolute top-0 overflow-hidden rounded-md border transition-[border-color,transform,opacity] duration-120 ${
        active
          ? 'border-[var(--accent-blue)] opacity-100 shadow-[0_0_0_1px_rgba(var(--accent-blue-rgb),0.45)]'
          : 'border-[rgba(255,255,255,0.16)] opacity-70 hover:opacity-100'
      }`}
      style={{
        left: index * (FILMSTRIP_ITEM_WIDTH + FILMSTRIP_GAP),
        width: FILMSTRIP_ITEM_WIDTH,
        height: FILMSTRIP_ITEM_HEIGHT,
      }}
    >
      {src ? (
        <img
          src={src}
          alt={photo.name}
          draggable={false}
          className="h-full w-full object-cover"
          loading="eager"
          decoding="async"
        />
      ) : (
        <span className="block h-full w-full bg-[var(--bg-elevated)]" aria-hidden="true" />
      )}
    </button>
  );
};

/**
 * QuickLook 底部胶片条：虚拟化缩略图带。
 *
 * 只渲染滚动视口附近的十几格（见 `lib/ui/quickLookFilmstrip`），
 * 一千张照片的预览打开时首帧也不会去请求整库缩略图。
 * 横向滚动交给原生滚动条与拖拽；点击任意一张跳转。
 */
const QuickLookFilmstrip: React.FC<QuickLookFilmstripProps> = ({
  photos,
  currentIndex,
  onJump,
  raised = false,
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollLeft, setScrollLeft] = useState(0);
  const [viewportWidth, setViewportWidth] = useState(0);
  const [dragging, setDragging] = useState(false);
  const rafRef = useRef(0);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startScroll: number;
    moved: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);
  const contentWidth = filmstripContentWidth(photos.length);

  const measure = useCallback(() => {
    const el = scrollRef.current;
    if (el) setViewportWidth(el.clientWidth);
  }, []);

  useLayoutEffect(() => {
    measure();
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(() => measure());
    observer.observe(el);
    return () => observer.disconnect();
  }, [measure]);

  // 打开或切换当前张时，把当前条目滚到视口中间
  useLayoutEffect(() => {
    if (viewportWidth <= 0 || currentIndex < 0) return;
    const el = scrollRef.current;
    if (!el) return;
    const target = filmstripScrollLeftFor(currentIndex, viewportWidth, photos.length);
    if (Math.abs(el.scrollLeft - target) > 1) el.scrollLeft = target;
    setScrollLeft(Math.max(0, Math.min(target, Math.max(0, contentWidth - viewportWidth))));
  }, [contentWidth, currentIndex, photos.length, viewportWidth]);

  useEffect(
    () => () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    },
    []
  );

  const windowRange = useMemo(
    () => filmstripWindow(scrollLeft, viewportWidth, photos.length),
    [photos.length, scrollLeft, viewportWidth]
  );

  const handleScroll = useCallback(() => {
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      const el = scrollRef.current;
      if (el) setScrollLeft(el.scrollLeft);
    });
  }, []);

  const handlePointerDown = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== 'mouse' || event.button !== 0) return;
    const el = scrollRef.current;
    if (!el) return;
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startScroll: el.scrollLeft,
      moved: false,
    };
  }, []);

  const handlePointerMove = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const el = scrollRef.current;
    if (!drag || !el || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    if (!drag.moved && Math.abs(dx) > 4) {
      drag.moved = true;
      setDragging(true);
      try {
        el.setPointerCapture(event.pointerId);
      } catch {
        /* 合成事件没有真实指针捕获时仍可拖拽 */
      }
    }
    if (drag.moved) {
      suppressClickRef.current = true;
      el.scrollLeft = drag.startScroll - dx;
    }
  }, []);

  const finishDrag = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDragging(false);
    try {
      const el = scrollRef.current;
      if (el?.hasPointerCapture(event.pointerId)) el.releasePointerCapture(event.pointerId);
    } catch {
      /* 同上 */
    }
    if (drag.moved) {
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);
    }
  }, []);

  const visibleItems: React.ReactNode[] = [];
  for (let i = windowRange.start; i < windowRange.end; i += 1) {
    const item = photos[i];
    if (!item) continue;
    visibleItems.push(
      <FilmstripThumb
        key={item.id}
        photo={item}
        index={i}
        active={i === currentIndex}
        onJump={onJump}
      />
    );
  }

  return (
    <div
      data-testid="quicklook-filmstrip"
      className={`absolute left-1/2 z-20 flex max-w-[min(720px,calc(100vw-12rem)))] -translate-x-1/2 flex-col rounded-xl border border-[rgba(255,255,255,0.14)] bg-[rgba(12,11,10,0.72)] p-1.5 backdrop-blur-xl ${
        raised ? 'bottom-44' : 'bottom-24'
      }`}
      onClick={(e) => e.stopPropagation()}
    >
      <div
        ref={scrollRef}
        role="list"
        aria-label="胶片条"
        tabIndex={-1}
        data-dragging={dragging ? 'true' : undefined}
        onScroll={handleScroll}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onClickCapture={(event) => {
          if (!suppressClickRef.current) return;
          suppressClickRef.current = false;
          event.preventDefault();
          event.stopPropagation();
        }}
        className={`custom-scrollbar overflow-x-auto overflow-y-hidden rounded-lg ${
          dragging ? 'cursor-grabbing select-none' : 'cursor-grab'
        }`}
        style={{ maxWidth: 'calc(100vw - 13rem)' }}
      >
        <div
          className="relative"
          style={{
            width: Math.max(1, contentWidth),
            height: FILMSTRIP_ITEM_HEIGHT,
          }}
        >
          {visibleItems}
        </div>
      </div>
    </div>
  );
};

export default QuickLookFilmstrip;
