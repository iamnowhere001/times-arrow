import React, { memo, useMemo } from 'react';
import { Photo } from '@/types';
import MonthBlock from './MonthBlock';
import {
  MONTH_LABELS,
  YEAR_DOT,
  YEAR_DOT_LEFT,
  countPhotoDays,
  type TimelineLayout,
  type YearGroup,
} from './timelineModel';

interface YearSectionProps {
  group: YearGroup;
  height: number;
  rowHeight: number;
  width: number;
  layout: TimelineLayout;
  activeMonthKey: string | null;
  todayKey?: number;
  onQuickLook: (photo: Photo) => void;
  onJumpMonth: (key: string) => void;
  registerMonth: (key: string, el: HTMLElement | null) => void;
}

/**
 * 年份区块：大年份标题 + 该年 12 个月的密度指纹。
 *
 * 指纹不是装饰：它回答「这一年哪几个月有东西」，点击直接落到那个月。
 * 原先这个功能在左栏年份轨里，但只有当前年份展开；现在它跟着年份走，
 * 滚到哪一年就看见哪一年的形状，不需要回头找导航。
 */
const YearSectionBase: React.FC<YearSectionProps> = ({
  group,
  height,
  rowHeight,
  width,
  layout,
  activeMonthKey,
  todayKey,
  onQuickLook,
  onJumpMonth,
  registerMonth,
}) => {
  // 月份按倒序排列，这里取两端并统一成「早 → 晚」读法
  const latest = group.months[0];
  const earliest = group.months[group.months.length - 1];
  const monthSpan = !latest
    ? ''
    : earliest.month === latest.month
      ? MONTH_LABELS[earliest.month]
      : `${MONTH_LABELS[earliest.month]} – ${MONTH_LABELS[latest.month]}`;

  const monthCounts = useMemo(() => {
    const counts = new Array(12).fill(0);
    for (const month of group.months) counts[month.month] = month.photos.length;
    return counts;
  }, [group.months]);
  const maxMonthCount = useMemo(() => Math.max(1, ...monthCounts), [monthCounts]);
  const dayCount = useMemo(
    () => countPhotoDays(group.months.flatMap((month) => month.photos)),
    [group.months]
  );

  return (
    <section className="mb-6" aria-label={`${group.year} 年`}>
      {/* 年份大标题：New York 衬线。等宽数字是仪表刻度，衬线才像画册的年份——
          这一处是整个界面唯一「不工程化」的时刻，时间因此有了重量 */}
      <div className="mb-4 flex items-end gap-4 md:gap-6">
        <span className="relative inline-block font-display lining-nums tabular-nums text-[44px] font-medium leading-[0.9] tracking-[-0.01em] text-[var(--text-primary)] sm:text-[56px] md:text-[68px]">
          <span
            aria-hidden
            className="absolute rounded-full bg-[var(--bg-primary)] ring-2 ring-[rgba(var(--accent-blue-rgb),0.7)]"
            style={{
              left: YEAR_DOT_LEFT,
              top: '50%',
              width: YEAR_DOT,
              height: YEAR_DOT,
              transform: 'translateY(-50%)',
            }}
          />
          {group.year}
        </span>

        {/* 12 个月密度指纹：柱高平方根压缩，空月份留一个底点 */}
        <div
          className="hidden h-[22px] shrink-0 items-end gap-[3px] pb-[2px] sm:flex"
          role="group"
          aria-label={`${group.year} 年月度密度`}
        >
          {monthCounts.map((count, month) => {
            const key = `${group.year}-${month}`;
            const isCurrent = activeMonthKey === key;
            const ratio = count / maxMonthCount;
            return (
              <button
                key={month}
                type="button"
                disabled={count === 0}
                onClick={() => onJumpMonth(key)}
                title={`${MONTH_LABELS[month]} · ${count > 0 ? `${count} 项` : '暂无内容'}`}
                aria-label={`跳到 ${group.year} 年 ${MONTH_LABELS[month]}${count > 0 ? `，共 ${count} 项` : '，暂无内容'}`}
                className={`relative w-[4px] origin-bottom rounded-t-[1px] transition-[height,background-color,transform] duration-180 before:absolute before:inset-y-0 before:-inset-x-0.5 before:content-[''] ${
                  isCurrent
                    ? 'bg-[var(--accent-blue)]'
                    : count > 0
                      ? 'bg-[var(--text-quaternary)] opacity-60 hover:scale-y-110 hover:bg-[var(--text-tertiary)] hover:opacity-100'
                      : 'cursor-default bg-[var(--border-subtle)]'
                }`}
                style={{ height: count === 0 ? 2 : 3 + Math.round(17 * Math.sqrt(ratio)) }}
              />
            );
          })}
        </div>

        <div className="flex min-w-0 flex-col gap-1 pb-1.5">
          <span className="truncate text-body font-medium text-[var(--text-secondary)]">
            {monthSpan}
          </span>
          <span className="font-numeric text-body tabular-nums text-[var(--text-quaternary)]">
            {group.total} 项{dayCount > 0 ? ` · ${dayCount} 天` : ''}
            {group.videos > 0 ? ` · 视频 ${group.videos}` : ''}
          </span>
        </div>
        <span
          aria-hidden
          className="mb-3 hidden h-px flex-1 bg-gradient-to-r from-[var(--border-default)] to-transparent sm:block"
        />
      </div>

      <div>
        {group.months.map((month) => (
          <MonthBlock
            key={month.key}
            month={month}
            height={height}
            rowHeight={rowHeight}
            width={width}
            layout={layout}
            isActive={activeMonthKey === month.key}
            todayKey={todayKey}
            onQuickLook={onQuickLook}
            registerMonth={registerMonth}
          />
        ))}
      </div>
    </section>
  );
};

const YearSection = memo(YearSectionBase);

export default YearSection;
