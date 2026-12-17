import type { DuplicateScanProgress } from '@/utils';
import { scanCounterTextOf, scanOverallPercentOf } from '@/lib/duplicate/scanProgress';
import { formatDuration } from './duplicateModel';

interface DuplicateStreamingBarProps {
  progress: DuplicateScanProgress | null;
  /** 已经渲染出来的组数 */
  groupCount: number;
  onCancel: () => void;
}

/**
 * 边扫边出组时的顶部细进度条。
 *
 * 已经出组后不再霸占整页：卡片列表可以先展开 / 先标记，
 * 但取消入口、阶段与计数必须始终可见，避免用户以为检测已经结束。
 */
export default function DuplicateStreamingBar({
  progress,
  groupCount,
  onCancel,
}: DuplicateStreamingBarProps) {
  const percent = scanOverallPercentOf(progress);
  const stageLabel =
    progress?.phase === 'comparing'
      ? '正在比对分组'
      : progress?.phase === 'exact'
        ? '正在找出完全重复'
        : '正在计算图片指纹';
  return (
    <div className="mx-4 mb-2 shrink-0 rounded-xl border border-[rgba(var(--accent-blue-rgb),0.25)] bg-[rgba(var(--accent-blue-rgb),0.06)] px-3 py-2">
      <div className="flex items-center gap-2.5">
        <span className="h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-[var(--border-subtle)] border-t-[var(--accent-blue)]" />
        <span className="min-w-0 flex-1 truncate text-caption text-[var(--text-secondary)]">
          {stageLabel} · 已出 <span className="font-numeric tabular-nums">{groupCount}</span> 组
          <span className="hidden sm:inline text-[var(--text-quaternary)]">
            {' '}
            · {scanCounterTextOf(progress)}
            {progress?.elapsedMs ? ` · 已用时 ${formatDuration(progress.elapsedMs)}` : ''}
          </span>
        </span>
        <span className="shrink-0 font-numeric text-caption font-semibold tabular-nums text-[var(--accent-blue)]">
          {percent}%
        </span>
        <button
          type="button"
          onClick={onCancel}
          className="shrink-0 rounded-lg border border-[var(--border-default)] px-2 py-1 text-caption text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)]"
        >
          取消检测
        </button>
      </div>
      <div
        role="progressbar"
        aria-label="检测进度"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="mt-1.5 h-1 overflow-hidden rounded-full bg-[var(--bg-glass-hover)]"
      >
        <div
          className="h-full rounded-full bg-[var(--accent-blue)] transition-[width] duration-180 ease-out"
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}
