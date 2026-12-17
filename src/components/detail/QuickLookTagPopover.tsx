import React, { useEffect, useMemo, useState } from 'react';
import type { Photo } from '@/types';
import type { ToastAction, ToastType } from '@/types/toast';
import { TagEditor } from '@/components/detail/TagEditor';
import { normalizeTag, suggestTags, type RankedTag } from '@/lib/tags/tagOperations';

export interface QuickLookTagPopoverProps {
  photo: Photo;
  rankedTags: RankedTag[];
  onUpdatePhoto: (id: string, data: Partial<Photo>) => void;
  onNotify?: (message: string, type?: ToastType, action?: ToastAction) => void;
  onClose: () => void;
}

/**
 * QuickLook 内直接打标签：复用 `TagEditor` 的标签展示 / 输入外壳，
 * 提交仍走 `handleUpdatePhoto`（按内容指纹写 tagsRef 并落盘），
 * 成功后给出可撤销的提示，翻到下一张前不用退出全屏。
 */
const QuickLookTagPopover: React.FC<QuickLookTagPopoverProps> = ({
  photo,
  rankedTags,
  onUpdatePhoto,
  onNotify,
  onClose,
}) => {
  const [tagInput, setTagInput] = useState('');
  const tags = photo.tags ?? [];

  useEffect(() => {
    setTagInput('');
  }, [photo.id]);

  const suggestions = useMemo(
    () => suggestTags(rankedTags, tagInput).slice(0, 6),
    [rankedTags, tagInput]
  );

  const commit = (nextTags: string[]) => {
    const before = photo.tags ?? [];
    if (nextTags.length === before.length && nextTags.every((tag, i) => tag === before[i])) {
      return;
    }
    onUpdatePhoto(photo.id, { tags: nextTags });
    onNotify?.(
      nextTags.length > 0 ? `已更新标签（${nextTags.length} 个）` : '已清空标签',
      'success',
      {
        label: '撤销',
        undo: true,
        onClick: () => {
          onUpdatePhoto(photo.id, { tags: before });
        },
      }
    );
  };

  const handleAddTag = (raw: string) => {
    const value = normalizeTag(raw);
    if (!value) return;
    setTagInput('');
    if (tags.includes(value)) return;
    commit([...tags, value]);
  };

  const handleRemoveTag = (tag: string) => {
    commit(tags.filter((item) => item !== tag));
  };

  return (
    <div
      data-testid="quicklook-tag-popover"
      role="dialog"
      aria-label="编辑标签"
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          onClose();
        }
      }}
      className="glass-surface glass-surface--strong absolute bottom-24 right-4 z-40 max-h-[calc(100vh-9rem)] w-[min(340px,calc(100vw-2rem))] overflow-y-auto rounded-xl p-4 shadow-2xl"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <span className="text-caption font-medium text-[var(--text-tertiary)]">
          标签 · <kbd className="kbd">T</kbd> 切换
        </span>
        <button
          type="button"
          onClick={onClose}
          title="收起标签面板（Esc）"
          aria-label="收起标签面板"
          className="flex h-6 w-6 items-center justify-center rounded-full text-[var(--text-tertiary)] transition-colors hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)]"
        >
          <svg
            className="h-3 w-3"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            strokeWidth="2.5"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      <TagEditor
        tags={tags}
        tagInput={tagInput}
        onTagInputChange={setTagInput}
        onAddTag={handleAddTag}
        onRemoveTag={handleRemoveTag}
      />

      {suggestions.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <span className="text-micro text-[var(--text-quaternary)]">建议</span>
          {suggestions.map((item) => (
            <button
              key={item.name}
              type="button"
              onClick={() => handleAddTag(item.name)}
              title={`${item.count} 张照片使用；点击添加`}
              className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-0.5 text-caption text-[var(--text-secondary)] transition-colors hover:border-[rgba(var(--accent-cyan-rgb),0.35)] hover:text-[var(--accent-cyan)]"
            >
              #{item.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

export default QuickLookTagPopover;
