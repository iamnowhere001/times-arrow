import React, { useCallback, useState } from 'react';
import { PhotoFilters, SortConfig, SortKey, ViewMode } from '@/types';
import { countAdvancedFilters } from '@/lib/filter/filters';
import { isElectronRuntime } from '@/lib/platform/runtime';
import FilterPanel from '@/components/filter/FilterPanel';
import SortControl from '@/components/layout/SortControl';
import UpdatePill, { type UpdatePillState } from '@/components/common/UpdatePill';
import { CullIcon, FunnelIcon } from '@/components/icons';

interface ToolbarProps {
  /** 统一导入：图片 / 视频文件与文件夹都能批量选择 */
  onImport: () => void;
  /** 进入挑片：逐张过当前视图，F 收藏 / X 标记待删 */
  onStartCulling?: () => void;
  viewMode: ViewMode;
  setViewMode: (mode: ViewMode) => void;
  isDetailsPaneOpen: boolean;
  setIsDetailsPaneOpen: (isOpen: boolean) => void;
  /** 图库是否有照片：空库时详情面板没有内容可展示，开关一并隐藏 */
  hasPhotos: boolean;
  isLeftPaneOpen: boolean;
  setIsLeftPaneOpen: (isOpen: boolean) => void;
  /**
   * 左栏收起时顶栏补位显示的「现在在看什么」。
   *
   * 侧栏展开时这件事由高亮行回答；收起后不补位，左上角就只剩一个开关按钮，
   * 用户会瞬时失去方位（这也是系统照片 App 收起侧栏后显示「人物 / 7 个项目」的原因）。
   */
  viewName?: string;
  /** 与 viewName 同行的数量，只在收起态出现 */
  viewCount?: number;
  /** 搜索关键词（文件名 / 相机 / 格式） */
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
   * 排序与网格缩放 —— 浏览设置。
   * 原先以浮动胶囊压在网格第一行照片上：既遮内容，又只有滚到顶才看得见。
   * 它们属于「怎么看」，和视图切换同级，因此常驻顶栏右区；缩放做成紧凑滑杆，
   * 最小窗口下也不收起，靠搜索框让出宽度而不是直接消失。
   */
  sortConfig: SortConfig;
  onSort: (key: SortKey) => void;
  /** 网格大小（0.5–2.0），与「显示 → 网格大小」共用同一份状态 */
  scale: number;
  onScaleChange: (scale: number) => void;
  /**
   * 筛选面板开合上报。
   * App 的全局快捷键需要据此让行：面板里的胶囊是普通按钮，
   * 不隔离的话按 Delete 会在面板之上再叠一个「移至回收站」确认框。
   */
  onFilterOpenChange?: (isOpen: boolean) => void;
  /** 左栏收起时补位显示的更新胶囊（展开时由侧栏顶带承担） */
  updatePill?: UpdatePillState;
}

/** macOS 风格的「添加」：文件夹 + 加号（导入文件与文件夹共用一个入口） */
const FolderPlusIcon = () => (
  <svg
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M3.5 7.5a2 2 0 0 1 2-2h3.8l1.9 2.2h7.3a2 2 0 0 1 2 2v8.8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V7.5z"></path>
    <path d="M8.5 13.5v4M6.5 15.5h4"></path>
  </svg>
);

const GridIcon = () => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <rect x="3" y="3" width="7" height="7" rx="1"></rect>
    <rect x="14" y="3" width="7" height="7" rx="1"></rect>
    <rect x="14" y="14" width="7" height="7" rx="1"></rect>
    <rect x="3" y="14" width="7" height="7" rx="1"></rect>
  </svg>
);

const ListIcon = () => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <line x1="8" y1="6" x2="21" y2="6"></line>
    <line x1="8" y1="12" x2="21" y2="12"></line>
    <line x1="8" y1="18" x2="21" y2="18"></line>
    <line x1="3" y1="6" x2="3.01" y2="6"></line>
    <line x1="3" y1="12" x2="3.01" y2="12"></line>
    <line x1="3" y1="18" x2="3.01" y2="18"></line>
  </svg>
);

/** macOS 标准「侧边栏」图标：圆角矩形 + 实心左侧面板（SF Symbol sidebar.left），
    收起 / 展开共用同一图标，状态由侧栏本身表达 */
const SidebarIcon = () => (
  <svg
    width="17"
    height="17"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M5 4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4V4H5Z" fill="currentColor" stroke="none"></path>
    <rect x="3" y="4" width="18" height="16" rx="2"></rect>
  </svg>
);

const PanelIcon = () => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
    <line x1="15" y1="3" x2="15" y2="21"></line>
  </svg>
);

/** 网格缩放：对角双向箭头，标识右区的滑杆调整的是缩略图大小 */
const ResizeIcon = ({ className = 'w-3.5 h-3.5' }: { className?: string }) => (
  <svg
    className={className}
    fill="none"
    stroke="currentColor"
    viewBox="0 0 24 24"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <polyline points="4 9 4 4 9 4"></polyline>
    <polyline points="20 15 20 20 15 20"></polyline>
    <line x1="4" y1="4" x2="10" y2="10"></line>
    <line x1="20" y1="20" x2="14" y2="14"></line>
  </svg>
);

const SearchIcon = ({ className = 'w-4 h-4' }: { className?: string }) => (
  <svg
    className={className}
    fill="none"
    stroke="currentColor"
    viewBox="0 0 24 24"
    strokeWidth="2"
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
const SOFT_ACTIVE =
  'border-[rgba(var(--accent-blue-rgb),0.32)] bg-[rgba(var(--accent-blue-rgb),0.15)] text-[var(--accent-blue)]';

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
  /** 顶带统一一条 40px 的高度，控件随之收成 28 / 32 两档 */
  const dim = size === 'sm' ? 'w-7 h-7' : 'w-8 h-8';
  const radius = size === 'sm' ? 'rounded-lg' : 'rounded-md';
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
        className={`relative z-10 flex items-center justify-center ${dim} ${radius} border border-transparent transition-[color,background-color,border-color,transform] duration-200 ${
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
          <div className="origin-top animate-popIn bg-[var(--bg-tooltip)] backdrop-blur-xl text-[var(--text-primary)] text-xs font-medium px-3 py-1.5 rounded-lg shadow-xl border border-[var(--border-subtle)] whitespace-nowrap">
            {title}
            <div className="absolute -top-1 left-1/2 transform -translate-x-1/2 w-2 h-2 bg-[var(--bg-tooltip)] rotate-45 border-l border-t border-[var(--border-subtle)]"></div>
          </div>
        </div>
      )}
    </div>
  );
};

/**
 * 顶栏主操作按钮：裸图标，不写字、不带底色。
 * 静止态与其余工具按钮同为中性灰，靠悬停反馈与原生 title 识别；
 * 完整语义留在 title / aria-label 上。
 */
const ActionButton: React.FC<{
  onClick: () => void;
  icon: React.ReactNode;
  title: string;
}> = ({ onClick, icon, title }) => (
  <button
    type="button"
    onClick={onClick}
    title={title}
    aria-label={title}
    className="flex items-center justify-center w-8 h-8 rounded-md shrink-0 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-glass-hover)] active:bg-[var(--bg-glass-active)] active:scale-[0.97] transition-[color,background-color,transform] duration-200"
  >
    <span className="shrink-0 flex items-center justify-center">{icon}</span>
  </button>
);

/**
 * 顶栏：三段式布局。
 * 左「侧栏开关 + 导入（+ 收起侧栏后的视图名）」→ 中「搜索 + 筛选」→
 * 右「排序 + 网格缩放 + 视图控制」。
 *
 * 顶栏只放「作用于当前视图」的东西：左区一处主操作（导入），右区是浏览设置
 * （排序 / 缩放）与视图开关（网格 / 列表、详情面板）。凡是不作用于当前视图的
 * ——相似照片、清空照片列表、快捷键帮助——一律归侧栏，那才是「除了整理照片之外的事」
 * 的归属。
 *
 * 排序与缩放上一版是压在网格第一行照片上的浮动胶囊：遮内容、只有滚到顶才看得见，
 * 还与「网格 / 列表」这对同级开关分居两处。现在合进顶栏右区，顶栏之下只留一条
 * 随上下文切换的情境条（见 ContextBar），杂志式的一排「工具条」到此收敛。
 *
 * 唯一的例外是左栏收起后的视图名：它不作用于视图，但正是视图的方位本身，
 * 缺席会让人不知道自己站在哪儿。
 */
const Toolbar: React.FC<ToolbarProps> = ({
  onImport,
  onStartCulling,
  viewMode,
  setViewMode,
  isDetailsPaneOpen,
  setIsDetailsPaneOpen,
  hasPhotos,
  isLeftPaneOpen,
  setIsLeftPaneOpen,
  viewName,
  viewCount,
  searchQuery,
  onSearchQueryChange,
  searchInputRef,
  filters,
  onFiltersChange,
  onResetFilters,
  filterOptions,
  hasVideos,
  sortConfig,
  onSort,
  scale,
  onScaleChange,
  onFilterOpenChange,
  updatePill,
}) => {
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const setFilterOpen = useCallback(
    (open: boolean) => {
      setIsFilterOpen(open);
      onFilterOpenChange?.(open);
    },
    [onFilterOpenChange]
  );
  const advancedFilterCount = countAdvancedFilters(filters);

  const hasMacTrafficLights = isElectronRuntime();

  return (
    <header
      className={`app-drag h-10 shrink-0 bg-transparent border-b border-[var(--border-subtle)] shadow-[var(--shadow-toolbar)] z-20 sticky top-0 ${
        !isLeftPaneOpen && hasMacTrafficLights ? 'pl-[78px] pr-3' : 'px-3'
      }`}
    >
      <div className="app-no-drag flex items-center gap-2 h-full">
        {/* ===== 左：主要导航与常用操作 ===== */}
        {/* 分组本身允许收缩（按钮各自 shrink-0）：收起左栏后这里要容纳视图名，窄窗口靠它截断 */}
        <div className="flex min-w-0 items-center gap-1.5">
          {/* 侧边栏开关：裸图标（与参考稿一致），靠悬停底色与 Tooltip 识别。
              不再常驻输入框式底座，避免和搜索框抢同一档视觉重量 */}
          <button
            type="button"
            onClick={() => setIsLeftPaneOpen(!isLeftPaneOpen)}
            title={isLeftPaneOpen ? '隐藏侧边栏' : '显示侧边栏'}
            aria-label={isLeftPaneOpen ? '隐藏侧边栏' : '显示侧边栏'}
            aria-expanded={isLeftPaneOpen}
            className="flex items-center justify-center w-8 h-8 rounded-md shrink-0 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-glass-hover)] active:bg-[var(--bg-glass-active)] active:scale-[0.97] transition-[color,background-color,transform] duration-200"
          >
            <SidebarIcon />
          </button>

          {/*
            收起左栏后的方位提示：当前视图名 + 数量，紧跟开关按钮 ——
            顺序与系统照片 App 一致（开关 → 我在哪 → 能做什么）。
            与「导入」之间一条细分隔线：前面回答方位，后面是动作，混在一起会被读成一串。
          */}
          {!isLeftPaneOpen && viewName && (
            <>
              <div className="flex min-w-0 shrink items-baseline gap-1.5">
                <span
                  className="truncate text-body font-semibold text-[var(--text-primary)]"
                  title={viewName}
                >
                  {viewName}
                </span>
                {typeof viewCount === 'number' && (
                  <span className="shrink-0 font-numeric text-xs tabular-nums text-[var(--text-tertiary)]">
                    {viewCount} 项
                  </span>
                )}
              </div>
              <span
                aria-hidden="true"
                className="mx-0.5 h-4 w-px shrink-0 bg-[var(--border-subtle)]"
              />
            </>
          )}

          <ActionButton
            onClick={onImport}
            icon={<FolderPlusIcon />}
            title="添加图片、视频或文件夹（可批量多选）"
          />

          {/* 挑片：核心是「逐张过」，入口不该只藏在选中后的情境条里。
              窄窗口只留图标，宽窗口带文字，和导入同处左区。 */}
          {onStartCulling && hasPhotos && (
            <button
              type="button"
              onClick={onStartCulling}
              title="挑片：逐张过片，F 收藏 / X 标记待删"
              aria-label="挑片"
              className="flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2 text-body font-medium text-[var(--text-secondary)] transition-colors duration-200 hover:bg-[var(--bg-glass-hover)] hover:text-[var(--accent-blue)] active:bg-[var(--bg-glass-active)]"
            >
              <CullIcon size={17} strokeWidth={1.9} />
              <span className="hidden lg:inline">挑片</span>
            </button>
          )}

          {/* 左栏收起后侧栏顶带一起消失，更新胶囊在这里补位，保证入口常驻 */}
          {!isLeftPaneOpen && updatePill && <UpdatePill {...updatePill} />}
        </div>

        {/* ===== 中：搜索（⌘F 聚焦，Esc 清空）+ 筛选 ===== */}
        <div className="flex-1 min-w-0 flex justify-center items-center gap-1.5 px-2">
          {/* 缩放控件常驻右区后，搜索框至少留 140px：窄窗先让它缩短，而不是被挤到只剩图标 */}
          <div className="relative w-full min-w-[140px] max-w-[300px] group transition-[max-width] duration-300 ease-entrance focus-within:max-w-[340px]">
            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-quaternary)] group-focus-within:text-[var(--accent-cyan)] transition-[color,transform] duration-200 group-focus-within:scale-110">
              <SearchIcon className="w-[15px] h-[15px]" />
            </span>
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchQueryChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  if (searchQuery) {
                    onSearchQueryChange('');
                  } else {
                    searchInputRef.current?.blur();
                  }
                } else if (e.key === 'Enter') {
                  searchInputRef.current?.blur();
                }
              }}
              className="w-full h-8 pl-9 pr-8 xl:pr-14 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-body text-[var(--text-primary)] placeholder-[var(--text-quaternary)] outline-hidden transition-[background-color,border-color,box-shadow] duration-200 focus:bg-[var(--bg-glass)] focus:border-[var(--accent-blue)] focus:ring-2 focus:ring-[rgba(var(--accent-blue-rgb),0.2)] hover:border-[var(--border-hover)]"
              placeholder="搜索照片、相机、格式…"
              aria-label="搜索照片"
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
              <span className="absolute right-2 top-1/2 -translate-y-1/2 hidden xl:flex items-center pointer-events-none transition-opacity duration-150 group-focus-within:opacity-0">
                <span className="kbd !h-[18px] !min-w-[18px] !px-1 !text-xs">⌘F</span>
              </span>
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
              className={`relative flex items-center justify-center w-8 h-8 rounded-md border border-transparent transition-all duration-200 ${
                advancedFilterCount > 0 || isFilterOpen
                  ? SOFT_ACTIVE
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-glass-hover)] active:bg-[var(--bg-glass-active)]'
              }`}
            >
              <FunnelIcon size={17} />
              {advancedFilterCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[15px] h-[15px] px-1 rounded-full bg-[var(--accent-blue)] text-[var(--accent-contrast)] text-xs font-semibold leading-[15px] text-center border border-[var(--bg-elevated)]">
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
                />
              </>
            )}
          </div>
        </div>

        {/* ===== 右：浏览设置与视图控制 ===== */}
        <div className="flex items-center gap-1 shrink-0">
          {/* 排序：紧凑下拉（当前字段 + 方向），不再用 5 个横排按钮 */}
          <SortControl sortConfig={sortConfig} onSort={onSort} />

          {/* 网格大小：滑杆 + 百分比常驻顶栏，和「显示 → 网格大小」共用同一份状态。
              百分比本身是复位按钮（点一下回到 100%）；列表视图下也允许调整，
              切回网格时立即生效，因此没有任何宽度断点会把它藏起来。 */}
          <div
            className="flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] pl-2 pr-1.5"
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
              className="w-9 shrink-0 text-right font-numeric text-xs tabular-nums text-[var(--text-tertiary)] transition-colors hover:text-[var(--accent-blue)]"
            >
              {Math.round(scale * 100)}%
            </button>
          </div>

          <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-[var(--border-subtle)]" />

          <div className="relative flex items-center gap-0.5 h-8 p-0.5 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)]">
            {/* 分段滑轨：选中态是一块会滑过去的琥珀底，而不是两个各自淡入的背景。
                几何与按钮同档（28×28 / 圆角 8 / 间距 2），切换时只有一块色在移动。 */}
            <span
              aria-hidden="true"
              className={`pointer-events-none absolute top-0.5 bottom-0.5 left-0.5 w-7 rounded-lg bg-[linear-gradient(135deg,rgba(var(--accent-blue-rgb),0.22),rgba(var(--accent-blue-rgb),0.12))] ring-1 ring-inset ring-[rgba(var(--accent-blue-rgb),0.32)] shadow-[0_1px_6px_-2px_rgba(var(--accent-blue-rgb),0.5)] transition-transform duration-300 ease-spring ${
                viewMode === 'list' ? 'translate-x-[30px]' : 'translate-x-0'
              }`}
            />
            <ToolButton
              onClick={() => setViewMode('grid')}
              icon={<GridIcon />}
              title="网格视图"
              active={viewMode === 'grid'}
              size="sm"
              flatActive
            />
            <ToolButton
              onClick={() => setViewMode('list')}
              icon={<ListIcon />}
              title="列表视图"
              active={viewMode === 'list'}
              size="sm"
              flatActive
            />
          </div>

          {hasPhotos && (
            <ToolButton
              onClick={() => setIsDetailsPaneOpen(!isDetailsPaneOpen)}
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
