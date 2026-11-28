import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Photo } from '@/types';
import TimelineCard from './TimelineCard';

const ChevronRightSmallIcon = () => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <polyline points="9 6 15 12 9 18"></polyline>
  </svg>
);

const ChevronLeftSmallIcon = () => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <polyline points="15 6 9 12 15 18"></polyline>
  </svg>
);

interface FilmStripProps {
  photos: Photo[];
  height: number;
  label: string;
  onQuickLook: (photo: Photo) => void;
}

/**
 * 单个月份的水平滚动胶片条。
 * 边缘渐隐提示「还有更多」，悬停出现滚动箭头；proximity 吸附不抢手感。
 */
const FilmStrip: React.FC<FilmStripProps> = ({ photos, height, label, onQuickLook }) => {
  const stripRef = useRef<HTMLDivElement>(null);
  const ioRef = useRef<IntersectionObserver | null>(null);
  const cardElsRef = useRef(new Map<string, HTMLButtonElement>());
  const [edge, setEdge] = useState({ left: false, right: false });
  const [activeIds, setActiveIds] = useState<Set<string>>(() => new Set());

  // 视口邻域观察：进入即请求缩略图。
  // root 用视口（而非横条本身），这样纵横两个方向都受「是否接近屏幕」约束——
  // 既不会为一个已滚过屏的月份补拉全部缩略图，也不会一次性拉满一个月内数百张。
  useEffect(() => {
    const io = new IntersectionObserver(
      (entries) => {
        const added: string[] = [];
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const id = (entry.target as HTMLElement).dataset.photoId;
          if (id) added.push(id);
          io.unobserve(entry.target); // 一次性，命中后不再观察
        }
        if (added.length === 0) return;
        setActiveIds((prev) => {
          const next = new Set(prev);
          let changed = false;
          for (const id of added) {
            if (!next.has(id)) {
              next.add(id);
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      },
      { rootMargin: '240px 60%', threshold: 0 }
    );
    ioRef.current = io;
    cardElsRef.current.forEach((el) => io.observe(el));
    return () => {
      io.disconnect();
      ioRef.current = null;
    };
  }, []);

  const registerRef = useCallback((id: string, el: HTMLButtonElement | null) => {
    const map = cardElsRef.current;
    const prev = map.get(id);
    if (el) {
      map.set(id, el);
      ioRef.current?.observe(el);
    } else if (prev) {
      ioRef.current?.unobserve(prev);
      map.delete(id);
    }
  }, []);

  const updateEdge = useCallback(() => {
    const el = stripRef.current;
    if (!el) return;
    setEdge({
      left: el.scrollLeft > 4,
      right: el.scrollLeft + el.clientWidth < el.scrollWidth - 4,
    });
  }, []);

  useEffect(() => {
    updateEdge();
    const el = stripRef.current;
    if (!el) return;
    el.addEventListener('scroll', updateEdge, { passive: true });
    const ro = new ResizeObserver(updateEdge);
    ro.observe(el);
    return () => {
      el.removeEventListener('scroll', updateEdge);
      ro.disconnect();
    };
  }, [updateEdge, photos, height]);

  const scrollByPage = (dir: 1 | -1) => {
    const el = stripRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * el.clientWidth * 0.75, behavior: 'smooth' });
  };

  return (
    <div className="group/strip relative">
      <div
        ref={stripRef}
        role="group"
        aria-label={label}
        className="custom-scrollbar flex snap-x snap-proximity gap-3 overflow-x-auto overscroll-x-contain pb-3"
      >
        {photos.map((photo) => (
          <TimelineCard
            key={photo.id}
            photo={photo}
            height={height}
            active={activeIds.has(photo.id)}
            onOpen={onQuickLook}
            registerRef={registerRef}
          />
        ))}
      </div>

      {/* 边缘渐隐：只在对应方向还有内容时显示 */}
      <div
        aria-hidden
        className={`pointer-events-none absolute left-0 top-0 bottom-3 w-7 bg-gradient-to-r from-[var(--bg-primary)] to-transparent transition-opacity duration-200 ${
          edge.left ? 'opacity-100' : 'opacity-0'
        }`}
      />
      <div
        aria-hidden
        className={`pointer-events-none absolute right-0 top-0 bottom-3 w-7 bg-gradient-to-l from-[var(--bg-primary)] to-transparent transition-opacity duration-200 ${
          edge.right ? 'opacity-100' : 'opacity-0'
        }`}
      />

      {/* 悬停滚动箭头 */}
      {edge.left && (
        <button
          type="button"
          aria-label={`向左查看更多（${label}）`}
          onClick={() => scrollByPage(-1)}
          className="absolute left-1 top-1/2 z-20 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full border border-[var(--border-default)] bg-[var(--bg-overlay)] text-white/80 opacity-0 shadow-md backdrop-blur-md transition-opacity duration-200 hover:text-white group-hover/strip:opacity-100 focus-visible:opacity-100"
        >
          <ChevronLeftSmallIcon />
        </button>
      )}
      {edge.right && (
        <button
          type="button"
          aria-label={`向右查看更多（${label}）`}
          onClick={() => scrollByPage(1)}
          className="absolute right-1 top-1/2 z-20 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full border border-[var(--border-default)] bg-[var(--bg-overlay)] text-white/80 opacity-0 shadow-md backdrop-blur-md transition-opacity duration-200 hover:text-white group-hover/strip:opacity-100 focus-visible:opacity-100"
        >
          <ChevronRightSmallIcon />
        </button>
      )}
    </div>
  );
};

export default FilmStrip;
