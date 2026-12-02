import React, { memo, useCallback } from 'react';
import { Photo } from '@/types';
import MonthBlock from './MonthBlock';
import { MONTH_LABELS, YEAR_DOT, YEAR_DOT_LEFT, type YearGroup } from './timelineModel';

interface YearSectionProps {
  group: YearGroup;
  height: number;
  activeMonthKey: string | null;
  onQuickLook: (photo: Photo) => void;
  registerYear: (year: number, el: HTMLElement | null) => void;
  registerMonth: (key: string, el: HTMLElement | null) => void;
}

const YearSectionBase: React.FC<YearSectionProps> = ({
  group,
  height,
  activeMonthKey,
  onQuickLook,
  registerYear,
  registerMonth,
}) => {
  const setRef = useCallback(
    (el: HTMLElement | null) => registerYear(group.year, el),
    [registerYear, group.year]
  );

  // 月份按倒序排列，这里取两端并统一成「早 → 晚」读法
  const latest = group.months[0];
  const earliest = group.months[group.months.length - 1];
  const monthSpan = !latest
    ? ''
    : earliest.month === latest.month
      ? MONTH_LABELS[earliest.month]
      : `${MONTH_LABELS[earliest.month]} – ${MONTH_LABELS[latest.month]}`;

  return (
    <section ref={setRef} className="mb-12" aria-label={`${group.year} 年`}>
      {/* 年份大标题：New York 衬线。等宽数字是仪表刻度，衬线才像画册的年份——
          这一处是整个界面唯一「不工程化」的时刻，时间因此有了重量 */}
      <div className="mb-7 mt-2 flex items-end gap-4 md:gap-6">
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
        <div className="flex min-w-0 flex-col gap-1 pb-1.5">
          <span className="truncate text-caption font-medium text-[var(--text-secondary)]">
            {monthSpan}
          </span>
          <span className="font-numeric text-xs tabular-nums text-[var(--text-quaternary)]">
            {group.total} 项{group.videos > 0 ? ` · 视频 ${group.videos}` : ''}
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
            isActive={activeMonthKey === month.key}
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
