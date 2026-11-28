import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Photo } from '@/types';
import { DotGrid } from '@/components/common/DotField';
import FilmStrip from './FilmStrip';
import {
  MONTH_DOT,
  MONTH_DOT_LEFT,
  MONTH_LABELS,
  monthRangeLabel,
  type MonthGroup,
} from './timelineModel';

interface MonthBlockProps {
  month: MonthGroup;
  height: number;
  isActive: boolean;
  onQuickLook: (photo: Photo) => void;
  registerMonth: (key: string, el: HTMLElement | null) => void;
}

/**
 * 月份区块：滚动临近视口时才真正挂载胶片条（IntersectionObserver 预载），
 * 未挂载时保留等高骨架，保证滚动条长度恒等于真实布局，恢复滚动位置也不会漂移。
 */
const MonthBlockBase: React.FC<MonthBlockProps> = ({
  month,
  height,
  isActive,
  onQuickLook,
  registerMonth,
}) => {
  const blockRef = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(false);

  // 双向惰性挂载：进入 900px 预载区挂载，离开后卸载。
  // 之前只挂载不卸载（一次性闩锁），浏览完整条时间线后每个月份的照片卡片、缩略图与
  // 它们的 IntersectionObserver 都会常驻，DOM 与内存随时间只增不减。
  // 卸载后用等高骨架占位，滚动条长度不变，因此不会造成滚动位置漂移。
  useEffect(() => {
    const el = blockRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        if (!entry) return;
        setMounted(entry.isIntersecting);
      },
      { rootMargin: '900px 0px' }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // 同一个 ref 回调要同时服务两件事：惰性挂载的观察目标 + 年/月跳转的锚点。
  // 漏掉任一边都会让这个月区块一直停在骨架态。
  const setRef = useCallback(
    (el: HTMLDivElement | null) => {
      blockRef.current = el;
      registerMonth(month.key, el);
    },
    [registerMonth, month.key]
  );

  const range = monthRangeLabel(month.photos);

  return (
    <div
      ref={setRef}
      data-month-key={month.key}
      className="relative pb-8 last:pb-4"
      aria-current={isActive ? 'true' : undefined}
    >
      {/* 月份节点：吸附在顶部的「里程碑」胶囊，节点圆点始终落在时间脊上 */}
      <div className="sticky top-0 z-10 mb-3 flex items-center py-1.5">
        <span
          aria-hidden
          className={`absolute rounded-full transition-all duration-300 ${
            isActive
              ? 'bg-[var(--accent-blue)] shadow-[0_0_10px_rgba(var(--accent-blue-rgb),0.6)]'
              : 'bg-[var(--border-hover)]'
          }`}
          style={{
            left: MONTH_DOT_LEFT,
            top: '50%',
            width: MONTH_DOT,
            height: MONTH_DOT,
            transform: 'translateY(-50%)',
          }}
        />
        <span className="inline-flex h-7 items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-secondary)] pl-3 pr-2 shadow-[var(--shadow-sm)]">
          <span className="text-[13px] font-semibold text-[var(--text-primary)]">
            {MONTH_LABELS[month.month]}
          </span>
          <span className="h-3 w-px bg-[var(--border-default)]" aria-hidden />
          <span className="font-numeric text-xs tabular-nums text-[var(--text-quaternary)]">
            {range}
          </span>
          <span className="rounded-full bg-[var(--bg-glass)] px-1.5 py-0.5 font-numeric text-xs tabular-nums text-[var(--text-tertiary)]">
            {month.photos.length}
          </span>
        </span>
      </div>

      {mounted ? (
        <FilmStrip
          photos={month.photos}
          height={height}
          label={`${month.year}年${MONTH_LABELS[month.month]}`}
          onQuickLook={onQuickLook}
        />
      ) : (
        /* 未挂载时用一排「卡片形状」的骨架占位：高度与真实胶片条一致（滚动条长度不漂移），
           同时一眼就能看出是「内容待加载」，而不是一块空白的板子 */
        <div
          aria-hidden
          className="relative flex gap-3 overflow-hidden pb-3"
          style={{ height: height + 12 }}
        >
          {/* 点阵底噪：加载态也属于产品语言，不用一块纯色板子等待（K30） */}
          <DotGrid
            cols={48}
            rows={6}
            className="pointer-events-none absolute inset-0 h-full w-full text-[var(--text-quaternary)] opacity-[0.07]"
          />
          {[1.4, 1, 1.6, 1.05, 1.35, 0.9].map((aspect, i) => (
            <div
              key={i}
              className="skeleton shrink-0 rounded-[6px] border border-[var(--border-subtle)]"
              style={{ height, width: Math.round(height * aspect) }}
            />
          ))}
        </div>
      )}
    </div>
  );
};

/** 滚动时会频繁重渲染外层：只有「当前月份」变化的那一两个月需要真正重渲染 */
const MonthBlock = memo(MonthBlockBase);

export default MonthBlock;
