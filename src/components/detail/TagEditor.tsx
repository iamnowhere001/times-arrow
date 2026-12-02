import React from 'react';

export interface TagEditorProps {
  tags: string[];
  tagInput: string;
  onTagInputChange: (value: string) => void;
  onAddTag: (raw: string) => void;
  onRemoveTag: (tag: string) => void;
}

/**
 * 用户标签：可编辑、参与搜索，也可作为筛选 / 智能相簿条件。
 * 输入框内容仍由父组件持有，切图时的清空逻辑因此保持原样。
 */
export const TagEditor: React.FC<TagEditorProps> = ({
  tags,
  tagInput,
  onTagInputChange,
  onAddTag,
  onRemoveTag,
}) => {
  return (
    <div className="bg-[var(--bg-glass)] rounded-xl p-4 border border-[var(--border-subtle)] animate-fadeIn">
      <label className="text-xs font-semibold text-[var(--text-secondary)]">标签</label>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {tags.map((tag) => (
          <span
            key={tag}
            className="group flex items-center gap-0.5 pl-2.5 pr-1 py-0.5 rounded-full text-xs font-medium bg-[rgba(var(--accent-cyan-rgb),0.15)] text-[var(--accent-cyan)] border border-[rgba(var(--accent-cyan-rgb),0.25)]"
          >
            #{tag}
            <button
              type="button"
              onClick={() => onRemoveTag(tag)}
              title={`移除标签「${tag}」`}
              className="flex items-center justify-center w-4 h-4 rounded-full text-[var(--accent-cyan)] hover:bg-[rgba(var(--accent-cyan-rgb),0.25)] transition-colors"
            >
              <svg
                className="w-2.5 h-2.5"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
                strokeWidth="3"
                strokeLinecap="round"
              >
                <path d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </span>
        ))}
        {tags.length === 0 && (
          <span className="text-xs text-[var(--text-quaternary)]">还没有标签</span>
        )}
      </div>

      <div className="mt-3 flex gap-2">
        <input
          type="text"
          value={tagInput}
          onChange={(e) => onTagInputChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              onAddTag(tagInput);
            }
          }}
          placeholder="输入标签后回车"
          className="flex-1 min-w-0 px-3 py-2 text-xs rounded-lg bg-[var(--bg-input)] border border-[var(--border-subtle)] text-[var(--text-primary)] placeholder-[var(--text-quaternary)] outline-hidden focus:border-[var(--accent-blue)] focus:ring-2 focus:ring-[rgba(var(--accent-blue-rgb),0.25)] transition-all"
        />
        <button
          type="button"
          onClick={() => onAddTag(tagInput)}
          disabled={!tagInput.trim()}
          className="shrink-0 px-3 py-2 text-xs font-medium rounded-lg text-[var(--text-secondary)] border border-[var(--border-default)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-glass-hover)] transition-all disabled:opacity-40 disabled:cursor-not-allowed"
        >
          添加
        </button>
      </div>
      <p className="mt-2 text-[11px] text-[var(--text-quaternary)]">
        标签会参与搜索，也可在筛选面板中按标签过滤。
      </p>
    </div>
  );
};
