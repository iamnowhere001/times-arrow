import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Photo } from '@/types';
import { ThumbImage } from '@/components/grid/ThumbnailImage';
import { useEffectiveLayout } from '@/hooks/useEffectiveLayout';
import type { AtlasData } from './timelineModel';
import { MONTH_LABELS, nearestAtlasIndex, stepAtlasIndex } from './timelineModel';

interface TimelineAtlasProps {
  data: AtlasData;
  activeMonthKey: string | null;
  /** 月份 key → 封面缩略图（悬停停稳后给一点视觉预告，拖动扫过时不加载） */
  covers?: Map<string, Photo>;
  onJumpMonth: (key: string) => void;
}

/** 时间罗盘条的高度：柱区 + 年份刻度；整条 chrome 控制在 56px 以内 */
const BAR_AREA_HEIGHT = 34;
const LABEL_AREA_HEIGHT = 14;

/**
 * 时间罗盘（全库时间密度图）。
 *
 * 与左栏年份轨的区别不是位置，而是「看见整段时间」：它从最早一张到最晚一张
 * 连续铺开，空档也保留刻度 —— 5 年没有照片和 5 个月没有照片，在形状上是两件事。
 * 柱高用平方根压缩：一次旅行 800 张不该把其余 14 年压成一条线。
 *
 * 交互按「一个连续滑块」处理，而不是 200 个独立按钮：
 * 指针位置换算成月份，拖拽时只更新预览，松手才跳转；方向键跳过空档，
 * 保证每一次停靠都落在有内容的月份上。
 */
const TimelineAtlasBase: React.FC<TimelineAtlasProps> = ({
  data,
  activeMonthKey,
  covers,
  onJumpMonth,
}) => {
  const { sidebarVisible } = useEffectiveLayout(false);
  const datedMonths = useMemo(() => data.months.filter((month) => month.year !== null), [data]);
  const unknownMonth = data.months.find((month) => month.key === 'unknown') ?? null;

  // 未知时间在 months 的末尾，有日期的月份下标与 datedMonths 完全一致；
  // 直接复用模型里的索引，避免每次渲染再建一份 key → index 的 Map。
  const activeIndex = useMemo(() => {
    if (!activeMonthKey || activeMonthKey === 'unknown') return -1;
    const index = data.indexByKey.get(activeMonthKey) ?? -1;
    return index >= 0 && index < datedMonths.length ? index : -1;
  }, [activeMonthKey, data.indexByKey, datedMonths.length]);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [focused, setFocused] = useState(false);
  const [trackWidth, setTrackWidth] = useState(0);
  const [coverKey, setCoverKey] = useState<string | null>(null);
  const trackRef = useRef<HTMLDivElement>(null);

  // 缩略预览只在悬停停稳后出现：鼠标扫过整条罗盘时不该顺手请求一串缩略图
  useEffect(() => {
    if (dragging || hoverIndex === null) {
      setCoverKey(null);
      return;
    }
    const hovered = datedMonths[hoverIndex];
    if (!hovered || hovered.count === 0) {
      setCoverKey(null);
      return;
    }
    const timer = window.setTimeout(() => setCoverKey(hovered.key), 140);
    return () => window.clearTimeout(timer);
  }, [datedMonths, dragging, hoverIndex]);

  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const measure = () =>
      setTrackWidth((prev) => (prev === el.clientWidth ? prev : el.clientWidth));
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const displayIndex = previewIndex ?? hoverIndex ?? (activeIndex >= 0 ? activeIndex : 0);
  const displayMonth = datedMonths[displayIndex];
  const isUnknownActive = activeMonthKey === 'unknown';

  /** 年份刻度位置：按该年第一个月在全库连续月份里的位置换算，太挤就跳过 */
  const yearMarks = useMemo(() => {
    if (trackWidth <= 0 || datedMonths.length === 0) return [];
    const marks: Array<{ year: number; left: number; targetKey: string }> = [];
    let cursor = 0;
    let lastLabelRight = -Infinity;
    for (const band of data.bands) {
      if (band.year === null) continue;
      const left = (cursor / datedMonths.length) * trackWidth;
      const target = band.months.find((month) => month.count > 0);
      if (target && left - lastLabelRight >= 46) {
        marks.push({ year: band.year, left, targetKey: target.key });
        lastLabelRight = left + 42;
      }
      cursor += band.months.length;
    }
    return marks;
  }, [data, datedMonths.length, trackWidth]);

  const pointerToIndex = useCallback(
    (clientX: number): number => {
      const el = trackRef.current;
      if (!el || datedMonths.length === 0) return -1;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return 0;
      const ratio = (clientX - rect.left) / rect.width;
      return Math.max(0, Math.min(datedMonths.length - 1, Math.floor(ratio * datedMonths.length)));
    },
    [datedMonths.length]
  );

  const commit = useCallback(
    (index: number) => {
      const resolved = nearestAtlasIndex(datedMonths, index);
      const month = datedMonths[resolved];
      if (month) onJumpMonth(month.key);
    },
    [datedMonths, onJumpMonth]
  );

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const index = pointerToIndex(event.clientX);
    if (index < 0) return;
    event.preventDefault();
    trackRef.current?.focus({ preventScroll: true });
    trackRef.current?.setPointerCapture(event.pointerId);
    setDragging(true);
    setPreviewIndex(index);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const index = pointerToIndex(event.clientX);
    if (index < 0) return;
    if (dragging) setPreviewIndex(index);
    else setHoverIndex(index);
  };

  const finishPointer = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    const index = pointerToIndex(event.clientX);
    setDragging(false);
    setPreviewIndex(null);
    setHoverIndex(null);
    if (trackRef.current?.hasPointerCapture(event.pointerId)) {
      trackRef.current.releasePointerCapture(event.pointerId);
    }
    if (index >= 0) commit(index);
  };

  const cancelPointer = () => {
    setDragging(false);
    setPreviewIndex(null);
    setHoverIndex(null);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const current = activeIndex >= 0 ? activeIndex : 0;
    let target = -1;
    if (event.key === 'ArrowLeft') target = stepAtlasIndex(datedMonths, current, -1);
    else if (event.key === 'ArrowRight') target = stepAtlasIndex(datedMonths, current, 1);
    else if (event.key === 'Home') target = datedMonths.findIndex((month) => month.count > 0);
    else if (event.key === 'End') {
      for (let i = datedMonths.length - 1; i >= 0; i -= 1) {
        if (datedMonths[i].count > 0) {
          target = i;
          break;
        }
      }
    } else if (event.key === 'Enter' || event.key === ' ') {
      target = displayIndex;
    }
    if (target < 0) return;
    event.preventDefault();
    event.stopPropagation();
    const month = datedMonths[target];
    if (month) onJumpMonth(month.key);
  };

  const activeMonth = activeIndex >= 0 ? datedMonths[activeIndex] : null;
  const valueText = isUnknownActive
    ? `未知时间，共 ${unknownMonth?.count ?? 0} 项`
    : activeMonth
      ? `${activeMonth.year} 年 ${MONTH_LABELS[activeMonth.month as number]}，共 ${activeMonth.count} 项`
      : '时间轴';

  /** 年份标签的横向安全区：直角宽度下也不让文字越出柱区 */
  const labelHalfWidth = Math.min(20, trackWidth / 2);
  const clampLabelLeft = (left: number) =>
    Math.max(labelHalfWidth, Math.min(trackWidth - labelHalfWidth, left));

  const showTooltip =
    (dragging || hoverIndex !== null || (focused && activeIndex >= 0)) && displayMonth;
  const previewPhoto =
    !dragging && hoverIndex !== null && coverKey === displayMonth?.key
      ? covers?.get(displayMonth.key)
      : undefined;
  // 提示条变宽后按像素夹在轨道内，靠边月份不再被裁掉一半
  const tooltipLeft = (() => {
    if (datedMonths.length === 0 || trackWidth <= 0) return '50%';
    const raw = ((displayIndex + 0.5) / datedMonths.length) * trackWidth;
    const half = Math.min(previewPhoto ? 72 : 56, trackWidth / 2);
    return Math.max(half, Math.min(trackWidth - half, raw));
  })();

  const insetClass = sidebarVisible ? 'px-4' : 'pl-[var(--sidebar-safe-left)] pr-4';

  return (
    <div
      className={`relative shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)] ${insetClass}`}
      data-timeline-atlas
    >
      <div className="flex h-[56px] items-center gap-3">
        <div className="relative min-w-0 flex-1">
          {showTooltip && displayMonth && (
            <div
              className={`animate-fadeIn pointer-events-none absolute z-20 flex -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-md border border-[var(--border-default)] bg-[var(--bg-overlay)] text-micro text-[var(--text-secondary)] shadow-[var(--shadow-md)] ${
                previewPhoto ? 'py-1 pl-1 pr-2' : 'px-2 py-1'
              }`}
              style={{ left: tooltipLeft, top: 1 }}
            >
              {previewPhoto && (
                <span className="h-6 w-6 shrink-0 overflow-hidden rounded-[4px] bg-[var(--bg-secondary)]">
                  <ThumbImage
                    photo={previewPhoto}
                    size={64}
                    className="animate-fadeIn h-full w-full object-cover"
                    alt=""
                  />
                </span>
              )}
              <span className="font-medium text-[var(--text-primary)]">
                {displayMonth.year} 年 {MONTH_LABELS[displayMonth.month as number]}
              </span>
              <span className="font-numeric tabular-nums text-[var(--text-tertiary)]">
                {displayMonth.count > 0 ? `${displayMonth.count} 项` : '空档'}
              </span>
            </div>
          )}

          {/* 柱区同时是一个滑块：指针位置 → 月份，键盘左右跳过空档 */}
          <div
            ref={trackRef}
            role="slider"
            tabIndex={0}
            aria-label="时间罗盘：拖动或使用左右方向键跳转月份"
            aria-orientation="horizontal"
            aria-valuemin={0}
            aria-valuemax={Math.max(0, datedMonths.length - 1)}
            aria-valuenow={activeIndex >= 0 ? activeIndex : 0}
            aria-valuetext={valueText}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={finishPointer}
            onPointerCancel={cancelPointer}
            onPointerLeave={() => {
              if (!dragging) setHoverIndex(null);
            }}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onKeyDown={handleKeyDown}
            className="group/atlas relative cursor-crosshair touch-none select-none rounded-md outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-blue)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-secondary)]"
            style={{ height: BAR_AREA_HEIGHT }}
          >
            <div className="flex h-full items-end" aria-hidden>
              {datedMonths.map((month, index) => {
                const active = index === activeIndex;
                const preview = index === displayIndex;
                const ratio = data.maxCount > 0 ? month.count / data.maxCount : 0;
                const height =
                  month.count === 0 ? 2 : Math.max(4, 4 + Math.round(28 * Math.sqrt(ratio)));
                return (
                  <span
                    key={month.key}
                    className="flex h-full min-w-0 flex-1 items-end justify-center"
                  >
                    <span
                      className={`w-full max-w-[18px] rounded-t-[1px] transition-[height,background-color,opacity] duration-150 ${
                        active
                          ? 'bg-[var(--accent-blue)] opacity-100'
                          : preview
                            ? 'bg-[var(--accent-blue)] opacity-70'
                            : month.count === 0
                              ? 'bg-[var(--text-quaternary)] opacity-20'
                              : 'bg-[var(--text-quaternary)] opacity-45 group-hover/atlas:opacity-60'
                      }`}
                      style={{
                        height,
                        boxShadow: active
                          ? '0 0 6px rgba(var(--accent-blue-rgb), 0.32)'
                          : undefined,
                      }}
                    />
                  </span>
                );
              })}
            </div>

            {/* 基线 + 当前月份的指针：柱是“历史有多密”，针是“你在这里” */}
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-[var(--border-default)]"
            />
            {activeIndex >= 0 && datedMonths.length > 0 && (
              <div
                aria-hidden
                className="pointer-events-none absolute bottom-0 top-0 z-10 w-px bg-[var(--accent-blue)] opacity-80"
                style={{ left: `${((activeIndex + 0.5) / datedMonths.length) * 100}%` }}
              >
                <span className="absolute -bottom-0.5 left-1/2 h-1.5 w-1.5 -translate-x-1/2 rounded-full bg-[var(--accent-blue)]" />
              </div>
            )}
            {/* 悬停 / 拖拽的预览线：比当前月份指针淡，松手前先看清自己要去哪个月 */}
            {(dragging || hoverIndex !== null) &&
              displayIndex >= 0 &&
              displayIndex !== activeIndex &&
              datedMonths.length > 0 && (
                <div
                  aria-hidden
                  className="pointer-events-none absolute bottom-0 top-0 z-[5] w-px bg-[var(--accent-blue)] opacity-35"
                  style={{ left: `${((displayIndex + 0.5) / datedMonths.length) * 100}%` }}
                />
              )}
          </div>

          {/* 年份刻度：位置按连续月份换算，太挤时自动抽稀（不旋转、不换行） */}
          <div className="relative" style={{ height: LABEL_AREA_HEIGHT }}>
            {yearMarks.map((mark) => (
              <button
                key={mark.year}
                type="button"
                title={`跳到 ${mark.year} 年`}
                onClick={() => onJumpMonth(mark.targetKey)}
                className={`absolute top-0 -translate-x-1/2 whitespace-nowrap px-0.5 font-numeric text-micro tabular-nums transition-colors hover:text-[var(--text-secondary)] ${
                  activeMonth?.year === mark.year
                    ? 'text-[var(--accent-blue)]'
                    : 'text-[var(--text-quaternary)]'
                }`}
                style={{ left: clampLabelLeft(mark.left) }}
              >
                {mark.year}
              </button>
            ))}
          </div>
        </div>

        {/* 未知时间不参与连续刻度：它没有位置，只是“时间之外”的一小段 */}
        {unknownMonth && (
          <button
            type="button"
            onClick={() => onJumpMonth('unknown')}
            title={`跳到未知时间，共 ${unknownMonth.count} 项`}
            className={`flex h-9 shrink-0 items-center gap-1.5 rounded-lg border px-2 text-micro font-medium transition-colors ${
              isUnknownActive
                ? 'border-[var(--accent-blue)] bg-[rgba(var(--accent-blue-rgb),0.12)] text-[var(--accent-blue)]'
                : 'border-[var(--border-subtle)] text-[var(--text-tertiary)] hover:border-[var(--border-default)] hover:text-[var(--text-secondary)]'
            }`}
          >
            <span aria-hidden className="h-3 w-px border-l border-dashed border-current" />
            未知
            <span className="font-numeric tabular-nums opacity-70">{unknownMonth.count}</span>
          </button>
        )}
      </div>
    </div>
  );
};

const TimelineAtlas = React.memo(TimelineAtlasBase);

export default TimelineAtlas;
