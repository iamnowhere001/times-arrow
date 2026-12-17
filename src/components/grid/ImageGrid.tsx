import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Photo, ViewMode, SortConfig, SortKey, SortDirection } from '@/types';
import type { ImageGridHandle } from '@/types/grid';
// 时间语义统一入口：不要在这里内联 `dateTaken || lastModified`
import { photoTakenTime } from '@/lib/media/photoTime';
import { GRID_GAP_BY_DENSITY, type GridDensity } from '@/lib/grid/gridDensity';
import {
  listColumnBoundaries,
  listColumnVisibility,
  loadListColumnWidths,
  resizeListColumns,
  saveListColumnWidths,
  type ListColumnBoundary,
  type ListColumnVisibility,
  type ListColumnWidths,
} from '@/lib/grid/listColumns';
import { CARD_PADDING, photoAspect } from '@/lib/grid/justifiedLayout';
import { prefetchThumbnails, thumbRequestSize } from '@/lib/cache/thumbCache';
import { recordStartupFirstScreen } from '@/lib/perf/perfMetrics';
import { isImagePhoto } from '@/utils';
// 空状态：首屏单独设计，其余五种共用模板但区分语气
import { EmptyKind, QuietEmptyState, WelcomeEmptyState } from '@/components/grid/EmptyStates';
// 虚拟化与卡片各自独立成文件，本文件只做工具栏与两者的组合。
// 网格与列表各记一份滚动位置，清空图库时通过 reset* 统一丢弃。
import VirtualGrid, {
  formatDayCapsule,
  resetGridScrollMemory,
  type VirtualGridHandle,
} from '@/components/grid/VirtualGrid';
import VirtualList, {
  resetListScrollMemory,
  type VirtualListHandle,
} from '@/components/grid/VirtualList';
import ImageCard from '@/components/grid/ImageCard';

/* 网格虚拟化见 ./VirtualGrid.tsx（布局、滚动位置记忆、键盘落点几何都在那里）。 */

/* 列表虚拟化见 ./VirtualList.tsx（table 语义 + 占位行 + 实测行高都在那里）。 */

interface ImageGridProps {
  photos: Photo[];
  selectedIds: Set<string>;
  onToggleSelect: (id: string, multiSelect: boolean) => void;
  onRangeSelect: (id: string) => void;
  /** 空白处框选：`add` 为 Shift / ⌘ 拖拽 */
  onMarqueeSelect?: (ids: string[], mode: 'replace' | 'add') => void;
  onSelectAll: () => void;
  onClearSelection: () => void;
  viewMode: ViewMode;
  scale: number;
  /** 网格间距两档：舒适（净 4px）/ 紧凑（净 2px），见 lib/grid/gridDensity */
  gridDensity: GridDensity;
  sortConfig: SortConfig;
  onSort: (key: SortKey) => void;
  onToggleFavorite: (id: string) => void;
  /** 复制单张图片到剪贴板（卡片浮层的复制按钮；与右键「复制图片」同一链路） */
  onCopyImage?: (photo: Photo) => void;
  onQuickLook: (photo: Photo) => void;
  /**
   * 拖出到系统（访达 / 邮件 / 聊天窗口）。
   *
   * 网格负责算「这次拖的是哪几张」—— 被拖的卡片在选中集里就带上整组，
   * 否则只带这一张 —— 再把这串路径交出去；怎么和主进程说话不归它管。
   */
  onDragOut?: (paths: string[]) => void;
  onContextMenu?: (e: React.MouseEvent, photo?: Photo) => void;
  onShowDeleteConfirm: () => void;
  /** 每行张数变化上报（仅供外部参考；方向键导航已改为按真实行几何计算，不再依赖它） */
  onColumnsChange?: (columns: number) => void;
  /** 点击顶部日期胶囊 → 只看这一天（由 App 落到日期筛选条件上） */
  onFilterByDate?: (timestamp: number) => void;
  /**
   * 当前分类的标识（如「所有媒体」「截屏」）。
   * 标题本身已上移到 ContextBar，这里只用来在切换分类时触发整组淡入 ——
   * 少了它，从「收藏夹」跳到「所有照片」会是一次生硬的替换。
   */
  viewKey?: string;
  /** 空状态引导 */
  emptyTitle?: string;
  emptyDescription?: string;
  /**
   * 空状态种类：决定图形与语气（见 EmptyStates）。
   * `library`（图库完全为空）走单独设计的首屏，其余五种共用克制的模板但区分语气。
   */
  emptyKind?: EmptyKind;
  /** 空库欢迎页的统一导入入口（图片 / 视频 / 文件夹均可批量选择） */
  onImport?: () => void;
  /** 收藏夹为空时，引导跳回所有照片 */
  onShowAll?: () => void;
  /** 搜索无结果时，清除搜索 */
  onClearSearch?: () => void;
  /** onShowAll 按钮文案（默认「前往「所有照片」」，筛选无结果时改为「清除筛选」） */
  showAllLabel?: string;
  /**
   * 非首屏空态的旁注读数（如「库中 1,204 张」）。
   * 给「是没找到还是本来就没有」一个参照，避免用户怀疑应用坏了。
   */
  emptyHint?: React.ReactNode;
  /** 已删除、正在播塌陷动画的条目：卡片仍渲染，但淡出且不可交互 */
  exitingIds?: Set<string>;
  /**
   * 缩略图载入后回报的实测宽高比（宽 / 高），由卡片上报、App 落进 `Photo.gridAspect`。
   * 不改布局算法，只补「这一张到底是什么形状」——尺寸回填没跑完时也能贴着真实比例铺。
   */
  onMeasuredAspect?: (id: string, aspect: number) => void;
}

/* 卡片见 ./ImageCard.tsx（浮层几何、缩略图按需解析、加载失败重试都在那里）。 */

/** 无条目在塌陷时的空集合：保持引用稳定，避免每次渲染都让 memo 失效 */
const NO_EXITING_IDS: Set<string> = new Set();

/** 近视口预取的张数：前后各一段，足够覆盖一次「一屏半」的滚动 */
const PREFETCH_COUNT = 24;

/** 首屏入场的交错参数：只给第一批卡片排延迟，避免大库里几百张集体淡入 */
const INTRO_COUNT = 12;
const INTRO_STAGGER_MS = 20;
/** 入场播完后立刻撤销标记：否则虚拟化重挂载卡片时会反复重播 */
const INTRO_CLEAR_MS = 1200;
const NO_INTRO_DELAYS: Map<string, number> = new Map();

/**
 * 首屏入场每次会话只播一次（清空列表后重新导入再播）。
 *
 * 组件在「图库 ↔ 时光画廊 / 重复检测」切换时是会卸载重建的：
 * 若入场动画跟着每次挂载重播，用户每次返回图库都会看到前 12 张又淡入一遍 ——
 * 这正是「切一下就闪一下」的来源之一。
 */
let hasPlayedIntro = false;

/**
 * 表头排序箭头。定义在组件外：若定义在渲染函数内，每次渲染都是一个新的
 * 组件类型，React 会卸载并重挂载这些节点（连带失焦 / 动画重播）。
 */
const SortIndicator: React.FC<{ active: boolean; direction: SortDirection }> = ({
  active,
  direction,
}) => (
  <span
    className={`ml-1 inline-flex items-center justify-center w-4 h-4 transition-all duration-180 ${
      active
        ? 'opacity-100 text-[var(--accent-cyan)]'
        : 'opacity-0 text-[var(--text-quaternary)] group-hover:opacity-50 group-focus-visible:opacity-50'
    }`}
  >
    {active ? (direction === 'desc' ? '↓' : '↑') : null}
  </span>
);

/**
 * 表头右缘的列宽分隔线。
 *
 * 拖动时以「按下瞬间的宽度」为基准计算总位移，而不是每帧累加 ——
 * 后者在指针捕获丢失 / 掉帧时会漂移。键盘左右键各移动 16px，保证不靠鼠标也能调。
 */
const ListColumnResizer: React.FC<{
  boundary: ListColumnBoundary;
  visibility: ListColumnVisibility;
  containerWidth: number;
  widths: ListColumnWidths;
  onChange: (next: ListColumnWidths) => void;
  onCommit: (next: ListColumnWidths) => void;
}> = ({ boundary, visibility, containerWidth, widths, onChange, onCommit }) => {
  const sessionRef = useRef<{
    startX: number;
    widths: ListColumnWidths;
    containerWidth: number;
  } | null>(null);
  const latestRef = useRef(widths);
  latestRef.current = widths;

  const apply = useCallback(
    (startWidths: ListColumnWidths, startContainerWidth: number, delta: number) => {
      const next = resizeListColumns(startWidths, startContainerWidth, visibility, boundary, delta);
      latestRef.current = next;
      onChange(next);
      return next;
    },
    [boundary, onChange, visibility]
  );

  return (
    <span
      role="separator"
      aria-orientation="vertical"
      aria-label="调整列宽"
      title="拖动调整列宽"
      tabIndex={0}
      onPointerDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
        sessionRef.current = {
          startX: e.clientX,
          widths,
          containerWidth,
        };
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          /* 合成事件没有真实 pointerId：退化成普通拖动仍可用 */
        }
      }}
      onPointerMove={(e) => {
        const session = sessionRef.current;
        if (!session) return;
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        apply(session.widths, session.containerWidth, e.clientX - session.startX);
      }}
      onPointerUp={(e) => {
        const session = sessionRef.current;
        sessionRef.current = null;
        try {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
        } catch {
          /* 同上 */
        }
        if (!session) return;
        onCommit(
          resizeListColumns(
            session.widths,
            session.containerWidth,
            visibility,
            boundary,
            e.clientX - session.startX
          )
        );
      }}
      onPointerCancel={() => {
        sessionRef.current = null;
        onCommit(latestRef.current);
      }}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        e.stopPropagation();
        const delta = e.key === 'ArrowRight' ? 16 : -16;
        onCommit(resizeListColumns(widths, containerWidth, visibility, boundary, delta));
      }}
      className="group/resizer absolute right-0 top-1 bottom-1 z-20 w-2 translate-x-1/2 cursor-col-resize touch-none select-none outline-none"
    >
      <span className="mx-auto block h-full w-px bg-transparent transition-colors group-hover/resizer:bg-[var(--border-hover)] group-focus-visible/resizer:bg-[var(--accent-blue)]" />
    </span>
  );
};

const SortHeader: React.FC<{
  sortKey: SortKey;
  label: string;
  sortConfig: SortConfig;
  onSort: (key: SortKey) => void;
  className?: string;
  /** 右侧列宽分隔线；最右一列不传 */
  resizer?: React.ReactNode;
}> = ({ sortKey, label, sortConfig, onSort, className, resizer }) => {
  const active = sortConfig.key === sortKey;
  return (
    <th
      className={`relative p-0 ${className ?? ''}`}
      aria-sort={active ? (sortConfig.direction === 'asc' ? 'ascending' : 'descending') : 'none'}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        title={`按${label}排序`}
        className="group flex h-full w-full items-center overflow-hidden px-3 py-3 text-left whitespace-nowrap transition-colors select-none hover:bg-[var(--bg-glass)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent-blue)]"
      >
        <span className="truncate">{label}</span>
        <SortIndicator active={active} direction={sortConfig.direction} />
      </button>
      {resizer}
    </th>
  );
};

const ImageGrid = forwardRef<ImageGridHandle, ImageGridProps>(
  (
    {
      photos,
      selectedIds,
      onToggleSelect,
      onRangeSelect,
      onMarqueeSelect,
      onSelectAll,
      onClearSelection,
      viewMode,
      scale,
      gridDensity,
      sortConfig,
      onSort,
      onToggleFavorite,
      onCopyImage,
      onQuickLook,
      onDragOut,
      onContextMenu,
      onShowDeleteConfirm,
      onColumnsChange,
      onFilterByDate,
      viewKey,
      emptyTitle = '没有照片',
      emptyDescription = '拖放图片、视频或文件夹到此处，或点击顶部的导入按钮批量添加',
      emptyKind = 'library',
      onImport,
      onShowAll,
      onClearSearch,
      showAllLabel = '前往「所有照片」',
      emptyHint,
      exitingIds = NO_EXITING_IDS,
      onMeasuredAspect,
    },
    ref
  ) => {
    const selectAllRef = useRef<HTMLInputElement>(null);
    /**
     * 快速滚动中：卡片延后请求缩略图。
     * 状态放在这里而不是每张卡片自算 —— 它是一次滚动手势的全局属性。
     */
    const [isFastScrolling, setIsFastScrolling] = useState(false);
    const virtualListRef = useRef<VirtualListHandle>(null);
    const virtualGridRef = useRef<VirtualGridHandle>(null);
    /** 首次有照片进入网格后，等两帧确认绘制完成再记「启动 → 首屏可见」样本 */
    const firstScreenRecordedRef = useRef(false);
    useEffect(() => {
      if (firstScreenRecordedRef.current || photos.length === 0) return;
      firstScreenRecordedRef.current = true;
      let secondFrame = 0;
      const firstFrame = requestAnimationFrame(() => {
        secondFrame = requestAnimationFrame(() => recordStartupFirstScreen());
      });
      return () => {
        cancelAnimationFrame(firstFrame);
        cancelAnimationFrame(secondFrame);
      };
    }, [photos.length]);

    /**
     * 列表列宽：日期 / 大小列可拖拽并记住偏好，名称列始终吃剩余空间。
     * 宽度由 VirtualList 量出后回传 —— 分隔线夹取要知道名称列当前有多宽。
     */
    const [listWidth, setListWidth] = useState(0);
    const [columnWidths, setColumnWidths] = useState<ListColumnWidths>(() =>
      loadListColumnWidths()
    );
    const handleListWidthChange = useCallback((width: number) => {
      setListWidth((prev) => (prev === width ? prev : width));
    }, []);
    const visibility = useMemo(() => listColumnVisibility(listWidth), [listWidth]);
    const boundaries = useMemo(() => listColumnBoundaries(visibility), [visibility]);
    const commitColumnWidths = useCallback((next: ListColumnWidths) => {
      setColumnWidths(next);
      saveListColumnWidths(next);
    }, []);

    // 列表 / 网格统一的滚动定位：方向键导航时让选中项进入视口
    useImperativeHandle(
      ref,
      () => ({
        scrollToPhoto: (id: string) => {
          if (viewMode === 'list') {
            const index = photos.findIndex((p) => p.id === id);
            if (index >= 0) virtualListRef.current?.scrollToIndex(index);
          } else {
            virtualGridRef.current?.scrollToItem(id);
          }
        },
        getVerticalNeighbor: (id, direction) =>
          viewMode === 'list'
            ? null
            : (virtualGridRef.current?.getVerticalNeighbor(id, direction) ?? null),
      }),
      [viewMode, photos]
    );

    // 「全选」语义：只针对当前视图中出现的照片计算。
    // 列表视图才有表头勾选框；网格视图没有这个控件，没必要在每次选择变化时
    // 对整库做一次 every()（几万张时是白白吃掉的一次全表扫描）。
    const allVisibleSelected = useMemo(
      () =>
        viewMode === 'list' &&
        photos.length > 0 &&
        selectedIds.size >= photos.length &&
        photos.every((p) => selectedIds.has(p.id)),
      [photos, selectedIds, viewMode]
    );
    // 该读数只服务列表视图表头的「半选」状态；网格视图没有表头勾选框，
    // 没必要在每次选择变化时都扫一遍当前可见列表。
    const visibleSelectedCount = useMemo(
      () =>
        viewMode === 'list'
          ? photos.reduce((acc, p) => acc + (selectedIds.has(p.id) ? 1 : 0), 0)
          : 0,
      [photos, selectedIds, viewMode]
    );

    useEffect(() => {
      if (selectAllRef.current) {
        selectAllRef.current.indeterminate = visibleSelectedCount > 0 && !allVisibleSelected;
      }
    }, [visibleSelectedCount, allVisibleSelected]);

    // 缩放滑块映射为「目标行高」（图片区高度）：0.5x ~ 2x
    const BASE_ROW_HEIGHT = 200;
    const targetRowHeight = Math.round(BASE_ROW_HEIGHT * scale);

    const sortByDate =
      sortConfig.key === 'dateTaken' ||
      sortConfig.key === 'dateModified' ||
      sortConfig.key === 'dateCreated';

    /**
     * 顶部日期胶囊的资料源。
     * memo 成稳定引用：网格每帧滚动都会重渲染 VirtualGrid，内联闭包会被当成新 prop，
     * 让「没变的东西」在每次渲染里都像变了一样。
     */
    const stickyDay = useMemo(() => {
      if (!sortByDate) return undefined;
      return (photo: Photo) => {
        // 与 photoGrouping 的分组口径保持一致：按修改时间排序时用 lastModified 切天，
        // 否则用统一的「拍摄时间」语义（见 @/lib/media/photoTime）
        const ts = sortConfig.key === 'dateModified' ? photo.lastModified : photoTakenTime(photo);
        const label = formatDayCapsule(ts);
        return label ? { label, timestamp: ts } : null;
      };
    }, [sortByDate, sortConfig.key]);

    // 把最新的回调存进 ref，向下传递恒定引用，保证 React.memo 真正生效
    const handlersRef = useRef({
      onToggleSelect,
      onRangeSelect,
      onQuickLook,
      onContextMenu,
      onToggleFavorite,
      onCopyImage,
      onShowDeleteConfirm,
      onClearSelection,
    });
    handlersRef.current = {
      onToggleSelect,
      onRangeSelect,
      onQuickLook,
      onContextMenu,
      onToggleFavorite,
      onCopyImage,
      onShowDeleteConfirm,
      onClearSelection,
    };

    const handleSelect = useCallback((id: string, multiSelect: boolean) => {
      handlersRef.current.onToggleSelect(id, multiSelect);
    }, []);

    const handleRange = useCallback((id: string) => {
      handlersRef.current.onRangeSelect(id);
    }, []);

    const handleOpen = useCallback((photo: Photo) => {
      handlersRef.current.onQuickLook(photo);
    }, []);

    const handleMenu = useCallback((e: React.MouseEvent, photo: Photo) => {
      // 阻止冒泡到滚动容器的「空白区域右键」
      e.stopPropagation();
      handlersRef.current.onContextMenu?.(e, photo);
    }, []);

    const handleFavorite = useCallback((id: string) => {
      handlersRef.current.onToggleFavorite(id);
    }, []);

    const handleCopyImage = useCallback((photo: Photo) => {
      handlersRef.current.onCopyImage?.(photo);
    }, []);

    const handleDeleteConfirm = useCallback(() => {
      handlersRef.current.onShowDeleteConfirm();
    }, []);

    const handleBlankClick = useCallback(() => {
      handlersRef.current.onClearSelection();
    }, []);

    /**
     * 拖出时要用到「当前选中集」与「当前照片列表」，两者都不适合塞进上面的
     * handlersRef（那个对象只放回调）。单独一个 ref 保持恒定引用，
     * 卡片那边才不会因为选中集变化而整体重渲染。
     */
    const dragContextRef = useRef({ photos, selectedIds, onDragOut });
    dragContextRef.current = { photos, selectedIds, onDragOut };

    const handleDragOut = useCallback((photo: Photo, e: React.DragEvent) => {
      // 无论有没有接拖出能力都要拦下默认行为：否则浏览器会自己拖出一个缩略图残影
      e.preventDefault();
      const ctx = dragContextRef.current;
      if (!ctx.onDragOut) return;

      // 拖的这张在选中集里 → 整组一起拖；不在 → 只拖这一张。
      // 这与访达的行为一致，也避免「明明选着 20 张却只拖走 1 张」。
      const chosen = ctx.selectedIds.has(photo.id)
        ? ctx.photos.filter((p) => ctx.selectedIds.has(p.id))
        : [photo];
      const paths = chosen
        .map((p) => p.path)
        .filter((p): p is string => typeof p === 'string' && p.length > 0);
      if (paths.length === 0) return;
      ctx.onDragOut(paths);
    }, []);

    // 列表被清空（清空列表 / 重新打开目录）时丢弃记忆的滚动位置，
    // 否则下次挂载会把新内容直接滚到旧偏移处。
    // 两段记忆各自归 VirtualGrid / VirtualList 所有，这里只发「清空」信号。
    useEffect(() => {
      if (photos.length === 0) {
        resetGridScrollMemory();
        resetListScrollMemory();
        // 清空后下次导入应重新播一次入场；同一次浏览内的往返切换不重播
        hasPlayedIntro = false;
      }
    }, [photos.length]);

    /**
     * 首屏导入后的交错入场。只做一次：播完就把标记撤掉，
     * 否则卡片滚出视口再滚回来时（虚拟化重挂载）会反复重播淡入。
     */
    const [introDelays, setIntroDelays] = useState<Map<string, number>>(NO_INTRO_DELAYS);
    const introDoneRef = useRef(false);
    const introTimerRef = useRef<number | null>(null);
    useEffect(() => {
      if (hasPlayedIntro || introDoneRef.current || photos.length === 0) return;
      hasPlayedIntro = true;
      introDoneRef.current = true;

      const delays = new Map<string, number>();
      photos.slice(0, INTRO_COUNT).forEach((p, i) => delays.set(p.id, i * INTRO_STAGGER_MS));
      setIntroDelays(delays);

      // 定时器只在这里创建、只在卸载时清理。
      // 之前把 clearTimeout 放在本 effect 的清理函数里：photos 一变（元数据回填 / 收藏切换等）
      // 定时器就被清掉，而 introDoneRef 已置位又不会再建新的 —— 入场标记永远撤不掉，
      // 卡片滚出视口再滚回来（虚拟化重挂载）就会反复重播淡入动画。
      introTimerRef.current = window.setTimeout(() => {
        introTimerRef.current = null;
        setIntroDelays(NO_INTRO_DELAYS);
      }, INTRO_CLEAR_MS);
    }, [photos]);
    useEffect(
      () => () => {
        if (introTimerRef.current !== null) window.clearTimeout(introTimerRef.current);
      },
      []
    );

    /**
     * 近视口预取：只取前后各 24 张、只走低优先级队列，并且跳过视频
     * （视频首帧要由渲染进程抓，预取只会占住队列却拿不到结果）。
     *
     * 必须**防抖**：切换文件夹 / 排序变化时视口区间会连续跳几次，
     * 每次立刻预取会瞬间灌进几十条请求，把真正要看的那几张挤到后面 ——
     * 这正是「切个文件夹要等半天」的来源（v0.7.2 修复）。
     */
    const prefetchTimerRef = useRef(0);
    const prefetchRangeRef = useRef<{ start: number; end: number } | null>(null);

    const runPrefetch = useCallback(() => {
      const range = prefetchRangeRef.current;
      if (!range || photos.length === 0) return;
      const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
      const ahead = photos.slice(range.end + 1, range.end + 1 + PREFETCH_COUNT);
      const behind = photos.slice(Math.max(0, range.start - PREFETCH_COUNT), range.start);
      // 每张按它在布局里的真实渲染盒取最长边（宽 / 高都算）：
      // 竖图（手机截屏 / 竖拍）的最长边是高度，只按宽度估算会预取到低一档，
      // 卡片真正进视口时还得重新生成一张，等于白烧一次解码与磁盘写入。
      const requests = [...ahead, ...behind]
        .filter((photo) => isImagePhoto(photo) && typeof photo.path === 'string')
        .map((photo) => {
          const box = virtualGridRef.current?.getItemBox(photo.id);
          const width = box?.width ?? targetRowHeight * photoAspect(photo) + CARD_PADDING * 2;
          const height = box?.height ?? targetRowHeight;
          return {
            path: photo.path as string,
            size: thumbRequestSize(width, height, dpr),
          };
        });
      prefetchThumbnails(requests);
    }, [photos, targetRowHeight]);

    const handleViewportItemsChange = useCallback(
      (start: number, end: number) => {
        prefetchRangeRef.current = { start, end };
        if (prefetchTimerRef.current) window.clearTimeout(prefetchTimerRef.current);
        prefetchTimerRef.current = window.setTimeout(() => {
          prefetchTimerRef.current = 0;
          runPrefetch();
        }, 300);
      },
      [runPrefetch]
    );

    useEffect(
      () => () => {
        if (prefetchTimerRef.current) window.clearTimeout(prefetchTimerRef.current);
      },
      []
    );

    const renderCard = useCallback(
      (photo: Photo, _style: React.CSSProperties, itemWidth: number, itemHeight: number) => (
        <ImageCard
          photo={photo}
          isSelected={selectedIds.has(photo.id)}
          onSelect={handleSelect}
          onRange={handleRange}
          onOpen={handleOpen}
          onMenu={handleMenu}
          onToggleFavorite={handleFavorite}
          onCopyImage={handleCopyImage}
          onShowDeleteConfirm={handleDeleteConfirm}
          onDragOut={handleDragOut}
          cardWidth={itemWidth}
          cardHeight={itemHeight}
          isExiting={exitingIds.has(photo.id)}
          enterDelay={introDelays.get(photo.id)}
          deferLoad={isFastScrolling}
          onMeasured={onMeasuredAspect}
        />
      ),
      [
        selectedIds,
        exitingIds,
        introDelays,
        isFastScrolling,
        onMeasuredAspect,
        handleSelect,
        handleRange,
        handleOpen,
        handleMenu,
        handleFavorite,
        handleCopyImage,
        handleDeleteConfirm,
        handleDragOut,
      ]
    );

    /**
     * 排序 / 分类切换后的「亮起」提示。
     *
     * 旧实现先把整组内容设成透明、等两帧再淡入，切换时画面会整块闪空一下；
     * 这里改成直接从 0.82 的不透明度淡到 1 —— 变化仍然看得见，
     * 但任何一帧都有内容，不会出现空白帧。用 Web Animations 重启动画，
     * 不需要额外状态，也不会给滚动容器留下常驻 transform。
     */
    const reflowKey = `${sortConfig.key}|${sortConfig.direction}|${viewKey ?? ''}`;
    const reflowRef = useRef<HTMLDivElement>(null);
    const prevReflowKeyRef = useRef(reflowKey);
    useEffect(() => {
      if (prevReflowKeyRef.current === reflowKey) return;
      prevReflowKeyRef.current = reflowKey;
      const el = reflowRef.current;
      if (!el || typeof el.animate !== 'function') return;
      el.animate([{ opacity: 0.82 }, { opacity: 1 }], {
        duration: 180,
        easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
      });
    }, [reflowKey]);

    /* ============ 空状态：把“下一步能做什么”直接放在眼前 ============ */
    if (photos.length === 0) {
      // 首屏（图库完全为空）单独设计；其余五种共用克制模板，按 emptyKind 区分语气。
      // 判定用 emptyKind 而不是 `Boolean(onImport)`：导入入口只在该出现时出现，
      // 与「这是哪一种空」是两件事，混在一起会让首屏判定被入口的有无牵着走。
      const isWelcome = emptyKind === 'library';
      return (
        <div
          className="flex-1 flex flex-col items-center justify-center text-[var(--text-tertiary)] p-12 min-h-0 overflow-y-auto text-center"
          onContextMenu={(e) => onContextMenu && onContextMenu(e)}
        >
          {isWelcome ? (
            <WelcomeEmptyState
              title={emptyTitle}
              description={emptyDescription}
              onImport={onImport}
            />
          ) : (
            <QuietEmptyState
              kind={emptyKind}
              title={emptyTitle}
              description={emptyDescription}
              onShowAll={onShowAll}
              showAllLabel={showAllLabel}
              onClearSearch={onClearSearch}
              hint={emptyHint}
            />
          )}
        </div>
      );
    }

    /* ============ 列表视图 ============ */
    if (viewMode === 'list') {
      /** 某个左列是否有可拖拽的分隔线（名称 / 日期），大小列右侧不设 */
      const resizerFor = (left: ListColumnBoundary['left']) => {
        const boundary = boundaries.find((item) => item.left === left);
        if (!boundary) return undefined;
        return (
          <ListColumnResizer
            boundary={boundary}
            visibility={visibility}
            containerWidth={listWidth}
            widths={columnWidths}
            onChange={setColumnWidths}
            onCommit={commitColumnWidths}
          />
        );
      };

      // 表头只依赖排序状态与列宽，作为 element 传给 VirtualList：滚动帧不会重渲染它。
      // 背景用不透明色（非毛玻璃）：backdrop-filter 在惯性滚动时要每帧全宽重新
      // 采样模糊，是长列表掉帧的常见来源。
      const tableHeader = (
        <thead className="bg-[var(--bg-table-header)] text-[var(--text-secondary)] font-semibold border-b border-[var(--border-subtle)] sticky top-0 z-10">
          <tr>
            <th className="px-3 py-3 rounded-tl-lg">
              <label
                className="flex items-center justify-center w-10 h-10 cursor-pointer rounded-lg hover:bg-[var(--bg-glass)] transition-colors"
                title="全选 / 取消全选"
              >
                <input
                  type="checkbox"
                  ref={selectAllRef}
                  checked={allVisibleSelected}
                  onChange={onSelectAll}
                  className="w-4 h-4 rounded-lg border-2 border-[rgba(255,255,255,0.2)] bg-[rgba(0,0,0,0.2)] text-[var(--accent-blue)] focus:ring-2 focus:ring-[rgba(var(--accent-blue-rgb),0.4)] cursor-pointer accent-[var(--accent-blue)]"
                  aria-label="全选"
                />
              </label>
            </th>
            <th className="px-3 py-3"></th>

            <SortHeader
              sortKey="name"
              label="名称"
              sortConfig={sortConfig}
              onSort={onSort}
              resizer={resizerFor('name')}
            />

            {visibility.dateTaken && (
              <SortHeader
                sortKey="dateTaken"
                label="内容创建时间"
                sortConfig={sortConfig}
                onSort={onSort}
                resizer={resizerFor('dateTaken')}
              />
            )}

            <SortHeader
              sortKey="dateModified"
              label="修改时间"
              sortConfig={sortConfig}
              onSort={onSort}
              resizer={resizerFor('dateModified')}
            />

            {visibility.dateCreated && (
              <SortHeader
                sortKey="dateCreated"
                label="创建时间"
                sortConfig={sortConfig}
                onSort={onSort}
                resizer={resizerFor('dateCreated')}
              />
            )}

            <SortHeader
              sortKey="size"
              label="大小"
              sortConfig={sortConfig}
              onSort={onSort}
              className="rounded-tr-lg"
            />
          </tr>
        </thead>
      );

      return (
        <div className="flex-1 flex flex-col w-full min-h-0">
          {/* reflow 提示挂在包裹层：不要让滚动容器常驻 transform，否则整个滚动
            内容（几十万 px 高）会被提升成一个超大合成层 */}
          <div ref={reflowRef} className="flex-1 min-h-0 flex flex-col">
            <VirtualList
              ref={virtualListRef}
              items={photos}
              selectedIds={selectedIds}
              exitingIds={exitingIds}
              header={tableHeader}
              columnWidths={columnWidths}
              visibility={visibility}
              onWidthChange={handleListWidthChange}
              onSelect={handleSelect}
              onRange={handleRange}
              onOpen={handleOpen}
              onMenu={handleMenu}
              onToggleFavorite={handleFavorite}
              onDragOut={handleDragOut}
              onBlankClick={onClearSelection}
              onContainerContextMenu={(e) => onContextMenu?.(e)}
            />
          </div>
        </div>
      );
    }

    /* ============ 网格视图 ============ */
    return (
      <div className="flex-1 flex flex-col w-full min-h-0">
        {/* 排序 / 缩放 / 分类名与批量操作都已上移到顶栏与 ContextBar，
            这里只剩滚动容器本身 —— 顶部不再有多余占位行，选中与否都不位移。 */}
        <div ref={reflowRef} className="relative flex-1 flex flex-col min-h-0">
          <VirtualGrid
            ref={virtualGridRef}
            items={photos}
            targetRowHeight={targetRowHeight}
            gap={GRID_GAP_BY_DENSITY[gridDensity]}
            onBlankClick={handleBlankClick}
            onContainerContextMenu={(e) => onContextMenu?.(e)}
            onMarqueeSelect={onMarqueeSelect}
            onFastScrollChange={setIsFastScrolling}
            onViewportItemsChange={handleViewportItemsChange}
            onColumnsChange={onColumnsChange}
            onFilterByDate={onFilterByDate}
            stickyDay={stickyDay}
          >
            {renderCard}
          </VirtualGrid>
        </div>
      </div>
    );
  }
);

ImageGrid.displayName = 'ImageGrid';

/**
 * 图库视图会被 App 的很多无关状态牵动（搜索输入、Toast、右键菜单、更新角标……）。
 * 这些变化与网格内容无关，却会让整屏卡片重新走一次 render + diff；
 * 外面包一层 memo，只有照片 / 选择 / 视图参数真的变了才重渲染。
 * 调用点需要保证回调是稳定引用（App 用 useCallback，ImageGrid 内部用 ref 转发）。
 */
const MemoImageGrid = React.memo(ImageGrid);
MemoImageGrid.displayName = 'ImageGrid';

export default MemoImageGrid;
