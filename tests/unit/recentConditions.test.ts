import { beforeEach, describe, expect, it } from 'vitest';
import { createEmptyFilters } from '@/lib/filter/filters';
import {
  RECENT_CONDITION_LIMIT,
  conditionKey,
  conditionLabel,
  isConditionEmpty,
  recentConditions,
  recordRecentCondition,
  resetRecentConditions,
} from '@/lib/filter/recentConditions';
import {
  applyViewCondition,
  resetViewContext,
  setFilters,
  setSearchQuery,
  viewStore,
} from '@/lib/state/view';

/**
 * 最近条件（F81 尾款）：会话内记住搜索词 + 筛选快照，清空后能一键回到刚才那组。
 *
 * 只测纯逻辑与 store 接线；面板怎么画、键盘怎么走属于组件行为。
 */
describe('最近条件（recentConditions）', () => {
  beforeEach(() => {
    resetViewContext();
    resetRecentConditions();
  });

  it('空条件不记录：没有搜索词也没有任何筛选', () => {
    expect(isConditionEmpty('', createEmptyFilters())).toBe(true);
    expect(recordRecentCondition('  ', createEmptyFilters())).toBeNull();
    expect(recentConditions()).toEqual([]);
  });

  it('记录搜索词与筛选快照，并生成可读标签', () => {
    const filters = { ...createEmptyFilters(), favoritesOnly: true, tags: ['旅行'] };
    const snapshot = recordRecentCondition('  海边 ', filters);
    expect(snapshot?.query).toBe('海边');
    expect(snapshot?.label).toBe('海边 · 仅收藏 · #旅行');
    // 快照是深拷贝：外部删标签不影响已记录的条件
    filters.tags.push('猫');
    expect(recentConditions()[0].filters.tags).toEqual(['旅行']);
  });

  it('同一组筛选下连续输入合并成一条，不占满列表', () => {
    const filters = createEmptyFilters();
    recordRecentCondition('海', filters);
    recordRecentCondition('海边', filters);
    recordRecentCondition('海边日', filters);
    expect(recentConditions().map((item) => item.query)).toEqual(['海边日']);
  });

  it('同一组条件重复出现时只保留最新一条，且排在最前', () => {
    const a = { ...createEmptyFilters(), mediaFilter: 'video' as const };
    const b = { ...createEmptyFilters(), favoritesOnly: true };
    recordRecentCondition('', a);
    recordRecentCondition('', b);
    recordRecentCondition('', a);
    const list = recentConditions();
    expect(list.map((item) => conditionKey(item.query, item.filters))).toEqual([
      conditionKey('', a),
      conditionKey('', b),
    ]);
  });

  it('最多保留 limit 条，超出淘汰最旧的', () => {
    for (let index = 0; index < RECENT_CONDITION_LIMIT + 2; index += 1) {
      recordRecentCondition(`query-${index}`, createEmptyFilters());
    }
    const list = recentConditions();
    expect(list).toHaveLength(RECENT_CONDITION_LIMIT);
    expect(list[0].query).toBe(`query-${RECENT_CONDITION_LIMIT + 1}`);
    expect(list.some((item) => item.query === 'query-0')).toBe(false);
  });

  it('标签只含筛选时按条件条同一套文案拼接', () => {
    const filters = { ...createEmptyFilters(), mediaFilter: 'screenshot' as const };
    expect(conditionLabel('', filters)).toBe('截屏');
  });

  it('store 条件变化自动记录；清空全部前先把被清掉的条件留住', () => {
    setSearchQuery('旅行');
    expect(recentConditions()[0].query).toBe('旅行');
    applyViewCondition('', { ...createEmptyFilters(), favoritesOnly: true });
    expect(viewStore.getSnapshot().filters.favoritesOnly).toBe(true);
    expect(recentConditions()[0].label).toBe('仅收藏');

    applyViewCondition('海边', createEmptyFilters());
    const beforeReset = recentConditions().length;
    resetViewContext();
    expect(viewStore.getSnapshot().searchQuery).toBe('');
    // 清空后被清掉的条件仍在列表里，可以一键回来
    const list = recentConditions();
    expect(list).toHaveLength(beforeReset);
    expect(list.some((item) => item.query === '海边')).toBe(true);
  });

  it('applyViewCondition 一次写入搜索词与筛选，不产生中间态', () => {
    const filters = { ...createEmptyFilters(), tags: ['猫'] };
    applyViewCondition('夜景', filters);
    const snapshot = viewStore.getSnapshot();
    expect(snapshot.searchQuery).toBe('夜景');
    expect(snapshot.filters.tags).toEqual(['猫']);
    expect(recentConditions()[0].label).toBe('夜景 · #猫');
  });

  it('setFilters 记录合并后的条件', () => {
    setFilters({ ...createEmptyFilters(), cameras: ['Apple iPhone 15 Pro'] });
    expect(recentConditions()[0].label).toBe('Apple iPhone 15 Pro');
  });
});
