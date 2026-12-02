import React from 'react';
import ModalShell from '@/components/common/ModalShell';

interface CullingSummaryModalProps {
  isOpen: boolean;
  /** 本轮实际看过的张数 */
  seen: number;
  /** 进入挑片时的总数 */
  total: number;
  /** 看过的照片里当前收藏的数量 */
  favorites: number;
  /** 本轮已经删除的数量 */
  deleted: number;
  /** 退出时仍标记待删的数量 */
  pendingMarks: number;
  /** 退出后还有照片可继续挑 */
  canContinue: boolean;
  onDeleteMarks: () => void;
  onContinue: () => void;
  onCleanDuplicates: () => void;
  onClose: () => void;
}

/** 单个统计格：数字先行，标签退后；颜色只用来区分动作语义 */
const SummaryStat: React.FC<{ label: string; value: number; color: string }> = ({
  label,
  value,
  color,
}) => (
  <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-glass)] px-3 py-2">
    <div className="text-title font-semibold tabular-nums" style={{ color }}>
      {value}
    </div>
    <div className="mt-0.5 text-caption text-[var(--text-tertiary)]">{label}</div>
  </div>
);

/**
 * 挑片结束总结。
 *
 * 此前退出挑片只清空标记，用户不知道这一轮看了多少、删了多少，
 * 带着标记退出时标记还会静默丢失。这里把结果摊开，并把「未删标记」
 * 变成一个明确的决定：删除、放弃，或回到挑片继续。
 *
 * 「去清理重复照片」是整理链路的下一站：挑片决定留哪些，去重决定
 * 同一张留哪一份；两个动作在同一个总结里衔接，不用回侧栏找入口。
 */
const CullingSummaryModal: React.FC<CullingSummaryModalProps> = ({
  isOpen,
  seen,
  total,
  favorites,
  deleted,
  pendingMarks,
  canContinue,
  onDeleteMarks,
  onContinue,
  onCleanDuplicates,
  onClose,
}) => {
  if (!isOpen) return null;

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      ariaLabel="本轮挑片总结"
      panelClassName="bg-[var(--bg-modal)] backdrop-blur-xl rounded-xl shadow-2xl w-[420px] max-w-[92vw] overflow-hidden border border-[var(--border-subtle)] animate-scaleIn p-6"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-[var(--text-primary)]">本轮挑片完成</h3>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            已看 {seen} / {total} 张
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--text-tertiary)] transition-colors hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)]"
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>

      <div className="mt-4 grid grid-cols-3 gap-2">
        <SummaryStat label="收藏" value={favorites} color="var(--accent-pink)" />
        <SummaryStat label="已删除" value={deleted} color="var(--accent-orange)" />
        <SummaryStat label="待删" value={pendingMarks} color="var(--accent-blue)" />
      </div>

      {pendingMarks > 0 && (
        <p className="mt-3 rounded-lg bg-[rgba(var(--accent-orange-rgb),0.1)] px-3 py-2 text-caption leading-relaxed text-[var(--accent-orange)]">
          还有 {pendingMarks} 张标记待删；直接完成会丢弃这些标记。
        </p>
      )}

      <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
        {canContinue && (
          <button
            type="button"
            onClick={onContinue}
            className="rounded-lg px-3 py-2 text-sm font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-glass-hover)]"
          >
            继续挑片
          </button>
        )}
        <button
          type="button"
          onClick={onCleanDuplicates}
          className="rounded-lg px-3 py-2 text-sm font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-glass-hover)]"
        >
          去清理重复照片
        </button>
        {pendingMarks > 0 ? (
          <>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg px-3 py-2 text-sm font-medium text-[var(--text-tertiary)] transition-colors hover:bg-[var(--bg-glass-hover)]"
            >
              放弃标记
            </button>
            <button
              type="button"
              onClick={onDeleteMarks}
              className="rounded-lg bg-[var(--accent-pink)] px-4 py-2 text-sm font-semibold text-[var(--accent-contrast)] transition-all duration-200 hover:opacity-90 active:scale-[0.98]"
            >
              删除 {pendingMarks} 张
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-[var(--accent-blue)] px-4 py-2 text-sm font-semibold text-[var(--accent-contrast)] transition-all duration-200 hover:opacity-90 active:scale-[0.98]"
          >
            完成
          </button>
        )}
      </div>
    </ModalShell>
  );
};

export default CullingSummaryModal;
