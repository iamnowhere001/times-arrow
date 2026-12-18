import type { DuplicateListFilter } from '@/lib/duplicate/decisionSession';

export interface DuplicateFilterCounts {
  all: number;
  pending: number;
  identical: number;
  similar: number;
  risky: number;
}

interface DuplicateFilterBarProps {
  searchQuery: string;
  onSearchQueryChange: (value: string) => void;
  listFilter: DuplicateListFilter;
  onListFilterChange: (filter: DuplicateListFilter) => void;
  counts: DuplicateFilterCounts;
  /** 搜索 + 筛选后当前显示的组数 */
  shownCount: number;
  /** 当前搜索 / 筛选前的总组数 */
  totalGroups: number;
  onClearFilters: () => void;
}

const FILTER_OPTIONS: ReadonlyArray<{
  value: DuplicateListFilter;
  label: string;
  hint: string;
}> = [
  { value: 'all', label: '全部', hint: '显示全部重复组' },
  { value: 'pending', label: '待处理', hint: '只看还没有做决定的组；处理完的组会收起' },
  {
    value: 'identical',
    label: '指纹一致',
    hint: '内容指纹一致、无需解码的组：最安全，可优先批量清理',
  },
  { value: 'similar', label: '画面相似', hint: '几乎相同或相似的组，删除前建议并排对比' },
  {
    value: 'risky',
    label: '有更大副本',
    hint: '推荐项的分辨率或体积明显更低，一键清理会主动跳过的组',
  },
];

/**
 * 重复照片列表的搜索与筛选工具条。
 *
 * 100 / 1000 张重复照片时，用户首先要能缩小范围：按可信度（指纹一致 / 画面相似）、
 * 按风险（有更大副本）、按处理进度（待处理）筛选，或用文件名 / 文件夹搜索。
 * 筛选只影响列表展示，不会偷偷改变「只留每组推荐项」的批量作用域。
 */
export default function DuplicateFilterBar({
  searchQuery,
  onSearchQueryChange,
  listFilter,
  onListFilterChange,
  counts,
  shownCount,
  totalGroups,
  onClearFilters,
}: DuplicateFilterBarProps) {
  const hasActiveFilter = listFilter !== 'all' || searchQuery.trim().length > 0;

  return (
    <div className="mx-4 mb-2 shrink-0 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-glass)] px-2.5 py-1.5">
      <div className="relative min-w-[150px] flex-1 sm:w-[210px] sm:flex-none">
        <svg
          className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--text-tertiary)]"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
        <input
          type="text"
          value={searchQuery}
          onChange={(event) => onSearchQueryChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && searchQuery) {
              event.preventDefault();
              event.stopPropagation();
              onSearchQueryChange('');
            }
          }}
          placeholder="搜索文件名 / 文件夹"
          aria-label="搜索重复照片的文件名或文件夹"
          className="h-7 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] pl-7 pr-6 text-caption text-[var(--text-primary)] placeholder:text-[var(--text-quaternary)] outline-hidden transition-colors focus:border-[rgba(var(--accent-blue-rgb),0.5)]"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => onSearchQueryChange('')}
            aria-label="清除搜索"
            title="清除搜索"
            className="absolute right-1 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-md text-caption text-[var(--text-tertiary)] transition-colors hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)]"
          >
            ✕
          </button>
        )}
      </div>

      <div
        role="group"
        aria-label="筛选重复组"
        className="flex flex-wrap items-center gap-0.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-0.5"
      >
        {FILTER_OPTIONS.map((option) => {
          const active = listFilter === option.value;
          const count = counts[option.value];
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={active}
              title={option.hint}
              onClick={() => onListFilterChange(option.value)}
              className={`rounded-md px-2 py-1 text-caption transition-colors whitespace-nowrap ${
                active
                  ? 'bg-[rgba(var(--accent-blue-rgb),0.16)] font-medium text-[var(--accent-blue)]'
                  : 'text-[var(--text-tertiary)] hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-secondary)]'
              }`}
            >
              {option.label}
              <span className="ml-1 tabular-nums opacity-70">{count}</span>
            </button>
          );
        })}
      </div>

      {hasActiveFilter && (
        <button
          type="button"
          onClick={onClearFilters}
          className="rounded-lg px-2 py-1 text-caption text-[var(--text-tertiary)] transition-colors hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] whitespace-nowrap"
        >
          清除筛选
        </button>
      )}

      <span className="ml-auto text-micro tabular-nums text-[var(--text-tertiary)] whitespace-nowrap">
        显示 <span className="text-[var(--text-secondary)]">{shownCount}</span> / {totalGroups} 组
      </span>
    </div>
  );
}
