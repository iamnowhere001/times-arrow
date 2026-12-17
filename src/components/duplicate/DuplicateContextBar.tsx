import { formatBytes } from '@/utils';
import { Stat, StatPill } from '@/components/common/Stat';
import { WarningIcon } from './duplicateIcons';

interface DuplicateContextBarProps {
  /** 有选中 = 待删除清单与操作；无选中 = 概览 */
  inSelectionMode: boolean;
  markedCount: number;
  markedSize: number;
  /** 整组每一张都被标记的组数：删除后这组一张不剩 */
  fullyMarkedGroups: number;
  isProcessing: boolean;
  /** 是否跑过一轮检测：区分「尚未检测」与「没有相似项」 */
  progressStarted: boolean;
  groupCount: number;
  totalDuplicateCount: number;
  copyCount: number;
  copyBytes: number;
  /** 已做决定的组数（选过保留项或标记了待删） */
  decidedCount: number;
  /** 还没做决定的组数 */
  pendingCount: number;
  /** 只看待处理：把「一堆组」收成一条能走完的队列 */
  pendingOnly: boolean;
  onTogglePendingOnly: () => void;
  allExpanded: boolean;
  /** 本地决策撤销栈非空：撤销上一次标记 / 保留动作 */
  canUndo: boolean;
  onUndo: () => void;
  onClearSelection: () => void;
  onCopyMarked: () => void;
  onExportMarked: () => void;
  onConfirmDelete: () => void;
  onExpandAll: () => void;
  onKeepAllOriginals: () => void;
  /** 当前保留规则的短标签（概览图例用） */
  keepRuleLabel: string;
}

/** 只看待处理的筛选开关：概览与待删清单里都要在，否则筛选一开就「看不见自己开了筛选」 */
const PendingFilterChip = ({
  pendingCount,
  pendingOnly,
  onToggle,
}: {
  pendingCount: number;
  pendingOnly: boolean;
  onToggle: () => void;
}) => (
  <button
    onClick={onToggle}
    aria-pressed={pendingOnly}
    className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-caption font-medium transition-colors whitespace-nowrap ${
      pendingOnly
        ? 'border-[rgba(var(--accent-blue-rgb),0.35)] bg-[rgba(var(--accent-blue-rgb),0.12)] text-[var(--accent-blue)]'
        : 'border-[var(--border-subtle)] bg-[var(--bg-glass)] text-[var(--text-tertiary)] hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-secondary)]'
    }`}
    title="只看还没有做决定的组；处理完的组会从列表里收起来"
  >
    <span
      className={`w-1.5 h-1.5 rounded-full ${
        pendingOnly ? 'bg-[var(--accent-blue)]' : 'bg-[var(--text-quaternary)]'
      }`}
    />
    待处理 <span className="tabular-nums">{pendingCount}</span>
  </button>
);

/** 情境条：无选中时给概览与批量操作，有选中时切换成待删除清单 */
export default function DuplicateContextBar({
  inSelectionMode,
  markedCount,
  markedSize,
  fullyMarkedGroups,
  isProcessing,
  progressStarted,
  groupCount,
  totalDuplicateCount,
  copyCount,
  copyBytes,
  decidedCount,
  pendingCount,
  pendingOnly,
  onTogglePendingOnly,
  allExpanded,
  canUndo,
  onUndo,
  onClearSelection,
  onCopyMarked,
  onExportMarked,
  onConfirmDelete,
  onExpandAll,
  onKeepAllOriginals,
  keepRuleLabel,
}: DuplicateContextBarProps) {
  return (
    <div
      className={`my-3 mx-4 shrink-0 rounded-xl border px-3.5 py-2 flex items-center gap-2.5 min-h-[46px] transition-all duration-240 ${
        inSelectionMode
          ? 'bg-[rgba(var(--accent-pink-rgb),0.08)] border-[rgba(var(--accent-pink-rgb),0.25)] shadow-lg'
          : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)]'
      }`}
    >
      {inSelectionMode ? (
        <>
          <div className="flex items-center gap-2.5 min-w-0 flex-wrap gap-y-1">
            <span className="relative flex w-2.5 h-2.5 shrink-0">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[var(--accent-pink)] opacity-50" />
              <span className="relative inline-flex rounded-full w-2.5 h-2.5 bg-[var(--accent-pink)]" />
            </span>
            <span className="text-body-lg font-semibold text-[var(--text-primary)] whitespace-nowrap">
              待删除
            </span>
            <Stat value={markedCount} unit="张" emphasis="inline" />
            <Stat value={formatBytes(markedSize)} label="约" emphasis="micro" />
            {/* 最危险的形态：整组一张不剩。它比「删了多少张」更值得先看见 */}
            {fullyMarkedGroups > 0 && (
              <span
                className="flex items-center gap-1 text-caption font-medium text-[var(--accent-orange)] whitespace-nowrap"
                title="这些组的每一张都在待删列表中，删除后不会剩下任何一张。点组头的「整组保留」可撤回。"
              >
                <WarningIcon size={12} />
                {fullyMarkedGroups} 组将一张不剩
              </span>
            )}
            {(decidedCount > 0 || pendingOnly) && (
              <PendingFilterChip
                pendingCount={pendingCount}
                pendingOnly={pendingOnly}
                onToggle={onTogglePendingOnly}
              />
            )}
            {canUndo && (
              <button
                onClick={onUndo}
                title="撤销上一步标记或保留操作（已移至废纸篓的照片请用删除提示里的撤销）"
                className="ml-1 text-caption font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] px-2 py-1 rounded-lg hover:bg-[var(--bg-glass-hover)] transition-colors whitespace-nowrap"
              >
                ↶ 撤销上一步
              </button>
            )}
            <button
              onClick={onCopyMarked}
              title="把待删照片的完整路径复制到剪贴板（没有路径时用文件名）"
              className="text-caption font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] px-2 py-1 rounded-lg hover:bg-[var(--bg-glass-hover)] transition-all duration-180 whitespace-nowrap"
            >
              复制清单
            </button>
            <button
              onClick={onExportMarked}
              title="把待删清单导出为 CSV（文件名 / 路径 / 大小）"
              className="text-caption font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] px-2 py-1 rounded-lg hover:bg-[var(--bg-glass-hover)] transition-all duration-180 whitespace-nowrap"
            >
              导出清单
            </button>
            <button
              onClick={onClearSelection}
              className="text-caption font-medium text-[var(--text-tertiary)] hover:text-[var(--text-primary)] px-2 py-1 rounded-lg hover:bg-[var(--bg-glass-hover)] transition-all duration-180 whitespace-nowrap"
            >
              ✕ 清空
            </button>
          </div>

          <div className="flex-1" />

          <button
            onClick={onConfirmDelete}
            disabled={isProcessing}
            title={isProcessing ? '检测完成后才能删除' : undefined}
            className="flex items-center gap-1.5 px-3.5 py-1.5 text-caption font-semibold text-[var(--accent-contrast)] bg-[var(--accent-pink)] hover:brightness-110 rounded-lg shadow-lg transition-all duration-180 active:scale-[0.98] whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:brightness-100"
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
            移至废纸篓
          </button>
        </>
      ) : (
        <>
          <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
            {isProcessing && groupCount === 0 ? (
              <span className="text-body-lg font-semibold text-[var(--text-primary)] whitespace-nowrap">
                正在检测…
              </span>
            ) : groupCount === 0 ? (
              <span className="text-body-lg font-semibold text-[var(--text-primary)] whitespace-nowrap">
                {progressStarted ? '没有相似项' : '尚未检测'}
              </span>
            ) : (
              <>
                {/* 队列进度：把「还剩多少」变成第一眼就能回答的问题 */}
                <Stat
                  label="已处理"
                  value={decidedCount}
                  unit={`/ ${groupCount} 组`}
                  emphasis="inline"
                />
                <StatPill value={totalDuplicateCount} unit="张" title="涉及的重复照片总数" />
                <StatPill
                  value={copyCount}
                  unit={`张 · 可释放 ${formatBytes(copyBytes)}`}
                  tone="accent"
                  title="清掉每组拷贝后可释放的空间"
                />
                {/* 只有开始处理之后才出现：一开始就是全部待处理，这个筛选没有信息量 */}
                {(decidedCount > 0 || pendingOnly) && (
                  <PendingFilterChip
                    pendingCount={pendingCount}
                    pendingOnly={pendingOnly}
                    onToggle={onTogglePendingOnly}
                  />
                )}
              </>
            )}
          </div>

          <div className="flex-1" />

          <div className="flex items-center gap-1 shrink-0">
            {canUndo && (
              <button
                onClick={onUndo}
                title="撤销上一步标记或保留操作"
                className="text-caption text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-glass-hover)] whitespace-nowrap"
              >
                ↶ 撤销上一步
              </button>
            )}
            <button
              onClick={onExpandAll}
              disabled={groupCount === 0}
              className="text-caption text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors px-3 py-1.5 rounded-lg hover:bg-[var(--bg-glass-hover)] disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
            >
              {allExpanded ? '收起全部' : '展开全部'}
            </button>
            {/* 这页最高频的动作：把每组拷贝都标记出来。给它全页唯一的实心按钮。
                有更大副本的组会被跳过，交给用户逐组确认 —— 见 DuplicateDetector。 */}
            <button
              onClick={onKeepAllOriginals}
              disabled={groupCount === 0}
              className="flex items-center gap-1.5 text-caption font-semibold px-3 py-1.5 rounded-lg text-[var(--accent-contrast)] bg-[var(--accent-green)] hover:brightness-110 shadow-lg transition-all duration-180 active:scale-[0.98] disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
              title="每组保留按当前规则推荐的那张，其余拷贝标记为待删除；有更大副本的组会留给你逐组确认"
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
              只留每组推荐项
            </button>
            {groupCount > 0 && (
              <div className="hidden xl:flex items-center gap-3 text-caption text-[var(--text-tertiary)] ml-2 pl-3 border-l border-[var(--border-subtle)]">
                <span className="flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[var(--accent-green)]" />
                  建议保留（{keepRuleLabel}）
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[var(--accent-pink)]" />
                  待移至废纸篓
                </span>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
