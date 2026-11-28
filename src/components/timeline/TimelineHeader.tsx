import React, { memo } from 'react';
import { ChevronLeftIcon } from '@/components/icons';
import { Stat } from '@/components/common/Stat';
import { DENSITY_OPTIONS, type DensityKey } from './timelineModel';

/** 统计项之间的分隔点：比竖线轻，比空格清楚 */
const Dot = () => (
  <span aria-hidden className="text-[var(--text-quaternary)]">
    ·
  </span>
);

interface TimelineHeaderProps {
  onBack: () => void;
  isLeftPaneOpen: boolean;
  total: number;
  yearsCount: number;
  rangeLabel: string;
  /** 视频数量，用于在统计里提示媒体构成 */
  videos: number;
  density: DensityKey;
  onDensityChange: (key: DensityKey) => void;
  /** 跳到今天所在的月份；未提供表示库里没有今天的照片 */
  onJumpToday?: () => void;
  /** 跳到今年；未提供表示今年没有照片 */
  onJumpThisYear?: () => void;
}

const TimelineHeaderBase: React.FC<TimelineHeaderProps> = ({
  onBack,
  isLeftPaneOpen,
  total,
  yearsCount,
  rangeLabel,
  videos,
  density,
  onDensityChange,
  onJumpToday,
  onJumpThisYear,
}) => (
  <header
    className={`app-drag z-20 shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] backdrop-blur-xl ${
      isLeftPaneOpen ? 'px-4' : 'pl-[78px] pr-4'
    }`}
  >
    <div className="app-no-drag flex h-[52px] items-center gap-3">
      <button
        type="button"
        onClick={onBack}
        title="返回图库（Esc）"
        aria-label="返回图库"
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[var(--text-secondary)] transition-all duration-200 hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] active:scale-[0.98]"
      >
        <ChevronLeftIcon />
      </button>

      <div className="flex min-w-0 items-baseline gap-3">
        <h1 className="truncate text-[17px] font-semibold text-[var(--text-primary)]">时光画廊</h1>
        {total > 0 && (
          /* 一行散文式的统计，不加胶囊边框：标题区安静下来，年份与照片才立得住 */
          <div className="hidden min-w-0 items-baseline gap-2 text-[11px] text-[var(--text-tertiary)] lg:flex">
            {yearsCount > 0 && (
              <>
                <Stat value={yearsCount} unit="年" emphasis="micro" />
                <Dot />
              </>
            )}
            <Stat value={total} unit="项" emphasis="micro" />
            {videos > 0 && (
              <>
                <Dot />
                <Stat value={videos} unit="视频" emphasis="micro" />
              </>
            )}
            {rangeLabel && (
              <>
                <Dot />
                <span className="truncate font-numeric tabular-nums">{rangeLabel}</span>
              </>
            )}
          </div>
        )}
      </div>

      {/* 右侧：回顾入口 + 密度切换。
          「这一天 / 这一年」只在库里确实有对应内容时出现，不新增侧栏一级入口（Q9）。 */}
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {(onJumpToday || onJumpThisYear) && (
          <div className="hidden items-center gap-1 sm:flex">
            {onJumpThisYear && (
              <button
                type="button"
                onClick={onJumpThisYear}
                title="跳到今年的照片"
                className="h-7 rounded-md border border-[var(--border-subtle)] px-2 text-[11px] font-medium text-[var(--text-tertiary)] transition-colors duration-150 hover:border-[var(--border-default)] hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-secondary)]"
              >
                这一年
              </button>
            )}
            {onJumpToday && (
              <button
                type="button"
                onClick={onJumpToday}
                title="跳到今天所在的月份"
                className="h-7 rounded-md border border-[var(--border-subtle)] px-2 text-[11px] font-medium text-[var(--text-tertiary)] transition-colors duration-150 hover:border-[var(--border-default)] hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-secondary)]"
              >
                这一天
              </button>
            )}
          </div>
        )}

        {/* 密度切换：与图库网格缩放同一心智 */}
        <div
          role="radiogroup"
          aria-label="卡片大小"
          className="flex shrink-0 items-center gap-0.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-0.5"
        >
          {DENSITY_OPTIONS.map((opt) => {
            const active = density === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                role="radio"
                aria-checked={active}
                title={`${opt.label}显示 · ${opt.hint}`}
                onClick={() => onDensityChange(opt.key)}
                className={`h-7 rounded-md px-2.5 text-[11px] font-medium transition-colors duration-150 ${
                  active
                    ? 'bg-[var(--bg-glass-active)] text-[var(--text-primary)]'
                    : 'text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  </header>
);

const TimelineHeader = memo(TimelineHeaderBase);

export default TimelineHeader;
