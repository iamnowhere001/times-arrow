import React from 'react';

/**
 * 导入完成后的「下一步」卡。
 *
 * 导入本身不是终点：用户多半马上要整理刚进来的这批。这里只给三个出口 ——
 * 看刚导入的这批 / 去重 / 挑片 —— 不弹模态框、不抢焦点，点关闭或执行任一动作即收起。
 */
interface ImportDoneCardProps {
  count: number;
  onShowBatch: () => void;
  onCheckDuplicates: () => void;
  onStartCulling: () => void;
  onDismiss: () => void;
}

const ImportDoneCard: React.FC<ImportDoneCardProps> = ({
  count,
  onShowBatch,
  onCheckDuplicates,
  onStartCulling,
  onDismiss,
}) => (
  <aside
    role="status"
    aria-label="导入完成"
    className="glass-surface glass-surface--strong fixed bottom-6 right-6 z-40 w-[280px] rounded-2xl border border-[var(--border-subtle)] p-4 shadow-xl animate-scaleIn"
  >
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h3 className="text-body font-semibold text-[var(--text-primary)]">已导入 {count} 项</h3>
        <p className="mt-0.5 text-caption text-[var(--text-tertiary)]">接下来做什么？</p>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        title="关闭"
        aria-label="关闭导入完成提示"
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--text-tertiary)] transition-colors hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)]"
      >
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </div>
    <div className="mt-3 grid gap-1.5">
      <button
        type="button"
        onClick={onShowBatch}
        className="rounded-lg bg-[var(--accent-blue)] px-3 py-1.5 text-caption font-medium text-[var(--accent-contrast)] transition-opacity hover:opacity-90"
      >
        看刚导入的这批
      </button>
      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={onCheckDuplicates}
          className="rounded-lg border border-[var(--border-default)] px-2 py-1.5 text-caption font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)]"
        >
          去重
        </button>
        <button
          type="button"
          onClick={onStartCulling}
          className="rounded-lg border border-[var(--border-default)] px-2 py-1.5 text-caption font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)]"
        >
          挑片
        </button>
      </div>
    </div>
  </aside>
);

export default ImportDoneCard;
