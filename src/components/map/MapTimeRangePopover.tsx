import { useMemo, useRef, useState } from 'react';
import {
  buildMapTimeTicks,
  formatMapTimeLabel,
  type MapTimeBounds,
  type MapTimeRange,
} from '@/lib/geo/mapTimeRange';

interface MapTimeRangePopoverProps {
  bounds: MapTimeBounds;
  /** 当前生效的收窄范围；null 表示全部时间 */
  range: MapTimeRange | null;
  visibleCount: number;
  totalCount: number;
  onChange: (range: MapTimeRange) => void;
  onReset: () => void;
}

type Thumb = 'start' | 'end';

const DAY_MS = 86400000;
/** 拇指直径：轨道左右各缩半个拇指，百分比才会与拇指圆心对齐 */
const KNOB_SIZE = 16;
/** 相邻刻度标签至少隔开轨道宽度的这个比例，否则丢掉中间那枚，避免「2020 2021」挤在一起 */
const MIN_TICK_GAP_PERCENT = 16;

/**
 * 地图时间范围浮层：按拍摄时间收窄地图上的光点。
 *
 * 两端日期读数、区间滑轨与年份刻度共用一条时间轴。拇指外观由组件自绘，
 * 指针拖拽统一在轨道层处理（原生 range 只保留键盘与读屏能力）——
 * 原生双滑块在指针离开拇指后容易失去拖拽，还会因为重叠而互相挡住。
 */
export default function MapTimeRangePopover({
  bounds,
  range,
  visibleCount,
  totalCount,
  onChange,
  onReset,
}: MapTimeRangePopoverProps) {
  const start = range?.start ?? bounds.min;
  const end = range?.end ?? bounds.max;
  const span = Math.max(bounds.max - bounds.min, 1);
  const startPercent = ((start - bounds.min) / span) * 100;
  const endPercent = ((end - bounds.min) / span) * 100;

  const trackRef = useRef<HTMLDivElement>(null);
  const rangeRef = useRef({ start, end });
  rangeRef.current = { start, end };
  const dragRef = useRef<{ pointerId: number; thumb: Thumb } | null>(null);
  const [draggingThumb, setDraggingThumb] = useState<Thumb | null>(null);

  const ticks = useMemo(() => {
    const all = buildMapTimeTicks(bounds).map((tick) => ({
      ...tick,
      percent: ((tick.timestamp - bounds.min) / span) * 100,
    }));
    const last = all[all.length - 1];
    const kept: typeof all = [];
    for (let index = 0; index < all.length; index += 1) {
      const tick = all[index];
      const isEdge = index === 0 || index === all.length - 1;
      if (!isEdge) {
        const prev = kept[kept.length - 1];
        if (tick.percent - prev.percent < MIN_TICK_GAP_PERCENT) continue;
        if (last.percent - tick.percent < MIN_TICK_GAP_PERCENT) continue;
      }
      kept.push(tick);
    }
    return kept;
  }, [bounds, span]);

  /** 按指针位置更新某一端；两端互不跨越，拖到头就停住 */
  const applyPointer = (clientX: number, thumb: Thumb) => {
    const el = trackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const travel = rect.width - KNOB_SIZE;
    if (travel <= 0) return;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left - KNOB_SIZE / 2) / travel));
    const raw = bounds.min + ratio * (bounds.max - bounds.min);
    const snapped = Math.min(
      bounds.max,
      bounds.min + Math.round((raw - bounds.min) / DAY_MS) * DAY_MS
    );
    const current = rangeRef.current;
    if (thumb === 'start') {
      const nextStart = Math.min(snapped, current.end);
      if (nextStart !== current.start) onChange({ start: nextStart, end: current.end });
    } else {
      const nextEnd = Math.max(snapped, current.start);
      if (nextEnd !== current.end) onChange({ start: current.start, end: nextEnd });
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const el = trackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const travel = rect.width - KNOB_SIZE;
    if (travel <= 0) return;
    const pointerX = Math.min(Math.max(e.clientX - rect.left - KNOB_SIZE / 2, 0), travel);
    const startX = (startPercent / 100) * travel;
    const endX = (endPercent / 100) * travel;
    const thumb: Thumb = Math.abs(pointerX - startX) <= Math.abs(pointerX - endX) ? 'start' : 'end';
    dragRef.current = { pointerId: e.pointerId, thumb };
    setDraggingThumb(thumb);
    el.setPointerCapture(e.pointerId);
    e.preventDefault();
    applyPointer(e.clientX, thumb);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    applyPointer(e.clientX, drag.thumb);
  };

  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;
    setDraggingThumb(null);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  return (
    <div
      data-map-overlay
      role="group"
      aria-label="按拍摄时间筛选"
      className="glass-surface glass-surface--strong app-no-drag absolute left-1/2 top-4 z-20 w-[340px] max-w-[calc(100%-2rem)] -translate-x-1/2 rounded-xl px-4 py-3"
    >
      <div className="flex items-center gap-2">
        <span className="text-micro font-medium text-[var(--text-secondary)]">拍摄时间</span>
        <span className="ml-auto font-numeric text-caption tabular-nums text-[var(--text-tertiary)]">
          {visibleCount} / {totalCount} 张
        </span>
        {range && (
          <button
            type="button"
            onClick={onReset}
            aria-label="重置时间范围"
            className="h-6 shrink-0 rounded-md border border-[var(--border-default)] px-2 text-caption font-medium text-[var(--text-secondary)] transition-colors duration-120 hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] active:scale-[0.98]"
          >
            重置
          </button>
        )}
      </div>

      <div className="mt-2 flex items-center gap-3">
        <span className="font-numeric text-body-lg font-medium tabular-nums text-[var(--text-primary)]">
          {formatMapTimeLabel(start)}
        </span>
        <span aria-hidden className="h-px flex-1 bg-[var(--border-subtle)]" />
        <span className="font-numeric text-body-lg font-medium tabular-nums text-[var(--text-primary)]">
          {formatMapTimeLabel(end)}
        </span>
      </div>

      <div
        ref={trackRef}
        className={`relative mt-3 h-5 touch-none select-none ${
          draggingThumb ? 'cursor-grabbing' : 'cursor-pointer'
        }`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-2 top-1/2 h-1 -translate-y-1/2 rounded-full bg-[var(--bg-glass-active)]"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-2 top-1/2 h-1 -translate-y-1/2 rounded-full bg-[rgba(var(--accent-blue-rgb),0.6)]"
          style={{
            clipPath: `inset(0 ${100 - endPercent}% 0 ${startPercent}% round 999px)`,
          }}
        />
        <input
          type="range"
          aria-label="起始时间"
          aria-valuetext={formatMapTimeLabel(start)}
          min={bounds.min}
          max={bounds.max}
          step={DAY_MS}
          value={start}
          onChange={(event) => {
            const next = Math.min(Number(event.target.value), end);
            if (next !== start) onChange({ start: next, end });
          }}
          className="map-range-input map-range-input--start"
        />
        <input
          type="range"
          aria-label="结束时间"
          aria-valuetext={formatMapTimeLabel(end)}
          min={bounds.min}
          max={bounds.max}
          step={DAY_MS}
          value={end}
          onChange={(event) => {
            const next = Math.max(Number(event.target.value), start);
            if (next !== end) onChange({ start, end: next });
          }}
          className="map-range-input map-range-input--end"
        />
        <div
          aria-hidden
          className="map-range-knob-layer pointer-events-none absolute inset-x-2 inset-y-0"
        >
          <span
            className="map-range-knob map-range-knob--start"
            style={{ left: `${startPercent}%` }}
          />
          <span className="map-range-knob map-range-knob--end" style={{ left: `${endPercent}%` }} />
        </div>
      </div>

      <div aria-hidden className="relative mx-2 mt-1.5 h-4">
        {ticks.map((tick, index) => {
          const style =
            index === 0
              ? { left: 0 }
              : index === ticks.length - 1
                ? { right: 0 }
                : { left: `${tick.percent}%`, transform: 'translateX(-50%)' };
          return (
            <span
              key={tick.timestamp}
              style={style}
              className="absolute top-0 whitespace-nowrap font-numeric text-caption leading-none tabular-nums text-[var(--text-tertiary)]"
            >
              {tick.label}
            </span>
          );
        })}
      </div>
    </div>
  );
}
