import React, { useCallback, useMemo, useState } from 'react';
import { PhotoFilters } from '@/types';
import { countAdvancedFilters } from '@/lib/filter/filters';
import { recentConditions } from '@/lib/filter/recentConditions';
import { applyViewCondition } from '@/lib/state/view';
import {
  analyzeSearchDraft,
  applySearchSuggestion,
  recordSearchTerm,
} from '@/lib/filter/searchSuggest';
import { isElectronRuntime } from '@/lib/platform/runtime';
import { useLayout } from '@/hooks/useLayout';
import { useEffectiveLayout } from '@/hooks/useEffectiveLayout';
import { layoutActions } from '@/lib/state/layout';
import FilterPanel from '@/components/filter/FilterPanel';
import UpdatePill, { type UpdatePillState } from '@/components/common/UpdatePill';
import { FunnelIcon } from '@/components/icons';
import Glyph from '@/components/common/Glyph';
import ActivityIndicator from '@/components/common/ActivityIndicator';
import SidebarToggleButton from '@/components/layout/SidebarToggleButton';
import ViewControls from '@/components/layout/ViewControls';
import type { SortConfig, SortKey, ViewMode } from '@/types';

interface ToolbarProps {
  /** 图库是否有照片：空库时详情面板没有内容可展示，开关一并隐藏 */
  hasPhotos: boolean;
  /** 搜索关键词（文件名 / 相机 / 标签） */
  searchQuery: string;
  onSearchQueryChange: (query: string) => void;
  /** ⌘F 聚焦搜索框 */
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  /** 可组合筛选条件（N3） */
  filters: PhotoFilters;
  onFiltersChange: (patch: Partial<PhotoFilters>) => void;
  onResetFilters: () => void;
  /** 筛选面板的可选项（相机 / 格式 / 标签），来自当前库 */
  filterOptions: { cameras: string[]; formats: string[]; tags: string[] };
  /** 库中是否含视频：决定筛选面板是否展示时长条件 */
  hasVideos: boolean;
  /**
   * 筛选面板开合上报。
   * App 的全局快捷键需要据此让行：面板里的胶囊是普通按钮，
   * 不隔离的话按 Delete 会在面板之上再叠一个「移至废纸篓」确认框。
   */
  onFilterOpenChange?: (isOpen: boolean) => void;
  /** 左栏收起时补位显示的更新胶囊（展开时由侧栏顶带承担） */
  updatePill?: UpdatePillState;
  /**
   * 默认态的内嵌轴：视图标题 + 计数 + 浏览控制。
   * 顶栏与情境条合成一条 48px 后，「我在看什么」与「怎么看」都落进这一行；
   * 只有进入选中态或收窄态时，情境条才作为第二行滑出来。
   * 空库（没有照片也没有上下文）时传 null，整条轴不出现。
   */
  inlineView?: {
    title: string;
    count: number;
    sortConfig: SortConfig;
    onSort: (key: SortKey) => void;
    scale: number;
    onScaleChange: (scale: number) => void;
    viewMode: ViewMode;
    setViewMode: (mode: ViewMode) => void;
  } | null;
}

/** 工具栏用的其他图标（侧栏开关已收敛到 layout/SidebarToggleButton） */
const PanelIcon = () => (
  <Glyph size={16}>
    <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
    <line x1="15" y1="3" x2="15" y2="21"></line>
  </Glyph>
);

const SearchIcon = ({ className = 'w-4 h-4' }: { className?: string }) => (
  <svg
    className={className}
    fill="none"
    stroke="currentColor"
    viewBox="0 0 24 24"
    strokeWidth="1.7"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <circle cx="11" cy="11" r="8"></circle>
    <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
  </svg>
);

interface ToolButtonProps {
  onClick: () => void;
  icon: React.ReactNode;
  title: string;
  /** 开关型按钮的选中态 */
  active?: boolean;
  danger?: boolean;
  disabled?: boolean;
  /**
   * 悬停时呈现的语义色。
   * 静止态统一为中性灰，靠悬停变色与 Tooltip 识别，避免一排图标五颜六色。
   */
  hoverColor?: string;
  size?: 'sm' | 'md';
  /**
   * 由外部分段控件承担选中底色时，按钮只负责「变琥珀」。
   * 用在外观 / 网格·列表这类分段控件里：底色由背后一块滑动的指示器统一绘制，
   * 按钮各自上底色会让切换变成两次淡入，而不是一次滑移。
   */
  flatActive?: boolean;
}

/**
 * 顶带内的「软激活」：浅琥珀底 + 琥珀图标 + 一圈细边框。
 *
 * 顶栏不放实心色块 —— 一旦出现一个，眼睛就不知道该先落在哪儿。
 * 分段控件（视图 / 外观）与独立开关（筛选 / 详情）共用这套选中语言，
 * 既标出「已开启」，又不压过其余功能。
 *
 * 边框放在 SOFT_ACTIVE 里、由各处的基类预置 `border-transparent`：
 * 这样选中与未选中共用同一套盒模型，切换时不会有 1px 的跳动。
 */
const SOFT_ACTIVE = 'border-[var(--select-border)] bg-[var(--select-bg)] text-[var(--select-icon)]';

const ToolButton: React.FC<ToolButtonProps> = ({
  onClick,
  icon,
  title,
  active,
  danger,
  disabled,
  hoverColor,
  size = 'md',
  flatActive = false,
}) => {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const highlighted = hovered || focused;
  const showTooltip = highlighted && !disabled;
  /** 顶带统一 48px 的高度，控件随之收成 28 / 32 两档；圆角不超过高度的三分之一 */
  const dim = size === 'sm' ? 'w-7 h-7' : 'w-8 h-8';
  const radius = size === 'sm' ? 'rounded-sm' : 'rounded-md';
  const tint = !disabled && !active && !danger && highlighted ? hoverColor : undefined;

  return (
    <div className="relative shrink-0">
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        aria-label={title}
        className={`relative z-10 flex items-center justify-center ${dim} ${radius} border border-transparent transition-[color,background-color,border-color,transform] duration-180 ${
          disabled
            ? 'opacity-30 cursor-not-allowed text-[var(--text-quaternary)]'
            : danger
              ? 'text-[var(--accent-pink)] hover:bg-[rgba(var(--accent-pink-rgb),0.12)] active:bg-[rgba(var(--accent-pink-rgb),0.2)]'
              : active
                ? flatActive
                  ? 'text-[var(--accent-blue)]'
                  : SOFT_ACTIVE
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-glass-hover)] active:bg-[var(--bg-glass-active)]'
        } ${disabled ? '' : 'active:scale-[0.94]'}`}
        style={tint ? { color: tint } : undefined}
      >
        {icon}
      </button>

      {showTooltip && (
        <div className="absolute top-full mt-2 left-1/2 transform -translate-x-1/2 z-50 pointer-events-none">
          <div className="glass-surface glass-surface--strong origin-top animate-popIn text-[var(--text-primary)] text-caption font-medium px-3 py-1.5 rounded-lg whitespace-nowrap">
            {title}
            <div className="absolute -top-1 left-1/2 transform -translate-x-1/2 w-2 h-2 bg-[var(--glass-tint-strong)] rotate-45 border-l border-t border-[var(--glass-stroke)]"></div>
          </div>
        </div>
      )}
    </div>
  );
};

/**
 * 顶栏：三段式布局。
 * 左「侧栏开关」→ 中「搜索 + 筛选」→ 右「详情面板」。
 *
 * 顶栏只放「作用于整个应用」的东西：搜索与筛选是入口，详情开关是整窗布局。
 * 排序、网格缩放与网格 / 列表切换回答的是「怎么看当前这批照片」，
 * 已经下沉到情境条右端（见 ViewControls），和「我在看什么」排在同一条阅读线上。
 * 导入、挑片、相似照片、清空照片列表等动作仍归侧栏 / 菜单。
 */
const Toolbar: React.FC<ToolbarProps> = ({
  hasPhotos,
  searchQuery,
  onSearchQueryChange,
  searchInputRef,
  filters,
  onFiltersChange,
  onResetFilters,
  filterOptions,
  hasVideos,
  onFilterOpenChange,
  updatePill,
  inlineView,
}) => {
  // 左右栏的开合属于布局域：工具栏直接订阅，不再由 App 逐层转发。
  // 侧栏可见性走派生结果（窄窗自动让位）；开关动作也走同一份派生，
  // 否则窄窗下点「显示侧栏」会写回 leftPaneOpen=true 却仍然被派生收起，像点了没反应。
  const { detailsPaneOpen: isDetailsPaneOpen } = useLayout();
  const { sidebarVisible: isLeftPaneOpen, toggleSidebar } = useEffectiveLayout(true);
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const setFilterOpen = useCallback(
    (open: boolean) => {
      setIsFilterOpen(open);
      onFilterOpenChange?.(open);
    },
    [onFilterOpenChange]
  );
  const advancedFilterCount = countAdvancedFilters(filters);

  /**
   * 搜索建议：解析器认识 `camera:` 与 `2024-06`，但用户只从 placeholder 里见过两个例子。
   * 这里把同一份语法反过来讲给输入框 —— 空输入时教一遍条件、填值时按库里真实机型补全、
   * 不认识的前缀显式说出来（`tag:` 目前会静默退化成关键词匹配，那是最难自查的失败）。
   * 纯逻辑在 `lib/filter/searchSuggest`，组件只负责面板与键盘。
   */
  const [isSuggestOpen, setIsSuggestOpen] = useState(false);
  const [activeSuggestion, setActiveSuggestion] = useState(0);
  const analysis = useMemo(
    () => analyzeSearchDraft(searchQuery, { cameras: filterOptions.cameras }),
    [searchQuery, filterOptions.cameras]
  );
  /** 键盘只在「能应用」的项上走：教学项点不动，就不该被 Enter 选中 */
  const applicable = useMemo(
    () => analysis.suggestions.filter((item) => item.insert !== undefined),
    [analysis.suggestions]
  );
  const showSuggestions = isSuggestOpen && analysis.suggestions.length > 0;
  const activeSuggestionId = showSuggestions ? applicable[activeSuggestion]?.id : undefined;

  const applySuggestionAt = useCallback(
    (index: number) => {
      const suggestion = applicable[index];
      if (!suggestion) return;
      onSearchQueryChange(applySearchSuggestion(searchQuery, suggestion));
      setActiveSuggestion(0);
      // 应用后焦点留在输入框：接着补下一个条件，而不是被丢到网格上
      searchInputRef.current?.focus();
    },
    [applicable, onSearchQueryChange, searchQuery, searchInputRef]
  );

  const hasMacTrafficLights = isElectronRuntime();

  return (
    <header
      className={`app-drag h-12 shrink-0 bg-transparent border-b border-[var(--border-subtle)] shadow-[var(--shadow-toolbar)] z-20 sticky top-0 ${
        !isLeftPaneOpen && hasMacTrafficLights ? 'pl-[var(--sidebar-safe-left)] pr-3' : 'px-3'
      }`}
    >
      <div className="app-no-drag flex items-center gap-2 h-full">
        {/* ===== 左：侧栏开关（+ 收起后的更新胶囊） ===== */}
        {/* 分组允许收缩、按钮各自 shrink-0：收起左栏后空出的宽度归搜索框 */}
        <div className="flex min-w-0 items-center gap-1.5">
          {/* 侧栏开关：与整页视图顶栏共用同一枚按钮，保证跨模块位置与语义一致 */}
          <SidebarToggleButton isOpen={isLeftPaneOpen} onToggle={toggleSidebar} />

          {/* 默认态：方位（我在看什么）就写在开关右侧，不再另占一行。
              收窄 / 选中时由下方情境条接管这一句，这里让位。 */}
          {inlineView && (
            <div className="ml-1 flex min-w-0 items-baseline gap-2">
              <span
                className="truncate text-subhead font-semibold tracking-[-0.01em] text-[var(--text-primary)]"
                title={inlineView.title}
              >
                {inlineView.title}
              </span>
              <span className="shrink-0 whitespace-nowrap font-numeric text-caption tabular-nums text-[var(--text-tertiary)]">
                {inlineView.count} 项
              </span>
            </div>
          )}
          {/* 左栏收起后侧栏顶带一起消失，更新胶囊在这里补位，入口保持常驻。 */}
          {!isLeftPaneOpen && updatePill && <UpdatePill {...updatePill} />}
        </div>

        {/* ===== 中：搜索（⌘F 聚焦，Esc 清空）+ 筛选 ===== */}
        <div className="flex-1 min-w-0 flex justify-center items-center gap-1.5 px-2">
          {/* 搜索框：随时可用但不抢位 —— 默认 260，聚焦时舒展到 400 */}
          <div className="relative w-full min-w-[140px] max-w-[260px] group transition-[max-width] duration-240 ease-out focus-within:max-w-[400px]">
            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-quaternary)] group-focus-within:text-[var(--text-secondary)] transition-colors duration-120">
              <SearchIcon className="w-[15px] h-[15px]" />
            </span>
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => {
                onSearchQueryChange(e.target.value);
                setActiveSuggestion(0);
                setIsSuggestOpen(true);
              }}
              onFocus={() => setIsSuggestOpen(true)}
              onBlur={(e) => {
                // 焦点落进建议面板（用户去点某一项）时不关闭，否则 mousedown 就把面板拆了
                const next = e.relatedTarget;
                if (next instanceof Node && e.currentTarget.parentElement?.contains(next)) return;
                setIsSuggestOpen(false);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  if (isSuggestOpen) {
                    setIsSuggestOpen(false);
                  } else if (searchQuery) {
                    onSearchQueryChange('');
                  } else {
                    searchInputRef.current?.blur();
                  }
                  return;
                }
                if (showSuggestions && applicable.length > 0) {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setActiveSuggestion((index) => (index + 1) % applicable.length);
                    return;
                  }
                  if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setActiveSuggestion(
                      (index) => (index - 1 + applicable.length) % applicable.length
                    );
                    return;
                  }
                  if (e.key === 'Tab' || e.key === 'Enter') {
                    e.preventDefault();
                    applySuggestionAt(activeSuggestion);
                    return;
                  }
                }
                if (e.key === 'Enter') {
                  // 没有候选可用时 Enter 仍是「搜完就走」：顺手记住这个词，下次开头就有
                  recordSearchTerm(searchQuery);
                  setIsSuggestOpen(false);
                  searchInputRef.current?.blur();
                }
              }}
              className="w-full h-8 pl-9 pr-8 xl:pr-14 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-body text-[var(--text-primary)] placeholder-[var(--text-quaternary)] outline-hidden transition-[background-color,border-color,box-shadow] duration-120 focus:bg-[var(--bg-glass)] focus:border-[var(--accent-blue)] focus:ring-2 focus:ring-[rgba(var(--accent-blue-rgb),0.2)] hover:border-[var(--border-hover)]"
              placeholder="搜索名称、相机、标签，支持 camera: / 2024-06"
              aria-label="搜索照片"
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={showSuggestions}
              aria-controls="search-suggestions"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => {
                  onSearchQueryChange('');
                  searchInputRef.current?.focus();
                }}
                className="animate-popIn absolute right-1 top-1/2 -translate-y-1/2 flex items-center justify-center w-6 h-6 rounded-full text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-glass-hover)] transition-colors"
                title="清除搜索"
                aria-label="清除搜索"
              >
                <svg
                  className="w-3 h-3"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                  strokeWidth="2.5"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M6 18L18 6M6 6l12 12"
                  ></path>
                </svg>
              </button>
            ) : (
              <span className="absolute right-2 top-1/2 -translate-y-1/2 hidden xl:flex items-center pointer-events-none transition-opacity duration-120 group-focus-within:opacity-0">
                <span className="kbd !h-[18px] !min-w-[18px] !px-1 !text-caption">⌘F</span>
              </span>
            )}

            {/* 建议面板：语法教学 + 值补全 + 未知条件说明。
                只有「能应用」的项是按钮；说明项不给可点外观 —— 点了没反应比没有更糟。 */}
            {showSuggestions && (
              <div
                id="search-suggestions"
                role="listbox"
                aria-label="搜索建议"
                className="glass-surface glass-surface--strong absolute left-0 top-full z-50 mt-2 w-[336px] max-w-[calc(100vw-24px)] rounded-lg p-1.5 animate-fadeIn"
                onMouseDown={(event) => event.preventDefault()}
              >
                <ul className="space-y-0.5">
                  {analysis.suggestions.map((suggestion) => {
                    const canApply = suggestion.insert !== undefined;
                    const highlighted = canApply && suggestion.id === activeSuggestionId;
                    return (
                      <li key={suggestion.id}>
                        {canApply ? (
                          <button
                            type="button"
                            role="option"
                            aria-selected={highlighted}
                            onMouseEnter={() => {
                              const target = applicable.findIndex(
                                (item) => item.id === suggestion.id
                              );
                              if (target >= 0) setActiveSuggestion(target);
                            }}
                            onClick={() => {
                              const target = applicable.findIndex(
                                (item) => item.id === suggestion.id
                              );
                              if (target >= 0) applySuggestionAt(target);
                            }}
                            className={`flex w-full items-baseline gap-2 rounded-sm px-2.5 py-1.5 text-left transition-colors duration-120 hover:bg-[var(--bg-glass-hover)] ${
                              highlighted ? 'bg-[var(--bg-glass-hover)]' : ''
                            }`}
                          >
                            <span className="truncate text-body text-[var(--text-primary)]">
                              {suggestion.label}
                            </span>
                            {suggestion.hint && (
                              <span className="ml-auto shrink-0 text-micro text-[var(--text-tertiary)]">
                                {suggestion.hint}
                              </span>
                            )}
                          </button>
                        ) : (
                          <div className="flex items-baseline gap-2 rounded-sm px-2.5 py-1.5">
                            <span className="truncate text-body text-[var(--text-secondary)]">
                              {suggestion.label}
                            </span>
                            {suggestion.hint && (
                              <span className="ml-auto shrink-0 text-micro text-[var(--text-tertiary)]">
                                {suggestion.hint}
                              </span>
                            )}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
                <p className="px-2.5 pb-0.5 pt-1 text-micro text-[var(--text-quaternary)]">
                  ↑↓ 选择 · Enter 应用 · Esc 关闭
                </p>
              </div>
            )}
          </div>

          {/* 筛选入口：角标只统计「高级条件」（日期/相机/格式/大小/时长），
              收藏与媒体类型在侧栏已有一眼可见的选中态，不重复计数 */}
          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => setFilterOpen(!isFilterOpen)}
              title="筛选条件"
              aria-label="筛选条件"
              aria-expanded={isFilterOpen}
              aria-controls="advanced-filters"
              className={`relative flex items-center justify-center w-8 h-8 rounded-md border border-transparent transition-colors duration-120 ${
                advancedFilterCount > 0 || isFilterOpen
                  ? SOFT_ACTIVE
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-glass-hover)] active:bg-[var(--bg-glass-active)]'
              }`}
            >
              <FunnelIcon size={17} />
              {advancedFilterCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[15px] h-[15px] px-1 rounded-full bg-[var(--accent-blue)] text-[var(--accent-contrast)] font-numeric text-body font-semibold leading-[15px] text-center border border-[var(--bg-elevated)]">
                  {advancedFilterCount}
                </span>
              )}
            </button>

            {isFilterOpen && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setFilterOpen(false)} />
                <FilterPanel
                  filters={filters}
                  onChange={onFiltersChange}
                  onReset={onResetFilters}
                  options={filterOptions}
                  hasVideos={hasVideos}
                  onClose={() => setFilterOpen(false)}
                  recentConditions={recentConditions()}
                  onApplyCondition={(condition) =>
                    applyViewCondition(condition.query, condition.filters)
                  }
                />
              </>
            )}
          </div>
        </div>

        {/* ===== 右：浏览控制 + 活动 + 详情面板开关 =====
            排序 / 缩放 / 网格与列表切换在默认态就落在这条轴的最右端：
            一行里同时回答「在看什么」与「怎么看」，下方不再多一条常驻横条。 */}
        <div className="flex shrink-0 items-center gap-1">
          {inlineView && (
            <div className="hidden md:flex">
              <ViewControls
                sortConfig={inlineView.sortConfig}
                onSort={inlineView.onSort}
                scale={inlineView.scale}
                onScaleChange={inlineView.onScaleChange}
                viewMode={inlineView.viewMode}
                setViewMode={inlineView.setViewMode}
              />
            </div>
          )}
          <ActivityIndicator />
          {hasPhotos && (
            <ToolButton
              onClick={() => layoutActions.setDetailsPaneOpen(!isDetailsPaneOpen)}
              icon={<PanelIcon />}
              title={isDetailsPaneOpen ? '收起详情面板' : '展开详情面板'}
              active={isDetailsPaneOpen}
            />
          )}
        </div>
      </div>
    </header>
  );
};

// 与 Sidebar 同理：工具栏不需要随「点选 / QuickLook」等高频状态重渲染。
export default React.memo(Toolbar);
