import { describe, expect, it, vi } from 'vitest';
import { createDomainStore } from '@/lib/state/createStore';
import { selectionStore, setSelectedIds } from '@/lib/state/selection';
import { resetViewContext, setSearchQuery, viewStore } from '@/lib/state/view';

/**
 * 领域 store 的两条硬约束：
 *
 * 1. 快照引用只在字段真的变化时替换 —— 否则 `useSyncExternalStore` 会判定「每次都变了」。
 * 2. 没有变化就不通知 —— 一次无意义的全量重渲染在 5000 张的网格上是可感知的。
 */

describe('createDomainStore', () => {
  it('没有字段变化时不替换快照、不通知', () => {
    const store = createDomainStore({ count: 0, label: 'a' });
    const before = store.getSnapshot();
    const listener = vi.fn();
    store.subscribe(listener);

    store.setState({ count: 0 });
    store.setState({ label: 'a' });

    expect(store.getSnapshot()).toBe(before);
    expect(listener).not.toHaveBeenCalled();
  });

  it('字段变化时合并写入并通知一次', () => {
    const store = createDomainStore({ count: 0, label: 'a' });
    const listener = vi.fn();
    store.subscribe(listener);

    store.setState({ count: 1 });

    expect(store.getSnapshot()).toEqual({ count: 1, label: 'a' });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('函数形式拿到上一份快照，返回值只含变化的字段', () => {
    const store = createDomainStore({ count: 1, label: 'a' });
    store.setState((previous) => ({ count: previous.count + 1 }));
    expect(store.getSnapshot()).toEqual({ count: 2, label: 'a' });
  });

  it('退订后不再收到通知', () => {
    const store = createDomainStore({ count: 0 });
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);

    unsubscribe();
    store.setState({ count: 1 });

    expect(listener).not.toHaveBeenCalled();
    expect(store.getSnapshot().count).toBe(1);
  });
});

describe('selection store', () => {
  it('返回同一份集合视为未变化（不通知）', () => {
    setSelectedIds(new Set(['a']));
    const before = selectionStore.getSnapshot().selectedIds;
    const listener = vi.fn();
    const unsubscribe = selectionStore.subscribe(listener);

    setSelectedIds((previous) => previous);

    expect(selectionStore.getSnapshot().selectedIds).toBe(before);
    expect(listener).not.toHaveBeenCalled();
    unsubscribe();
  });

  it('函数形式基于上一份集合更新', () => {
    setSelectedIds(new Set(['a']));
    setSelectedIds((previous) => new Set([...previous, 'b']));
    expect([...selectionStore.getSnapshot().selectedIds].sort()).toEqual(['a', 'b']);
  });
});

describe('view store', () => {
  it('「清除全部」一次写入筛选 / 搜索词 / 位置，只通知一次', () => {
    setSearchQuery('日落');
    const listener = vi.fn();
    const unsubscribe = viewStore.subscribe(listener);

    resetViewContext();

    expect(listener).toHaveBeenCalledTimes(1);
    const snapshot = viewStore.getSnapshot();
    expect(snapshot.searchQuery).toBe('');
    expect(snapshot.filters.tags).toEqual([]);
    expect(snapshot.filters.dateFrom).toBeNull();
    unsubscribe();
  });
});
