import React, { useEffect, useMemo, useRef, useState } from 'react';
import ModalShell from '@/components/common/ModalShell';
import type { RankedTag } from '@/lib/tags/tagOperations';
import type { TagAdminRequest } from '@/lib/tags/tagAdmin';

interface TagManagerModalProps {
  isOpen: boolean;
  /** 全库标签按频次排序（与侧栏列表同源） */
  tags: RankedTag[];
  onClose: () => void;
  /** 执行一次变换；返回受影响张数，0 表示没有变化 */
  onApply: (request: TagAdminRequest) => number;
}

/** 当前正在做哪一件事；同一时刻只允许一件，避免「正在合并又去删」的半状态 */
type Mode =
  | { kind: 'idle' }
  | { kind: 'rename'; tag: string }
  | { kind: 'merge'; sources: string[] }
  | { kind: 'delete'; tag: string };

/**
 * 标签管理。
 *
 * 三个动作放在一张表里，而不是三个入口：用户看到「标签越用越乱」时，
 * 想的是「把这一堆理清楚」，不是「我要重命名」或「我要合并」。
 * 因此每行同时给出三个出口，代价（影响多少张）在动手前就写在旁边。
 */
const TagManagerModal: React.FC<TagManagerModalProps> = ({ isOpen, tags, onClose, onApply }) => {
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<Mode>({ kind: 'idle' });
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setQuery('');
    setMode({ kind: 'idle' });
    setDraft('');
    setError(null);
  }, [isOpen]);

  useEffect(() => {
    if (mode.kind === 'rename') {
      setDraft(mode.tag);
      const timer = window.setTimeout(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      }, 40);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [mode]);

  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    if (!q) return tags;
    return tags.filter((item) => item.name.toLocaleLowerCase().includes(q));
  }, [query, tags]);

  if (!isOpen) return null;

  const byName = new Map(tags.map((item) => [item.name, item]));

  const submitRename = (from: string) => {
    const target = draft.trim();
    if (!target) {
      setError('名字不能为空');
      return;
    }
    // 重命名撞上已有标签 = 合并。这里明确提示，避免用户以为「改个名就完事」
    if (target.toLowerCase() !== from.toLowerCase() && byName.has(target)) {
      setError(`已有标签「${target}」，改名会把它合并成同一个；要用「合并」`);
      return;
    }
    const count = onApply({ kind: 'rename', sources: [from], target });
    if (count > 0) {
      setMode({ kind: 'idle' });
      setError(null);
    }
  };

  const submitMerge = (target: string) => {
    if (mode.kind !== 'merge') return;
    const sources = mode.sources.filter((name) => name !== target);
    if (sources.length === 0) {
      setMode({ kind: 'idle' });
      return;
    }
    const count = onApply({ kind: 'merge', sources, target });
    if (count > 0) {
      setMode({ kind: 'idle' });
      setError(null);
    }
  };

  const submitDelete = (tag: string) => {
    const count = onApply({ kind: 'delete', sources: [tag], target: null });
    if (count >= 0) setMode({ kind: 'idle' });
  };

  const mergeSources = mode.kind === 'merge' ? mode.sources : [];

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      zIndex={70}
      ariaLabel="标签管理"
      panelClassName="bg-[var(--bg-elevated)] backdrop-blur-xl rounded-2xl shadow-2xl w-[560px] max-w-[92vw] max-h-[82vh] overflow-hidden border border-[var(--border-default)] animate-scaleIn flex flex-col"
    >
      <div className="px-6 py-5 border-b border-[var(--border-subtle)]">
        <h3 className="text-lg font-semibold text-[var(--text-primary)]">标签管理</h3>
        <p className="text-body-lg text-[var(--text-tertiary)] mt-1">
          重命名、合并或删除全库标签；每次操作都可以在提示条上撤销。
        </p>
      </div>

      <div className="px-6 pt-4">
        <div className="relative">
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-quaternary)]">
            <svg
              className="h-4 w-4"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
          </span>
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`在 ${tags.length} 个标签中查找`}
            aria-label="查找标签"
            className="w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] py-2 pl-9 pr-3 text-body-lg text-[var(--text-primary)] placeholder-[var(--text-quaternary)] outline-hidden focus:border-[var(--accent-blue)] focus:ring-2 focus:ring-[rgba(var(--accent-blue-rgb),0.25)] transition-all"
          />
        </div>
        {error && (
          <p className="mt-2 text-caption text-[var(--accent-pink)]" role="alert">
            {error}
          </p>
        )}
        {mode.kind === 'merge' && (
          <div className="mt-2 flex items-center gap-2 rounded-lg bg-[rgba(var(--accent-blue-rgb),0.1)] px-3 py-2 text-caption text-[var(--text-secondary)]">
            <span>已选 {mergeSources.length} 个标签，点某一行的「合并到此」把它作为目标</span>
            <button
              type="button"
              onClick={() => setMode({ kind: 'idle' })}
              className="ml-auto shrink-0 rounded-md px-2 py-0.5 text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
            >
              取消
            </button>
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-3">
        {tags.length === 0 ? (
          <div className="px-3 py-10 text-center">
            <p className="text-body-lg text-[var(--text-secondary)]">还没有任何标签</p>
            <p className="mt-1 text-caption text-[var(--text-quaternary)]">
              在详情面板或批量标签里给照片打标签后，会出现在这里。
            </p>
          </div>
        ) : filtered.length === 0 ? (
          <p className="px-3 py-8 text-center text-body-lg text-[var(--text-tertiary)]">
            没有匹配「{query}」的标签
          </p>
        ) : (
          <ul className="space-y-0.5">
            {filtered.map((item) => {
              const isRenaming = mode.kind === 'rename' && mode.tag === item.name;
              const isDeleting = mode.kind === 'delete' && mode.tag === item.name;
              const isMergeSource = mergeSources.includes(item.name);
              const mergeTargetMode = mode.kind === 'merge';

              return (
                <li key={item.name} className="group/tag">
                  {isRenaming ? (
                    <div className="flex items-center gap-2 px-2 py-1.5">
                      <input
                        ref={inputRef}
                        type="text"
                        value={draft}
                        onChange={(e) => {
                          setDraft(e.target.value);
                          setError(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            submitRename(item.name);
                          } else if (e.key === 'Escape') {
                            e.preventDefault();
                            setMode({ kind: 'idle' });
                            setError(null);
                          }
                        }}
                        aria-label={`把标签「${item.name}」重命名为`}
                        className="flex-1 rounded-lg border border-[var(--accent-blue)] bg-[var(--bg-input)] px-2.5 py-1.5 text-body-lg text-[var(--text-primary)] outline-hidden"
                      />
                      <span className="shrink-0 text-micro text-[var(--text-quaternary)]">
                        {item.count} 张
                      </span>
                      <button
                        type="button"
                        onClick={() => submitRename(item.name)}
                        className="shrink-0 rounded-md bg-[var(--accent-blue)] px-2.5 py-1 text-caption font-medium text-[var(--accent-contrast)]"
                      >
                        保存
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMode({ kind: 'idle' });
                          setError(null);
                        }}
                        className="shrink-0 rounded-md px-2 py-1 text-caption text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
                      >
                        取消
                      </button>
                    </div>
                  ) : isDeleting ? (
                    <div className="flex items-center gap-2 rounded-lg bg-[rgba(var(--accent-pink-rgb),0.1)] px-3 py-2">
                      <span className="min-w-0 flex-1 text-caption text-[var(--text-secondary)]">
                        从 <strong className="text-[var(--text-primary)]">{item.count}</strong>{' '}
                        张照片上移除「{item.name}」？照片本身不受影响。
                      </span>
                      <button
                        type="button"
                        onClick={() => submitDelete(item.name)}
                        className="shrink-0 rounded-md bg-[var(--accent-pink)] px-2.5 py-1 text-caption font-semibold text-[var(--accent-contrast)]"
                      >
                        删除标签
                      </button>
                      <button
                        type="button"
                        onClick={() => setMode({ kind: 'idle' })}
                        className="shrink-0 rounded-md px-2 py-1 text-caption text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
                      >
                        取消
                      </button>
                    </div>
                  ) : (
                    <div
                      className={`flex items-center gap-2 rounded-lg px-2 py-1.5 transition-colors duration-120 ${
                        isMergeSource
                          ? 'bg-[rgba(var(--accent-blue-rgb),0.12)]'
                          : 'hover:bg-[var(--bg-glass-hover)]'
                      }`}
                    >
                      {mergeTargetMode && (
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={isMergeSource}
                          aria-label={`选择标签「${item.name}」作为合并来源`}
                          onClick={() =>
                            setMode({
                              kind: 'merge',
                              sources: isMergeSource
                                ? mergeSources.filter((name) => name !== item.name)
                                : [...mergeSources, item.name],
                            })
                          }
                          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                            isMergeSource
                              ? 'border-[var(--accent-blue)] bg-[var(--accent-blue)] text-[var(--accent-contrast)]'
                              : 'border-[var(--border-hover)]'
                          }`}
                        >
                          {isMergeSource && (
                            <svg
                              className="h-3 w-3"
                              fill="none"
                              stroke="currentColor"
                              viewBox="0 0 24 24"
                              strokeWidth="3"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              aria-hidden="true"
                            >
                              <path d="m5 13 4 4L19 7" />
                            </svg>
                          )}
                        </button>
                      )}

                      <span className="min-w-0 flex-1 truncate text-body-lg text-[var(--text-primary)]">
                        {item.name}
                      </span>
                      <span className="shrink-0 font-numeric text-caption tabular-nums text-[var(--text-tertiary)]">
                        {item.count}
                      </span>

                      {mergeTargetMode ? (
                        <button
                          type="button"
                          disabled={mergeSources.length === 0 || isMergeSource}
                          onClick={() => submitMerge(item.name)}
                          className={`shrink-0 rounded-md px-2 py-1 text-caption font-medium transition-colors ${
                            mergeSources.length === 0 || isMergeSource
                              ? 'cursor-not-allowed text-[var(--text-quaternary)]'
                              : 'text-[var(--accent-blue)] hover:bg-[rgba(var(--accent-blue-rgb),0.14)]'
                          }`}
                        >
                          合并到此
                        </button>
                      ) : (
                        <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity duration-120 group-hover/tag:opacity-100 group-focus-within/tag:opacity-100">
                          <button
                            type="button"
                            onClick={() => {
                              setMode({ kind: 'rename', tag: item.name });
                              setError(null);
                            }}
                            title={`重命名标签「${item.name}」`}
                            className="rounded-md px-2 py-1 text-caption text-[var(--text-tertiary)] hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)]"
                          >
                            重命名
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setMode({ kind: 'merge', sources: [item.name] });
                              setError(null);
                            }}
                            title={`把标签「${item.name}」合并到另一个标签`}
                            className="rounded-md px-2 py-1 text-caption text-[var(--text-tertiary)] hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)]"
                          >
                            合并
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setMode({ kind: 'delete', tag: item.name });
                              setError(null);
                            }}
                            title={`删除标签「${item.name}」`}
                            className="rounded-md px-2 py-1 text-caption text-[var(--text-tertiary)] hover:bg-[rgba(var(--accent-pink-rgb),0.12)] hover:text-[var(--accent-pink)]"
                          >
                            删除
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="border-t border-[var(--border-subtle)] px-6 py-3.5 flex items-center justify-between">
        <p className="text-micro text-[var(--text-quaternary)]">
          合并会保留目标标签的名字；删除只是移除标签，照片不会被改动。
        </p>
        <button
          type="button"
          onClick={onClose}
          className="shrink-0 rounded-lg border border-[var(--border-default)] px-4 py-1.5 text-caption font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] transition-colors"
        >
          关闭
        </button>
      </div>
    </ModalShell>
  );
};

export default TagManagerModal;
