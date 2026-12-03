import React, { useEffect, useRef } from 'react';
import ModalShell from '@/components/common/ModalShell';
import { formatBytes } from '@/lib/format/format';

interface DeleteConfirmModalProps {
  isOpen: boolean;
  count: number;
  isDiskOperation: boolean;
  onClose: () => void;
  onConfirm: () => void;
  /** K19：删除进行中 —— 按钮置灰、Enter / Esc 不响应，避免重复提交 */
  isBusy?: boolean;
  /**
   * 待删清单（可选）。重复检测页一次可能清掉上百张，
   * 只给一个数字不够 —— 用户需要在按下去之前看到**具体动了哪些文件**。
   */
  items?: { name: string; size: number }[];
  /**
   * 清单上方的额外警示（可选）。重复检测页用它说明「有 2 组将一张不剩」
   * 这类比张数更该被看见的风险。
   */
  warning?: React.ReactNode;
  /**
   * 计量单位。图库可能混有视频，默认「个项目」；重复检测页只处理图片，
   * 传「张照片」比「个项目」更像在说人话。
   */
  itemLabel?: string;
}

/** 清单里最多平铺多少行：再多就折叠成「还有 N 个」，避免把确认框撑成一页 */
const MAX_LISTED_ITEMS = 8;

const DeleteConfirmModal: React.FC<DeleteConfirmModalProps> = ({
  isOpen,
  count,
  isDiskOperation,
  onClose,
  onConfirm,
  isBusy = false,
  items,
  warning,
  itemLabel = '个项目',
}) => {
  const confirmRef = useRef<HTMLButtonElement>(null);

  // 焦点落到主操作按钮上，Enter 由原生按钮语义处理；不能全局监听，否则焦点在「取消」时仍会确认。
  useEffect(() => {
    if (isOpen) confirmRef.current?.focus();
  }, [isOpen]);

  if (!isOpen) return null;

  const photoCount = `${count} ${itemLabel}`;
  const listed = items && items.length > 0 ? items : null;
  const listedBytes = listed ? listed.reduce((sum, item) => sum + item.size, 0) : 0;
  const overflow = listed ? Math.max(0, listed.length - MAX_LISTED_ITEMS) : 0;

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      a11yDisabled={isBusy}
      ariaLabel={isDiskOperation ? '移至回收站确认' : '移除确认'}
      panelClassName="bg-[var(--bg-modal)] backdrop-blur-xl rounded-xl shadow-2xl w-[420px] max-w-[90vw] overflow-hidden border border-[var(--border-subtle)] animate-scaleIn p-6"
    >
      <div className="flex items-start gap-4 mb-5">
        <div className="shrink-0 w-10 h-10 rounded-full bg-[rgba(var(--accent-pink-rgb),0.15)] flex items-center justify-center">
          <svg
            className="w-5 h-5 text-[var(--accent-pink)]"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            strokeWidth="2"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
            ></path>
          </svg>
        </div>
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-[var(--text-primary)]">
            {isDiskOperation ? '移至回收站' : '移除'}
          </h3>
          <p className="text-sm text-[var(--text-secondary)] mt-1 leading-relaxed">
            {isDiskOperation
              ? `将 ${photoCount}移至系统回收站，之后仍可从回收站找回，不会立刻永久删除。列表中无磁盘文件的预览项除外——它们只会从列表移除。`
              : `将从列表中移除 ${photoCount}，磁盘上的原文件不会被改动。`}
          </p>
        </div>
      </div>

      {warning && (
        <div className="mb-5 rounded-lg border border-[rgba(var(--accent-orange-rgb),0.3)] bg-[rgba(var(--accent-orange-rgb),0.08)] px-3 py-2.5 text-xs leading-relaxed text-[var(--text-secondary)] space-y-1">
          {warning}
        </div>
      )}

      {listed && (
        <div className="mb-5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-glass)] overflow-hidden">
          <ul className="max-h-40 overflow-y-auto custom-scrollbar divide-y divide-[var(--border-subtle)]">
            {listed.slice(0, MAX_LISTED_ITEMS).map((item, index) => (
              <li
                key={`${item.name}-${index}`}
                className="flex items-center justify-between gap-3 px-2.5 py-1.5 text-xs"
              >
                <span className="truncate text-[var(--text-secondary)]" title={item.name}>
                  {item.name}
                </span>
                <span className="shrink-0 tabular-nums text-[var(--text-quaternary)]">
                  {formatBytes(item.size)}
                </span>
              </li>
            ))}
          </ul>
          <div className="flex items-center justify-between gap-3 px-2.5 py-1.5 border-t border-[var(--border-subtle)] text-xs">
            <span className="text-[var(--text-quaternary)]">
              {overflow > 0 ? `还有 ${overflow} 个未列出` : '共'}
            </span>
            <span className="tabular-nums text-[var(--text-secondary)]">
              {formatBytes(listedBytes)}
            </span>
          </div>
        </div>
      )}

      <div className="flex justify-end gap-3">
        <button
          onClick={onClose}
          disabled={isBusy}
          className="px-4 py-2 text-sm font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-glass-hover)] rounded-lg transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
        >
          取消
        </button>
        <button
          ref={confirmRef}
          onClick={onConfirm}
          disabled={isBusy}
          className="px-4 py-2 text-sm font-semibold text-[var(--accent-contrast)] bg-[var(--accent-pink)] hover:opacity-90 rounded-lg transition-all duration-200 active:scale-[0.98] disabled:opacity-60 disabled:cursor-not-allowed"
        >
          {isBusy ? '处理中…' : isDiskOperation ? '移至回收站' : '移除'}
        </button>
      </div>
    </ModalShell>
  );
};

export default DeleteConfirmModal;
