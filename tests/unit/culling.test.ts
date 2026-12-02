import { describe, expect, it } from 'vitest';
import {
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
});
