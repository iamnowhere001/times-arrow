/**
 * 图库派生数据 Hook（从 App 抽出）。
 *
 * 把「照片列表 + 排序 + 筛选 + 搜索 + 相簿」派生出的全部只读数据集中一处：
 * 日期分组序列、时间线序列、实况照片配对、当前可见列表、侧栏统计、
 * 相簿命中计数、筛选面板可选项，以及五种空状态判定。
 *
 * 这些计算彼此有依赖（可见列表依赖分组排序，统计依赖实况配对），
 * 集中后依赖链一眼可见；对外仍是逐项 useMemo，等价于拆分前 App 中的各段计算。
 */

import { useDeferredValue, useEffect, useMemo, useRef } from 'react';
import { LibraryLocation, ManualAlbum, Photo, PhotoFilters, SmartAlbum, SortConfig } from '@/types';
import { computeAlbumCounts, type AlbumCountCache } from '@/lib/album/albumCounts';
import { recordPerfSample } from '@/lib/perf/perfMetrics';
import { photosInAlbum } from '@/lib/album/manualAlbums';
import { groupPhotos, sortPhotosByTimeline } from '@/lib/media/photoGrouping';
import { buildLivePairs, isSelfiePhoto, isScreenshotPhoto } from '@/lib/media/mediaTypes';
import { isAudioPhoto, isVideoPhoto } from '@/utils';
import {
  applyPhotoFilters,
  buildFilterFacets,
  describePinyinMatch,
  filtersEqual,
  hasAdvancedFilters,
} from '@/lib/filter/filters';
import {
  applyLocationScope,
  deriveLocationBreadcrumb,
  hasLocation,
  type LocationBreadcrumb,
} from '@/lib/filter/location';
import {
  deriveEmptyStateCopy,
  deriveLibraryViewState,
  libraryViewName,
  type EmptyKind,
} from '@/lib/filter/libraryViewState';

export interface UseLibraryDerivedParams {
  photos: Photo[];
  sortConfig: SortConfig;
  filters: PhotoFilters;
  /** 搜索关键词（文件名 / 相机 / 格式） */
  searchQuery: string;
  /** 智能相簿（只存筛选条件，命中数随图库实时变化） */
  albums: SmartAlbum[];
  /** 当前打开的手动相簿；null 表示不按相簿收窄 */
  manualAlbum: ManualAlbum | null;
  /** 侧栏分类（全部 / 收藏）：由筛选状态派生 */
  activeCategory: string;
  /** 位置（来源 文件夹）；未收窄时传 EMPTY_LOCATION */
  location: LibraryLocation;
  /**
   * 「刚导入的这批」的内容指纹集合；null / 空集合表示不收窄。
   * 只有会话内存在：它回答「这次导入进了什么」，不是一条可保存的筛选条件。
   */
  importBatchFileIds?: ReadonlySet<string> | null;
}

export interface LibraryDerivedResult {
  /** 排序 + 日期分组后的照片（网格 / 列表渲染源） */
  groupedPhotos: ReturnType<typeof groupPhotos>;
  /** 分组内展开的排序序列（供可见筛选复用，避免重复排序） */
  sortedPhotos: Photo[];
  /** 时光画廊：按拍摄时间升序排列的全部照片（忽略筛选 / 搜索）；缺失时间取 0 排最前 */
  timelinePhotos: Photo[];
  /** 参与展示的条目：已剔除被实况图片吸收的配对视频 */
  displayPhotos: Photo[];
  /** 实况照片 id 集合（「同目录同名视频配对」上下文，随照片集合预计算） */
  livePhotoIds: Set<string>;
  /** 图片 id → 配对视频 id（：全屏预览里展开播放实况视频用） */
  liveVideoOfImage: Map<string, string>;
  /**
   * 当前视图真正展示的照片：可组合筛选 + 关键词搜索 + 位置收窄。
   * 统一驱动网格渲染 / 全选 / QuickLook 翻页 / 区间连选 / 方向键导航。
   */
  visiblePhotos: Photo[];
  /** 位置收窄前的命中集合（文件夹树的计数口径：数字 = 点进去会看到多少张） */
  filteredPhotos: Photo[];
  /** 当前位置的面包屑；未收窄时为 null（不依赖来源列表，见 location.ts） */
  locationBreadcrumb: LocationBreadcrumb | null;
  /** 媒体统计（侧栏「图库 / 媒体类型」与顶部筛选共用） */
  counts: {
    all: number;
    favorites: number;
    videos: number;
    audios: number;
    images: number;
    selfies: number;
    screenshots: number;
    livePhotos: number;
  };
  /** 每个智能相簿当前命中的数量 */
  albumCounts: Record<string, number>;
  /** 当前视图恰好等价于哪个相簿（用于侧栏高亮）；非相簿视图为 null */
  activeAlbumId: string | null;
  /** 筛选面板的可选项（相机 / 格式 / 标签）；口径与 matchesFilters 一致 */
  filterOptions: { cameras: string[]; formats: string[]; tags: string[] };
  /** 图库完全没有内容 */
  isEmptyLibrary: boolean;
  /** 有关键词但无匹配 */
  isSearchEmpty: boolean;
  /** 结果里有靠拼音命中的中文词时的解释（如「按拼音匹配：旅行」）；无则 null */
  searchPinyinHint: string | null;
  /** 高级筛选条件下无匹配 */
  isFilterEmpty: boolean;
  /** 收藏夹为空 */
  isFavoritesEmpty: boolean;
  /** 媒体类型筛选下为空 */
  isMediaFilterEmpty: boolean;
  /**
   * 当前分类的标识（仅用于切换分类时重置网格入场动画）。
   * 界面上不显示它 —— 可见的那行标题统一走 `libraryViewLabel`。
   */
  gridViewTitle: string;
  /** 当前空状态的种类（仅当可见列表为 0 时有意义，判定与取值见 libraryViewState） */
  emptyKind: EmptyKind;
  /** 空状态的文案与主按钮（由 emptyKind 派生，App 只把 action 映射成回调） */
  emptyCopy: ReturnType<typeof deriveEmptyStateCopy>;
  /**
   * 「现在在看什么」的一行名字：情境条标题与左栏高亮行共用这一份口径。
   * 侧栏展开时两者互相印证；收起时它是界面上唯一的方位提示。
   */
  libraryViewLabel: string;
}

export function useLibraryDerived({
  photos,
  sortConfig,
  filters,
  searchQuery,
  albums,
  manualAlbum,
  activeCategory,
  location,
  importBatchFileIds,
}: UseLibraryDerivedParams): LibraryDerivedResult {
  /**
   * 实况照片配对。
   *
   * 配对上的视频从所有列表与计数里排除：以前它既作为「实况照片」的一半存在，
   * 又作为独立视频出现一次，用户会以为拍重了。
   * 原始 `photos` 仍然完整 —— 展开播放时要按 id 找回那条视频。
   */
  const livePairs = useMemo(() => buildLivePairs(photos), [photos]);
  const livePhotoIds = livePairs.livePhotoIds;

  /** 参与展示的条目：去掉被实况图片吸收的配对视频 */
  const displayPhotos = useMemo(() => {
    if (livePairs.pairedVideoIds.size === 0) return photos;
    return photos.filter((photo) => !livePairs.pairedVideoIds.has(photo.id));
  }, [photos, livePairs]);

  /**
   * 手动相簿收窄：成员是内容指纹集合，不是筛选条件。
   * 放在排序与筛选之前 —— 相簿是「看哪一批」，筛选是「在这批里挑什么」，顺序反了会
   * 把库外成员也算进筛选选项。
   */
  const scopedPhotos = useMemo(
    () => (manualAlbum ? photosInAlbum(displayPhotos, manualAlbum) : displayPhotos),
    [displayPhotos, manualAlbum]
  );

  // Grouping Logic：排序 + 日期分组（实现见 photoGrouping.ts）
  const groupedPhotos = useMemo(
    () => groupPhotos(scopedPhotos, sortConfig),
    [scopedPhotos, sortConfig]
  );

  // groupedPhotos 内部已完成排序，这里直接展开，避免对同一份数据重复排序
  const sortedPhotos = useMemo(
    () => groupedPhotos.flatMap((group) => group.photos),
    [groupedPhotos]
  );

  const timelinePhotos = useMemo(() => sortPhotosByTimeline(displayPhotos), [displayPhotos]);

  /**
   * 搜索词的降级值。
   *
   * 大库里一次过滤 + 重排是几十毫秒级的同步任务，直接绑输入框会让每次按键都掉帧。
   * `useDeferredValue` 让输入框保持即时响应，列表在后台以低优先级追上；
   * 关键词没有变化时（例如改的是筛选条件）它仍然是同步值，不会引入额外延迟。
   */
  const deferredSearchQuery = useDeferredValue(searchQuery);

  /**
   * 位置收窄前的命中集合。
   *
   * 文件夹树的计数要用它而不是 visiblePhotos：节点数字的含义是
   * 「点进这个目录会看到多少张」，如果先按位置收窄再计数，
   * 树里所有不在当前位置的节点都会变成 0。
   */
  const filteredPhotos = useMemo(
    () => applyPhotoFilters(sortedPhotos, filters, deferredSearchQuery, { livePhotoIds }),
    [sortedPhotos, filters, deferredSearchQuery, livePhotoIds]
  );

  /**
   * 搜索耗时采样：搜索词变化 → 结果绘制完成（性能折叠区只录样本，不参与业务）。
   * 没有搜索词 / 输入框还在等 deferred 值追平时不记，避免把空输入也算一次延迟。
   */
  const searchStartedAtRef = useRef(0);
  useEffect(() => {
    searchStartedAtRef.current = searchQuery.trim() ? performance.now() : 0;
  }, [searchQuery]);
  useEffect(() => {
    if (!searchQuery.trim() || deferredSearchQuery !== searchQuery) return;
    const startedAt = searchStartedAtRef.current;
    if (!startedAt) return;
    searchStartedAtRef.current = 0;
    const frame = requestAnimationFrame(() => {
      recordPerfSample('search', performance.now() - startedAt);
    });
    return () => cancelAnimationFrame(frame);
  }, [deferredSearchQuery, filteredPhotos, searchQuery]);

  // 拼音命中解释：只扫前 200 条，无拼音命中时返回 null（不新增面板，条件条旁边一句说明）
  const searchPinyinHint = useMemo(
    () => describePinyinMatch(filteredPhotos, deferredSearchQuery),
    [filteredPhotos, deferredSearchQuery]
  );

  const locatedPhotos = useMemo(
    () => applyLocationScope(filteredPhotos, location),
    [filteredPhotos, location]
  );

  /**
   * 「刚导入的这批」：会话内的第三个收窄维度，与位置 / 筛选 / 搜索正交叠加。
   *
   * 按内容指纹比较而不是 id：照片被改名或移动后仍然指得准，删掉的自然不在列表里。
   * 传 null 表示不收窄 —— 它不是一个持久的筛选条件，因此不进 `PhotoFilters`，
   * 也不出现在「存为智能相簿」里。
   */
  const visiblePhotos = useMemo(() => {
    if (!importBatchFileIds || importBatchFileIds.size === 0) return locatedPhotos;
    return locatedPhotos.filter((photo) => !!photo.fileId && importBatchFileIds.has(photo.fileId));
  }, [locatedPhotos, importBatchFileIds]);

  const locationBreadcrumb = useMemo(() => deriveLocationBreadcrumb(location), [location]);

  const counts = useMemo(() => {
    let videos = 0;
    let audios = 0;
    let favorites = 0;
    let selfies = 0;
    let screenshots = 0;
    let livePhotos = 0;

    for (const p of displayPhotos) {
      if (p.isFavorite) favorites += 1;
      if (isVideoPhoto(p)) {
        videos += 1;
        continue;
      }
      if (isAudioPhoto(p)) {
        audios += 1;
        continue;
      }
      // 智能分类（自拍 / 截屏 / 实况照片）只针对图片
      if (isSelfiePhoto(p)) selfies += 1;
      if (isScreenshotPhoto(p)) screenshots += 1;
      if (livePhotoIds.has(p.id)) livePhotos += 1;
    }

    return {
      all: displayPhotos.length,
      favorites,
      videos,
      audios,
      images: displayPhotos.length - videos - audios,
      selfies,
      screenshots,
      livePhotos,
    };
  }, [displayPhotos, livePhotoIds]);

  /**
   * 相簿命中数：未变化的照片对象直接复用上一轮的单张判定。
   * 导入 / 元数据回填期间 photos 高频换数组，但绝大多数条目引用未变 ——
   * 全量重算会是 O(相簿 × 照片)，且和网格渲染挤在同一帧。
   * 纯函数在 src/lib/album/albumCounts.ts，有单测守着缓存失效条件。
   */
  const albumCountsCacheRef = useRef<AlbumCountCache | null>(null);
  const albumCounts = useMemo(() => {
    const result = computeAlbumCounts(
      displayPhotos,
      albums,
      livePhotoIds,
      albumCountsCacheRef.current
    );
    albumCountsCacheRef.current = result.cache;
    return result.counts;
  }, [albums, displayPhotos, livePhotoIds]);

  /**
   * 当前视图恰好等价于哪个智能相簿（用于侧栏高亮）。
   * 打开手动相簿时不参与判定：否则筛选为空的手动相簿会与「全部照片」型智能相簿同时高亮。
   */
  const activeAlbumId = useMemo(
    () =>
      manualAlbum
        ? null
        : (albums.find((album) => filtersEqual(album.filters, filters))?.id ?? null),
    [albums, filters, manualAlbum]
  );

  // 筛选面板的可选项（相机 / 格式 / 标签）：随元数据与标签变化动态更新。
  // 三类选项一次遍历得出，避免元数据回填时对全库重复扫描多趟。
  const filterOptions = useMemo(() => buildFilterFacets(displayPhotos), [displayPhotos]);

  // 空状态 / 情境条文案派生（实现见 libraryViewState.ts）。
  // memo 成稳定引用：这两个对象会一路传到 ImageGrid / ContextBar 的 props 上，
  // 每次 App 渲染都新建一份会让下游的 memo 形同虚设。
  const viewState = useMemo(
    () =>
      deriveLibraryViewState({
        photoCount: displayPhotos.length,
        visibleCount: visiblePhotos.length,
        // 用降级后的关键词：否则会短暂出现「可见列表还是旧结果、空状态却按新关键词判定」
        searchQuery: deferredSearchQuery,
        activeCategory,
        mediaFilter: filters.mediaFilter,
        hasAdvancedFilters: hasAdvancedFilters(filters),
        favoritesOnly: filters.favoritesOnly,
        hasLocation: hasLocation(location),
        locationLabel: locationBreadcrumb?.label ?? '',
        albumName: manualAlbum?.name,
      }),
    [
      activeCategory,
      deferredSearchQuery,
      displayPhotos.length,
      filters,
      location,
      locationBreadcrumb,
      manualAlbum,
      visiblePhotos.length,
    ]
  );

  const emptyCopy = useMemo(
    () =>
      deriveEmptyStateCopy({
        kind: viewState.emptyKind,
        searchQuery: deferredSearchQuery,
        mediaFilter: filters.mediaFilter,
        totalCount: counts.all,
        locationLabel: locationBreadcrumb?.label ?? '',
      }),
    [counts.all, deferredSearchQuery, filters.mediaFilter, locationBreadcrumb, viewState.emptyKind]
  );

  // 顶栏补位的「现在在看什么」：相簿视图直接用相簿名（用户自己起的名字）
  const libraryViewLabel = libraryViewName({
    category: activeCategory,
    mediaFilter: filters.mediaFilter,
    albumName: manualAlbum?.name ?? albums.find((album) => album.id === activeAlbumId)?.name,
    locationLabel: locationBreadcrumb?.label,
  });

  return {
    groupedPhotos,
    sortedPhotos,
    timelinePhotos,
    livePhotoIds,
    liveVideoOfImage: livePairs.videoOfImage,
    displayPhotos,
    visiblePhotos,
    filteredPhotos,
    locationBreadcrumb,
    counts,
    albumCounts,
    activeAlbumId,
    filterOptions,
    ...viewState,
    /** 相簿视图的标识用用户起的名字，比「所有照片」更能说明现在是哪一组 */
    gridViewTitle: manualAlbum?.name ?? viewState.gridViewTitle,
    emptyCopy,
    libraryViewLabel,
    searchPinyinHint,
  };
}
