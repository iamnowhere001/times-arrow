/**
 * 图库筛选与搜索 Hook（从 App 抽出）。
 *
 * 侧栏分类、媒体类型、可组合筛选与搜索词本质上是同一件事的四个入口：
 * 它们共同决定「现在看到哪些照片」。集中之后：
 * - 侧栏 / 筛选面板 / 条件条共享同一份 filters，不会出现两套状态各自漂移；
 * - 「清除全部」在一个地方同时清筛选与搜索词，否则清完仍看不到全部照片（K20）；
 * - 分类（全部 / 收藏 / 已隐藏）由筛选派生，不再单独维护一份可能与面板不一致的布尔。
 *
 * 本 Hook 只做状态与筛选语义，不碰照片集合：可见列表由 useLibraryDerived 求值。
 */

import {
  useCallback,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from 'react';
import { MediaFilter, PhotoFilters } from '@/types';
import { createEmptyFilters } from '@/lib/filter/filters';

export interface UseLibraryFiltersResult {
  filters: PhotoFilters;
  setFilters: Dispatch<SetStateAction<PhotoFilters>>;
  /** 合并式更新：筛选面板、条件条、空状态按钮共用 */
  updateFilters: (patch: Partial<PhotoFilters>) => void;
  /** 只清筛选条件，保留搜索词 */
  resetFilters: () => void;
  /** 清除全部视图上下文（筛选 + 搜索词），条件条的「清除全部」用 */
  resetViewContext: () => void;

  searchQuery: string;
  setSearchQuery: Dispatch<SetStateAction<string>>;
  searchInputRef: RefObject<HTMLInputElement | null>;

  /** 侧栏当前分类（all / favorites / hidden）：由筛选派生，保持与筛选面板一致 */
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
  // 可组合筛选（N3）：统一承载收藏 / 隐藏 / 媒体类型 / 标签 / 日期 / 相机 / 格式 / 大小 / 时长
  const [filters, setFilters] = useState<PhotoFilters>(createEmptyFilters);

  // 搜索（文件名 / 相机 / 格式）
  const [searchQuery, setSearchQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement>(null);

  /** 侧栏分类：与筛选面板共用同一份 filters，避免两处状态漂移 */
  const activeCategory = filters.hiddenOnly
    ? 'hidden'
    : filters.favoritesOnly
      ? 'favorites'
      : 'all';
  const mediaFilter = filters.mediaFilter;

  const updateFilters = useCallback((patch: Partial<PhotoFilters>) => {
    setFilters((prev) => ({ ...prev, ...patch }));
  }, []);

  const resetFilters = useCallback(() => {
    setFilters(createEmptyFilters());
  }, []);

  /** K20：条件条的「清除全部」要连搜索词一起清，否则清完仍看不到全部照片 */
  const resetViewContext = useCallback(() => {
    resetFilters();
    setSearchQuery('');
  }, [resetFilters]);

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

  /** 侧栏分类选择：分类与媒体类型一起写入筛选状态（与筛选面板共用同一份数据） */
  const handleSelectNav = useCallback((category: string, filter: MediaFilter) => {
    setFilters((prev) => ({
      ...prev,
      favoritesOnly: category === 'favorites',
      hiddenOnly: category === 'hidden',
      mediaFilter: filter,
    }));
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
    activeCategory,
    mediaFilter,
    handleSelectNav,
    handleSelectTag,
    handleFilterByDate,
  };
}
