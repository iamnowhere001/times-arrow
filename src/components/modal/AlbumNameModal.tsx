import React, { useEffect, useRef, useState } from 'react';
import ModalShell from '@/components/common/ModalShell';
import { isNameTaken } from '@/lib/album/albumNames';

interface AlbumNameModalProps {
  isOpen: boolean;
  /** 新建空相簿 / 重命名已有相簿 */
  mode: 'create' | 'rename';
  /** 重命名时的当前名字 */
  initialName?: string;
  /**
   * 已占用的名字（手动 + 智能相簿合起来）。
   * 两边共用一个名字空间：侧栏把它们排在同一段，重名用户分不清点的是哪一本。
   */
  existingNames: string[];
  onClose: () => void;
  /** 返回 false 表示没有保存成功（例如主进程侧查重失败），弹窗保持打开 */
  onSubmit: (name: string) => boolean;
}

/**
 * 手动相簿的名字输入。
 *
 * 与「存为智能相簿」弹窗分开：那个弹窗要展示筛选条件与命中数，
 * 这个只需要一个名字。硬塞进同一个组件会让两边的输入都变得含糊。
 */
const AlbumNameModal: React.FC<AlbumNameModalProps> = ({
  isOpen,
  mode,
  initialName = '',
  existingNames,
  onClose,
  onSubmit,
}) => {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setName(initialName);
    setError(null);
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 50);
    return () => window.clearTimeout(timer);
  }, [isOpen, initialName]);

  if (!isOpen) return null;

  const trimmed = name.trim();
  const isRenameToSelf = mode === 'rename' && trimmed === initialName.trim();
  const nameTaken = !isRenameToSelf && isNameTaken(existingNames, trimmed);
  const canSubmit = trimmed.length > 0 && !nameTaken;

  const submit = () => {
    if (!canSubmit) return;
    if (onSubmit(trimmed) === false) {
      setError('没有保存成功，请换个名字再试');
      return;
    }
    onClose();
  };

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      zIndex={70}
      ariaLabel={mode === 'create' ? '新建相簿' : '重命名相簿'}
      panelClassName="bg-[var(--bg-elevated)] backdrop-blur-xl rounded-2xl shadow-2xl w-[420px] max-w-[90vw] overflow-hidden border border-[var(--border-default)] animate-scaleIn flex flex-col"
    >
      <div className="px-6 py-5 border-b border-[var(--border-subtle)]">
        <h3 className="text-lg font-semibold text-[var(--text-primary)]">
          {mode === 'create' ? '新建相簿' : '重命名相簿'}
        </h3>
        <p className="text-body-lg text-[var(--text-tertiary)] mt-1">
          相簿是虚拟集合：加入的照片不会被移动或复制，原文件仍在原处。
        </p>
      </div>

      <div className="p-6 space-y-3">
        <label
          className="block text-caption font-medium text-[var(--text-tertiary)]"
          htmlFor="album-name"
        >
          相簿名称
        </label>
        <input
          id="album-name"
          ref={inputRef}
          type="text"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              submit();
            }
          }}
          placeholder="例如：2024 精选"
          aria-invalid={nameTaken}
          aria-describedby={nameTaken || error ? 'album-name-error' : undefined}
          className="w-full px-4 py-2.5 bg-[var(--bg-input)] border border-[var(--border-default)] rounded-xl text-body-lg text-[var(--text-primary)] placeholder-[var(--text-quaternary)] outline-hidden focus:border-[var(--accent-blue)] focus:ring-2 focus:ring-[rgba(var(--accent-blue-rgb),0.25)] transition-all"
        />
        {(nameTaken || error) && (
          <p id="album-name-error" className="text-caption text-[var(--accent-pink)]" role="alert">
            {error ?? '已有同名相簿，换一个名字吧'}
          </p>
        )}
      </div>

      <div className="px-6 py-4 border-t border-[var(--border-subtle)] flex justify-end gap-3">
        <button
          type="button"
          onClick={onClose}
          className="px-6 py-2.5 text-body-lg font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] border border-[var(--border-default)] rounded-xl transition-all duration-200"
        >
          取消
        </button>
        <button
          type="button"
          onClick={submit}
          disabled={!canSubmit}
          className={`px-6 py-2.5 text-body-lg font-semibold rounded-xl transition-all duration-200 ${
            canSubmit
              ? 'text-[var(--accent-contrast)] bg-[linear-gradient(135deg,var(--accent-blue),var(--accent-blue-hover))] shadow-lg shadow-[rgba(var(--accent-blue-rgb),0.3)] active:scale-[0.98]'
              : 'text-[var(--text-quaternary)] bg-[var(--bg-input)] border border-[var(--border-subtle)] cursor-not-allowed'
          }`}
        >
          {mode === 'create' ? '创建' : '保存'}
        </button>
      </div>
    </ModalShell>
  );
};

export default AlbumNameModal;
