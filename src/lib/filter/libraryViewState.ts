/**
 * 图库空状态与标题派生（从 App 抽出的纯逻辑）。
 *
 * 图库需要区分多种「空」：完全为空 / 收藏夹为空 / 搜索无结果 /
 * 筛选无结果 / 媒体筛选为空。这些判断彼此有优先级依赖，集中在一处便于阅读与核对，
 * 输出结果供 App 的空状态文案与网格标题直接使用。
 */

import { MediaFilter } from '@/types';
import { MEDIA_FILTER_LABELS } from '@/lib/filter/filters';

/**
 * 空状态的种类。
 *
 * 定义在这里而不是组件里：判定优先级是本文件的事，组件只负责按种类挑图形与语气。
 * `library` 走单独设计的首屏，其余四种共用克制模板。
 */
export type EmptyKind =
  | 'library' // 图库完全为空
  | 'search' // 有关键词但无匹配
  | 'filter' // 高级筛选条件下无匹配
  | 'media' // 当前媒体类型没有内容
  | 'folder' // 当前文件夹里没有匹配
  | 'favorites' // 收藏夹为空
  | 'album'; // 手动相簿里还没有照片（F1）

export interface LibraryViewState {
  /**
   * 当前属于哪一种空状态（非空时无意义，仅当可见列表为 0 时参考）。
   * 优先级与下面各布尔判定一致，集中一处避免调用方再排一次顺序。
   */
  emptyKind: EmptyKind;
  /** 图库完全没有内容 */
  isEmptyLibrary: boolean;
  /** 有关键词但无匹配 */
  isSearchEmpty: boolean;
  /** 高级筛选条件下无匹配 */
  isFilterEmpty: boolean;
  /** 收藏夹为空 */
  isFavoritesEmpty: boolean;
  /** 媒体类型筛选下为空 */
  isMediaFilterEmpty: boolean;
  /** 当前文件夹 / 来源下为空（F11） */
  isLocationEmpty: boolean;
  /** 手动相簿为空（F1） */
  isAlbumEmpty: boolean;
  /** 当前位置的面包屑文案（空状态指名道姓用） */
  locationLabel: string;
  /**
   * 当前分类的标识（如「所有照片」「截屏」）。
   * 只用于切换分类时让网格整组淡入，不作为界面上的一行标题 ——
   * 标题由 `libraryViewName` 统一给出，两处必须同名。
   */
  gridViewTitle: string;
}

export interface LibraryViewStateInput {
  /** 图库条目总数（photos.length） */
  photoCount: number;
  /** 当前可见条目数（visiblePhotos.length） */
  visibleCount: number;
  /** 搜索关键词 */
  searchQuery: string;
  /** 侧栏分类：all / favorites */
  activeCategory: string;
  /** 媒体类型筛选 */
  mediaFilter: MediaFilter;
  /** 是否存在高级筛选条件 */
  hasAdvancedFilters: boolean;
  /** 是否仅显示收藏 */
  favoritesOnly: boolean;
  /** 是否已按来源 / 文件夹收窄（F11）：收窄后空列表要解释成「这个文件夹是空的」 */
  hasLocation?: boolean;
  /** 当前位置的面包屑文案，用于空状态里指名道姓 */
  locationLabel?: string;
  /** 当前打开的手动相簿名（F1）；非相簿视图为 undefined */
  albumName?: string;
}

export function deriveLibraryViewState(input: LibraryViewStateInput): LibraryViewState {
  const {
    photoCount,
    visibleCount,
    searchQuery,
    activeCategory,
    mediaFilter,
    hasAdvancedFilters,
    favoritesOnly,
    hasLocation = false,
    locationLabel = '',
    albumName,
  } = input;

  const isEmptyLibrary = photoCount === 0;
  const isSearchEmpty = !isEmptyLibrary && !!searchQuery.trim() && visibleCount === 0;
  const isFilterEmpty =
    !isEmptyLibrary && !isSearchEmpty && hasAdvancedFilters && visibleCount === 0;
  // 相簿空：库里有照片、相簿本身没有成员。排在筛选空之后 ——
  // 相簿里有东西但被筛选筛没了，该说的是「没有符合条件的结果」。
  const isAlbumEmpty =
    !isEmptyLibrary && !isSearchEmpty && !isFilterEmpty && !!albumName && visibleCount === 0;
  const isFavoritesEmpty =
    !isEmptyLibrary &&
    !isSearchEmpty &&
    !isFilterEmpty &&
    !isAlbumEmpty &&
    favoritesOnly &&
    visibleCount === 0;
  const isLocationEmpty =
    !isEmptyLibrary &&
    !isSearchEmpty &&
    !isFilterEmpty &&
    !isAlbumEmpty &&
    !isFavoritesEmpty &&
    hasLocation &&
    visibleCount === 0;
  const isMediaFilterEmpty =
    !isEmptyLibrary &&
    !isSearchEmpty &&
    !isFilterEmpty &&
    !isAlbumEmpty &&
    !isFavoritesEmpty &&
    !isLocationEmpty &&
    mediaFilter !== 'all' &&
    visibleCount === 0;
  const gridViewTitle =
    activeCategory === 'favorites'
      ? '收藏夹'
      : mediaFilter === 'all'
        ? '所有照片'
        : MEDIA_FILTER_LABELS[mediaFilter];

  // 空状态种类：与上面各判定的优先级一致，集中排一次序，
  // 避免 App 与空状态组件各排一遍、将来改一处忘另一处。
  // 「位置空」排在「筛选空」之后、媒体空之前：文件夹里没有命中时，
  // 最该说的一句话是「这个文件夹是空的」，而不是复述筛选条件。
  const emptyKind: EmptyKind = isEmptyLibrary
    ? 'library'
    : isSearchEmpty
      ? 'search'
      : isFilterEmpty
        ? 'filter'
        : isAlbumEmpty
          ? 'album'
          : isFavoritesEmpty
            ? 'favorites'
            : isLocationEmpty
              ? 'folder'
              : isMediaFilterEmpty
                ? 'media'
                : // 兜底：列表为空但不属于以上任何一类，按「没找到」处理，语气与搜索一致。
                  'search';

  return {
    emptyKind,
    isEmptyLibrary,
    isSearchEmpty,
    isFilterEmpty,
    isFavoritesEmpty,
    isMediaFilterEmpty,
    isLocationEmpty,
    isAlbumEmpty,
    locationLabel,
    gridViewTitle,
  };
}

export interface LibraryViewNameInput {
  /** 侧栏分类：all / favorites */
  category: string;
  /** 当前媒体类型筛选 */
  mediaFilter: MediaFilter;
  /** 当前视图恰好等价于某个智能相簿时的名字 */
  albumName?: string;
  /** 当前位置的面包屑（来源 › 文件夹），未选位置时为空 */
  locationLabel?: string;
}

/**
 * 「现在在看什么」的一行名字 —— 左栏收起时由顶栏接住这个问题。
 *
 * 侧栏展开时这件事由高亮行回答，收起后左上角只剩一个开关按钮，用户会瞬时失去方位。
 * 口径与侧栏行文案保持一致：位置在最前（它是「在哪」），其后才是分类与媒体类型；
 * 相簿视图直接用相簿名，因为那是用户自己起的名字，比「收藏夹 · 视频」这类组合更能说明当前在哪。
 */
export const libraryViewName = (input: LibraryViewNameInput): string => {
  const albumName = input.albumName?.trim();
  if (albumName) return albumName;

  const parts: string[] = [];
  const location = input.locationLabel?.trim();
  if (location) parts.push(location);
  if (input.category === 'favorites') parts.push('收藏夹');
  if (input.mediaFilter !== 'all') parts.push(MEDIA_FILTER_LABELS[input.mediaFilter]);
  if (parts.length > 0) return parts.join(' · ');

  // 默认视图说「所有照片」而不是 gridViewTitle 的「所有媒体」：
  // 顶栏是给用户看的方位提示，侧栏那一行也叫「所有照片」，两处必须同名。
  return '所有照片';
};

/** 空状态主按钮要做的事；具体回调由调用方按动作分发（纯函数不持有 setState） */
export type EmptyStateAction =
  'import' | 'clearSearch' | 'clearFilters' | 'showAll' | 'showAllMedia' | 'goUp' | 'none';

export interface EmptyStateCopy {
  title: string;
  description: string;
  /** 旁注读数：给「是没找到还是本来就没有」一个参照 */
  hint?: string;
  action: EmptyStateAction;
  actionLabel?: string;
}

export interface EmptyStateCopyInput {
  kind: EmptyKind;
  searchQuery: string;
  mediaFilter: MediaFilter;
  /** 图库条目总数（counts.all），仅用于旁注读数 */
  totalCount: number;
  /** 当前位置面包屑：空文件夹要说清「哪个文件夹」 */
  locationLabel?: string;
}

/**
 * 空状态的文案与主按钮。
 *
 * 之前这段是 App.tsx 里一组 50 行的嵌套三元 —— 标题、描述、按钮、动作四个维度
 * 各自按同一组条件分支，改一处文案要横着读四遍。抽成纯函数后：文案集中、可单测，
 * App 只负责把 action 映射成回调。
 */
export function deriveEmptyStateCopy({
  kind,
  searchQuery,
  mediaFilter,
  totalCount,
  locationLabel,
}: EmptyStateCopyInput): EmptyStateCopy {
  const mediaLabel = MEDIA_FILTER_LABELS[mediaFilter];
  const place = locationLabel?.trim() || '这个位置';
  const copy = ((): EmptyStateCopy => {
    switch (kind) {
      case 'library':
        return {
          title: '打开你的图库',
          // 拖进来怎么做由下方的投放区自己说；这段只补它没说的事：
          // 文件夹会被记住、导入可以中途取消。
          description: '打开过的文件夹会被记住，下次启动自动重开；导入过程中随时可以取消。',
          action: 'import',
        };
      case 'search':
        return {
          title: '没有匹配的结果',
          description: `没有与「${searchQuery}」匹配的内容。`,
          action: 'clearSearch',
        };
      case 'filter':
        return {
          title: '没有符合筛选条件的结果',
          description: '换个更宽的条件，或清除筛选。',
          action: 'clearFilters',
          actionLabel: '清除筛选',
        };
      case 'folder':
        return {
          title: '这个位置没有照片',
          description: `「${place}」下没有可显示的内容。`,
          action: 'goUp',
          actionLabel: '返回上级',
        };
      case 'media':
        return {
          title: `还没有${mediaLabel}`,
          description: `图库里还没有${mediaLabel}。`,
          action: 'showAllMedia',
          actionLabel: '前往「所有照片」',
        };
      case 'favorites':
        return {
          title: '收藏夹还是空的',
          description: '在「所有照片」里点一下心形，就会收进这里。',
          action: 'showAll',
          actionLabel: '前往「所有照片」',
        };
      case 'album':
        // 空相簿给一条明确的下一步：去所有照片挑。留在相簿里空看没有意义，
        // 因此这个按钮同时承担「退出相簿」的语义（与左侧分类跳转一致）。
        return {
          title: '这本相簿还是空的',
          description: '在图库里选中照片，用「加入相簿」放进来；照片本身不会被移动。',
          action: 'showAll',
          actionLabel: '前往「所有照片」',
        };
    }
  })();

  // 首屏还没有库，不显示旁注
  const hint = kind === 'library' ? undefined : `库中 ${totalCount} 项`;

  return hint ? { ...copy, hint } : copy;
}
