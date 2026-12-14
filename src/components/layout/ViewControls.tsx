import type { ReactNode } from 'react';
import type { SortConfig, SortKey, ViewMode } from '@/types';
import SortControl from '@/components/layout/SortControl';
import Glyph from '@/components/common/Glyph';

interface ViewControlsProps {
  sortConfig: SortConfig;
  onSort: (key: SortKey) => void;
  /** 网格大小（0.5–2.0），与「显示 → 网格大小」共用同一份状态 */
  scale: number;
  onScaleChange: (scale: number) => void;
  viewMode: ViewMode;
  setViewMode: (mode: ViewMode) => void;
}

const GridIcon = () => (
  <Glyph size={16}>
    <rect x="3" y="3" width="7" height="7" rx="1"></rect>
    <rect x="14" y="3" width="7" height="7" rx="1"></rect>
    <rect x="14" y="14" width="7" height="7" rx="1"></rect>
    <rect x="3" y="14" width="7" height="7" rx="1"></rect>
  </Glyph>
);

const ListIcon = () => (
  <Glyph size={16}>
    <line x1="8" y1="6" x2="21" y2="6"></line>
    <line x1="8" y1="12" x2="21" y2="12"></line>
    <line x1="8" y1="18" x2="21" y2="18"></line>
    <line x1="3" y1="6" x2="3.01" y2="6"></line>
    <line x1="3" y1="12" x2="3.01" y2="12"></line>
    <line x1="3" y1="18" x2="3.01" y2="18"></line>
  </Glyph>
);

/** 网格缩放：对角双向箭头，标识滑杆调整的是缩略图大小 */
const ResizeIcon = ({ className = 'w-3.5 h-3.5' }: { className?: string }) => (
  <svg
    className={className}
    fill="none"
    stroke="currentColor"
    viewBox="0 0 24 24"
    strokeWidth="1.7"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <polyline points="4 9 4 4 9 4"></polyline>
    <polyline points="20 15 20 20 15 20"></polyline>
    <line x1="4" y1="4" x2="10" y2="10"></line>
    <line x1="20" y1="20" x2="14" y2="14"></line>
  </svg>
);

const ViewModeButton = ({
  active,
  onClick,
  title,
  icon,
}: {
  active: boolean;
  onClick: () => void;
  title: string;
  icon: ReactNode;
}) => (
  <button
    type="button"
    onClick={onClick}
    title={title}
    aria-label={title}
    aria-pressed={active}
    className={`relative z-10 flex h-7 w-7 items-center justify-center rounded-lg transition-colors duration-150 ${
      active
        ? 'text-[var(--accent-blue)]'
        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
    }`}
  >
    {icon}
  </button>
);

/**
 * 浏览控制组：排序 / 网格缩放 / 网格与列表切换。
 *
 * 这一组回答的是「怎么看」，与情境条里的「我在看什么」是同一条横向阅读线；
 * 原先挤在顶栏右区，和搜索、筛选、详情开关混在一起，顶栏同时承担全局入口与视图设置。
 * 现在顶栏只留全局动作，浏览控制回到视图条右端，窗口变窄时先收起缩放滑杆。
 */
const ViewControls = ({
  sortConfig,
  onSort,
  scale,
  onScaleChange,
  viewMode,
  setViewMode,
}: ViewControlsProps) => (
  <div className="flex shrink-0 items-center gap-1">
    <SortControl sortConfig={sortConfig} onSort={onSort} />

    <div
      className="hidden h-8 shrink-0 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] pl-2 pr-1.5 lg:flex"
      title="网格大小（⌘+ / ⌘− / ⌘0）"
    >
      <ResizeIcon className="h-3.5 w-3.5 shrink-0 text-[var(--text-tertiary)]" />
      <input
        type="range"
        min="0.5"
        max="2"
        step="0.1"
        value={scale}
        onChange={(e) => onScaleChange(parseFloat(e.target.value))}
        className="w-12 xl:w-16 cursor-pointer appearance-none rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgba(var(--accent-blue-rgb),0.45)]"
        aria-label="网格大小"
      />
      <button
        type="button"
        onClick={() => onScaleChange(1)}
        title="恢复 100% 网格大小"
        aria-label={`网格大小 ${Math.round(scale * 100)}%，点击恢复 100%`}
        className="w-9 shrink-0 text-right font-numeric text-caption tabular-nums text-[var(--text-tertiary)] transition-colors hover:text-[var(--accent-blue)]"
      >
        {Math.round(scale * 100)}%
      </button>
    </div>

    <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-[var(--border-subtle)]" />

    <div className="relative flex h-8 items-center gap-0.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] p-0.5">
      {/* 分段滑轨：选中态是一块会滑过去的琥珀底，而不是两个各自淡入的背景。
          几何与按钮同档（28×28 / 圆角 8 / 间距 2），切换时只有一块色在移动。 */}
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute top-0.5 bottom-0.5 left-0.5 w-7 rounded-lg bg-[var(--select-bg)] ring-1 ring-inset ring-[var(--select-border)] shadow-[0_1px_4px_-2px_rgba(var(--accent-blue-rgb),0.35)] transition-transform duration-300 ease-spring ${
          viewMode === 'list' ? 'translate-x-[30px]' : 'translate-x-0'
        }`}
      />
      <ViewModeButton
        onClick={() => setViewMode('grid')}
        icon={<GridIcon />}
        title="网格视图"
        active={viewMode === 'grid'}
      />
      <ViewModeButton
        onClick={() => setViewMode('list')}
        icon={<ListIcon />}
        title="列表视图"
        active={viewMode === 'list'}
      />
    </div>
  </div>
);

export default ViewControls;
