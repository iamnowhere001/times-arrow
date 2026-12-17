import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Photo } from '@/types';
import { DotGrid } from '@/components/common/DotField';
import { CARD_PADDING } from '@/lib/grid/justifiedLayout';
import FilmStrip from './FilmStrip';
import TimelineMosaic from './TimelineMosaic';
import {
  DAY_HEADING_GAP,
  DAY_HEADING_HEIGHT,
  DAY_SECTION_GAP,
  MONTH_DOT,
  MONTH_DOT_LEFT,
  MONTH_LABELS,
  MOSAIC_GAP,
  buildDayMosaicLayout,
  isMosaicRowCentered,
  monthRangeLabel,
  type MonthGroup,
  type TimelineLayout,
} from './timelineModel';

interface MonthBlockProps {
  month: MonthGroup;
  /** 胶片视图的卡片高度 */
  height: number;
  /** 长卷视图的目标行高 */
  rowHeight: number;
  /** 长卷视图的可用宽度；0 表示尚未测量 */
  width: number;
  layout: TimelineLayout;
  isActive: boolean;
  /** 今天的本地日历日 key，传给日章节高亮「今天」 */
  todayKey?: number;
  onQuickLook: (photo: Photo) => void;
  registerMonth: (key: string, el: HTMLElement | null) => void;
}

/**
 * 月份区块：滚动临近视口时才真正挂载照片（IntersectionObserver 预载），
 * 未挂载时保留等高骨架，保证滚动条长度恒等于真实布局，恢复滚动位置也不会漂移。
 *
 * 骨架高度必须与真实内容严格一致：
 * - 胶片视图是一行，高度就是密度档位；
 * - 长卷视图的高度由 justified 布局算出来（宽度 × 比例），所以这里也预跑一次
 *   `buildGridLayout`。只是算几何，不创建 DOM，也不请求缩略图。
 */
const MonthBlockBase: React.FC<MonthBlockProps> = ({
  month,
  height,
  rowHeight,
  width,
  layout,
  isActive,
  todayKey,
  onQuickLook,
  registerMonth,
}) => {
  const blockRef = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(false);

  // 双向惰性挂载：进入 900px 预载区挂载，离开后卸载。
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

  // 只有长卷需要预跑日章节几何；胶片视图下方这块布局用不到，别为大月份白算一遍。
  // 骨架高度必须与 TimelineMosaic 的日章节布局同源（buildDayMosaicLayout），
  // 否则未挂载月份与真实内容不等高，滚动条长度和恢复位置都会漂。
  const dayLayout = useMemo(
    () =>
      layout === 'mosaic' && width > 0
        ? buildDayMosaicLayout(month.photos, width, rowHeight, MOSAIC_GAP)
        : null,
    [layout, month.photos, width, rowHeight]
  );
  const placeholderHeight = dayLayout ? dayLayout.totalHeight : height;
  const range = monthRangeLabel(month.photos);
  const skeletonDays = dayLayout ? dayLayout.days.slice(0, 2) : [];

  return (
    <div
      ref={setRef}
      data-month-key={month.key}
      className="relative pb-5 last:pb-2"
      aria-current={isActive ? 'true' : undefined}
    >
      {/* 月份节点：吸附在顶部的「里程碑」胶囊，节点圆点始终落在时间脊上。
          年份也写进胶囊 —— 滚到年中时，大年份标题早已离开视口，不能只剩一个「七月」。

          不透明整幅底 + 高于日标题的层级是必须的：上一章被推出视口的日标题会
          从下方滑过这条 40px 的吸附带，若没有底色或层级相同，它会盖住月份胶囊。 */}
      <div className="sticky top-0 z-30 mb-2 flex items-center bg-[var(--bg-primary)] py-1.5">
        <span
          aria-hidden
          className={`absolute rounded-full transition-all duration-240 ${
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
          <span className="font-numeric text-caption tabular-nums text-[var(--text-quaternary)]">
            {month.year}
          </span>
          <span className="text-body font-semibold text-[var(--text-primary)]">
            {MONTH_LABELS[month.month]}
          </span>
          <span className="h-3 w-px bg-[var(--border-default)]" aria-hidden />
          <span className="font-numeric text-caption tabular-nums text-[var(--text-quaternary)]">
            {range}
          </span>
          <span className="rounded-full bg-[var(--bg-glass)] px-1.5 py-0.5 font-numeric text-caption tabular-nums text-[var(--text-tertiary)]">
            {month.photos.length}
          </span>
          {month.videos > 0 && (
            <span className="font-numeric text-caption tabular-nums text-[var(--text-quaternary)]">
              视频 {month.videos}
            </span>
          )}
        </span>
      </div>

      {mounted ? (
        layout === 'mosaic' ? (
          <TimelineMosaic
            photos={month.photos}
            width={width}
            rowHeight={rowHeight}
            label={`${month.year}年${MONTH_LABELS[month.month]}`}
            todayKey={todayKey}
            onQuickLook={onQuickLook}
          />
        ) : (
          <FilmStrip
            photos={month.photos}
            height={height}
            label={`${month.year}年${MONTH_LABELS[month.month]}`}
            storageKey={month.key}
            onQuickLook={onQuickLook}
          />
        )
      ) : (
        /* 未挂载时用一排「照片形状」的骨架占位：高度与真实内容一致（滚动条长度不漂移），
           同时一眼就能看出是「内容待加载」，而不是一块空白的板子。 */
        <div
          aria-hidden
          className="relative overflow-hidden"
          style={{ height: Math.max(placeholderHeight, 1) }}
        >
          {/* 点阵底噪：加载态也属于产品语言，不用一块纯色板子等待 */}
          <DotGrid
            cols={48}
            rows={6}
            className="pointer-events-none absolute inset-0 h-full w-full text-[var(--text-quaternary)] opacity-[0.07]"
          />
          {layout === 'mosaic' ? (
            <div className="flex flex-col" style={{ gap: DAY_SECTION_GAP }}>
              {skeletonDays.map((day) => (
                <div key={day.dayKey}>
                  <div
                    className="flex items-center gap-2"
                    style={{ height: DAY_HEADING_HEIGHT + DAY_HEADING_GAP }}
                  >
                    <div className="skeleton h-3 w-16 rounded-[3px]" />
                    <div className="skeleton h-2.5 w-8 rounded-[3px]" />
                    <div className="h-px flex-1 bg-gradient-to-r from-[var(--border-subtle)] to-transparent" />
                  </div>
                  <div className="flex flex-col" style={{ gap: MOSAIC_GAP }}>
                    {day.layout.rows.slice(0, 6).map((row, rowIndex) => (
                      <div
                        key={rowIndex}
                        className="flex"
                        style={{
                          height: row.height + CARD_PADDING * 2,
                          paddingTop: CARD_PADDING,
                          paddingBottom: CARD_PADDING,
                          gap: MOSAIC_GAP,
                          justifyContent: isMosaicRowCentered(row, width) ? 'center' : undefined,
                        }}
                      >
                        {row.cells.map((cell) => (
                          <div
                            key={cell.photo.id}
                            className="skeleton rounded-[6px] border border-[var(--border-subtle)]"
                            style={{
                              width: cell.width,
                              height: row.height,
                            }}
                          />
                        ))}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="flex gap-3 overflow-hidden" style={{ height }}>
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
      )}
    </div>
  );
};

/** 滚动时会频繁重渲染外层：只有「当前月份」变化的那一两个月需要真正重渲染 */
const MonthBlock = memo(MonthBlockBase);

export default MonthBlock;
