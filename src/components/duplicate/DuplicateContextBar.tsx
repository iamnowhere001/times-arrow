import { formatBytes } from '@/utils';
import { Stat, StatPill } from '@/components/common/Stat';

interface DuplicateContextBarProps {
  /** 有选中 = 待删除清单与操作；无选中 = 概览 */
  inSelectionMode: boolean;
  markedCount: number;
  markedSize: number;
  isProcessing: boolean;
  /** 是否跑过一轮检测：区分「尚未检测」与「没有相似项」 */
  progressStarted: boolean;
  groupCount: number;
  totalDuplicateCount: number;
  copyCount: number;
  copyBytes: number;
  allExpanded: boolean;
  onClearSelection: () => void;
  onConfirmDelete: () => void;
  onExpandAll: () => void;
  onKeepAllOriginals: () => void;
}

/** 情境条：无选中时给概览与批量操作，有选中时切换成待删除清单 */
export default function DuplicateContextBar({
  inSelectionMode,
  markedCount,
  markedSize,
  isProcessing,
  progressStarted,
  groupCount,
  totalDuplicateCount,
  copyCount,
  copyBytes,
  allExpanded,
  onClearSelection,
  onConfirmDelete,
  onExpandAll,
  onKeepAllOriginals,
}: DuplicateContextBarProps) {
  return (
    <div
      className={`my-3 mx-4 shrink-0 rounded-xl border backdrop-blur-xl px-3.5 py-2 flex items-center gap-2.5 min-h-[46px] transition-all duration-300 ${
        inSelectionMode
          ? 'bg-[rgba(var(--accent-pink-rgb),0.08)] border-[rgba(var(--accent-pink-rgb),0.25)] shadow-lg shadow-[rgba(var(--accent-pink-rgb),0.1)]'
          : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)]'
      }`}
    >
      {inSelectionMode ? (
        <>
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="relative flex w-2.5 h-2.5 shrink-0">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[var(--accent-pink)] opacity-50" />
              <span className="relative inline-flex rounded-full w-2.5 h-2.5 bg-[var(--accent-pink)]" />
            </span>
            <span className="text-sm font-semibold text-[var(--text-primary)] whitespace-nowrap">
              待删除
            </span>
            <Stat value={markedCount} unit="张" emphasis="inline" />
            <Stat value={formatBytes(markedSize)} label="约" emphasis="micro" />
            <button
              onClick={onClearSelection}
              className="ml-1 text-xs font-medium text-[var(--text-tertiary)] hover:text-[var(--text-primary)] px-2 py-1 rounded-lg hover:bg-[var(--bg-glass-hover)] transition-all duration-200"
            >
              ✕ 清空
            </button>
          </div>

          <div className="flex-1" />

          <button
            onClick={onConfirmDelete}
            className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-contrast)] bg-[linear-gradient(135deg,var(--accent-pink),var(--accent-pink-deep))] hover:brightness-110 rounded-lg shadow-lg shadow-[rgba(var(--accent-pink-rgb),0.25)] transition-all duration-200 active:scale-[0.98]"
          >
            <svg
              className="w-3.5 h-3.5"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              strokeWidth="2"
            >
              <polyline points="3 6 5 6 21 6" />
              <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
            </svg>
            移至回收站
          </button>
        </>
      ) : (
        <>
          <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
            {isProcessing ? (
              <span className="text-sm font-semibold text-[var(--text-primary)] whitespace-nowrap">
                正在检测…
              </span>
            ) : groupCount === 0 ? (
              <span className="text-sm font-semibold text-[var(--text-primary)] whitespace-nowrap">
                {progressStarted ? '没有相似项' : '尚未检测'}
              </span>
            ) : (
              <>
                <Stat value={groupCount} unit="组相似" emphasis="inline" />
                <StatPill value={totalDuplicateCount} unit="张" title="涉及的重复照片总数" />
                <StatPill
                  value={copyCount}
                  unit={`张 · 可释放 ${formatBytes(copyBytes)}`}
                  tone="accent"
                  title="清掉每组拷贝后可释放的空间"
                />
              </>
            )}
          </div>

          <div className="flex-1" />

          <div className="flex items-center gap-1 shrink-0">
            <button
              onClick={onExpandAll}
              disabled={groupCount === 0}
              className="text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors px-3 py-1.5 rounded-lg hover:bg-[var(--bg-glass-hover)] disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {allExpanded ? '收起全部' : '展开全部'}
            </button>
            {/* 这页最高频的动作：把每组拷贝都标记出来。给它全页唯一的实心按钮 */}
            <button
              onClick={onKeepAllOriginals}
              disabled={groupCount === 0}
              className="flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg text-[var(--accent-contrast)] bg-[var(--accent-green)] hover:brightness-110 shadow-lg shadow-[rgba(var(--accent-green-rgb),0.25)] transition-all duration-200 active:scale-[0.98] disabled:opacity-40 disabled:cursor-not-allowed"
              title="每组保留时间最早的原图，其余相似拷贝标记为待删除"
            >
              <svg
                className="w-3.5 h-3.5"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <polyline points="20 6 9 17 4 12"></polyline>
              </svg>
              只留每组原图
            </button>
            {groupCount > 0 && (
              <div className="hidden xl:flex items-center gap-3 text-xs text-[var(--text-tertiary)] ml-2 pl-3 border-l border-[var(--border-subtle)]">
                <span className="flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[var(--accent-green)]" />
                  原图（最早）
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[var(--accent-pink)]" />
                  待移至回收站
                </span>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
