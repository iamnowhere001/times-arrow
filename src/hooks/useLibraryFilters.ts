/**
 * 图库筛选 / 搜索 / 位置 Hook（从 App 抽出）。
 *
 * 侧栏分类、媒体类型、可组合筛选、搜索词与位置共同决定「现在看到哪些照片」，
 * 但它们分属两个维度，集中在一个 Hook 里是为了共享同一份状态：
 * - **条件**（分类 / 媒体类型 / 筛选 / 搜索）：我要什么；
 * - **位置**（来源 / 文件夹）：我在哪（v0.7.2 · F11）。
 *
 * 集中之后：
 * - 侧栏 / 文件夹树 / 筛选面板 / 条件条共享同一份状态，不会出现几套各自漂移；
 * - 「清除全部」在一个地方同时清位置、筛选与搜索词，否则清完仍看不到全部照片（K20）；
 * - 分类（全部 / 收藏）由筛选派生，不再单独维护一份可能与面板不一致的布尔。
 *
 * 本 Hook 只做状态与语义，不碰照片集合：可见列表由 useLibraryDerived 求值。
 */

import {
  useCallback,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from 'react';
import { LibraryLocation, MediaFilter, PhotoFilters } from '@/types';
import { createEmptyFilters } from '@/lib/filter/filters';
import { EMPTY_LOCATION, parentLocation, selectLocation } from '@/lib/filter/location';

export interface UseLibraryFiltersResult {
  filters: PhotoFilters;
  setFilters: Dispatch<SetStateAction<PhotoFilters>>;
  /** 合并式更新：筛选面板、条件条、空状态按钮共用 */
  updateFilters: (patch: Partial<PhotoFilters>) => void;
  /** 只清筛选条件，保留搜索词与位置 */
  resetFilters: () => void;
  /** 清除全部视图上下文（位置 + 筛选 + 搜索词），条件条的「清除全部」用 */
  resetViewContext: () => void;

  searchQuery: string;
  setSearchQuery: Dispatch<SetStateAction<string>>;
  searchInputRef: RefObject<HTMLInputElement | null>;

  /** 当前位置（来源 › 文件夹）；未收窄时为 EMPTY_LOCATION */
  location: LibraryLocation;
  setLocation: Dispatch<SetStateAction<LibraryLocation>>;
  /** 点文件夹树节点：切到新位置；再点同一个节点退回上一级语义（见 selectLocation） */
  handleSelectFolder: (sourcePath: string, folderPath: string | null) => void;
  /** 返回上一级（来源根 → 整个图库） */
  handleGoUpLocation: () => void;
  /** 清除位置，回到全部照片 */
  handleClearLocation: () => void;

  /** 侧栏当前分类（all / favorites）：由筛选派生，保持与筛选面板一致 */
  activeCategory: string;
  /** 媒体类型筛选：与 filters.mediaFilter 同一份状态 */
  mediaFilter: MediaFilter;

  /** 侧栏分类点击：分类与媒体类型一起写入筛选 */
  handleSelectNav: (category: string, filter: MediaFilter) => void;
  /** 侧栏标签：点击即筛，再点取消 */
  handleSelectTag: (name: string) => void;
  /** 顶部日期胶囊 → 把筛选收敛到「这一天」（闭区间，本地日历日） */
  handleFilterByDate: (timestamp: number) => void;
}

export function useLibraryFilters(): UseLibraryFiltersResult {
  // 可组合筛选（N3）：统一承载收藏 / 媒体类型 / 标签 / 日期 / 相机 / 格式 / 大小 / 时长
  const [filters, setFilters] = useState<PhotoFilters>(createEmptyFilters);

  // 搜索（文件名 / 相机 / 格式）
  const [searchQuery, setSearchQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement>(null);

  /**
   * 位置（v0.7.2 · F11）：独立于筛选的另一个维度。
   * 与 filters 分开存，理由见 `LibraryLocation` 的类型注释。
   */
  const [location, setLocation] = useState<LibraryLocation>(EMPTY_LOCATION);

  /** 侧栏分类：与筛选面板共用同一份 filters，避免两处状态漂移 */
  const activeCategory = filters.favoritesOnly ? 'favorites' : 'all';
  const mediaFilter = filters.mediaFilter;

  const updateFilters = useCallback((patch: Partial<PhotoFilters>) => {
    setFilters((prev) => ({ ...prev, ...patch }));
  }, []);

  const resetFilters = useCallback(() => {
    setFilters(createEmptyFilters());
  }, []);

  /** K20：条件条的「清除全部」要连搜索词与位置一起清，否则清完仍看不到全部照片 */
  const resetViewContext = useCallback(() => {
    resetFilters();
    setSearchQuery('');
    setLocation(EMPTY_LOCATION);
  }, [resetFilters]);

  /** 点树节点：再点同一个节点退回上一级（来源根 → 整个图库） */
  const handleSelectFolder = useCallback((sourcePath: string, folderPath: string | null) => {
    setLocation((prev) => selectLocation(prev, sourcePath, folderPath));
  }, []);

  const handleGoUpLocation = useCallback(() => {
    setLocation((prev) => parentLocation(prev) ?? EMPTY_LOCATION);
  }, []);

  const handleClearLocation = useCallback(() => {
    setLocation(EMPTY_LOCATION);
  }, []);

  /** 侧栏标签：点击即筛，再点取消；与筛选面板共用同一份 filters.tags */
  const handleSelectTag = useCallback(
    (name: string) => {
      const current = filters.tags;
      updateFilters({
        tags: current.includes(name) ? current.filter((item) => item !== name) : [...current, name],
      });
    },
    [filters.tags, updateFilters]
  );

  /**
   * 侧栏分类选择：分类与媒体类型一起写入筛选状态（与筛选面板共用同一份数据）。
   *
   * 「所有照片」额外清掉位置：它字面就是「不限位置、不限分类」，
   * 留着位置会让这一行名不副实（点进去只有某个文件夹的照片）。
   * 媒体类型 / 收藏只改自己那个维度，位置保留 —— 位置是「在哪」，它们是「要什么」。
   */
  const handleSelectNav = useCallback((category: string, filter: MediaFilter) => {
    setFilters((prev) => ({
      ...prev,
      favoritesOnly: category === 'favorites',
      mediaFilter: filter,
    }));
    if (category === 'all' && filter === 'all') setLocation(EMPTY_LOCATION);
  }, []);

  /**
   * 点顶部日期胶囊 → 把筛选收敛到「这一天」。
   * 走的是与筛选面板完全相同的 dateFrom / dateTo 条件（闭区间，本地日历日），
   * 因此条件条上会出现可逐条清除的胶囊，不会变成一条看不见的暗规则。
   */
  const handleFilterByDate = useCallback(
    (timestamp: number) => {
      const d = new Date(timestamp);
      if (Number.isNaN(d.getTime())) return;
      updateFilters({
        dateFrom: new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0).getTime(),
        dateTo: new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999).getTime(),
      });
    },
    [updateFilters]
  );

  return {
    filters,
    setFilters,
    updateFilters,
    resetFilters,
    resetViewContext,
    searchQuery,
    setSearchQuery,
    searchInputRef,
    location,
    setLocation,
    handleSelectFolder,
    handleGoUpLocation,
    handleClearLocation,
    activeCategory,
    mediaFilter,
    handleSelectNav,
    handleSelectTag,
    handleFilterByDate,
  };
}
