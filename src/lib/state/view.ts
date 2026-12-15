/**
 * 视图上下文：筛选条件、搜索词与当前位置。
 *
 * ## 三个字段为什么在同一个 store
 *
 * 它们共同回答「现在看到哪些照片」，而且必须同时可清除：「清除全部」如果只清筛选、
 * 忘了位置或搜索词，用户清完仍看不到全部照片。放在同一个快照里，清除就是一次写入、
 * 一次通知，不会出现「清了一半」的中间态。
 *
 * 位置（来源 › 文件夹）与筛选仍是两个维度：位置回答「我在哪」，筛选回答「我要什么」
 * （见 `LibraryLocation` 的类型注释）。它们只是共享同一份订阅。
 *
 * ## 为什么从 useLibraryFilters 搬出来
 *
 * 筛选被工具栏、情境条、筛选面板、侧栏与空状态共同读取，此前全靠 App 转发。
 * 放进领域 store 后这些组件可以直接订阅；Hook 退回成「UI 语义 + 派生值」的一层薄壳。
 */

import { LibraryLocation, MediaFilter, PhotoFilters } from '@/types';
import { createEmptyFilters } from '@/lib/filter/filters';
import { EMPTY_LOCATION } from '@/lib/filter/location';
import { recordRecentCondition } from '@/lib/filter/recentConditions';
import { createDomainStore } from './createStore';

export interface ViewState {
  /** 可组合筛选条件（收藏 / 媒体类型 / 标签 / 日期 / 相机 / 格式 / 大小 / 时长） */
  filters: PhotoFilters;
  /** 文件名 / 相机 / 格式的搜索词 */
  searchQuery: string;
  /** 当前位置；未收窄时为 EMPTY_LOCATION */
  location: LibraryLocation;
}

export const viewStore = createDomainStore<ViewState>({
  filters: createEmptyFilters(),
  searchQuery: '',
  location: EMPTY_LOCATION,
});

/** 筛选条件的整体替换（函数形式拿到上一份，用于基于旧值的更新） */
export function setFilters(
  action: PhotoFilters | ((previous: PhotoFilters) => PhotoFilters)
): void {
  const previous = viewStore.getSnapshot().filters;
  const next = typeof action === 'function' ? action(previous) : action;
  if (next === previous) return;
  viewStore.setState({ filters: next });
  // 每次条件变化都记一次；连续输入由 recentConditions 的合并规则收敛成一条
  recordRecentCondition(viewStore.getSnapshot().searchQuery, next);
}

/** 合并式更新：筛选面板、条件条、空状态按钮共用 */
export function updateFilters(patch: Partial<PhotoFilters>): void {
  setFilters((previous) => ({ ...previous, ...patch }));
}

/** 只清筛选条件，保留搜索词与位置 */
export function resetFilters(): void {
  setFilters(createEmptyFilters());
}

/** 搜索词整体替换 */
export function setSearchQuery(action: string | ((previous: string) => string)): void {
  const previous = viewStore.getSnapshot().searchQuery;
  const next = typeof action === 'function' ? action(previous) : action;
  if (next === previous) return;
  viewStore.setState({ searchQuery: next });
  recordRecentCondition(next, viewStore.getSnapshot().filters);
}

/** 位置整体替换 */
export function setLocation(
  action: LibraryLocation | ((previous: LibraryLocation) => LibraryLocation)
): void {
  const previous = viewStore.getSnapshot().location;
  const next = typeof action === 'function' ? action(previous) : action;
  if (next === previous) return;
  viewStore.setState({ location: next });
}

/**
 * 一次写入搜索词与完整筛选（最近条件应用用）。
 *
 * 必须一次 setState：分两次写会先闪一帧「新搜索词 + 旧筛选」的中间结果，
 * 也会把那次中间态记进最近条件里。
 */
export function applyViewCondition(query: string, filters: PhotoFilters): void {
  viewStore.setState({ searchQuery: query, filters });
  recordRecentCondition(query, filters);
}

/**
 * 清除全部视图上下文（位置 + 筛选 + 搜索词）。
 *
 * 必须一次写入：分三次 setState 会让订阅者依次看到「位置没了但筛选还在」的中间态，
 * 那一帧里网格会闪一下另一批照片。
 */
export function resetViewContext(): void {
  const previous = viewStore.getSnapshot();
  // 先记住被清掉的条件：清空之后用户最想做的往往就是「回到刚才那组」
  recordRecentCondition(previous.searchQuery, previous.filters);
  viewStore.setState({
    filters: createEmptyFilters(),
    searchQuery: '',
    location: EMPTY_LOCATION,
  });
}

/** 侧栏分类点击：分类与媒体类型一起写入，且「所有照片」顺带清位置 */
export function applyNavSelection(category: string, filter: MediaFilter): void {
  setFilters((previous) => ({
    ...previous,
    favoritesOnly: category === 'favorites',
    mediaFilter: filter,
  }));
  // 「所有照片」字面就是「不限位置、不限分类」，留着位置会让这一行名不副实
  if (category === 'all' && filter === 'all') setLocation(EMPTY_LOCATION);
}
