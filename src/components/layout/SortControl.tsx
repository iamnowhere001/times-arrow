import React, { useEffect, useRef, useState } from 'react';
import { SortConfig, SortKey } from '@/types';

/** 与列表视图表头的排序键保持一致：同一个排序能力只维护一份选项 */
export const SORT_OPTIONS: Array<{ key: SortKey; label: string }> = [
  { key: 'dateTaken', label: '拍摄时间' },
  { key: 'dateModified', label: '修改时间' },
  { key: 'dateCreated', label: '创建时间' },
  { key: 'name', label: '名称' },
  { key: 'size', label: '大小' },
];

const SortIcon = ({ size = 15 }: { size?: number }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M7 4v16m0 0l-3-3m3 3l3-3" />
    <path d="M17 20V4m0 0l-3 3m3-3l3 3" />
  </svg>
);

const ChevronDown = () => (
  <svg
    width="10"
    height="10"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.4"
    strokeLinecap="round"
    strokeLinejoin="round"
    className="shrink-0 text-[var(--text-quaternary)]"
  >
    <polyline points="6 9 12 15 18 9" />
  </svg>
);

const SwapIcon = () => (
  <svg
    width="13"
    height="13"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className="shrink-0"
  >
    <polyline points="17 1 21 5 17 9" />
    <path d="M3 11V9a4 4 0 0 1 4-4h14" />
    <polyline points="7 23 3 19 7 15" />
    <path d="M21 13v2a4 4 0 0 1-4 4H3" />
  </svg>
);

interface SortControlProps {
  sortConfig: SortConfig;
  onSort: (key: SortKey) => void;
}

/**
 * 排序控件：紧凑下拉，替代原先横排的 5 个按钮。
 *
 * 横排按钮既占横向空间，又被塞进网格右上角的浮层压住第一行照片；
 * 收成一个「当前排序 + 方向」的按钮后，它才有资格常驻顶栏 ——
 * 排序是浏览设置，不该和照片抢位置，也不该随选中与否忽隐忽现。
 *
 * 点击当前项不改变方向（避免「想确认当前排序」反而把顺序翻掉），
 * 方向切换由菜单底部的「反转排序方向」单独承担。
 */
const SortControl: React.FC<SortControlProps> = ({ sortConfig, onSort }) => {
  const [isOpen, setIsOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    const handlePointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setIsOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('mousedown', handlePointerDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('mousedown', handlePointerDown);
    };
  }, [isOpen]);

  const current = SORT_OPTIONS.find((opt) => opt.key === sortConfig.key) ?? SORT_OPTIONS[0];
  const directionIcon = sortConfig.direction === 'asc' ? '↑' : '↓';
  const directionLabel = sortConfig.direction === 'asc' ? '升序' : '降序';

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        title={`排序：${current.label}（${directionLabel}）`}
        className={`flex h-8 items-center gap-1.5 rounded-[10px] border px-2 transition-all duration-200 active:scale-[0.97] ${
          isOpen
            ? 'border-[rgba(var(--accent-blue-rgb),0.32)] bg-[rgba(var(--accent-blue-rgb),0.15)] text-[var(--accent-blue)]'
            : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]'
        }`}
      >
        <SortIcon />
        <span className="hidden max-w-[64px] truncate text-[13px] font-medium xl:inline">
          {current.label}
        </span>
        <span className="text-[11px] font-semibold">{directionIcon}</span>
        <ChevronDown />
      </button>

      {isOpen && (
        <div
          role="menu"
          aria-label="排序方式"
          className="animate-popIn absolute right-0 top-full z-50 mt-1.5 w-44 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-tooltip)] p-1 shadow-2xl backdrop-blur-xl"
        >
          <div className="px-2 pb-1.5 pt-1 text-[11px] font-semibold tracking-wide text-[var(--text-quaternary)]">
            排序方式
          </div>
          {SORT_OPTIONS.map((opt) => {
            const active = opt.key === sortConfig.key;
            return (
              <button
                key={opt.key}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                onClick={() => {
                  if (!active) onSort(opt.key);
                  setIsOpen(false);
                }}
                className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] transition-colors duration-150 ${
                  active
                    ? 'bg-[rgba(var(--accent-blue-rgb),0.14)] font-medium text-[var(--accent-blue)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                <span className="flex-1">{opt.label}</span>
                {active && <span className="text-[11px] font-semibold">{directionIcon}</span>}
              </button>
            );
          })}

          <div className="my-1 h-px bg-[var(--border-subtle)]" />
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onSort(sortConfig.key);
              setIsOpen(false);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)]"
          >
            <SwapIcon />
            反转排序方向
          </button>
        </div>
      )}
    </div>
  );
};

export default SortControl;
