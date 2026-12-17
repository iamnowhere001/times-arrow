import React, { useEffect, useMemo, useRef, useState } from 'react';
import Glyph from '@/components/common/Glyph';
import {
  normalizeTag,
  suggestTags,
  type RankedTag,
  type TagOperation,
} from '@/lib/tags/tagOperations';

export interface BatchTagMenuProps {
  /** 全库标签频次：常用三枚与输入建议都来自同一份排序 */
  rankedTags: RankedTag[];
  isApplying?: boolean;
  onApply: (op: TagOperation) => void;
}

/**
 * 选中态的轻量批量打标入口：常用标签三选一 + 输入自定义标签。
 *
 * 提交仍走 `useBatchTags.applyTag`（与详情面板的批量标签同一链路）：
 * 分片写入、一次落盘、Toast 撤销都不在这里重复实现。
 */
const BatchTagMenu: React.FC<BatchTagMenuProps> = ({ rankedTags, isApplying = false, onApply }) => {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);

  // 退出选中态后收起面板；选中数量变化不重置，用户可能连续给不同组打同一个标签
  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const commonTags = rankedTags.slice(0, 3);
  const suggestions = useMemo(
    () => (input.trim() ? suggestTags(rankedTags, input, 4) : []),
    [input, rankedTags]
  );
  const normalized = normalizeTag(input);

  const apply = (tag: string) => {
    if (!tag || isApplying) return;
    onApply({ kind: 'add', tag });
    setInput('');
    setOpen(false);
  };

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={isApplying}
        title="给选中项批量添加标签"
        className={`flex h-7 shrink-0 items-center gap-1.5 rounded-lg px-2 text-caption font-medium transition-[color,background-color] duration-120 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgba(var(--accent-blue-rgb),0.4)] disabled:cursor-not-allowed disabled:opacity-40 ${
          open
            ? 'bg-[rgba(var(--accent-blue-rgb),0.14)] text-[var(--accent-blue)]'
            : 'text-[var(--text-secondary)] hover:bg-[rgba(var(--accent-blue-rgb),0.14)] hover:text-[var(--accent-blue)]'
        }`}
      >
        <Glyph size={14} strokeWidth={1.8} className="shrink-0">
          <path d="M20.59 13.41L11 3.83H4v7l9.59 9.58a2 2 0 002.83 0l4.17-4.17a2 2 0 000-2.83z" />
          <circle cx="7.5" cy="7.5" r="1.5" />
        </Glyph>
        <span className="hidden md:inline">标签</span>
      </button>

      {open && (
        <div
          role="menu"
          aria-label="批量添加标签"
          className="glass-surface glass-surface--strong absolute right-0 top-full z-50 mt-1.5 w-64 rounded-xl p-2.5 shadow-xl"
        >
          <p className="px-0.5 text-micro font-medium text-[var(--text-tertiary)]">常用标签</p>
          {commonTags.length > 0 ? (
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {commonTags.map((tag) => (
                <button
                  key={tag.name}
                  type="button"
                  role="menuitem"
                  disabled={isApplying}
                  onClick={() => apply(tag.name)}
                  title={`${tag.count} 张照片使用；点击添加到所选照片`}
                  className="max-w-full truncate rounded-full border border-[rgba(var(--accent-cyan-rgb),0.22)] bg-[rgba(var(--accent-cyan-rgb),0.12)] px-2 py-0.5 text-caption font-medium text-[var(--accent-cyan)] transition-colors hover:bg-[rgba(var(--accent-cyan-rgb),0.22)] disabled:opacity-40"
                >
                  #{tag.name}
                </button>
              ))}
            </div>
          ) : (
            <p className="mt-1 text-caption text-[var(--text-quaternary)]">
              还没有常用标签，先输入一个
            </p>
          )}

          <div className="mt-2.5 flex items-stretch gap-1.5">
            <input
              type="text"
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  apply(normalized);
                }
              }}
              placeholder="输入标签后回车"
              disabled={isApplying}
              className="h-7 min-w-0 flex-1 rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] px-2 text-caption text-[var(--text-primary)] outline-hidden placeholder-[var(--text-quaternary)] focus:border-[var(--accent-blue)] disabled:opacity-50"
            />
            <button
              type="button"
              onClick={() => apply(normalized)}
              disabled={!normalized || isApplying}
              className="h-7 shrink-0 rounded-md bg-[var(--accent-blue)] px-2.5 text-caption font-medium text-[var(--accent-contrast)] transition-all hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
            >
              添加
            </button>
          </div>

          {suggestions.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-1">
              <span className="text-micro text-[var(--text-quaternary)]">建议</span>
              {suggestions.map((item) => (
                <button
                  key={item.name}
                  type="button"
                  onClick={() => apply(item.name)}
                  disabled={isApplying}
                  className="rounded-md px-1.5 py-0.5 text-caption text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-glass-hover)] hover:text-[var(--accent-blue)] disabled:opacity-40"
                >
                  #{item.name}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default BatchTagMenu;
