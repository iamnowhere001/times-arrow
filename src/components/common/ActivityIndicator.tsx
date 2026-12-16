import React, { useEffect, useId, useState } from 'react';
import { useActivities } from '@/hooks/useActivities';
import { cancelActivity } from '@/lib/state/activity';

/** 进度环：未知进度（null）时由外层旋转动画表示 */
const ProgressRing: React.FC<{ percent: number }> = ({ percent }) => {
  const radius = 6;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - Math.max(0, Math.min(100, percent)) / 100);
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" className="-rotate-90">
      <circle
        cx="8"
        cy="8"
        r={radius}
        fill="none"
        strokeWidth="2"
        className="text-[var(--border-subtle)]"
        stroke="currentColor"
      />
      <circle
        cx="8"
        cy="8"
        r={radius}
        fill="none"
        strokeWidth="2"
        strokeLinecap="round"
        stroke="currentColor"
        strokeDasharray={circumference}
        strokeDashoffset={offset}
        className="text-[var(--accent-blue)] transition-[stroke-dashoffset] duration-200"
      />
    </svg>
  );
};

/**
 * 顶栏统一活动指示器（F45）：复用导入 / 去重 / 人物识别 / 导出的现有进度状态，
 * 只回答一件事——「还有长任务在跑吗，进度到哪了，怎么取消」。
 *
 * 不新增调度器、不保留历史、不写盘；没有任务时完全不渲染，不占顶栏位置。
 * 点击展开当前全部任务与各自的取消按钮；Esc / 点击外部收起。
 */
const ActivityIndicator: React.FC = () => {
  const activities = useActivities();
  const [open, setOpen] = useState(false);
  const popoverId = useId();

  useEffect(() => {
    if (activities.length === 0) setOpen(false);
  }, [activities.length]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open]);

  if (activities.length === 0) return null;
  const primary = activities[0];
  const percent = primary.progress === null ? null : Math.round(primary.progress * 100);
  const ariaLabel =
    `进行中的任务 ${activities.length} 个：` +
    activities
      .map((item) =>
        item.progress === null ? item.label : `${item.label} ${Math.round(item.progress * 100)}%`
      )
      .join('，');

  return (
    <div className="relative flex shrink-0 items-center">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-haspopup="true"
        aria-controls={popoverId}
        aria-label={ariaLabel}
        title="查看进行中的任务"
        className="flex h-8 items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-input)] pl-1.5 pr-2.5 text-micro text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgba(var(--accent-blue-rgb),0.45)]"
      >
        <span className="flex h-4 w-4 items-center justify-center">
          {percent === null ? (
            <span
              aria-hidden="true"
              className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-[var(--border-subtle)] border-t-[var(--accent-blue)]"
            />
          ) : (
            <ProgressRing percent={percent} />
          )}
        </span>
        <span className="max-w-[150px] truncate">
          {primary.label}
          {percent !== null ? ` ${percent}%` : ''}
        </span>
        {activities.length > 1 && (
          <span className="rounded-full bg-[var(--bg-elevated)] px-1.5 font-numeric text-[var(--text-tertiary)]">
            +{activities.length - 1}
          </span>
        )}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} aria-hidden="true" />
          <div
            id={popoverId}
            role="region"
            aria-label="进行中的任务"
            className="glass-surface glass-surface--strong absolute right-0 top-10 z-50 w-72 rounded-xl p-2 shadow-2xl"
          >
            <ul className="space-y-1.5">
              {activities.map((item) => {
                const itemPercent = item.progress === null ? null : Math.round(item.progress * 100);
                return (
                  <li
                    key={item.id}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-caption font-medium text-[var(--text-primary)]">
                          {item.label}
                          {itemPercent !== null ? ` · ${itemPercent}%` : '…'}
                        </p>
                        {item.detail && (
                          <p className="mt-0.5 truncate text-micro text-[var(--text-tertiary)]">
                            {item.detail}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => cancelActivity(item.id)}
                        aria-label={`取消${item.label}`}
                        className="shrink-0 rounded-md border border-[var(--border-subtle)] px-2 py-0.5 text-micro text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgba(var(--accent-blue-rgb),0.45)]"
                      >
                        取消
                      </button>
                    </div>
                    <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-[var(--bg-input)]">
                      <div
                        className={`h-full rounded-full bg-[var(--accent-blue)] transition-[width] duration-200 ${
                          itemPercent === null ? 'w-1/3 animate-pulse' : ''
                        }`}
                        style={
                          itemPercent === null
                            ? undefined
                            : { width: `${Math.max(2, itemPercent)}%` }
                        }
                      />
                    </div>
                    <span className="sr-only" role="status" aria-live="polite">
                      {itemPercent === null
                        ? `${item.label}进行中`
                        : `${item.label} ${itemPercent}%`}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        </>
      )}
    </div>
  );
};

export default ActivityIndicator;
