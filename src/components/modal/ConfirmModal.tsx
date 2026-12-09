import React, { useEffect, useRef } from 'react';
import ModalShell from '@/components/common/ModalShell';
import { formatBytes } from '@/lib/format/format';

/** 清单里最多平铺多少行：再多就折叠成「还有 N 个」，避免把确认框撑成一页 */
const MAX_LISTED_ITEMS = 8;

export interface ConfirmModalProps {
  isOpen: boolean;
  title: string;
  /** 说清「会发生什么」与「什么不会发生」，不要只写一句「确定吗」 */
  description: React.ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  /** danger 用粉红主按钮：表示这是一次删除 */
  tone?: 'danger' | 'default';
  onClose: () => void;
  onConfirm: () => void;
  /** 清单上方的额外警示（可选）：说明「有 2 组将一张不剩」这类比张数更该被看见的风险 */
  warning?: React.ReactNode;
  /** 待处理清单（可选）：一次清上百张时，只给一个数字不够，得看到具体动了哪些文件 */
  items?: { name: string; size: number }[];
  /** 进行中：按钮置灰、Esc 不响应，避免重复提交 */
  isBusy?: boolean;
  zIndex?: 60 | 70 | 80;
}

/**
 * 通用二次确认。
 *
 * 删除、清空列表、退出账号……这些操作的骨架完全一样：一个警示图标、
 * 一段说清后果的正文、一颗主操作按钮。差异只在文案与「有没有清单」，
 * 所以这里收口成一个组件；此前 DeleteConfirmModal / ClearListConfirmModal
 * 各自抄了一份外壳，焦点与 Enter 的处理还各走一套。
 */
const ConfirmModal: React.FC<ConfirmModalProps> = ({
  isOpen,
  title,
  description,
  confirmLabel,
  cancelLabel = '取消',
  tone = 'danger',
  onClose,
  onConfirm,
  warning,
  items,
  isBusy = false,
  zIndex = 60,
}) => {
  const confirmRef = useRef<HTMLButtonElement>(null);

  // 焦点落到主操作按钮上，Enter 交给原生按钮语义；不能全局监听，
  // 否则焦点在「取消」时仍会确认。
  useEffect(() => {
    if (isOpen) confirmRef.current?.focus();
  }, [isOpen]);

  if (!isOpen) return null;

  const accent = tone === 'danger' ? 'var(--accent-pink)' : 'var(--accent-blue)';
  const accentRgb = tone === 'danger' ? 'var(--accent-pink-rgb)' : 'var(--accent-blue-rgb)';

  const listed = items && items.length > 0 ? items : null;
  const listedBytes = listed ? listed.reduce((sum, item) => sum + item.size, 0) : 0;
  const overflow = listed ? Math.max(0, listed.length - MAX_LISTED_ITEMS) : 0;

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      a11yDisabled={isBusy}
      zIndex={zIndex}
      ariaLabel={title}
      panelClassName="bg-[var(--bg-modal)] backdrop-blur-xl rounded-xl shadow-2xl w-[420px] max-w-[90vw] overflow-hidden border border-[var(--border-subtle)] animate-scaleIn p-6"
    >
      <div className="flex items-start gap-4 mb-5">
        <div
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full"
          style={{ backgroundColor: `rgba(${accentRgb},0.15)`, color: accent }}
        >
          <svg
            className="h-5 w-5"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M12 9v4m0 4h.01" />
            <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
          </svg>
        </div>
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-[var(--text-primary)]">{title}</h3>
          <div className="mt-1 text-sm leading-relaxed text-[var(--text-secondary)]">
            {description}
          </div>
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
          type="button"
          onClick={onClose}
          disabled={isBusy}
          className="rounded-lg px-4 py-2 text-sm font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-glass-hover)] disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {cancelLabel}
        </button>
        <button
          ref={confirmRef}
          type="button"
          onClick={onConfirm}
          disabled={isBusy}
          className="rounded-lg px-4 py-2 text-sm font-semibold text-[var(--accent-contrast)] transition-all duration-200 hover:opacity-90 active:scale-[0.98] disabled:opacity-60 disabled:cursor-not-allowed"
          style={{ backgroundColor: accent }}
        >
          {isBusy ? '处理中…' : confirmLabel}
        </button>
      </div>
    </ModalShell>
  );
};

export default ConfirmModal;
