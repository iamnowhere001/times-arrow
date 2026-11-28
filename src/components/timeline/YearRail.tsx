import React, { memo, useEffect, useRef } from 'react';
import type { YearGroup } from './timelineModel';

interface YearRailProps {
  years: YearGroup[];
  activeYear: number | null;
  activeMonth: number | null;
  maxYearTotal: number;
  monthCountsByYear: Map<number, number[]>;
  onJumpYear: (year: number) => void;
  onJumpMonth: (key: string) => void;
}

/**
 * 年份导航轨：体量条长度编码该年照片数量；当前年份额外展开「月份密度网格」，
 * 可一眼看出这一年哪些月份有内容，并直接跳到具体月份。
 */
const YearRailBase: React.FC<YearRailProps> = ({
  years,
  activeYear,
  activeMonth,
  maxYearTotal,
  monthCountsByYear,
  onJumpYear,
  onJumpMonth,
}) => {
  const itemsRef = useRef(new Map<number, HTMLElement>());

  // 当前年份必须留在视野里：15 年足以把导航轨撑出屏幕，否则读到 2007 年时，
  // 高亮的年份早已滚出可视区，也就失去了「我在时间轴的哪里」这唯一的线索。
  useEffect(() => {
    if (activeYear == null) return;
    itemsRef.current.get(activeYear)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeYear]);

  return (
    <nav
      aria-label="年份导航"
      className="custom-scrollbar h-full w-[60px] shrink-0 overflow-y-auto border-r border-[var(--border-subtle)] bg-[var(--bg-secondary)] md:w-[104px]"
    >
      <div className="flex flex-col gap-1 px-2 py-6">
        {years.map(({ year, total }) => {
          const active = activeYear === year;
          const barPct = maxYearTotal > 0 ? Math.max(0.08, total / maxYearTotal) : 0;
          const counts = monthCountsByYear.get(year) ?? [];
          return (
            <div
              key={year}
              ref={(el) => {
                if (el) itemsRef.current.set(year, el);
                else itemsRef.current.delete(year);
              }}
              className="flex flex-col"
            >
              <button
                type="button"
                onClick={() => onJumpYear(year)}
                aria-current={active ? 'true' : undefined}
                title={`${year} 年 · ${total} 项`}
                aria-label={`跳转到 ${year} 年，共 ${total} 项`}
                className={`group flex flex-col gap-1.5 rounded-xl px-2 py-1.5 transition-colors duration-200 ${
                  active ? 'bg-[var(--bg-glass)]' : 'hover:bg-[var(--bg-glass-hover)]'
                }`}
              >
                <span className="flex items-baseline justify-between gap-1">
                  <span
                    className={`font-numeric text-[13px] font-semibold tabular-nums transition-colors ${
                      active
                        ? 'text-[var(--accent-blue)]'
                        : 'text-[var(--text-tertiary)] group-hover:text-[var(--text-secondary)]'
                    }`}
                  >
                    {year}
                  </span>
                  <span className="hidden font-numeric text-xs tabular-nums text-[var(--text-quaternary)] md:inline">
                    {total}
                  </span>
                </span>
                {/* 体量条：这一年的记忆密度。没有凹槽，只有长度不等的短线——
                    像胶片边缘的刻度，也像一段被压缩的声波 */}
                <span aria-hidden className="flex h-[3px] w-full items-center">
                  <span
                    className={`block h-[2px] rounded-full transition-all duration-300 ${
                      active ? 'bg-[var(--accent-blue)]' : 'bg-[var(--text-quaternary)]'
                    }`}
                    style={{ width: `${barPct * 100}%` }}
                  />
                </span>
              </button>

              {/* 月份密度网格：只在当前年份展开，12 格对应 12 个月 */}
              {active && (
                <div className="hidden grid-cols-6 gap-1 px-2 pb-1 pt-1.5 md:grid">
                  {Array.from({ length: 12 }, (_, m) => {
                    const count = counts[m] ?? 0;
                    const hasContent = count > 0;
                    const isCurrent = activeMonth === m;
                    return (
                      <button
                        key={m}
                        type="button"
                        disabled={!hasContent}
                        onClick={() => onJumpMonth(`${year}-${m}`)}
                        title={
                          hasContent ? `跳转到 ${m + 1} 月 · ${count} 项` : `${m + 1} 月暂无内容`
                        }
                        aria-label={`跳转到 ${year} 年 ${m + 1} 月${hasContent ? `，共 ${count} 项` : '，暂无内容'}`}
                        className={`h-6 rounded-[3px] transition-all duration-200 ${
                          isCurrent
                            ? 'bg-[var(--accent-blue)] shadow-[0_0_6px_rgba(var(--accent-blue-rgb),0.55)]'
                            : hasContent
                              ? 'bg-[var(--border-hover)] hover:bg-[var(--text-quaternary)]'
                              : 'cursor-default bg-transparent ring-1 ring-inset ring-[var(--border-subtle)]'
                        }`}
                      />
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </nav>
  );
};

const YearRail = memo(YearRailBase);

export default YearRail;
