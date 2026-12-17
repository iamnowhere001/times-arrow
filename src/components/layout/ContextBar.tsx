import React from 'react';
import type { PhotoFilters, SortConfig, SortKey, ViewMode } from '@/types';
import { buildViewContext, type ViewContextChip } from '@/lib/filter/viewContext';
import { FunnelIcon } from '@/components/icons';
import Glyph from '@/components/common/Glyph';
import ViewControls from '@/components/layout/ViewControls';
import BatchTagMenu from '@/components/layout/BatchTagMenu';
import type { RankedTag, TagOperation } from '@/lib/tags/tagOperations';

interface ContextBarProps {
  /**
   * 默认态最左侧的「我在看什么」。
   * 与侧栏高亮行同名（见 `libraryViewName`）：同一处视图不允许有两种叫法。
   */
  viewTitle: string;
  visibleCount: number;
  totalCount: number;

  /* ---- 浏览控制：排序 / 缩放 / 网格与列表 ----
   * 「怎么看」与「在看什么」是同一条任务线上的两半：视图条左侧回答范围，
   * 右侧回答呈现方式。因此它们不留在顶栏，也不做成悬浮在照片上的胶囊。 */
  sortConfig: SortConfig;
  onSort: (key: SortKey) => void;
  scale: number;
  onScaleChange: (scale: number) => void;
  viewMode: ViewMode;
  setViewMode: (mode: ViewMode) => void;

  /* ---- 位置：来源 › 文件夹，独立于条件 ---- */
  /** 当前面包屑；未按位置收窄时为 null */
  locationLabel?: string | null;
  /** 还能不能返回上一级（来源根之上没有上级） */
  locationCanGoUp?: boolean;
  onGoUpLocation?: () => void;
  onClearLocation?: () => void;

  /* ---- 筛选态 ---- */
  filters: PhotoFilters;
  /** 搜索词也要进条件条，否则「收藏夹里还叠着搜索」看不见 */
  searchQuery: string;
  /** 结果里有拼音命中的中文词时的解释（如「按拼音匹配：旅行」）；无则不显示 */
  searchHint?: string | null;
  /** 当前筛选恰好等于某智能相簿的条件时，显示相簿名 */
  activeAlbumName?: string;
  /** 单条筛选条件的清除补丁 */
  onPatch: (patch: Partial<PhotoFilters>) => void;
  /** 只清筛选（保留搜索词）：点「相簿」chip 时用 */
  onResetFilters: () => void;
  /** 只清搜索词 */
  onClearSearch: () => void;
  /** 清除全部上下文：位置 + 筛选 + 搜索词 */
  onResetAll: () => void;
  /** 把当前条件存为智能相簿 */
  onSaveAsAlbum: () => void;

  /* ---- 选中态 ---- */
  selectedCount: number;
  allVisibleSelected: boolean;
  onClearSelection: () => void;
  onSelectAll: () => void;
  onFavoriteSelected: () => void;
  /** 批量添加标签（与详情面板的批量标签共用 useBatchTags.applyTag 链路） */
  onBatchTag?: (op: TagOperation) => void;
  rankedTags?: RankedTag[];
  isBatchTagApplying?: boolean;
  onBatchRename?: () => void;
  onMoveSelected?: () => void;
  onExportSelected?: () => void;
  /** 把选中项加入某个手动相簿 */
  onAddToAlbum?: () => void;
  /**
   * 从当前手动相簿移出选中项。
   * 只在「正打开一本手动相簿」时提供：相簿外没有可移出的目标，渲染它只会误导。
   */
  onRemoveFromAlbum?: () => void;
  onShowDeleteConfirm: () => void;
  /** 进入挑片模式：有选择时从所选第一张开始，逐张过完当前视图 */
  onStartCulling?: () => void;

  /* ---- 会话锚点 ---- */
  /**
   * 「刚导入的这批」正在生效：情境条最左显示一个可清除的收窄段。
   * 它是会话内的第三个维度（与位置 / 条件并列），因此有自己的段样式，
   * 而不是折成一枚条件胶囊 —— 胶囊意味着「可保存为相簿」，这批不是。
   */
  importBatch?: { count: number; onClear: () => void } | null;
  /**
   * 「刚导入的这批」还没生效时的入口：默认态右侧的一颗提示。
   * 与 `resumeHint` 同时存在时排在前面 —— 它说的是「刚刚发生的事」，更即时。
   */
  importHint?: { count: number; onShow: () => void } | null;
  /**
   * 「继续上次」：只在默认态（没有位置 / 条件 / 选中）出现。
   * 它是提示不是状态 —— 点了才跳，不点就留在全部照片。
   */
  resumeHint?: { label: string; onResume: () => void } | null;
}

const CloseIcon = ({ size = 12 }: { size?: number }) => (
  <svg
    width={size}
    height={size}
    fill="none"
    stroke="currentColor"
    viewBox="0 0 24 24"
    strokeWidth="2.5"
    strokeLinecap="round"
  >
    <path d="M6 18L18 6M6 6l12 12" />
  </svg>
);

/** 批量操作条上的图标：统一 14px / 1.8 线宽，与顶栏图标同一套笔触 */
const barIcon = (path: React.ReactNode) => (
  <Glyph size={14} strokeWidth={1.8} className="shrink-0">
    {path}
  </Glyph>
);

/** 挑片：一张照片加一个勾，和「删除 / 移动」区分开 */
const CullIcon = () =>
  barIcon(
    <>
      <rect x="3" y="4" width="12" height="12" rx="2" />
      <path d="m7 10 2.2 2.2L13 7.5" />
      <path d="M18 8v9a2 2 0 0 1-2 2H7" />
    </>
  );

const CheckIcon = () => (
  <Glyph size={14} strokeWidth={2.4} className="shrink-0">
    <polyline points="5 13 10 18 19 7" />
  </Glyph>
);

const HeartIcon = () =>
  barIcon(
    <path d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z" />
  );

const PencilIcon = () =>
  barIcon(
    <>
      <path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7" />
      <path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z" />
    </>
  );

const MoveIcon = () =>
  barIcon(
    <>
      <path d="M3 7a2 2 0 012-2h3.5l2 2H19a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z" />
      <path d="M9.5 13.5h7m0 0l-2.5-2.5m2.5 2.5l-2.5 2.5" />
    </>
  );

const ExportIcon = () =>
  barIcon(<path d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />);

/** 相簿：方框加一条顶栏，与「移动到文件夹」的文件夹轮廓区分开 */
const AlbumIcon = () =>
  barIcon(
    <>
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <path d="M3 9h18" />
    </>
  );

/** 从相簿移出：相簿里减一笔 */
const RemoveFromAlbumIcon = () =>
  barIcon(
    <>
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <path d="M8 13h8" />
    </>
  );

const TrashIcon = () =>
  barIcon(
    <>
      <polyline points="3 6 5 6 21 6" />
      <path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2" />
    </>
  );

const SaveIcon = () =>
  barIcon(
    <>
      <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" />
      <polyline points="17 21 17 13 7 13 7 21" />
      <polyline points="7 3 7 8 15 8" />
    </>
  );

/** 位置段的行首标记：一个文件夹轮廓，与侧栏「文件夹」区同一套图形语言 */
const FolderGlyph = () => (
  <svg
    width="12"
    height="12"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    className="shrink-0"
    aria-hidden="true"
  >
    <path d="M3 7a2 2 0 0 1 2-2h3.5l2 2H19a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
  </svg>
);

/** 返回上一级：向上箭头。位置段里的两个动作之一，尺寸压到 12px 以免抢戏 */
const UpGlyph = () => (
  <svg
    width="12"
    height="12"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className="shrink-0"
    aria-hidden="true"
  >
    <polyline points="18 15 12 9 6 15" />
  </svg>
);

/** 「刚导入的这批」的行首标记：一份往下落进框里的东西，与文件夹、条件都区分开 */
const ImportBatchGlyph = () => (
  <svg
    width="12"
    height="12"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
    className="shrink-0"
    aria-hidden="true"
  >
    <path d="M12 3v9" />
    <polyline points="8.5 8.5 12 12 15.5 8.5" />
    <path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
  </svg>
);

/** 「继续上次」的行尾箭头：明确这是「点一下会过去」，不是一个状态标签 */
const ContinueGlyph = () => (
  <svg
    width="11"
    height="11"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className="shrink-0"
    aria-hidden="true"
  >
    <polyline points="9 6 15 12 9 18" />
  </svg>
);

/** 悬停语义色：静止态统一中性，靠悬停表达「这一下会做什么颜色的动作」 */
const TONE = {
  neutral: 'hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)]',
  blue: 'hover:bg-[rgba(var(--accent-blue-rgb),0.14)] hover:text-[var(--accent-blue)]',
  pink: 'hover:bg-[rgba(var(--accent-pink-rgb),0.14)] hover:text-[var(--accent-pink)]',
  green: 'hover:bg-[rgba(var(--accent-green-rgb),0.14)] hover:text-[var(--accent-green)]',
};

const BarAction: React.FC<{
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
  title: string;
  tone?: keyof typeof TONE;
}> = ({ onClick, icon, label, title, tone = 'neutral' }) => (
  <button
    type="button"
    onClick={onClick}
    title={title}
    className={`flex h-7 shrink-0 items-center gap-1.5 rounded-lg px-2 text-caption font-medium text-[var(--text-secondary)] transition-[color,background-color] duration-120 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgba(var(--accent-blue-rgb),0.4)] ${TONE[tone]}`}
  >
    {icon}
    <span className="hidden md:inline">{label}</span>
  </button>
);

/**
 * 顶栏之下的唯一一条情境条（默认 / 筛选 / 选中 三态互斥）。
 *
 * 此前这里是三块各自为政的横条：筛选条件胶囊独占一行、网格标题独占一行、
 * 选中后批量操作条再插一行，网格右上角还压着排序缩放浮层 —— 一屏顶部最多四层，
 * 而其中三层都在回答同一件事：「现在看到的是什么、能对它做什么」。
 *
 * 现在收成一条 40px 的 rail，按上下文整体切换：
 *   - 默认：分类名 + 数量 + 「接着上次」提示，右端是排序 / 缩放 / 视图切换；
 *   - 筛选：条件 chips + 命中数 + 存为相簿 / 清除全部（≥1200 时右端仍保留浏览控制）；
 *   - 选中：已选数量 + 批量操作（筛选仍在时以「筛选 N」提示，不丢上下文）。
 *
 * 浏览控制（排序 / 缩放 / 网格与列表）从顶栏下沉到这里：它们回答「怎么看」，
 * 和左侧的「在看什么」是同一条阅读线；顶栏因此只剩搜索、筛选与详情开关。
 *
 * 三态共用同一高度与左右边距，切换时照片区不位移，视觉上只是一行内容被替换。
 *
 * 整条不铺底色：顶栏与它都直接落在背景环境光上，头带因此完全透明，
 * 只有内容与细线负责划分层级。
 */
const ContextBar: React.FC<ContextBarProps> = ({
  viewTitle,
  visibleCount,
  totalCount,
  sortConfig,
  onSort,
  scale,
  onScaleChange,
  viewMode,
  setViewMode,
  locationLabel,
  locationCanGoUp,
  onGoUpLocation,
  onClearLocation,
  filters,
  searchQuery,
  searchHint,
  activeAlbumName,
  onPatch,
  onResetFilters,
  onClearSearch,
  onResetAll,
  onSaveAsAlbum,
  selectedCount,
  allVisibleSelected,
  onClearSelection,
  onSelectAll,
  onFavoriteSelected,
  onBatchTag,
  rankedTags,
  isBatchTagApplying,
  onBatchRename,
  onMoveSelected,
  onExportSelected,
  onAddToAlbum,
  onRemoveFromAlbum,
  onShowDeleteConfirm,
  onStartCulling,
  importBatch,
  importHint,
  resumeHint,
}) => {
  const context = buildViewContext({
    filters,
    searchQuery,
    albumName: activeAlbumName,
    location: locationLabel ? { label: locationLabel, canGoUp: !!locationCanGoUp } : null,
  });
  const inSelectMode = selectedCount > 0;
  /** 「这批」也是收窄态：它和位置一样回答「在看哪一部分」，只是不持久 */
  const hasImportBatch = !!importBatch;
  const isNarrowed = context.active || hasImportBatch;

  // 默认态已并入顶栏的内嵌轴（标题 / 计数 / 浏览控制都在那一行），
  // 情境条只在选中态或收窄态出现 —— 常规浏览时整个界面只有一条 48px 顶带。
  if (!inSelectMode && !isNarrowed) return null;

  const clearChip = (chip: ViewContextChip) => {
    if (chip.kind === 'search') onClearSearch();
    else if (chip.kind === 'album') onResetFilters();
    else if (chip.patch) onPatch(chip.patch);
  };

  const noResults = visibleCount === 0;

  return (
    <div
      role="region"
      aria-label={inSelectMode ? '批量操作' : context.active ? '当前视图与筛选条件' : '当前视图'}
      className="mx-5 mt-2 mb-2.5 flex h-10 shrink-0 items-center gap-2 overflow-x-clip"
    >
      {/* ===== 左：我是谁 / 我在筛选什么 / 我选了什么 ===== */}
      {inSelectMode ? (
        <div className="flex shrink-0 items-center gap-2">
          <span className="flex h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent-blue)]" />
          <span className="whitespace-nowrap text-subhead font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
            已选 {selectedCount} 项
          </span>
          {/* 选中后仍要说清「这些是在哪个范围里选的」，否则用户只看到数量 */}
          {context.location && (
            <span
              className="hidden max-w-[220px] items-center gap-1 truncate rounded-md bg-[var(--bg-input)] px-1.5 py-1 text-micro text-[var(--text-tertiary)] lg:flex"
              title={`当前范围：${context.location.label}`}
            >
              <FolderGlyph />
              <span className="truncate">{context.location.label}</span>
            </span>
          )}
          <button
            type="button"
            onClick={onClearSelection}
            title="清除选择（Esc）"
            className="flex items-center gap-1 rounded-md px-1.5 py-1 text-caption font-medium text-[var(--text-tertiary)] transition-colors duration-120 hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)]"
          >
            <CloseIcon size={11} />
            清除
          </button>
        </div>
      ) : isNarrowed ? (
        <div className="flex min-w-0 items-center gap-1.5 overflow-hidden">
          {/* 位置段：回答「我在哪」，带返回上级与清除两个动作。
              刻意不折成条件胶囊 —— 它不是筛选条件，是导航状态。 */}
          {context.location && (
            <div className="flex shrink-0 items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] py-1 pl-2 pr-1 text-caption text-[var(--text-secondary)]">
              <span className="text-[var(--accent-cyan)]">
                <FolderGlyph />
              </span>
              <span className="max-w-[200px] truncate" title={context.location.label}>
                {context.location.label}
              </span>
              {context.location.canGoUp && onGoUpLocation && (
                <button
                  type="button"
                  onClick={onGoUpLocation}
                  title="返回上一级"
                  aria-label="返回上一级"
                  className="flex h-4 w-4 items-center justify-center rounded-full text-[var(--text-tertiary)] transition-colors hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgba(var(--accent-blue-rgb),0.45)]"
                >
                  <UpGlyph />
                </button>
              )}
              {onClearLocation && (
                <button
                  type="button"
                  onClick={onClearLocation}
                  title="清除位置，回到全部照片"
                  aria-label="清除位置"
                  className="flex h-4 w-4 items-center justify-center rounded-full text-[var(--text-tertiary)] transition-colors hover:bg-[rgba(var(--accent-blue-rgb),0.18)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgba(var(--accent-blue-rgb),0.45)]"
                >
                  <CloseIcon />
                </button>
              )}
            </div>
          )}
          {importBatch && (
            <div className="flex shrink-0 items-center gap-1 rounded-md border border-[rgba(var(--accent-blue-rgb),0.32)] bg-[rgba(var(--accent-blue-rgb),0.1)] py-1 pl-2 pr-1 text-caption text-[var(--accent-blue)]">
              <ImportBatchGlyph />
              <span className="whitespace-nowrap">这批 {importBatch.count} 项</span>
              <button
                type="button"
                onClick={importBatch.onClear}
                title="不再只看这批，回到原来的范围"
                aria-label="退出「刚导入的这批」"
                className="flex h-4 w-4 items-center justify-center rounded-full transition-colors hover:bg-[rgba(var(--accent-blue-rgb),0.18)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgba(var(--accent-blue-rgb),0.45)]"
              >
                <CloseIcon />
              </button>
            </div>
          )}
          {context.chips.length > 0 && (
            <>
              {context.chips.map((chip) => (
                <button
                  key={chip.key}
                  type="button"
                  onClick={() => clearChip(chip)}
                  title={`清除「${chip.label}」条件`}
                  aria-label={`清除「${chip.label}」条件`}
                  className="group flex max-w-[180px] shrink-0 items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] py-1 pl-2 pr-1 text-caption text-[var(--text-secondary)] transition-all duration-180 hover:border-[rgba(var(--accent-blue-rgb),0.4)] hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgba(var(--accent-blue-rgb),0.45)]"
                >
                  <span className="truncate">{chip.label}</span>
                  <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[var(--text-tertiary)] transition-colors group-hover:bg-[rgba(var(--accent-blue-rgb),0.18)] group-hover:text-[var(--text-primary)]">
                    <CloseIcon />
                  </span>
                </button>
              ))}
              {searchHint && (
                <span
                  className="hidden shrink-0 items-center rounded-md bg-[var(--bg-input)] px-1.5 py-1 text-micro text-[var(--text-tertiary)] md:inline-flex"
                  title="当前结果里有按拼音命中的照片"
                >
                  {searchHint}
                </span>
              )}
            </>
          )}
        </div>
      ) : (
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex min-w-0 items-baseline gap-2">
            <span
              className="truncate text-subhead font-semibold tracking-[-0.01em] text-[var(--text-primary)]"
              title={viewTitle}
            >
              {viewTitle}
            </span>
            <span className="whitespace-nowrap font-numeric text-body tabular-nums text-[var(--text-tertiary)]">
              {visibleCount} 项
            </span>
          </div>

          {/* 「接着上次干活」属于上下文，不属于浏览控制：放在标题之后，
              右侧整块留给排序 / 缩放 / 视图切换，窄窗也不会互相挤掉。 */}
          {(importHint || resumeHint) && (
            <>
              <span
                aria-hidden="true"
                className="mx-0.5 hidden h-4 w-px shrink-0 bg-[var(--border-subtle)] lg:block"
              />
              <div className="hidden min-w-0 items-center gap-1.5 lg:flex">
                {importHint && (
                  <button
                    type="button"
                    onClick={importHint.onShow}
                    title="把范围收窄到刚刚导入的这批，方便先过一遍"
                    className="group flex h-7 items-center gap-1.5 rounded-md border border-[rgba(var(--accent-blue-rgb),0.32)] bg-[rgba(var(--accent-blue-rgb),0.1)] pl-2 pr-1.5 text-body font-medium text-[var(--accent-blue)] transition-colors duration-120 hover:bg-[rgba(var(--accent-blue-rgb),0.16)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgba(var(--accent-blue-rgb),0.45)]"
                  >
                    <ImportBatchGlyph />
                    <span className="whitespace-nowrap">刚导入 {importHint.count} 项</span>
                    <span className="text-[var(--accent-blue)] opacity-70 group-hover:opacity-100">
                      <ContinueGlyph />
                    </span>
                  </button>
                )}
                {resumeHint && (
                  <button
                    type="button"
                    onClick={resumeHint.onResume}
                    title={`回到上次整理的位置：${resumeHint.label}`}
                    className="group flex h-7 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] pl-2 pr-1.5 text-body text-[var(--text-secondary)] transition-colors duration-120 hover:border-[rgba(var(--accent-blue-rgb),0.4)] hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgba(var(--accent-blue-rgb),0.45)]"
                  >
                    <span className="text-[var(--accent-cyan)]">
                      <FolderGlyph />
                    </span>
                    <span className="max-w-[180px] truncate">继续上次：{resumeHint.label}</span>
                    <span className="text-[var(--text-quaternary)] group-hover:text-[var(--text-tertiary)]">
                      <ContinueGlyph />
                    </span>
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      )}

      <div className="flex-1" />

      {/* ===== 右：对当前上下文整体能做什么 ===== */}
      {inSelectMode ? (
        <div className="flex shrink-0 items-center gap-1.5">
          {/* 筛选仍在生效时给一个不打断的提示：避免「怎么只剩这几张」的疑问 */}
          {context.active && (
            <span
              className="hidden items-center gap-1 rounded-md bg-[var(--bg-input)] px-1.5 py-1 text-micro text-[var(--text-tertiary)] lg:flex"
              title={context.chips.map((chip) => chip.label).join(' · ')}
            >
              <FunnelIcon size={11} />
              筛选 {context.chips.length}
            </span>
          )}

          <div className="flex items-center gap-0.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] p-0.5">
            <BarAction
              onClick={onSelectAll}
              icon={allVisibleSelected ? <CloseIcon /> : <CheckIcon />}
              label={allVisibleSelected ? '取消全选' : '全选'}
              title={allVisibleSelected ? '取消全选（⌘A）' : '全选当前视图（⌘A）'}
            />
            {onStartCulling && (
              <BarAction
                onClick={onStartCulling}
                icon={<CullIcon />}
                label="挑片"
                title="从所选第一张开始，逐张过片：收藏 / 标记待删，再一次删除"
                tone="blue"
              />
            )}
            <BarAction
              onClick={onFavoriteSelected}
              icon={<HeartIcon />}
              label="收藏"
              title="收藏 / 取消收藏选中项（⌘⇧F）"
              tone="pink"
            />
            {onBatchTag && rankedTags && (
              <BatchTagMenu
                rankedTags={rankedTags}
                isApplying={isBatchTagApplying}
                onApply={onBatchTag}
              />
            )}
            {onAddToAlbum && (
              <BarAction
                onClick={onAddToAlbum}
                icon={<AlbumIcon />}
                label="加入相簿"
                title="把选中项加入一本手动相簿（照片不会被移动）"
                tone="blue"
              />
            )}
            {onRemoveFromAlbum && (
              <BarAction
                onClick={onRemoveFromAlbum}
                icon={<RemoveFromAlbumIcon />}
                label="移出"
                title="从当前相簿移出选中项（照片仍在图库与原处）"
                tone="pink"
              />
            )}
            {onBatchRename && (
              <BarAction
                onClick={onBatchRename}
                icon={<PencilIcon />}
                label="重命名"
                title="批量重命名"
                tone="blue"
              />
            )}
            {onMoveSelected && (
              <BarAction
                onClick={onMoveSelected}
                icon={<MoveIcon />}
                label="移动到"
                title="移动选中项到其他文件夹（可在面板中新建文件夹）"
                tone="blue"
              />
            )}
            {onExportSelected && (
              <BarAction
                onClick={onExportSelected}
                icon={<ExportIcon />}
                label="导出"
                title="批量导出（转换格式 / 压缩）"
                tone="green"
              />
            )}
          </div>

          {/*
            删除曾经是这一排里唯一的实心按钮：粉底、白字、带投影 —— 视觉重心落在
            整条唯一的不可逆动作上，与「彩色只给当前选择与需要被看见的结论」相悖。
            现在与其余动作同一档（ghost + 语义色文字，悬停才上底色），
            危险由位置（最右、单独一段）与颜色（粉）表达，而不是由体量压过其他按钮。
          */}
          <button
            type="button"
            onClick={onShowDeleteConfirm}
            title="移至废纸篓（⌘⌫）"
            className="flex h-7 shrink-0 items-center gap-1.5 rounded-lg px-2 text-caption font-medium text-[var(--accent-pink)] transition-[color,background-color] duration-120 hover:bg-[rgba(var(--accent-pink-rgb),0.14)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgba(var(--accent-pink-rgb),0.45)] active:bg-[rgba(var(--accent-pink-rgb),0.2)]"
          >
            <TrashIcon />
            <span className="hidden sm:inline">删除</span>
          </button>
        </div>
      ) : isNarrowed ? (
        <div className="flex shrink-0 items-center gap-1">
          <span
            className={`rounded-md px-2 py-1 font-numeric text-body tabular-nums ${
              noResults
                ? 'bg-[rgba(var(--accent-pink-rgb),0.12)] text-[var(--accent-pink)]'
                : 'bg-[var(--bg-input)] text-[var(--text-secondary)]'
            }`}
            title={noResults ? '当前条件下没有照片' : '当前筛选命中数 / 图库总数'}
          >
            {visibleCount} <span className="text-[var(--text-quaternary)]">/</span> {totalCount} 项
          </span>

          {/* 「这批」不是可保存的条件：只有真的存在筛选 / 搜索时才给存相簿的出口 */}
          {context.active && (
            <button
              type="button"
              onClick={onSaveAsAlbum}
              title={
                context.location
                  ? '把当前筛选条件保存为智能相簿（不含当前位置与「刚导入的这批」：相簿只存条件）'
                  : '把当前条件保存为智能相簿，内容会随图库自动更新'
              }
              className="flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-caption font-medium text-[var(--accent-blue)] transition-colors duration-180 hover:bg-[rgba(var(--accent-blue-rgb),0.14)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgba(var(--accent-blue-rgb),0.45)]"
            >
              <SaveIcon />
              存为智能相簿
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              // 「这批」有自己的出口：不清掉它，按「清除全部」之后还停在原范围，等于按钮说谎
              importBatch?.onClear();
              onResetAll();
            }}
            title={
              hasImportBatch
                ? '退出「刚导入的这批」，并清除位置、筛选条件与搜索词'
                : '清除位置、筛选条件与搜索词'
            }
            className="shrink-0 rounded-md px-2 py-1 text-caption font-medium text-[var(--text-tertiary)] transition-colors duration-180 hover:bg-[rgba(var(--accent-pink-rgb),0.12)] hover:text-[var(--accent-pink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgba(var(--accent-pink-rgb),0.4)]"
          >
            清除全部
          </button>

          <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-[var(--border-subtle)]" />
          {/* 收窄态的条件与命中数优先；窗口不足 1200 时先收起浏览控制，
              避免把它们或左边的条件胶囊裁掉一半。默认 1240 窗口仍然可用。 */}
          <div className="hidden min-[1200px]:flex">
            <ViewControls
              sortConfig={sortConfig}
              onSort={onSort}
              scale={scale}
              onScaleChange={onScaleChange}
              viewMode={viewMode}
              setViewMode={setViewMode}
            />
          </div>
        </div>
      ) : (
        <ViewControls
          sortConfig={sortConfig}
          onSort={onSort}
          scale={scale}
          onScaleChange={onScaleChange}
          viewMode={viewMode}
          setViewMode={setViewMode}
        />
      )}
    </div>
  );
};

export default ContextBar;
