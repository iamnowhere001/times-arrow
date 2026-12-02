import React, { useRef } from 'react';
import { useModalA11y } from '@/hooks/useModalA11y';
import ShortcutsContent from '@/components/common/ShortcutsContent';

/**
 * 快捷键总览层：按角色（`⇧/` 唤出，`Esc` 关闭）分组列出当前应用的快捷键。
 * 内容渲染与「设置 · 快捷键」页共用 ShortcutsContent，避免两处数据漂移。
 */
const ShortcutsOverlay: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalA11y({ isOpen: true, onClose, containerRef: dialogRef });

  return (
    <div
      ref={dialogRef}
      className="fixed inset-0 z-[150] bg-[var(--bg-overlay)] backdrop-blur-xl flex items-center justify-center p-6 animate-overlayIn"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="快捷键总览"
    >
      <div
        className="w-full max-w-2xl max-h-[80vh] overflow-y-auto custom-scrollbar bg-[var(--bg-modal)] backdrop-blur-xl rounded-2xl shadow-2xl border border-[var(--border-default)] p-7 animate-scaleIn"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-2">
          <div>
            <h2 className="text-lg font-semibold text-[var(--text-primary)] tracking-tight">
              快捷键
            </h2>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              按 <kbd className="kbd">⇧/</kbd> 随时唤出，<kbd className="kbd">Esc</kbd> 关闭；
              也可在「设置 · 快捷键」中查看
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="flex items-center justify-center w-8 h-8 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-glass-hover)] active:bg-[var(--bg-glass-active)] transition-colors"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <path strokeLinecap="round" d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="mt-4">
          <ShortcutsContent compact />
        </div>
      </div>
    </div>
  );
};

export default ShortcutsOverlay;
