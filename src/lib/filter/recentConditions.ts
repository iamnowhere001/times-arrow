/**
 * 「最近条件」：本次会话里用过的搜索词 + 筛选组合（F81 尾款）。
 *
 * 为什么只在会话内：智能相簿已经负责「值得长期保存的条件」。把每次随手筛选都
 * 落盘既会轮转 `config.json.bak`，又会把用户从没打算保留的条件混进相簿名字空间。
 * 会话内保留最后几条，清空条件后还能一键回到刚才那组条件。
 *
 * 与搜索历史的区别：搜索历史只记关键词；这里记的是「词 + 完整筛选快照」，
 * 应用时两者一起恢复，所以不会出现「点了最近条件，结果还叠着当前筛选」的错位。
 */

import type { PhotoFilters } from '@/types';
import { buildFilterChips, isFilterActive } from './filters';

export const RECENT_CONDITION_LIMIT = 6;

export interface RecentCondition {
  /** 条件签名：去重与 React key 共用 */
  key: string;
  /** 搜索词（可为空串；条件只由筛选组成时不写搜索框） */
  query: string;
  /** 当时的筛选条件快照（深拷贝，外部改动不影响记录） */
  filters: PhotoFilters;
  /** 展示文案：「海边 · 仅收藏 · #旅行」 */
  label: string;
  recordedAt: number;
}

const conditions: RecentCondition[] = [];

const cloneFilters = (filters: PhotoFilters): PhotoFilters => ({
  ...filters,
  tags: [...filters.tags],
  cameras: [...filters.cameras],
  formats: [...filters.formats],
});

/** 条件是否为空：没有搜索词也没有任何筛选 */
export const isConditionEmpty = (query: string, filters: PhotoFilters): boolean =>
  !query.trim() && !isFilterActive(filters);

const sortedList = (list: string[]): string[] => [...list].sort();

/** 完整条件签名（含搜索词） */
export function conditionKey(query: string, filters: PhotoFilters): string {
  return JSON.stringify([
    query.trim(),
    filters.favoritesOnly,
    filters.mediaFilter,
    filters.dateFrom,
    filters.dateTo,
    sortedList(filters.tags),
    sortedList(filters.cameras),
    sortedList(filters.formats),
    filters.sizeFilter,
    filters.durationFilter,
  ]);
}

/** 只含筛选部分的签名：用于合并「同一组筛选下连续输入」 */
const filtersSignature = (filters: PhotoFilters): string =>
  JSON.stringify([
    filters.favoritesOnly,
    filters.mediaFilter,
    filters.dateFrom,
    filters.dateTo,
    sortedList(filters.tags),
    sortedList(filters.cameras),
    sortedList(filters.formats),
    filters.sizeFilter,
    filters.durationFilter,
  ]);

/** 展示文案：搜索词在前，后面跟每条筛选条件的标签 */
export function conditionLabel(query: string, filters: PhotoFilters): string {
  const parts: string[] = [];
  const term = query.trim();
  if (term) parts.push(term);
  for (const chip of buildFilterChips(filters)) parts.push(chip.label);
  return parts.join(' · ');
}

/**
 * 记录一次生效的条件；空条件忽略。
 *
 * 同一组筛选下连续增删搜索词（输入「海」→「海边」）只保留最后一条，
 * 否则一次输入就会占满整个列表。
 */
export function recordRecentCondition(
  query: string,
  filters: PhotoFilters,
  now: number = Date.now()
): RecentCondition | null {
  if (isConditionEmpty(query, filters)) return null;
  const term = query.trim();
  const key = conditionKey(term, filters);
  const nextFilters = filtersSignature(filters);
  for (let index = conditions.length - 1; index >= 0; index -= 1) {
    const item = conditions[index];
    if (item.key === key) {
      conditions.splice(index, 1);
      continue;
    }
    if (
      filtersSignature(item.filters) === nextFilters &&
      (term.startsWith(item.query) || item.query.startsWith(term))
    ) {
      conditions.splice(index, 1);
    }
  }
  const snapshot: RecentCondition = {
    key,
    query: term,
    filters: cloneFilters(filters),
    label: conditionLabel(term, filters),
    recordedAt: now,
  };
  conditions.unshift(snapshot);
  if (conditions.length > RECENT_CONDITION_LIMIT) conditions.length = RECENT_CONDITION_LIMIT;
  return snapshot;
}

/** 当前会话的最近条件副本（最新在前） */
export function recentConditions(): RecentCondition[] {
  return conditions.map((item) => ({ ...item, filters: cloneFilters(item.filters) }));
}

/** 测试与清空列表共用；界面上没有独立的「清空最近条件」入口 */
export function resetRecentConditions(): void {
  conditions.length = 0;
}
