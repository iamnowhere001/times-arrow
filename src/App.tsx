import React, { lazy, Suspense, useState, useCallback, useMemo, useEffect, useRef } from 'react';
import { Photo, SortConfig, ViewMode, SortKey, ManualAlbum } from '@/types';
import { installMemoryPressureListener, startHeapWatch } from '@/lib/cache/cacheManager';
import { buildContextMenuActions } from '@/lib/contextMenuActions';
import { createFsErrorReporter } from '@/lib/fs/ipcGuard';
import { createUndoActionFactory, undoLastOperation, type UndoDeps } from '@/lib/fs/lastOperation';
import {
  buildCullingSummary,
  markForDelete,
  pickNextAfterRemoval,
  unmarkForDelete,
  type CullingSummary,
} from '@/lib/culling/culling';
import { useToasts } from '@/hooks/useToasts';
import { useThemeMode } from '@/hooks/useThemeMode';
import { useWindowChrome } from '@/hooks/useWindowChrome';
import { useDuplicateDetection } from '@/hooks/useDuplicateDetection';
import { useBatchTags } from '@/hooks/useBatchTags';
import { groupUnavailableSourcesByVolume, isPathInLibrary } from '@/lib/persistence/sources';
import { buildFolderTree } from '@/lib/filter/folderTree';
import Sidebar from '@/components/layout/Sidebar';
import Toolbar from '@/components/layout/Toolbar';
import SourceVolumeBanner from '@/components/layout/SourceVolumeBanner';
import type { DataAssetsTab } from '@/components/modal/DataAssetsModal';
// 整页视图路由与全部弹层各自成文件：App 只负责状态装配与布局骨架
import AppViews from '@/components/layout/AppViews';
import AppOverlays from '@/components/layout/AppOverlays';
import { useAppMenuEvents } from '@/hooks/useAppMenuEvents';
import { useAppModals } from '@/hooks/useAppModals';
import { useClearLibrary } from '@/hooks/useClearLibrary';
import { useExportFlow } from '@/hooks/useExportFlow';
import { useLibraryFilters } from '@/hooks/useLibraryFilters';
import { useMainViewNavigation } from '@/hooks/useMainViewNavigation';
import ImageGrid from '@/components/grid/ImageGrid';
import type { ImageGridHandle } from '@/types/grid';
/**
 * 详情面板按需加载：它带着 AI 分析、导出预览、批量标签等一整套交互，
 * 但用户可能整场会话都只看网格。它仍会在图库渲染后立刻开始加载，
 * 只是不再阻塞入口包的解析。
 */
const DetailsPane = lazy(() => import('@/components/detail/DetailsPane'));
import ViewErrorFallback from '@/components/common/ViewErrorFallback';
import type { ContextMenuItem } from '@/types/contextMenu';
import ErrorBoundary from '@/components/common/ErrorBoundary';
import DragOverlay from '@/components/common/DragOverlay';
import LoadingOverlay from '@/components/common/LoadingOverlay';
import ContextBar from '@/components/layout/ContextBar';
import type { DateAdjustment } from '@/components/modal/AdjustDateModal';
import CullingSummaryModal from '@/components/modal/CullingSummaryModal';
import { savePersistedConfig } from '@/lib/persistence/persistence';
import { useAppConfig } from '@/hooks/useAppConfig';
import { useCollapseAnimation } from '@/hooks/useCollapseAnimation';
import { useDragAndDrop } from '@/hooks/useDragAndDrop';
import { useFileOpFeedback } from '@/hooks/useFileOpFeedback';
import { useFileOperations } from '@/hooks/useFileOperations';
import { useIngestPipeline } from '@/hooks/useIngestPipeline';
import { useKeyboardShortcuts } from '@/hooks/useKeyboardShortcuts';
import { useGridDensity } from '@/hooks/useGridDensity';
import { useLibraryDerived } from '@/hooks/useLibraryDerived';
import { useLibraryImport } from '@/hooks/useLibraryImport';
import { useLibrarySources } from '@/hooks/useLibrarySources';
import { useManualAlbums } from '@/hooks/useManualAlbums';
import { usePersistedLibraryData } from '@/hooks/usePersistedLibraryData';
import { usePhotoActions } from '@/hooks/usePhotoActions';
import { useQuickLook } from '@/hooks/useQuickLook';
import { useSelection } from '@/hooks/useSelection';
import { useSmartAlbums } from '@/hooks/useSmartAlbums';
import { useTagAdmin } from '@/hooks/useTagAdmin';
import { useUpdateChecker } from '@/hooks/useUpdateChecker';
import { useWatcherSync } from '@/hooks/useWatcherSync';
import type { UpdatePillState } from '@/components/common/UpdatePill';
import type { SettingsTab } from '@/components/settings/SettingsView';

/** 设置面板与首启向导都只在用户真正打开时才需要，入口包不必带上它们 */
const SettingsSheet = lazy(() => import('@/components/settings/SettingsSheet'));
const OnboardingModal = lazy(() => import('@/components/modal/OnboardingModal'));

/** 挑片总结的展示数据：纯统计 + 两个动作需要的上下文 */
interface CullingSummaryData extends CullingSummary {
  /** 退出时仍标记待删的照片，供「删除 N 张」使用 */
  pendingPhotos: Photo[];
  /** 最后看的那张，供「继续挑片」从下一张开始 */
  lastPhotoId: string | null;
}

/** 主内容区的顶层视图：图库 / 时光画廊 / 按地点浏览 / 重复图片检测（整页视图，而非弹窗） */
const App: React.FC = () => {
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  // Default to dateTaken desc so the grouped view is active by default for new users
  const [sortConfig, setSortConfig] = useState<SortConfig>({ key: 'dateTaken', direction: 'desc' });
  const [scale, setScale] = useState(1);
  // 网格间距：舒适（净 4px）/ 紧凑（净 2px），默认舒适（见 lib/grid/gridDensity）
  const { gridDensity, setGridDensity } = useGridDensity();
  // 十个弹层 / 面板的开关集中管理：加一个弹窗只改 useAppModals，这里零改动
  const modals = useAppModals();
  // 筛选 / 搜索 / 侧栏分类 / 位置：同一份视图上下文（见 hooks/useLibraryFilters）
  const {
    filters,
    setFilters,
    updateFilters,
    resetFilters,
    resetViewContext,
    searchQuery,
    setSearchQuery,
    searchInputRef,
    location,
    handleSelectFolder,
    handleGoUpLocation,
    handleClearLocation,
    activeCategory,
    mediaFilter,
    handleSelectNav,
    handleSelectTag,
    handleFilterByDate,
  } = useLibraryFilters();

  /** 事件回调需读取最新照片列表：用 ref 避免闭包过期与依赖抖动 */
  const photosRef = useRef<Photo[]>([]);
  /** 稳定引用：导入流程要判断「导入前是否为空」，每次调用读最新值 */
  const hasPhotosRefCallback = useCallback(() => photosRef.current.length > 0, []);
  /**
   * 筛选面板是否展开（状态在 Toolbar 内，由其上报）。
   * 全局快捷键需要据此让行：面板里的胶囊是普通按钮，不隔离的话
   * 按 Delete 会在面板之上再叠一个「移至回收站」确认框，⌘A 还会静默改写选中集。
   */
  const handleFilterOpenChange = useCallback(
    (open: boolean) => (open ? modals.filterPanel.open() : modals.filterPanel.close()),
    [modals.filterPanel]
  );
  // 调整日期 / 存为相簿 / 清空列表 / AI 设置 / 数据与备份 / 快捷键总览的开关已收进 modals
  // 常驻来源的状态与增删（sources / unavailableSourcePaths / 启动自动恢复）见 hooks/useLibrarySources
  /** 配置是否已读取完成：完成前不写偏好，避免用默认值覆盖已存配置 */
  const [isConfigLoaded, setIsConfigLoaded] = useState(false);
  /**
   * 本次启动的自动恢复是否已经跑完（成功 / 失败 / 取消都算）。
   *
   * 用途只有一个：在「配置已读回、来源已就绪、照片还没进来」的窗口期里
   * 不要先闪一遍空图库欢迎页，等恢复结束后再决定显示内容还是空状态。
   */
  const [restoreSettled, setRestoreSettled] = useState(false);
  /**
   * 首启向导。
   *
   * 默认 `true`（不显示）：配置读出来之前先假设「已完成」，否则每次启动
   * 都会先闪一下向导再消失。读取后若发现未完成且库是空的，才真正弹出。
   */
  const [onboardingDone, setOnboardingDone] = useState(true);
  /** 本次会话内的关闭闸门：落盘是异步的，靠它避免关闭后又闪回来 */
  const [onboardingDismissed, setOnboardingDismissed] = useState(false);
  /** 手动相簿：成员集合，与智能相簿的「条件」是两种东西 */
  const [manualAlbums, setManualAlbums] = useState<ManualAlbum[]>([]);
  /** 当前打开的手动相簿；null 表示没在相簿视图里 */
  const [activeManualAlbumId, setActiveManualAlbumId] = useState<string | null>(null);
  // 拖拽状态（isDraggingFile / 遮罩进出场）见 hooks/useDragAndDrop
  const [isDetailsPaneOpen, setIsDetailsPaneOpen] = useState(true); // Control details pane visibility
  // 侧栏与详情面板的宽度：macOS 工作台惯例是可拖拽，默认值即当前固定值
  const [sidebarWidth, setSidebarWidth] = useState(244);
  const [detailsPaneWidth, setDetailsPaneWidth] = useState(380);
  // 左栏承载分类导航（含图片 / 视频筛选）与文件夹来源，默认展开
  const [isLeftPaneOpen, setIsLeftPaneOpen] = useState(true); // Control sidebar visibility
  /** 「数据与备份」打开时停在的页：来源不可用横幅直接落到「路径重连」 */
  const [dataAssetsTab, setDataAssetsTab] = useState<DataAssetsTab>('operations');
  // 外观模式（明亮 / 暗黑 / 跟随系统）与系统深浅色监听：见 hooks/useThemeMode
  const { theme, setTheme, isLight } = useThemeMode();
  // 桌面窗口细节：失焦时柔和降级 + 滚动时才显现的悬浮滚动条（见 hooks/useWindowChrome）
  useWindowChrome();

  // Toast 队列：支持多条同时展示，错误级常驻（见 hooks/useToasts）
  const { toasts, showToast, dismissToast } = useToasts();

  // 主内容区当前视图：重复检测是独立整页，而非弹窗。导航动作见 hooks/useMainViewNavigation
  const { mainView, goTo, backToLibrary } = useMainViewNavigation();

  /**
   * 设置面板的落点与开合（2026-12-02）。
   *
   * 设置不再是 `mainView` 的一种 —— 它是盖在图库上的居中面板，打开时主内容区
   * 保持不变，关掉就回到原来的照片与滚动位置。
   * `seq` 让「已在设置里又点一次入口」也能重新落位：tab 值相同不会触发重渲染。
   */
  const [settingsEntry, setSettingsEntry] = useState<{
    tab: SettingsTab;
    seq: number;
    open: boolean;
  }>({ tab: 'general', seq: 0, open: false });

  // 更新检查与应用内下载：启动后静默检查一次，入口是常驻胶囊 + 设置 · 关于卡片
  // （见 hooks/useUpdateChecker）。设置面板打开时结果就地可见，失败不再叠一条 Toast。
  const openUpdatePage = useCallback(() => {
    setSettingsEntry((current) => ({ tab: 'about', seq: current.seq + 1, open: true }));
  }, []);

  // 关于页的「查看更新日志」：在设置面板里就地换页签；单独装配 AboutView 时也有明确落点。
  const openChangelogPage = useCallback(() => {
    setSettingsEntry((current) => ({ tab: 'changelog', seq: current.seq + 1, open: true }));
  }, []);

  const updateChecker = useUpdateChecker({
    showToast,
    isAboutActive: settingsEntry.open,
  });

  // v0.6.2 批次 2：现场撤销（成功 Toast 按钮与「编辑 → 撤销上次文件操作」共用同一条链路）。
  // IPC 不回传 operation id，所以只撤日志里最近一条未撤销记录；批量场景由调用点
  // 把按钮写成「撤销 1 项」，失败一律给「在数据与备份中查看」出口。
  const undoDeps = useMemo(
    () => ({
      api: (window.electronAPI ?? undefined) as unknown as UndoDeps['api'],
      showToast,
      openDataAssets: modals.dataAssets.open,
    }),
    [showToast, modals.dataAssets.open]
  );
  const makeUndoAction = useMemo(() => createUndoActionFactory(undoDeps), [undoDeps]);
  const undoLast = useCallback(() => undoLastOperation(undoDeps), [undoDeps]);
  // 撤销入口定义得比 useKeyboardShortcuts 早：⌘Z 与菜单「编辑 → 撤销」都指向它
  const handleUndoLastOperation = useCallback(() => {
    void undoLast();
  }, [undoLast]);

  // 按内容指纹持久化的图库数据：收藏 / 标签 / 时间修正 / AI 缓存，
  // 以及会话级已导入路径的收口（见 hooks/usePersistedLibraryData）
  const {
    favoritesRef,
    tagsRef,
    dateOverridesRef,
    aiCacheRef,
    importedPathsRef,
    forgetImportedPaths,
    setFavorite,
    toggleFavorite,
    rekeyImportedPaths,
    handleUpdatePhoto,
    applyDateAdjustments,
  } = usePersistedLibraryData({ setPhotos, photosRef });

  /**
   * 清空 AI 分析缓存后同步渲染层状态。
   *
   * 主进程只负责删盘；内存里的 aiCacheRef 与已渲染照片上的 AI 字段还在，
   * 不一起清掉就会出现「缓存已清空、界面仍显示 AI 描述」的自相矛盾。
   */
  const handleAiCacheCleared = useCallback(() => {
    aiCacheRef.current.clear();
    setPhotos((prev) =>
      prev.map((photo) =>
        photo.aiDescription === undefined && photo.aiTags === undefined
          ? photo
          : { ...photo, aiDescription: undefined, aiTags: undefined }
      )
    );
  }, [aiCacheRef, setPhotos]);

  // 落盘失败统一提示 / 启动配置加载 / 视频元数据 / 偏好落盘 见 hooks/useAppConfig

  // 智能相簿：只存一组筛选条件，内容随图库实时求值（见 hooks/useSmartAlbums）
  const {
    albums,
    setAlbums,
    handleSaveAlbum,
    handleSelectAlbum,
    handleDeleteAlbum,
    handleRenameAlbum,
  } = useSmartAlbums({
    filters,
    setFilters,
    setSearchQuery,
    showToast,
  });

  // 手动相簿：成员是内容指纹集合，与智能相簿的「条件」并列存在（见 hooks/useManualAlbums）
  //
  // 调用点刻意放在 useLibraryDerived 之后：相簿的命中数与「加入相簿」都要按
  // **展示集合**（已剔除被实况图片吸收的配对视频）计算，否则侧栏数字会比网格多一张。

  /** 当前打开的手动相簿；被删掉时自动视为未打开 */
  const activeManualAlbum = useMemo(
    () => manualAlbums.find((album) => album.id === activeManualAlbumId) ?? null,
    [manualAlbums, activeManualAlbumId]
  );

  // 标签管理：重命名 / 合并 / 删除，与批量标签共用变更结构与落盘入口（见 hooks/useTagAdmin）
  const { applyTagAdmin } = useTagAdmin({ photos, tagsRef, setPhotos, showToast });

  /**
   * 离开手动相簿视图。
   *
   * 「打开相簿」= 看这本里的照片；点别的入口（分类 / 标签 / 文件夹 / 智能相簿 / 清空条件）
   * 就离开了它。不在这里统一退出的话，用户会看到「点了收藏夹却还是相簿内容」。
   * 相簿内部叠加筛选 / 搜索则**不**退出 —— 那是用户主动在相簿里挑。
   */
  const exitManualAlbumView = useCallback(() => setActiveManualAlbumId(null), []);

  /**
   * 打开一本手动相簿。
   *
   * 顺带重置视图上下文：相簿是「看这一批」，若沿用上一次的筛选 / 搜索 / 位置收窄，
   * 用户点进去会看到一片空白，还以为是相簿坏了。相簿打开后**仍可**再叠加筛选。
   */
  const handleSelectManualAlbum = useCallback(
    (album: ManualAlbum) => {
      setActiveManualAlbumId(album.id);
      resetViewContext();
    },
    [resetViewContext]
  );

  // 这一组包装只做「先退出相簿，再执行原导航」，参数类型跟随原函数，避免抄一遍签名
  const navSelect = useCallback(
    (...args: Parameters<typeof handleSelectNav>) => {
      exitManualAlbumView();
      handleSelectNav(...args);
    },
    [exitManualAlbumView, handleSelectNav]
  );
  const tagSelect = useCallback(
    (...args: Parameters<typeof handleSelectTag>) => {
      exitManualAlbumView();
      handleSelectTag(...args);
    },
    [exitManualAlbumView, handleSelectTag]
  );
  const folderSelect = useCallback(
    (...args: Parameters<typeof handleSelectFolder>) => {
      exitManualAlbumView();
      handleSelectFolder(...args);
    },
    [exitManualAlbumView, handleSelectFolder]
  );
  const smartAlbumSelect = useCallback(
    (...args: Parameters<typeof handleSelectAlbum>) => {
      exitManualAlbumView();
      handleSelectAlbum(...args);
    },
    [exitManualAlbumView, handleSelectAlbum]
  );
  const filterByDateWithExit = useCallback(
    (...args: Parameters<typeof handleFilterByDate>) => {
      exitManualAlbumView();
      handleFilterByDate(...args);
    },
    [exitManualAlbumView, handleFilterByDate]
  );
  const resetFiltersWithExit = useCallback(() => {
    exitManualAlbumView();
    resetFilters();
  }, [exitManualAlbumView, resetFilters]);
  const resetViewWithExit = useCallback(() => {
    exitManualAlbumView();
    resetViewContext();
  }, [exitManualAlbumView, resetViewContext]);

  // 图库派生数据：分组 / 排序 / 时间线 / 可见列表 / 统计 / 相簿计数 / 空状态（见 hooks/useLibraryDerived）
  const {
    timelinePhotos,
    visiblePhotos,
    filteredPhotos,
    locationBreadcrumb,
    counts,
    albumCounts,
    activeAlbumId,
    filterOptions,
    gridViewTitle,
    emptyKind,
    emptyCopy,
    libraryViewLabel,
    liveVideoOfImage,
    displayPhotos,
  } = useLibraryDerived({
    photos,
    sortConfig,
    filters,
    searchQuery,
    albums,
    manualAlbum: activeManualAlbum,
    activeCategory,
    location,
  });

  // 手动相簿的读写：计数与「加入相簿」都按展示集合算，侧栏数字才与网格一致
  const {
    counts: manualAlbumCounts,
    createAlbum: createManualAlbum,
    renameAlbum: renameManualAlbum,
    deleteAlbum: deleteManualAlbum,
    moveAlbum: moveManualAlbum,
    addToAlbum,
    removeFromAlbum,
  } = useManualAlbums({
    photos: displayPhotos,
    albums: manualAlbums,
    setAlbums: setManualAlbums,
    smartAlbums: albums,
    showToast,
  });

  // 选择集与其交互（见 hooks/useSelection）：单击 / Shift 连选 / 全选 / 筛选变化后收敛。  // 调用点必须在 useDuplicateDetection 之前：删除流程要把「从选中集中摘除」注入给它。
  const {
    selectedIds,
    setSelectedIds,
    selectedPhotos,
    selectionAnchorRef,
    selectionCursorRef,
    handleToggleSelect,
    handleRangeSelect,
    handleMarqueeSelect,
    handleSelectAllVisible,
    handleClearSelection,
    removeIdsFromSelection,
  } = useSelection({ photos, visiblePhotos });

  /**
   * 菜单上下文：只在「是否有选中」变化时通知主进程。
   * 撤销状态不在这里传 —— 主进程直接读操作日志，避免两份状态漂移。
   */
  const hasSelectionForMenu = selectedIds.size > 0;
  const hasPhotosForMenu = photos.length > 0;
  useEffect(() => {
    void window.electronAPI?.updateMenuState?.({
      hasSelection: hasSelectionForMenu,
      hasPhotos: hasPhotosForMenu,
    });
  }, [hasSelectionForMenu, hasPhotosForMenu]);

  /**
   * 「全选 / 取消全选」按钮的当前态：只统计当前视图内的照片。
   * 判定口径与列表视图表头的半选状态一致；消费方从 ImageGrid 移到 ContextBar，
   * 因此在 App 里算一次即可。
   */
  const allVisibleSelected = useMemo(
    () => visiblePhotos.length > 0 && visiblePhotos.every((p) => selectedIds.has(p.id)),
    [visiblePhotos, selectedIds]
  );

  // 网格句柄：方向键导航需要 scrollToPhoto + 按真实行几何取上下邻居
  const gridRef = useRef<ImageGridHandle>(null);

  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; photo?: Photo } | null>(
    null
  );

  /**
   * 网格右键：稳定引用，ImageGrid 的 memo 才不会被一个每次新建的闭包击穿。
   * 右键未选中的照片时先把它变成唯一选中项，让菜单里的「重命名 / 删除」
   * 作用目标与视觉直觉一致。
   */
  const handleGridContextMenu = useCallback(
    (e: React.MouseEvent, photo?: Photo) => {
      e.preventDefault();
      if (photo && !selectedIds.has(photo.id)) {
        setSelectedIds(new Set([photo.id]));
        selectionAnchorRef.current = photo.id;
      }
      setContextMenu({ x: e.clientX, y: e.clientY, photo });
    },
    [selectedIds, selectionAnchorRef, setSelectedIds]
  );

  // Loading 遮罩与导入管线：入库 / 元数据补齐 / 延迟显示 / 取消链路（见 hooks/useIngestPipeline）
  /**
   * 「算不出内容指纹」的出口：稳定引用。
   * 内联箭头会让 ingestFiles 每次渲染重建，进而击穿依赖它的 memo（见 AGENTS.md §4.7）。
   */
  const handleIdentityMissing = useCallback(
    (count: number) => {
      showToast(
        `${count} 个文件无法读取内容指纹，本次未加入图库（可检查文件权限后重试）`,
        'warning'
      );
    },
    [showToast]
  );

  const {
    loading,
    loadingProgress,
    loadingTotal,
    loadingCurrentFile,
    loadingKind,
    setLoading,
    setLoadingProgress,
    setLoadingTotal,
    setLoadingCurrentFile,
    setLoadingKind,
    activeScanIdRef,
    cancelRequestedRef,
    showLoadingSoon,
    cancelShowLoading,
    clearLoading,
    beginDropWork,
    endDropWork,
    handleCancelLoading,
    noteMeasuredAspect,
    ingestFiles,
  } = useIngestPipeline({
    setPhotos,
    dateOverridesRef,
    favoritesRef,
    tagsRef,
    aiCacheRef,
    importedPathsRef,
    // 算不出内容指纹的文件不会入库（见 useIngestPipeline）：必须说出来，
    // 否则用户只会看到「拖进来几张、列表里少几张」
    onIdentityMissing: handleIdentityMissing,
  });

  // 批量文件操作（重命名 / 删除 / 移动）的反馈状态（见 hooks/useFileOpFeedback）：
  // isFileOpBusy 同步置位 → 弹层主按钮置灰；fileOpOverlay 延迟升起 → 小批量不闪遮罩。
  const { isFileOpBusy, fileOpOverlay, beginFileOp, reportFileOp, endFileOp } = useFileOpFeedback();

  // 卡片塌陷动画：删除后先淡出再移除，并回收降级路径的 blob URL（见 hooks/useCollapseAnimation）
  const { exitingIds, removeWithCollapse, scheduleAfterExit } = useCollapseAnimation({
    photosRef,
    setPhotos,
  });

  // 选中集的增删（removeIdsFromSelection 等）已迁至 hooks/useSelection

  /** 文件操作（重命名 / 删除）的提交锁：防止确认按钮被连点导致同一批文件提交两次 */
  const fileOpLockRef = useRef(false);

  /** 重复检测页是否在前台：快捷键与参数重跑逻辑据此让行 */
  const isDuplicateDetectorOpen = mainView === 'duplicates';
  /** 时光画廊是否在前台：工具栏 / 详情面板据此让行 */
  const isTimelineOpen = mainView === 'timeline';
  /** 「按地点浏览」是否在前台 */
  const isMapOpen = mainView === 'map';
  /** 「人像」是否在前台（本地人脸识别后按人物浏览） */
  const isPeopleOpen = mainView === 'people';
  /** 「连拍挑选」是否在前台：QuickLook 翻页与快捷键据此换作用域 */
  const isBurstsOpen = mainView === 'bursts';
  /** 设置面板是否打开：Esc 关闭，其余按键让行（面板盖在图上，不能让快捷键穿透） */
  const isSettingsOpen = settingsEntry.open;
  /**
   * 左栏（侧边栏）是否真正占据左侧空间。
   *
   * 时光画廊 / 相似检测都是自带导航的「整页视图」，且它们的照片集合与图库不是同一份
   * （时光画廊按时间线排列全部照片、相似检测只看检测结果）。左栏的分类 / 相簿入口
   * 全部指向图库的那份数据，留在整页视图里既会「两个条目同时高亮」，点下去也只会
   * 悄悄改掉回到图库后看到的筛选，因此这两个视图不渲染左栏。
   * 左栏缺席后，左上角红绿灯直接压在内容上，两个整页视图的顶栏要自行留出空间
   * ——这就是把 false 传下去的含义（见各自的 `isLeftPaneOpen ? 'px-4' : 'pl-[var(--sidebar-safe-left)] pr-4'`）。
   */
  const isLeftPaneVisible = mainView === 'library' && isLeftPaneOpen;

  // 主视图切换回调需保持稳定：Hook 内 effect 依赖它，避免每次渲染重建导致防抖被反复重置
  const enterDuplicatesView = useCallback(() => goTo('duplicates'), [goTo]);
  const exitDuplicatesView = backToLibrary;

  // 重复检测领域状态与流程（见 hooks/useDuplicateDetection）
  const {
    duplicateGroups,
    isProcessingDuplicates,
    isRepartitioningDuplicates,
    duplicateProgress,
    duplicateSimilarity,
    setDuplicateSimilarity,
    duplicateScope,
    setDuplicateScope,
    duplicateExactOnly,
    setDuplicateExactOnly,
    lastScanDescription,
    handleRestoreLastScan,
    handleCheckDuplicates,
    handleCancelDuplicates,
    handleExitDuplicates,
    handleDeleteDuplicates,
    pruneDuplicateGroups,
    ignoredGroups,
    handleIgnoreGroup,
    handleRestoreIgnoredGroup,
    scanReport,
    selectedCount: duplicateSelectedCount,
  } = useDuplicateDetection({
    photos,
    selectedIds,
    showToast,
    isConfigLoaded,
    isDuplicateDetectorOpen,
    onEnterDuplicates: enterDuplicatesView,
    onExitDuplicates: exitDuplicatesView,
    removeWithCollapse,
    removeIdsFromSelection,
    scheduleAfterExit,
    makeUndoAction,
  });

  // v0.7.0 第一批：批量标签。整批只写一次配置，撤销用本次变更的 before 快照。
  const {
    applyTag: applyBatchTag,
    cancel: cancelBatchTags,
    isApplying: isApplyingBatchTags,
    progress: batchTagsProgress,
    rankedTags,
  } = useBatchTags({ photos, selectedIds, tagsRef, setPhotos, showToast });

  // 已导入路径集合与 forgetImportedPaths 已迁至 hooks/usePersistedLibraryData

  // N5：IPC 失败统一上报 + 「文件已消失」自动剔除。
  // 依赖全是稳定回调（showToast / removeWithCollapse / removeIdsFromSelection /
  // forgetImportedPaths / pruneDuplicateGroups），只在首次渲染创建一次。
  const fsGuard = useMemo(
    () =>
      createFsErrorReporter({
        showToast,
        removeWithCollapse,
        removeIdsFromSelection,
        forgetImportedPaths,
        pruneDuplicateGroups,
      }),
    [
      showToast,
      removeWithCollapse,
      removeIdsFromSelection,
      forgetImportedPaths,
      pruneDuplicateGroups,
    ]
  );

  // 导出流程：选中 → 弹层 → 结束汇总（见 hooks/useExportFlow）
  const { exportTargets, handleExportSelected, handleExportFinish, handleCloseExport } =
    useExportFlow({ selectedPhotos, showToast, fsGuard, exportModal: modals.exportModal });

  // ---------------------------------------------------------------------------
  // 目录监听（N5）：事件应用与订阅见 hooks/useWatcherSync —— 主进程只做过滤 +
  // 防抖聚合，语义判定（剔除 / 入库 / 回环过滤）与「锁内暂存、锁释放合并应用」
  // 的双保险都在 Hook 内实现。
  // ---------------------------------------------------------------------------
  const {
    markPathsTouched,
    watchCurrentDir,
    unwatchCurrentDir,
    flushPendingWatcherEvents,
    getWatchedDir,
  } = useWatcherSync({
    photosRef,
    importedPathsRef,
    fileOpLockRef,
    fsGuard,
    ingestFiles,
    showToast,
  });

  // ---------------------------------------------------------------------------
  // 库来源（N8）：记录 / 可用性探测 / 移除（见 hooks/useLibrarySources）——
  // 记录时机统一放在「导入成功之后」，失败或取消不写，
  // 因此来源列表恒等于「真正整理过的内容」，恢复时不会再撞空。
  // ---------------------------------------------------------------------------
  const {
    sources,
    sourcesRef,
    setSources,
    unavailableSourcePaths,
    setUnavailableSourcePaths,
    directorySources,
    fileSources,
    shouldAutoRestore,
    setShouldAutoRestore,
    rememberSources,
    refreshSourceAvailability,
    removeSources,
  } = useLibrarySources({
    photosRef,
    isConfigLoaded,
    forgetImportedPaths,
    removeWithCollapse,
    removeIdsFromSelection,
    pruneDuplicateGroups,
    unwatchCurrentDir,
    getWatchedDir,
    showToast,
  });

  /**
   * 不可用来源按「哪块盘」分组：拔掉外置盘时，提示要能回答「是哪块盘、插回来会怎样」，
   * 而不是只给一句「不可用」。见 SourceVolumeBanner。
   */
  const unavailableVolumeGroups = useMemo(
    () => groupUnavailableSourcesByVolume(sources, unavailableSourcePaths),
    [sources, unavailableSourcePaths]
  );
  const handleRemoveUnavailableSources = useCallback(() => {
    const removed = sources.filter((source) => unavailableSourcePaths.has(source.path));
    if (removed.length > 0) removeSources(removed);
  }, [removeSources, sources, unavailableSourcePaths]);

  /**
   * 文件夹树：必须在 useLibrarySources 之后派生 —— 它要以来源为根。
   * 计数口径用 filteredPhotos（位置收窄之前），见 lib/filter/folderTree.ts。
   */
  const folderTree = useMemo(
    () =>
      buildFolderTree({
        sources,
        photos: filteredPhotos,
        unavailable: unavailableSourcePaths,
      }),
    [sources, filteredPhotos, unavailableSourcePaths]
  );

  // 内存压力响应：主进程广播 + 渲染进程堆占用兜底，统一裁剪已登记的缓存
  useEffect(() => {
    const offPressure = installMemoryPressureListener();
    const stopHeapWatch = startHeapWatch();
    return () => {
      offPressure();
      stopHeapWatch();
    };
  }, []);

  // ---------------------------------------------------------------------------
  // 启动配置加载（含存储损坏通知）/ 视频元数据回写 / 视图偏好落盘
  // 统一收口在 hooks/useAppConfig，这里只做装配
  // ---------------------------------------------------------------------------
  useAppConfig({
    photos,
    setPhotos,
    photosRef,
    showToast,
    updateFilters,
    refreshSourceAvailability,
    favoritesRef,
    tagsRef,
    dateOverridesRef,
    aiCacheRef,
    setSources,
    sourcesRef,
    setAlbums,
    setManualAlbums,
    setTheme,
    setViewMode,
    setSortConfig,
    setScale,
    setIsLeftPaneOpen,
    setIsDetailsPaneOpen,
    setSidebarWidth,
    setDetailsPaneWidth,
    setDuplicateSimilarity,
    setDuplicateScope,
    isConfigLoaded,
    setIsConfigLoaded,
    onOnboardingState: setOnboardingDone,
    theme,
    viewMode,
    sortConfig,
    scale,
    mediaFilter,
    isLeftPaneOpen,
    isDetailsPaneOpen,
    sidebarWidth,
    detailsPaneWidth,
  });

  // 视频元数据回写（延迟合并落盘）与视图偏好落盘已随 hooks/useAppConfig 一并迁出

  // 重复检测参数持久化已随 hooks/useDuplicateDetection 一并迁出

  // 选中项（selectedPhotos）已迁至 hooks/useSelection

  // ---------------- 收藏 / 标签 / 拍摄时间修正 / 智能相簿（见对应 hooks） ----------------

  // 标注资产按内容指纹持久化，改名 / 移动无需迁移；会话去重集合的同步见 hooks/usePersistedLibraryData

  /** 应用拍摄时间修正：override 的写入与落盘见 hooks/usePersistedLibraryData */
  const handleApplyDateAdjustment = useCallback(
    async (adjustments: DateAdjustment[]) => {
      const { applied, skipped } = await applyDateAdjustments(adjustments);
      modals.adjustDate.close();

      if (applied === 0) {
        showToast('所选项目没有磁盘路径，无法调整时间', 'warning');
      } else if (skipped > 0) {
        showToast(`已调整 ${applied} 项，${skipped} 项无磁盘路径已跳过`, 'warning');
      }
      // 全部成功时不提示：详情面板的日期已经改好，网格排序也会跟着动
    },
    [applyDateAdjustments, modals.adjustDate, showToast]
  );

  /** 保存相簿：关闭弹层后交给 hooks/useSmartAlbums 的 handleSaveAlbum */
  const handleSaveAlbumAndClose = useCallback(
    (name: string) => {
      // 重名 / 无效时 hook 返回 false，弹窗保持打开让用户改名字
      if (!handleSaveAlbum(name)) return;
      modals.saveAlbum.close();
    },
    [handleSaveAlbum, modals.saveAlbum]
  );

  // ---------------- 手动相簿 ----------------

  /**
   * 「从加入相簿弹窗里新建」的一次性意图。
   *
   * 不记这一位的话，用户在「加入相簿」里点「新建相簿」、建完还得再走一遍加入流程 ——
   * 他刚才已经选过照片了，这个中间步骤是凭空多出来的。
   */
  const [pendingCreateForAdd, setPendingCreateForAdd] = useState(false);

  /**
   * 待加入相簿的照片快照。
   * 在打开弹窗的那一刻取，而不是渲染时重算 —— 弹窗打开期间右键菜单已关闭，
   * 现场的选中集可能已经变了，重算会悄悄换掉用户确认过的目标。
   * 同步留一份 ref：新建相簿成功后要立刻用，而那时闭包里的 state 可能还没更新。
   */
  const [addToAlbumPhotos, setAddToAlbumPhotos] = useState<Photo[]>([]);
  const addToAlbumPhotosRef = useRef<Photo[]>([]);

  /** 打开「新建相簿」命名弹窗 */
  const openAlbumNameCreate = useCallback(() => {
    setPendingCreateForAdd(false);
    modals.albumName.open();
  }, [modals.albumName]);

  /** 从「加入相簿」弹窗转到新建：建完自动把刚才选的照片放进去 */
  const openAlbumNameCreateForAdd = useCallback(() => {
    setPendingCreateForAdd(true);
    modals.albumName.open();
  }, [modals.albumName]);

  /** 提交新相簿名；返回 false 让弹窗保持打开（重名 / 空名） */
  const handleCreateManualAlbum = useCallback(
    (name: string): boolean => {
      const album = createManualAlbum(name);
      if (!album) return false;
      if (pendingCreateForAdd) {
        setPendingCreateForAdd(false);
        addToAlbum(album.id, addToAlbumPhotosRef.current);
      }
      return true;
    },
    [addToAlbum, createManualAlbum, pendingCreateForAdd]
  );

  const openAddToAlbum = useCallback(
    (targets: Photo[]) => {
      if (targets.length === 0) {
        showToast('请先选择要加入相簿的照片', 'info');
        return;
      }
      addToAlbumPhotosRef.current = targets;
      setAddToAlbumPhotos(targets);
      modals.addToAlbum.open();
    },
    [modals.addToAlbum, showToast]
  );

  /** 删除相簿的确认对象：手动与智能相簿共用同一个确认框，文案各自准确 */
  const [albumPendingDelete, setAlbumPendingDelete] = useState<
    | { kind: 'manual'; id: string; name: string; count: number }
    | { kind: 'smart'; id: string; name: string }
    | null
  >(null);

  const handleDeleteManualAlbum = useCallback(
    (id: string) => {
      const album = manualAlbums.find((item) => item.id === id);
      if (!album) return;
      setAlbumPendingDelete({
        kind: 'manual',
        id,
        name: album.name,
        count: manualAlbumCounts[id] ?? 0,
      });
    },
    [manualAlbumCounts, manualAlbums]
  );

  /**
   * 智能相簿删除也走确认。
   * 删除会改写筛选上下文，且没有撤销 —— 与手动相簿的「先确认再删」保持一致。
   */
  const handleRequestDeleteSmartAlbum = useCallback(
    (id: string) => {
      const album = albums.find((item) => item.id === id);
      if (!album) return;
      setAlbumPendingDelete({ kind: 'smart', id, name: album.name });
    },
    [albums]
  );

  const handleConfirmDeleteAlbum = useCallback(() => {
    if (!albumPendingDelete) return;
    if (albumPendingDelete.kind === 'manual') deleteManualAlbum(albumPendingDelete.id);
    else handleDeleteAlbum(albumPendingDelete.id);
    setAlbumPendingDelete(null);
  }, [albumPendingDelete, deleteManualAlbum, handleDeleteAlbum]);

  // clearLoading / showLoadingSoon / handleCancelLoading 等导入反馈已收口在 hooks/useIngestPipeline

  // 批量文件操作反馈（beginFileOp / reportFileOp / endFileOp）已迁至 hooks/useFileOpFeedback

  // 延迟显示遮罩 / 拖放计数 / 取消中断（showLoadingSoon、beginDropWork、handleCancelLoading 等）
  // 已全部收口在 hooks/useIngestPipeline，这里只保留调用点与返回值解构

  // 元数据批量补齐（loadMetadata）与统一入库管线（ingestFiles）已迁至 hooks/useIngestPipeline

  // 目录变动事件的应用（applyWatcherEvent）、暂存合并（flushPendingWatcherEvents）
  // 与订阅 effect 均已迁至 hooks/useWatcherSync

  // QuickLook 的翻页函数已随 hooks/useQuickLook 一并迁出（见下方调用处）

  // ---------------------------------------------------------------------------
  // 高层导入编排（打开目录 / 恢复图库 / 按路径导入 / 统一导入对话框）与来源交互
  // （点来源重扫、移除来源）统一收口在 hooks/useLibraryImport
  // ---------------------------------------------------------------------------
  const {
    restoreLibrary,
    importPickedPaths,
    handleImport,
    handleSelectDirectorySource,
    handleRemoveDirectorySource,
    handleSelectFileSources,
    handleRemoveFileSources,
  } = useLibraryImport({
    ingestFiles,
    activeScanIdRef,
    cancelRequestedRef,
    showLoadingSoon,
    cancelShowLoading,
    clearLoading,
    setLoadingTotal,
    setLoadingProgress,
    setLoadingCurrentFile,
    setLoadingKind,
    beginDropWork,
    endDropWork,
    sourcesRef,
    unavailableSourcePaths,
    rememberSources,
    removeSources,
    refreshSourceAvailability,
    watchCurrentDir,
    showToast,
    // 首次导入提示要用「导入前列表是否为空」判断，每次调用读最新值
    hasPhotos: hasPhotosRefCallback,
  });

  // 启动自动恢复：不再弹确认框，配置就绪、列表为空且有常驻来源时直接重扫。
  // 来源都是此前导入成功才记录的（用户已授权过的路径）；恢复内部仍经 scanDirectory /
  // authorizePaths 这两个授权入口，信任范围不扩大，也没有新增隐式授权入口。
  useEffect(() => {
    if (!shouldAutoRestore) return;
    setShouldAutoRestore(false);
    // 恢复期间主内容区先显示中性占位（见 isBootstrapping）：
    // 不能让用户在扫描完成前先看到「空图库 / 立即导入」的欢迎页。
    void restoreLibrary(sourcesRef.current).finally(() => setRestoreSettled(true));
  }, [restoreLibrary, setShouldAutoRestore, shouldAutoRestore, sourcesRef]);

  // 按路径导入 / 统一导入对话框 / 来源交互（点击重扫、移除）
  // 与启动自动恢复均已迁至 hooks/useLibraryImport 与 hooks/useLibrarySources

  // 选择集的交互（单击 / Shift 连选 / 全选）与收敛逻辑见下方 hooks/useSelection 调用

  const handleSortChange = useCallback((key: SortKey) => {
    setSortConfig((prev) => ({
      key,
      direction: prev.key === key && prev.direction === 'asc' ? 'desc' : 'asc',
    }));
  }, []);

  // 图库派生数据与选择集 Hook 的调用已提前到基础状态之后（见上方 useLibraryDerived / useSelection）

  // 全屏预览：状态、翻页范围与前后预加载（见 hooks/useQuickLook）
  const {
    quickLookPhoto,
    setQuickLookPhoto,
    setQuickLookScope,
    quickLookList,
    quickLookIndex,
    quickLookPreloadSources,
    handleQuickLookNext,
    handleQuickLookPrev,
  } = useQuickLook({
    visiblePhotos,
    timelinePhotos,
    isDuplicateDetectorOpen,
    isTimelineOpen,
    isBurstsOpen,
    burstsPhotos: displayPhotos,
    duplicateGroups,
  });

  // 挑片模式：标记只存会话内；删除仍走 useFileOperations 的回收站链路
  const [isCulling, setIsCulling] = useState(false);
  const [cullingMarkedIds, setCullingMarkedIds] = useState<Set<string>>(new Set());
  const [cullingSeenIds, setCullingSeenIds] = useState<Set<string>>(new Set());
  const [cullingDeletedCount, setCullingDeletedCount] = useState(0);
  const [cullingTotal, setCullingTotal] = useState(0);
  const [cullingSummaryData, setCullingSummaryData] = useState<CullingSummaryData | null>(null);
  const [pendingCullingAfterDuplicates, setPendingCullingAfterDuplicates] = useState(false);

  // 记录本轮真正看过的照片：总结里的「已看」按去重后的实际浏览算，
  // 不用索引位置估算（跳着看 / 回看都不该重复计数）。
  useEffect(() => {
    if (!isCulling || !quickLookPhoto) return;
    setCullingSeenIds((prev) => {
      if (prev.has(quickLookPhoto.id)) return prev;
      const next = new Set(prev);
      next.add(quickLookPhoto.id);
      return next;
    });
  }, [isCulling, quickLookPhoto]);

  // 清空列表：跨域复位清单（照片 / 选择 / 预览 / 筛选 / 来源 / 缓存 / 监听）见 hooks/useClearLibrary
  const { handleRequestClearList, handleConfirmClearList, handleClearList } = useClearLibrary({
    photos,
    setPhotos,
    setSelectedIds,
    setQuickLookPhoto,
    setContextMenu,
    setFilters,
    setSearchQuery,
    importedPathsRef,
    sourcesRef,
    setSources,
    setUnavailableSourcePaths,
    cancelRequestedRef,
    unwatchCurrentDir,
    clearListModal: modals.clearList,
  });

  // Shift 区间选择 / 全选 / 清空选择已迁至 hooks/useSelection

  // 批量收藏 / 取消收藏：选中项全部是收藏时 → 全部取消，否则 → 全部收藏
  const handleFavoriteSelected = useCallback(() => {
    const chosen = photos.filter((p) => selectedIds.has(p.id));
    if (chosen.length === 0) return;
    const flipTo = !chosen.every((p) => p.isFavorite);
    setFavorite(
      chosen.map((p) => p.id),
      flipTo
    );
    // 心形图标与「收藏」筛选同时变化，状态自己会说清楚，不另外弹提示
  }, [photos, selectedIds, setFavorite]);

  // 单张照片的外部动作（复制图片 / 在访达中定位 / 复制路径 / 用默认应用打开）
  // 见 hooks/usePhotoActions —— 它们只依赖路径与 Toast，不属于图库编排
  const { copyImage, showInFolder, copyPath, openInEditor } = usePhotoActions(showToast);

  // Context Menu Actions 定义在 handleCheckDuplicates 之后（见下方），
  // 避免引用尚未初始化的函数。

  // ---------------------------------------------------------------------------
  // 批量文件操作（重命名 / 删除 / 移动）见 hooks/useFileOperations —— 提交锁、
  // 回环登记、会话去重集合同步、失败分流与批量操作进度反馈都在 Hook 内实现。
  // ---------------------------------------------------------------------------
  // 移动后条目去留的依据：目标目录是否仍落在图库来源范围内。
  // 不能用「等 watcher 报 removed」兜底 —— 移动前源路径已被 markPathsTouched 登记
  // 用于回环防护，那批 removed 事件会被主动吃掉，等不到。
  // 依赖 sourcesRef（引用恒定）而不是 sources：回调要读到最新的来源列表，
  // 列出 sources 会让它每次来源变化都重建，进而让依赖它的 Hook 全部失效。
  const isTargetInLibrary = useCallback(
    (dir: string) => isPathInLibrary(dir, sourcesRef.current),
    [sourcesRef]
  );

  const {
    handleRenamePhoto,
    handleBatchRename,
    handleConfirmDelete,
    handleDeleteTargets,
    handleMoveSelected,
    handleMoveToFolder,
  } = useFileOperations({
    photos,
    selectedIds,
    setSelectedIds,
    setPhotos,
    setIsRenameModalOpen: modals.rename.set,
    setIsDeleteModalOpen: modals.deleteConfirm.set,
    showToast,
    fileOpLockRef,
    markPathsTouched,
    flushPendingWatcherEvents,
    fsGuard,
    beginFileOp,
    reportFileOp,
    endFileOp,
    removeWithCollapse,
    scheduleAfterExit,
    pruneDuplicateGroups,
    rekeyImportedPaths,
    forgetImportedPaths,
    isTargetInLibrary,
    makeUndoAction,
  });

  /** 进入挑片：只重置会话状态，从指定照片开始 */
  const startCullingAt = useCallback(
    (start: Photo) => {
      setCullingMarkedIds(new Set());
      setCullingSeenIds(new Set());
      setCullingDeletedCount(0);
      setCullingTotal(visiblePhotos.length);
      setIsCulling(true);
      setQuickLookPhoto(start);
    },
    [setQuickLookPhoto, visiblePhotos.length]
  );

  /**
   * 进入挑片：过当前视图；有选中时直接从所选第一张开始。
   * 不固定翻页快照，收藏与删除都按最新的 photos 状态反映。
   */
  const handleStartCulling = useCallback(() => {
    const selected =
      selectedIds.size > 0 ? photos.filter((photo) => selectedIds.has(photo.id)) : [];
    const start =
      selected.length > 0 && visiblePhotos.some((photo) => photo.id === selected[0].id)
        ? selected[0]
        : visiblePhotos[0];
    if (!start) return;
    startCullingAt(start);
  }, [photos, selectedIds, startCullingAt, visiblePhotos]);

  /** 关闭总结：数据清掉，避免下次打开时闪一帧旧数字 */
  const closeCullingSummary = useCallback(() => {
    modals.cullingSummary.close();
    setCullingSummaryData(null);
  }, [modals.cullingSummary]);

  /**
   * 结束一轮挑片：先记录结果，再复位会话状态。
   *
   * 有「待删」时把标记照片一起带进总结 —— 直接退出会丢失标记，
   * 总结里必须给用户一个明确的处置入口（删除 / 放弃 / 返回挑片）。
   */
  const finishCulling = useCallback(
    (options?: {
      deletedIds?: ReadonlySet<string>;
      pendingPhotos?: Photo[];
      lastPhotoId?: string | null;
    }) => {
      const pendingPhotos = options?.pendingPhotos ?? [];
      const summary = buildCullingSummary({
        seenIds: cullingSeenIds,
        photos,
        deletedIds: options?.deletedIds,
        deletedBefore: cullingDeletedCount,
        pendingMarks: pendingPhotos.length,
        total: cullingTotal,
      });
      // 一张都没看就退出（例如误触 C 后马上 Esc）不出总结，避免空弹窗
      if (summary.seen > 0) {
        setCullingSummaryData({
          ...summary,
          pendingPhotos,
          lastPhotoId: options?.lastPhotoId ?? quickLookPhoto?.id ?? null,
        });
        modals.cullingSummary.open();
      }
      setIsCulling(false);
      setCullingMarkedIds(new Set());
      setCullingSeenIds(new Set());
      setCullingDeletedCount(0);
      setCullingTotal(0);
      setQuickLookPhoto(null);
    },
    [
      cullingDeletedCount,
      cullingSeenIds,
      cullingTotal,
      modals.cullingSummary,
      photos,
      quickLookPhoto,
      setQuickLookPhoto,
    ]
  );

  const handleCloseQuickLook = useCallback(() => {
    if (isCulling) {
      const pendingPhotos = quickLookList.filter((photo) => cullingMarkedIds.has(photo.id));
      finishCulling({ pendingPhotos, lastPhotoId: quickLookPhoto?.id ?? null });
      return;
    }
    setQuickLookPhoto(null);
  }, [
    cullingMarkedIds,
    finishCulling,
    isCulling,
    quickLookList,
    quickLookPhoto,
    setQuickLookPhoto,
  ]);

  /** X：标记当前并前进（到末尾就停在最后一张） */
  const handleCullingMark = useCallback(() => {
    if (!quickLookPhoto) return;
    setCullingMarkedIds((prev) => markForDelete(prev, quickLookPhoto.id));
    if (quickLookIndex >= 0 && quickLookIndex < quickLookList.length - 1) handleQuickLookNext();
  }, [handleQuickLookNext, quickLookIndex, quickLookList.length, quickLookPhoto]);

  /** Z：撤销当前这张的待删标记 */
  const handleCullingUnmark = useCallback(() => {
    if (!quickLookPhoto) return;
    setCullingMarkedIds((prev) => unmarkForDelete(prev, quickLookPhoto.id));
  }, [quickLookPhoto]);

  /** ⌘⌫：一次删除全部标记；失败项保留标记，全部删完则进入总结 */
  const handleCullingCommit = useCallback(async () => {
    if (!quickLookPhoto || cullingMarkedIds.size === 0) return;
    const targets = quickLookList.filter((photo) => cullingMarkedIds.has(photo.id));
    if (targets.length === 0) return;
    const result = await handleDeleteTargets(targets);
    const remaining = result.failedPhotos.filter((photo) => cullingMarkedIds.has(photo.id));
    setCullingMarkedIds(new Set(remaining.map((photo) => photo.id)));
    const nextId = pickNextAfterRemoval(
      quickLookList.map((photo) => photo.id),
      quickLookPhoto.id,
      result.deletedIds
    );
    const next = nextId ? (quickLookList.find((photo) => photo.id === nextId) ?? null) : null;
    if (next) {
      setCullingDeletedCount((prev) => prev + result.deletedIds.size);
      setQuickLookPhoto(next);
    } else {
      finishCulling({
        deletedIds: result.deletedIds,
        pendingPhotos: remaining,
        lastPhotoId: quickLookPhoto.id,
      });
    }
  }, [
    cullingMarkedIds,
    finishCulling,
    handleDeleteTargets,
    quickLookList,
    quickLookPhoto,
    setQuickLookPhoto,
  ]);

  /** 总结 → 继续挑片：从最后看的那张的下一张开始，看完一轮回到开头 */
  const handleSummaryContinue = useCallback(() => {
    const lastId = cullingSummaryData?.lastPhotoId ?? null;
    const index = lastId ? visiblePhotos.findIndex((photo) => photo.id === lastId) : -1;
    const next = index >= 0 ? (visiblePhotos[index + 1] ?? visiblePhotos[0]) : visiblePhotos[0];
    closeCullingSummary();
    if (next) startCullingAt(next);
  }, [closeCullingSummary, cullingSummaryData, startCullingAt, visiblePhotos]);

  /** 总结 → 删除剩余标记：仍走回收站链路，Toast 与撤销由 handleDeleteTargets 统一给出 */
  const handleSummaryDeleteMarks = useCallback(async () => {
    const targets = cullingSummaryData?.pendingPhotos ?? [];
    closeCullingSummary();
    if (targets.length === 0) return;
    await handleDeleteTargets(targets);
  }, [closeCullingSummary, cullingSummaryData, handleDeleteTargets]);

  /**
   * 从「重复照片」的「去挑片」回来：先退出整页视图，等图库重新接手后再进入挑片，
   * 否则 QuickLook 的翻页范围仍会按重复分组计算。
   */
  useEffect(() => {
    if (!pendingCullingAfterDuplicates || isDuplicateDetectorOpen) return;
    setPendingCullingAfterDuplicates(false);
    handleStartCulling();
  }, [handleStartCulling, isDuplicateDetectorOpen, pendingCullingAfterDuplicates]);

  const handleDuplicatesToCulling = useCallback(() => {
    setPendingCullingAfterDuplicates(true);
    handleExitDuplicates();
  }, [handleExitDuplicates]);

  // handleBatchRename（批量重命名）已迁至 hooks/useFileOperations

  // runDelete（回收站删除与失败分流）与 handleConfirmDelete 已迁至 hooks/useFileOperations

  // 移动（doRunMove / runMove / handleMoveSelected）已迁至 hooks/useFileOperations

  /**
   * 侧栏树节点的落点：把拖过来的照片移动进那个目录。
   *
   * 系统拖拽只带路径，要换回条目才能走移动；标注按内容指纹关联，移动后自动跟随，无需迁移。
   * 换不回来的路径说明它不在当前列表里（例如拖的是另一个来源的照片），忽略。
   */
  const handleDropFilesToFolder = (filePaths: string[], targetDir: string) => {
    const byPath = new Map(photosRef.current.map((p) => [p.path, p]));
    const targets = filePaths.map((path) => byPath.get(path)).filter((p): p is Photo => Boolean(p));
    if (targets.length === 0) {
      showToast('拖过来的项目不在当前列表中，无法移动', 'info');
      return;
    }
    void handleMoveToFolder(targets, targetDir);
  };

  // 重复检测的完整流程（检测 / 取消 / 退出 / 结果内删除）已迁至 hooks/useDuplicateDetection

  // Context Menu Actions（菜单项构造逻辑见 contextMenuActions.ts）
  const contextMenuActions = useMemo(
    (): ContextMenuItem[] =>
      buildContextMenuActions({
        contextPhoto: contextMenu?.photo ?? null,
        visibleCount: visiblePhotos.length,
        photoCount: photos.length,
        selectedIds,
        getPhotoById: (id) => photosRef.current.find((p) => p.id === id),
        onImport: handleImport,
        onSelectAllVisible: handleSelectAllVisible,
        onCheckDuplicates: handleCheckDuplicates,
        onClearList: handleRequestClearList,
        onOpenQuickLook: setQuickLookPhoto,
        onToggleFavorite: toggleFavorite,
        // 多选时让「收藏」真正作用于整组，而不是只改右键那一张
        onToggleFavoriteMany: setFavorite,
        onCopyImage: copyImage,
        onShowInFolder: showInFolder,
        onCopyPath: copyPath,
        onOpenInEditor: openInEditor,
        onExportSelected: handleExportSelected,
        onMovePhotos: handleMoveSelected,
        onAddToAlbum: openAddToAlbum,
        onOpenAdjustDate: modals.adjustDate.open,
        onOpenRename: modals.rename.open,
        onOpenDelete: modals.deleteConfirm.open,
      }),
    // oxlint-disable-next-line react-hooks/exhaustive-deps — setQuickLookPhoto 是稳定 setter，不会因子组件重渲染而变化
    [
      contextMenu,
      visiblePhotos.length,
      photos.length,
      selectedIds,
      toggleFavorite,
      setFavorite,
      copyImage,
      showInFolder,
      copyPath,
      openInEditor,
      handleExportSelected,
      handleMoveSelected,
      openAddToAlbum,
      handleSelectAllVisible,
      handleCheckDuplicates,
      handleRequestClearList,
      handleImport,
    ]
  );

  // 媒体统计 / 相簿命中数 / 侧栏高亮已并入 hooks/useLibraryDerived

  // 侧栏「文件夹」来源区（directorySources / fileSources / 不可用计数）见 hooks/useLibrarySources

  // 筛选面板可选项（相机 / 格式 / 标签）已并入 hooks/useLibraryDerived

  // 传给 memo 组件（Toolbar / Sidebar）的回调必须保持引用稳定，
  // 否则每次 App 渲染都会生成新函数，React.memo 直接失效。
  const handleOpenSaveAlbum = modals.saveAlbum.open;
  const handleSelectTimeline = useCallback(() => goTo('timeline'), [goTo]);
  const handleSelectMap = useCallback(() => goTo('map'), [goTo]);
  const handleSelectPeople = useCallback(() => goTo('people'), [goTo]);
  const handleSelectBursts = useCallback(() => goTo('bursts'), [goTo]);
  /**
   * 连拍挑选的删除：把「建议删除」交给图库的删除确认（同一套回收站 / 撤销链路）。
   * 不在这里直接调文件操作 —— 破坏性动作必须先经过用户确认。
   */
  const handleBurstDelete = useCallback(
    (items: Photo[]) => {
      if (items.length === 0) return;
      setSelectedIds(new Set(items.map((photo) => photo.id)));
      modals.deleteConfirm.open();
    },
    [modals.deleteConfirm, setSelectedIds]
  );
  /**
   * 打开设置。
   *
   * 同一个函数既是菜单事件（带页签字符串）的落点，也是侧栏按钮的 onClick ——
   * 后者会把 MouseEvent 当第一个参数传进来，所以这里必须校验「是不是合法页签」，
   * 不能直接把入参当 tab 用。
   */
  const handleOpenSettings = useCallback((tab?: unknown) => {
    const valid =
      tab === 'general' || tab === 'appearance' || tab === 'shortcuts' || tab === 'about';
    setSettingsEntry((current) => ({
      // `valid` 收窄之后 tab 已经是那四个字面量之一，不需要再断言一次
      tab: valid ? tab : 'general',
      seq: current.seq + 1,
      open: true,
    }));
  }, []);

  /** 关闭设置面板：只收起它，主内容区与滚动位置原样保留 */
  const handleCloseSettings = useCallback(() => {
    setSettingsEntry((current) => (current.open ? { ...current, open: false } : current));
  }, []);

  /**
   * 结束首启向导。
   *
   * 标记写顶层 `onboardingDone` 而不是 `preferences`：后者是整体替换的，
   * 只写一个字段会把主题 / 视图偏好一起清掉。落盘失败最多让向导下次再出现一次，
   * 不会破坏任何已有设置。
   */
  const finishOnboarding = useCallback(
    (startImport: boolean) => {
      setOnboardingDone(true);
      setOnboardingDismissed(true);
      void savePersistedConfig({ onboardingDone: true });
      if (startImport) void handleImport();
    },
    [handleImport]
  );

  /**
   * Esc 的出口。
   *
   * 设置是盖在照片上的面板，Esc 只应收起它，不能把用户从当前整页视图（重复照片 /
   * 时光画廊）踢回图库；没有设置面板时才是「返回图库」。
   */
  const handleExitToLibrary = useCallback(() => {
    if (settingsEntry.open) {
      handleCloseSettings();
      return;
    }
    backToLibrary();
  }, [backToLibrary, handleCloseSettings, settingsEntry.open]);

  /**
   * 「显示」「帮助」里的视图类命令。
   *
   * 网格缩放与顶栏滑杆共用同一份 scale 状态（0.5–2.0，步长 0.1），
   * 这里按步长加减并夹在边界内，再四舍五入到一位小数 —— 浮点累加会漂成 0.7000000000000001，
   * 滑杆会显示 70%，但和真实值不再相等。
   */
  const handleMenuCommand = useCallback(
    (command: MenuCommand) => {
      const stepScale = (delta: number) => {
        setScale((current) => {
          const next = Math.min(2, Math.max(0.5, Math.round((current + delta) * 10) / 10));
          return next;
        });
      };
      switch (command) {
        case 'toggle-sidebar':
          setIsLeftPaneOpen((open) => !open);
          break;
        case 'toggle-details':
          setIsDetailsPaneOpen((open) => !open);
          break;
        case 'grid-larger':
          stepScale(0.1);
          break;
        case 'grid-smaller':
          stepScale(-0.1);
          break;
        case 'grid-reset':
          setScale(1);
          break;
        case 'open-shortcuts':
          modals.shortcuts.set(true);
          break;
        case 'delete-selection':
          modals.deleteConfirm.open();
          break;
        case 'start-culling':
          handleStartCulling();
          break;
      }
    },
    [modals.shortcuts, modals.deleteConfirm, handleStartCulling]
  );
  /** 地图照片条 → QuickLook：翻页范围限定在该地点的照片内 */
  const handleMapQuickLook = useCallback((photo: Photo, scope: Photo[]) => {
    setQuickLookScope(scope);
    setQuickLookPhoto(photo);
    // oxlint-disable-next-line react-hooks/exhaustive-deps — 只调用两个稳定 setter，空依赖可保持回调身份稳定
  }, []);
  const handleOpenAiSettings = modals.aiSettings.open;
  const handleCheckDuplicatesClick = useCallback(() => {
    void handleCheckDuplicates();
  }, [handleCheckDuplicates]);

  /** 总结 → 去清理重复照片：挑片与去重是整理链路的相邻两步 */
  const handleSummaryCleanDuplicates = useCallback(() => {
    closeCullingSummary();
    handleCheckDuplicatesClick();
  }, [closeCullingSummary, handleCheckDuplicatesClick]);

  /**
   * 更新胶囊：只在检查到新版本后才出现（已是最新 / 检查中都不占位）。
   * 点击直接开始下载；下载中显示百分比与进度填充；就绪后变「重启更新」并直接安装。
   */
  const updatePill = useMemo<UpdatePillState | undefined>(() => {
    const download = updateChecker.download;
    const hasUpdate = updateChecker.checkResult?.status === 'available';
    const isDownloading = download.state === 'downloading';
    const isDone = download.state === 'done';
    const canInstall =
      isDone && (download.kind ?? updateChecker.checkResult?.asset?.kind) === 'zip';
    // 没有新版本、也没在下载 / 已就绪时，顶部不出现任何更新入口
    if (!hasUpdate && !isDownloading && !canInstall && !isDone) return undefined;

    const latestVersion = updateChecker.checkResult?.latestVersion;
    const label = canInstall
      ? '重启更新'
      : isDownloading
        ? `下载中 ${download.percent}%`
        : isDone
          ? '打开安装包'
          : '更新';
    const onClick = canInstall
      ? updateChecker.install
      : isDownloading
        ? openUpdatePage
        : isDone
          ? updateChecker.openDownloaded
          : updateChecker.checkResult?.asset
            ? updateChecker.startDownload
            : updateChecker.openReleasePage;
    return {
      label,
      title: canInstall
        ? '安装已下载的更新并重启'
        : isDownloading
          ? `正在下载更新 ${download.percent}% · 点击查看进度`
          : isDone
            ? '打开已下载的安装包，手动拖入「应用程序」'
            : updateChecker.checkResult?.asset
              ? latestVersion
                ? `下载新版本 v${latestVersion}`
                : '下载新版本'
              : '该版本没有可下载的安装包，前往发布页',
      busy: updateChecker.isChecking,
      ready: canInstall,
      progress: isDownloading ? download.percent : undefined,
      onClick,
    };
  }, [openUpdatePage, updateChecker]);

  // 侧栏分类选择与媒体类型已随 hooks/useLibraryFilters 一并迁出

  // 空状态文案与主按钮的派生已并入 hooks/useLibraryDerived

  // handleUpdatePhoto（标签 / AI 结果落盘）已迁至 hooks/usePersistedLibraryData

  // ---------------------------------------------------------------------------
  // 全局键盘交互（快捷键闭环 / 方向键导航 / 指针失焦）见 hooks/useKeyboardShortcuts
  // ---------------------------------------------------------------------------
  useKeyboardShortcuts({
    visiblePhotos,
    selectedIds,
    setSelectedIds,
    selectionAnchorRef,
    selectionCursorRef,
    handleRangeSelect,
    gridRef,
    viewMode,
    contextMenu,
    setContextMenu,
    quickLookPhoto,
    setQuickLookPhoto,
    isRenameModalOpen: modals.rename.isOpen,
    isDeleteModalOpen: modals.deleteConfirm.isOpen,
    isExportModalOpen: modals.exportModal.isOpen,
    isAiSettingsOpen: modals.aiSettings.isOpen,
    isAdjustDateModalOpen: modals.adjustDate.isOpen,
    isSaveAlbumModalOpen: modals.saveAlbum.isOpen,
    isFilterPanelOpen: modals.filterPanel.isOpen,
    isClearListConfirmOpen: modals.clearList.isOpen,
    isCullingSummaryOpen: modals.cullingSummary.isOpen,
    isShortcutsOpen: modals.shortcuts.isOpen,
    setIsShortcutsOpen: modals.shortcuts.set,
    isDuplicateDetectorOpen,
    isTimelineOpen,
    isMapOpen,
    isPeopleOpen,
    isBurstsOpen,
    isSettingsOpen,
    onExitToLibrary: handleExitToLibrary,
    handleExitDuplicates,
    searchInputRef,
    handleSelectAllVisible,
    handleFavoriteSelected,
    onStartCulling: handleStartCulling,
    setIsDeleteModalOpen: modals.deleteConfirm.set,
    onUndoLastOperation: handleUndoLastOperation,
  });

  // 应用菜单 → 渲染层的事件桥（导入 / AI 设置 / 数据与备份 / 撤销），见 hooks/useAppMenuEvents。
  // 三个入口包一层 useCallback：内联箭头会让订阅每次渲染重建，漏掉时会累积多个监听。
  const handleImportPaths = useCallback(
    (picked: PickedPaths) => {
      void importPickedPaths(picked);
    },
    [importPickedPaths]
  );
  // 打开「数据与备份」可指定落在哪一页：菜单进操作日志，来源不可用横幅进路径重连
  const openDataAssetsModal = modals.dataAssets.open;
  const openDataAssets = useCallback(
    (tab: DataAssetsTab) => {
      setDataAssetsTab(tab);
      openDataAssetsModal();
    },
    [openDataAssetsModal]
  );
  const handleOpenDataAssets = useCallback(() => openDataAssets('operations'), [openDataAssets]);

  useAppMenuEvents({
    onImportPaths: handleImportPaths,
    onOpenSettings: handleOpenSettings,
    onOpenUpdate: openUpdatePage,
    onOpenAiSettings: handleOpenAiSettings,
    onOpenDataAssets: handleOpenDataAssets,
    onUndoLastOperation: handleUndoLastOperation,
    // 菜单「撤销」被点击：与 ⌘Z 走同一个撤销函数（键盘那条在 useKeyboardShortcuts 里分流）
    onUndoRequest: handleUndoLastOperation,
    onMenuCommand: handleMenuCommand,
  });

  // ---------------------------------------------------------------------------
  // 拖放导入（遮罩进出场 / 文件与文件夹分流 / 内存预览降级）见 hooks/useDragAndDrop
  // ---------------------------------------------------------------------------
  const {
    isDragOverlayMounted,
    isDragOverlayActive,
    handleDragOver,
    handleDragLeave,
    handleDrop,
    startDragOut,
  } = useDragAndDrop({
    setPhotos,
    ingestFiles,
    rememberSources,
    watchCurrentDir,
    showToast,
    activeScanIdRef,
    cancelRequestedRef,
    beginDropWork,
    endDropWork,
    setLoading,
    setLoadingProgress,
    setLoadingTotal,
    setLoadingCurrentFile,
    clearLoading,
  });

  // 空状态 / 情境条文案的派生（isEmptyLibrary / gridViewTitle 等）已并入 hooks/useLibraryDerived

  /**
   * 空状态主按钮：稳定引用。
   * 这些回调每次渲染都内联新建的话，ImageGrid 的 memo 会被击穿 ——
   * 而空状态本身恰恰是「图库为空、界面最不该重算」的时候。
   */
  const handleEmptyShowAll = useCallback(() => {
    switch (emptyCopy.action) {
      case 'clearFilters':
        // 相簿里清筛选后仍应留在相簿内，所以这里不退出相簿
        resetFilters();
        break;
      case 'showAll':
        // 走 navSelect：空相簿里的「去所有照片」必须同时退出相簿，
        // 否则点了还停在空相簿上，看起来像按钮没反应
        navSelect('all', 'all');
        break;
      case 'showAllMedia':
        updateFilters({ mediaFilter: 'all' });
        break;
      case 'goUp':
        handleGoUpLocation();
        break;
      default:
        break;
    }
  }, [emptyCopy.action, handleGoUpLocation, navSelect, resetFilters, updateFilters]);

  const handleEmptyClearSearch = useCallback(() => setSearchQuery(''), [setSearchQuery]);

  /**
   * 启动 / 恢复窗口期：主内容区不渲染工具栏与空状态。
   *
   * 两个来源：配置还没读回（几十毫秒），或来源已读回、自动恢复尚未结束。
   * 这两种情况下 photos 必然为空，直接渲染图库会先闪一遍欢迎页与 0 张的计数，
   * 等扫描完成后再换成真实内容 —— 这是启动时最明显的一次闪屏。
   */
  const isBootstrapping =
    !isConfigLoaded || (photos.length === 0 && sources.length > 0 && !restoreSettled);

  return (
    <div
      className={`app-container flex h-screen ${isLight ? 'light-theme' : ''}`}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Drag and Drop Overlay */}
      <DragOverlay mounted={isDragOverlayMounted} active={isDragOverlayActive} />
      {/* 左栏只在图库视图出现：时光画廊 / 相似照片是自带导航的整页视图，
          它们的照片集合与图库不同一份，保留左栏会同时高亮两个条目并误导点击 */}
      {mainView === 'library' && (
        <Sidebar
          onImport={handleImport}
          width={sidebarWidth}
          onWidthChange={setSidebarWidth}
          counts={counts}
          activeCategory={activeCategory}
          mediaFilter={mediaFilter}
          onSelectNav={navSelect}
          albums={albums}
          albumCounts={albumCounts}
          activeAlbumId={activeAlbumId}
          onSelectAlbum={smartAlbumSelect}
          onDeleteAlbum={handleRequestDeleteSmartAlbum}
          onRenameAlbum={handleRenameAlbum}
          onRequestSaveAlbum={handleOpenSaveAlbum}
          manualAlbums={manualAlbums}
          manualAlbumCounts={manualAlbumCounts}
          activeManualAlbumId={activeManualAlbumId}
          onSelectManualAlbum={handleSelectManualAlbum}
          onRequestCreateManualAlbum={openAlbumNameCreate}
          onRenameManualAlbum={renameManualAlbum}
          onDeleteManualAlbum={handleDeleteManualAlbum}
          onMoveManualAlbum={moveManualAlbum}
          onOpenTagManager={modals.tagManager.open}
          directorySources={directorySources}
          folderTree={folderTree}
          location={location}
          onSelectFolder={folderSelect}
          fileSources={fileSources}
          unavailableSourcePaths={unavailableSourcePaths}
          onRescanDirectorySource={handleSelectDirectorySource}
          onRemoveDirectorySource={handleRemoveDirectorySource}
          onDropFilesToFolder={handleDropFilesToFolder}
          onSelectFileSources={handleSelectFileSources}
          onRemoveFileSources={handleRemoveFileSources}
          onSelectTimeline={handleSelectTimeline}
          isTimelineActive={isTimelineOpen}
          onSelectMap={handleSelectMap}
          isMapActive={isMapOpen}
          onSelectPeople={handleSelectPeople}
          isPeopleActive={isPeopleOpen}
          onSelectBursts={handleSelectBursts}
          isBurstsActive={isBurstsOpen}
          onCheckDuplicates={handleCheckDuplicatesClick}
          onStartCulling={handleStartCulling}
          rankedTags={rankedTags}
          activeTags={filters.tags}
          onSelectTag={tagSelect}
          onRequestReset={handleRequestClearList}
          hasPhotos={photos.length > 0}
          onOpenSettings={handleOpenSettings}
          updatePill={updatePill}
          isOpen={isLeftPaneOpen}
        />
      )}
      {/* Loading Overlay for Large File Operations */}
      {loading && (
        <LoadingOverlay
          total={loadingTotal}
          progress={loadingProgress}
          currentFile={loadingCurrentFile}
          onCancel={handleCancelLoading}
          title={loadingKind === 'restore' ? '正在恢复图库' : undefined}
        />
      )}
      {/* 批量文件操作（重命名 / 删除 / 移动）的大操作遮罩 —— 延迟升起，覆盖弹层防连点 */}
      {fileOpOverlay && (
        <LoadingOverlay
          total={fileOpOverlay.total}
          progress={fileOpOverlay.done}
          currentFile={fileOpOverlay.file}
          title={fileOpOverlay.title}
        />
      )}
      {/* v0.6.2：主内容区用语义化 main，补上此前 Lighthouse 唯一的结构性无障碍缺口 */}
      <main className="main-content flex-1 flex flex-col">
        {/* 整页视图（重复检测 / 时光画廊 / 按地点 / 关于更新）由 AppViews 接管。
            图库视图留在下方：它与 App 状态有六十余处直接耦合，抽出去只是一次同规模的
            props 转发，行数不减、维护点翻倍 —— 真正的减负要靠「状态下沉」。 */}
        {mainView !== 'library' ? (
          <AppViews
            view={mainView}
            onBackToLibrary={backToLibrary}
            isLeftPaneOpen={isLeftPaneVisible}
            bursts={{
              photos: displayPhotos,
              onBack: backToLibrary,
              onQuickLook: setQuickLookPhoto,
              onRequestDelete: handleBurstDelete,
            }}
            duplicates={{
              onBack: handleExitDuplicates,
              onStartCulling: handleDuplicatesToCulling,
              duplicateGroups,
              onDeleteDuplicates: handleDeleteDuplicates,
              isProcessing: isProcessingDuplicates,
              isRepartitioning: isRepartitioningDuplicates,
              progress: duplicateProgress,
              onQuickLook: setQuickLookPhoto,
              onRecheck: () => handleCheckDuplicates(),
              onCancel: handleCancelDuplicates,
              similarity: duplicateSimilarity,
              onSimilarityChange: setDuplicateSimilarity,
              exactOnly: duplicateExactOnly,
              onExactOnlyChange: setDuplicateExactOnly,
              scope: duplicateScope,
              onScopeChange: setDuplicateScope,
              selectedCount: duplicateSelectedCount,
              onIgnoreGroup: handleIgnoreGroup,
              ignoredGroups,
              onRestoreIgnored: handleRestoreIgnoredGroup,
              scanReport,
              photos,
              onNotify: showToast,
              lastScanDescription,
              onRestoreLastScan: handleRestoreLastScan,
            }}
            timelinePhotos={timelinePhotos}
            onTimelineQuickLook={setQuickLookPhoto}
            onMapQuickLook={handleMapQuickLook}
            people={{ photos: timelinePhotos, onQuickLook: setQuickLookPhoto }}
            onBackFromPeople={backToLibrary}
          />
        ) : isBootstrapping ? (
          // 启动 / 恢复窗口期：只留一块与主内容同底色的中性占位，
          // 避免先渲染出「空图库欢迎页 + 0 张计数」再被真实内容替换。
          <div className="flex flex-1 items-center justify-center min-h-0 text-[var(--text-tertiary)]">
            <span className="text-sm animate-pulse select-none">正在载入图库…</span>
          </div>
        ) : (
          <>
            {/* 工具栏单独兜底：它挂掉时图库与快捷键仍应可用，
                不该让整屏降级到顶层「界面出了点问题」 */}
            <ErrorBoundary
              label="工具栏"
              fallback={
                <div className="app-drag shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 py-3 text-xs text-[var(--text-tertiary)]">
                  工具栏渲染出错，图库与快捷键仍可用；重新加载应用可恢复。
                </div>
              }
            >
              <Toolbar
                viewMode={viewMode}
                setViewMode={setViewMode}
                isDetailsPaneOpen={isDetailsPaneOpen}
                setIsDetailsPaneOpen={setIsDetailsPaneOpen}
                hasPhotos={photos.length > 0}
                isLeftPaneOpen={isLeftPaneOpen}
                setIsLeftPaneOpen={setIsLeftPaneOpen}
                searchQuery={searchQuery}
                onSearchQueryChange={setSearchQuery}
                searchInputRef={searchInputRef}
                filters={filters}
                onFiltersChange={updateFilters}
                onResetFilters={resetFilters}
                filterOptions={filterOptions}
                hasVideos={counts.videos > 0 || filters.durationFilter !== 'any'}
                sortConfig={sortConfig}
                onSort={handleSortChange}
                scale={scale}
                onScaleChange={setScale}
                onFilterOpenChange={handleFilterOpenChange}
                updatePill={updatePill}
              />
            </ErrorBoundary>
            <SourceVolumeBanner
              groups={unavailableVolumeGroups}
              onRelink={() => openDataAssets('relink')}
              onRemove={handleRemoveUnavailableSources}
            />
            <ContextBar
              viewTitle={libraryViewLabel}
              visibleCount={visiblePhotos.length}
              totalCount={counts.all}
              locationLabel={locationBreadcrumb?.label ?? null}
              locationCanGoUp={locationBreadcrumb?.canGoUp ?? false}
              onGoUpLocation={handleGoUpLocation}
              onClearLocation={handleClearLocation}
              filters={filters}
              searchQuery={searchQuery}
              activeAlbumName={
                activeManualAlbum?.name ?? albums.find((album) => album.id === activeAlbumId)?.name
              }
              onPatch={updateFilters}
              onResetFilters={resetFiltersWithExit}
              onClearSearch={() => setSearchQuery('')}
              onResetAll={resetViewWithExit}
              onSaveAsAlbum={modals.saveAlbum.open}
              selectedCount={selectedIds.size}
              allVisibleSelected={allVisibleSelected}
              onClearSelection={handleClearSelection}
              onSelectAll={handleSelectAllVisible}
              onFavoriteSelected={handleFavoriteSelected}
              onAddToAlbum={() => openAddToAlbum(selectedPhotos)}
              onRemoveFromAlbum={
                activeManualAlbum
                  ? () => removeFromAlbum(activeManualAlbum.id, selectedPhotos)
                  : undefined
              }
              onBatchRename={modals.rename.open}
              onMoveSelected={() => handleMoveSelected()}
              onExportSelected={handleExportSelected}
              onShowDeleteConfirm={modals.deleteConfirm.open}
              onStartCulling={handleStartCulling}
            />
            <ErrorBoundary
              label="图库"
              fallback={
                <ViewErrorFallback
                  title="图库渲染出错"
                  description="工具栏与详情面板仍可使用，可尝试切换视图或清空照片列表。"
                  actionLabel="清空照片列表"
                  onAction={handleClearList}
                />
              }
            >
              <ImageGrid
                ref={gridRef}
                photos={visiblePhotos}
                selectedIds={selectedIds}
                onToggleSelect={handleToggleSelect}
                onRangeSelect={handleRangeSelect}
                onMarqueeSelect={handleMarqueeSelect}
                onSelectAll={handleSelectAllVisible}
                onClearSelection={handleClearSelection}
                onMeasuredAspect={noteMeasuredAspect}
                viewMode={viewMode}
                scale={scale}
                gridDensity={gridDensity}
                sortConfig={sortConfig}
                onSort={handleSortChange}
                onToggleFavorite={toggleFavorite}
                onQuickLook={setQuickLookPhoto}
                onDragOut={startDragOut}
                onContextMenu={handleGridContextMenu}
                onShowDeleteConfirm={modals.deleteConfirm.open}
                onFilterByDate={filterByDateWithExit}
                viewKey={gridViewTitle}
                emptyKind={emptyKind}
                emptyHint={emptyCopy.hint}
                emptyTitle={emptyCopy.title}
                emptyDescription={emptyCopy.description}
                onImport={emptyCopy.action === 'import' ? handleImport : undefined}
                onShowAll={
                  emptyCopy.action === 'clearFilters' ||
                  emptyCopy.action === 'showAll' ||
                  emptyCopy.action === 'showAllMedia' ||
                  emptyCopy.action === 'goUp'
                    ? handleEmptyShowAll
                    : undefined
                }
                showAllLabel={emptyCopy.actionLabel}
                onClearSearch={
                  emptyCopy.action === 'clearSearch' ? handleEmptyClearSearch : undefined
                }
                exitingIds={exitingIds}
              />
            </ErrorBoundary>
          </>
        )}
      </main>
      {/* Details Pane：仅图库视图展示，重复检测页把整幅宽度让给分组列表。
          空库时不渲染：首屏唯一的任务是让用户把照片带进来，
          一块 380px、只写着「选择一张照片查看详情」的面板会把网格挤窄三成。 */}
      {mainView === 'library' && photos.length > 0 && (
        <ErrorBoundary
          label="详情面板"
          fallback={
            <div className="w-80 shrink-0 border-l border-[var(--border-subtle)] p-6 text-sm text-[var(--text-tertiary)]">
              详情面板渲染出错
            </div>
          }
        >
          <Suspense
            fallback={
              // 占位保持与面板一致的宽度，避免网格先铺满再被挤窄
              <div
                className="relative h-full shrink-0 overflow-hidden"
                style={{ width: isDetailsPaneOpen ? detailsPaneWidth : 0 }}
              />
            }
          >
            <DetailsPane
              width={detailsPaneWidth}
              onWidthChange={setDetailsPaneWidth}
              selectedPhotos={selectedPhotos}
              batchTags={{
                rankedTags,
                isApplying: isApplyingBatchTags,
                progress: batchTagsProgress,
                onApply: (op) => {
                  void applyBatchTag(op);
                },
                onCancel: cancelBatchTags,
              }}
              onUpdatePhoto={handleUpdatePhoto}
              onRenamePhoto={handleRenamePhoto}
              isDetailsPaneOpen={isDetailsPaneOpen}
              onNotify={showToast}
              onOpenAiSettings={handleOpenAiSettings}
            />
          </Suspense>
        </ErrorBoundary>
      )}
      {/* 设置：居中面板，不替换主内容区 */}
      {settingsEntry.open && (
        <Suspense fallback={null}>
          <SettingsSheet
            isOpen={settingsEntry.open}
            onClose={handleCloseSettings}
            suspended={modals.aiSettings.isOpen || modals.dataAssets.isOpen}
            about={{
              currentVersion: updateChecker.currentVersion,
              autoCheck: updateChecker.autoCheck,
              isChecking: updateChecker.isChecking,
              checkResult: updateChecker.checkResult,
              lastCheckedAt: updateChecker.lastCheckedAt,
              error: updateChecker.error,
              download: updateChecker.download,
              onCheckUpdate: updateChecker.checkNow,
              onToggleAutoCheck: updateChecker.setAutoCheck,
              onOpenChangelog: openChangelogPage,
              onOpenRelease: updateChecker.openReleasePage,
              onStartDownload: updateChecker.startDownload,
              onCancelDownload: updateChecker.cancelDownload,
              onInstall: updateChecker.install,
              onOpenDownload: updateChecker.openDownloaded,
              onRevealDownload: updateChecker.revealDownloaded,
            }}
            themeMode={theme}
            onThemeModeChange={setTheme}
            gridDensity={gridDensity}
            onGridDensityChange={setGridDensity}
            onOpenDataAssets={handleOpenDataAssets}
            onOpenAiSettings={handleOpenAiSettings}
            onAiCacheCleared={handleAiCacheCleared}
            onNotify={showToast}
            hasUpdate={updateChecker.checkResult?.status === 'available'}
            initialTab={settingsEntry.tab}
            entryKey={settingsEntry.seq}
          />
        </Suspense>
      )}
      {/* 首启向导：只有「配置已就绪 + 空库 + 从未完成」三个条件同时成立才出现 */}
      {isConfigLoaded && !onboardingDone && !onboardingDismissed && photos.length === 0 && (
        <Suspense fallback={null}>
          <OnboardingModal
            isOpen
            onClose={() => finishOnboarding(false)}
            onPickFolder={() => finishOnboarding(true)}
          />
        </Suspense>
      )}
      {/* 全部弹层与浮层：右键菜单 / Toast / 业务弹窗 / 全屏预览，见 AppOverlays */}
      <AppOverlays
        modals={modals}
        dataAssetsTab={dataAssetsTab}
        contextMenu={contextMenu}
        contextMenuActions={contextMenuActions}
        onCloseContextMenu={() => setContextMenu(null)}
        toasts={toasts}
        onDismissToast={dismissToast}
        onRenameConfirm={handleBatchRename}
        photos={photos}
        selectedIds={selectedIds}
        isFileOpBusy={isFileOpBusy}
        onDeleteConfirm={handleConfirmDelete}
        onClearListConfirm={handleConfirmClearList}
        onNotify={showToast}
        onSaveAlbum={handleSaveAlbumAndClose}
        filters={filters}
        matchCount={filteredPhotos.length}
        albums={albums}
        manualAlbums={manualAlbums}
        manualAlbumCounts={manualAlbumCounts}
        existingAlbumNames={[
          ...manualAlbums.map((album) => album.name),
          ...albums.map((album) => album.name),
        ]}
        onCreateManualAlbum={handleCreateManualAlbum}
        onCreateManualAlbumForAdd={openAlbumNameCreateForAdd}
        addToAlbumPhotos={addToAlbumPhotos}
        onAddToAlbumConfirm={(albumId) => addToAlbum(albumId, addToAlbumPhotos)}
        rankedTags={rankedTags}
        onApplyTagAdmin={applyTagAdmin}
        pendingDeleteAlbum={albumPendingDelete}
        onConfirmDeleteAlbum={handleConfirmDeleteAlbum}
        onCancelDeleteAlbum={() => setAlbumPendingDelete(null)}
        onApplyDateAdjustment={handleApplyDateAdjustment}
        selectedPhotos={selectedPhotos}
        onCloseExport={handleCloseExport}
        exportTargets={exportTargets}
        onExportFinish={handleExportFinish}
        quickLookPhoto={quickLookPhoto}
        onCloseQuickLook={handleCloseQuickLook}
        quickLookList={quickLookList}
        quickLookIndex={quickLookIndex}
        quickLookPreloadSources={quickLookPreloadSources}
        liveVideoOfImage={liveVideoOfImage}
        onQuickLookNext={handleQuickLookNext}
        onQuickLookPrev={handleQuickLookPrev}
        onQuickLookJump={setQuickLookPhoto}
        onToggleFavorite={toggleFavorite}
        culling={
          isCulling
            ? {
                marked: quickLookPhoto ? cullingMarkedIds.has(quickLookPhoto.id) : false,
                markedCount: cullingMarkedIds.size,
                onMark: handleCullingMark,
                onUnmark: handleCullingUnmark,
                onCommit: () => {
                  void handleCullingCommit();
                },
              }
            : undefined
        }
      />
      {/* 挑片结束总结：属于挑片流程而不是独立业务弹窗，放在 AppOverlays 之后，
          避免把「本轮统计 + 待删处置」的十余个参数塞进 AppOverlays。 */}
      <CullingSummaryModal
        isOpen={modals.cullingSummary.isOpen}
        seen={cullingSummaryData?.seen ?? 0}
        total={cullingSummaryData?.total ?? 0}
        favorites={cullingSummaryData?.favorites ?? 0}
        deleted={cullingSummaryData?.deleted ?? 0}
        pendingMarks={cullingSummaryData?.pendingMarks ?? 0}
        canContinue={visiblePhotos.length > 0}
        onDeleteMarks={() => {
          void handleSummaryDeleteMarks();
        }}
        onContinue={handleSummaryContinue}
        onCleanDuplicates={handleSummaryCleanDuplicates}
        onClose={closeCullingSummary}
      />
    </div>
  );
};

export default App;
