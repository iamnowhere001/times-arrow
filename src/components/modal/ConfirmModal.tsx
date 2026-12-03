import React, { useEffect, useRef } from 'react';
import ModalShell from '@/components/common/ModalShell';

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
}

/**
 * 通用二次确认。
 *
 * 已有一个 DeleteConfirmModal，但它绑定了「移至回收站」的文件语义（体积、路径、
 * 是否可撤销）；相簿 / 标签这类「只改本应用数据」的确认需要的措辞完全不同，
 * 塞进去会让那个弹窗长出两套分支。这里只负责一个确认框该有的东西。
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
}) => {
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (isOpen) confirmRef.current?.focus();
  }, [isOpen]);

  if (!isOpen) return null;

  const accent = tone === 'danger' ? 'var(--accent-pink)' : 'var(--accent-blue)';
  const accentRgb = tone === 'danger' ? 'var(--accent-pink-rgb)' : 'var(--accent-blue-rgb)';

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      zIndex={80}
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

      <div className="flex justify-end gap-3">
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg px-4 py-2 text-sm font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-glass-hover)]"
        >
          {cancelLabel}
        </button>
        <button
          ref={confirmRef}
          type="button"
          onClick={onConfirm}
          className="rounded-lg px-4 py-2 text-sm font-semibold text-[var(--accent-contrast)] transition-all duration-200 hover:opacity-90 active:scale-[0.98]"
          style={{ backgroundColor: accent }}
        >
          {confirmLabel}
        </button>
      </div>
    </ModalShell>
  );
};

export default ConfirmModal;
