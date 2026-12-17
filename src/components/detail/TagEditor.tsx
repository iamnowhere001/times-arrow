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
 *
 * 两个细节：标签名允许截断（`#一本很长的标签名` 不该把整行顶出面板，
 * 完整的名字留在 title 里）；输入框与「添加」按同一个 32px 高度对齐，
 * 不再各靠 padding 凑出一个差 1px 的按钮。
 */
export const TagEditor: React.FC<TagEditorProps> = ({
  tags,
  tagInput,
  onTagInputChange,
  onAddTag,
  onRemoveTag,
}) => {
  return (
    <div className="border-t-[0.5px] border-[var(--border-hairline)] pt-4 animate-fadeIn">
      <label className="section-label">标签</label>
      <div className="mt-2.5 flex flex-wrap gap-1.5">
        {tags.map((tag) => (
          <span
            key={tag}
            className="group flex max-w-full items-center gap-0.5 rounded-full border border-[rgba(var(--accent-cyan-rgb),0.22)] bg-[rgba(var(--accent-cyan-rgb),0.12)] py-0.5 pr-1 pl-2.5 text-body font-medium text-[var(--accent-cyan)]"
          >
            <span className="truncate" title={`#${tag}`}>
              #{tag}
            </span>
            <button
              type="button"
              onClick={() => onRemoveTag(tag)}
              title={`移除标签「${tag}」`}
              aria-label={`移除标签「${tag}」`}
              className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-[rgba(var(--accent-cyan-rgb),0.25)]"
            >
              <svg
                className="h-2.5 w-2.5"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
                strokeWidth="3"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </span>
        ))}
        {tags.length === 0 && (
          <span className="text-body text-[var(--text-tertiary)]">还没有标签</span>
        )}
      </div>

      <div className="mt-2.5 flex items-stretch gap-2">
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
          className="h-8 min-w-0 flex-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 text-body text-[var(--text-primary)] transition-colors outline-hidden placeholder-[var(--text-quaternary)] focus:border-[var(--accent-blue)] focus:ring-2 focus:ring-[rgba(var(--accent-blue-rgb),0.25)]"
        />
        <button
          type="button"
          onClick={() => onAddTag(tagInput)}
          disabled={!tagInput.trim()}
          className="h-8 shrink-0 rounded-md border border-[var(--border-default)] px-3 text-body font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-40"
        >
          添加
        </button>
      </div>
      <p className="mt-2 text-micro text-[var(--text-tertiary)]">
        标签会参与搜索，也可在筛选面板中按标签过滤。
      </p>
    </div>
  );
};
