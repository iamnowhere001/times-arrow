import { formatBytes } from '@/lib/format/format';

interface DuplicateQueueDoneProps {
  /** 本轮可见的组数（不含已忽略） */
  totalGroups: number;
  markedCount: number;
  markedBytes: number;
  /** 已标记为「不是重复」的组数：它们不在列表里，但也是处理过的一部分 */
  ignoredCount: number;
  onShowAll: () => void;
  onConfirmDelete: () => void;
}

/**
 * 「待处理」筛选下的终点：所有组都做过决定了。
 *
 * 重复清理是一件有终点的事，但列表只会越删越短，从不告诉用户「走完了」。
 * 这个状态把终点画出来，并把下一步（删除 / 回看全部）放在同一处。
 */
export default function DuplicateQueueDone({
  totalGroups,
  markedCount,
  markedBytes,
  ignoredCount,
  onShowAll,
  onConfirmDelete,
}: DuplicateQueueDoneProps) {
  return (
    <div className="h-full flex items-center justify-center p-8 text-center">
      <div className="max-w-sm animate-fadeInUp">
        <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-[rgba(var(--accent-green-rgb),0.12)] flex items-center justify-center">
          <svg
            className="w-8 h-8 text-[var(--accent-green)]"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M20 6 9 17l-5-5" />
          </svg>
        </div>
        <h3 className="text-base font-semibold text-[var(--text-primary)] mb-2">这轮都看过了</h3>
        <p className="text-body-lg leading-relaxed text-[var(--text-secondary)]">
          {totalGroups} 组全部处理完。
          {markedCount > 0
            ? `待删除 ${markedCount} 张，约 ${formatBytes(markedBytes)}。`
            : '没有待删除的照片。'}
        </p>
        {ignoredCount > 0 && (
          <p className="mt-1.5 text-micro leading-relaxed text-[var(--text-quaternary)]">
            另有 {ignoredCount} 组已标记为「不是重复」，可在右侧「已忽略」里恢复。
          </p>
        )}
        <div className="mt-5 flex items-center justify-center gap-2">
          <button
            onClick={onShowAll}
            className="px-4 py-2 text-body-lg font-medium text-[var(--text-secondary)] border border-[var(--border-default)] bg-[var(--bg-glass)] rounded-xl hover:text-[var(--text-primary)] hover:bg-[var(--bg-glass-hover)] transition-all duration-200 active:scale-[0.98]"
          >
            查看全部
          </button>
          {markedCount > 0 && (
            <button
              onClick={onConfirmDelete}
              className="px-4 py-2 text-body-lg font-semibold text-[var(--accent-contrast)] bg-[linear-gradient(135deg,var(--accent-pink),var(--accent-pink-deep))] rounded-xl shadow-lg shadow-[rgba(var(--accent-pink-rgb),0.25)] hover:brightness-110 transition-all duration-200 active:scale-[0.98]"
            >
              移至回收站
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
