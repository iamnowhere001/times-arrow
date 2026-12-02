import { describe, expect, it } from 'vitest';
import {
  buildCullingSummary,
  cullingProgress,
  markForDelete,
  pickNextAfterRemoval,
  unmarkForDelete,
} from '@/lib/culling/culling';

describe('挑片模式纯逻辑', () => {
  it('标记与撤销都返回新集合，不修改入参', () => {
    const original = new Set(['a']);
    const marked = markForDelete(original, 'b');
    expect([...marked]).toEqual(['a', 'b']);
    expect([...original]).toEqual(['a']);

    const unmarked = unmarkForDelete(marked, 'a');
    expect([...unmarked]).toEqual(['b']);
    expect([...marked]).toEqual(['a', 'b']);
  });

  it('进度带夹住越界索引', () => {
    expect(cullingProgress(500, 119, 30)).toEqual({ seen: 120, total: 500, markedCount: 30 });
    expect(cullingProgress(10, -1, 0)).toEqual({ seen: 0, total: 10, markedCount: 0 });
    expect(cullingProgress(10, 99, -2)).toEqual({ seen: 10, total: 10, markedCount: 0 });
    expect(cullingProgress(0, 0, 0)).toEqual({ seen: 0, total: 0, markedCount: 0 });
  });

  it('删除后停在下一张未删除的照片', () => {
    const ids = ['a', 'b', 'c', 'd'];
    expect(pickNextAfterRemoval(ids, 'b', new Set(['b']))).toBe('c');
    expect(pickNextAfterRemoval(ids, 'd', new Set(['d']))).toBe('a');
  });

  it('找不到未删除项时返回 null', () => {
    expect(pickNextAfterRemoval(['a'], 'a', new Set(['a']))).toBeNull();
    expect(pickNextAfterRemoval([], null, new Set())).toBeNull();
  });

  it('结束总结把已看、收藏、已删除与待删分开统计', () => {
    const photos = [
      { id: 'a', isFavorite: true },
      { id: 'b', isFavorite: false },
      { id: 'c', isFavorite: true },
    ];
    expect(
      buildCullingSummary({
        seenIds: new Set(['a', 'b', 'c']),
        photos,
        deletedIds: new Set(['b']),
        deletedBefore: 2,
        pendingMarks: 1,
        total: 10,
      })
    ).toEqual({ seen: 3, total: 10, favorites: 2, deleted: 3, pendingMarks: 1 });
  });

  it('总结不把已删除的收藏算进去，总数不小于已看', () => {
    expect(
      buildCullingSummary({
        seenIds: new Set(['a', 'b']),
        photos: [{ id: 'a', isFavorite: true }],
        deletedIds: new Set(['b']),
        deletedBefore: 0,
        pendingMarks: -1,
        total: 1,
      })
    ).toEqual({ seen: 2, total: 2, favorites: 1, deleted: 1, pendingMarks: 0 });
  });

  it('一张都没看时总结为零，由调用方决定不弹窗', () => {
    expect(
      buildCullingSummary({ seenIds: new Set(), photos: [], pendingMarks: 0, total: 5 })
    ).toEqual({ seen: 0, total: 5, favorites: 0, deleted: 0, pendingMarks: 0 });
  });
});
