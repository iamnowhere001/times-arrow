import { describe, expect, it } from 'vitest';
import { resolveSearchResultIndex } from '@/lib/ui/searchResultNav';

describe('设置搜索结果键盘落点', () => {
  it('结果为空时不移动焦点', () => {
    for (const key of ['ArrowDown', 'ArrowUp', 'Home', 'End'] as const) {
      expect(resolveSearchResultIndex(0, key, 0)).toBe(-1);
    }
  });

  it('上下键循环移动', () => {
    expect(resolveSearchResultIndex(0, 'ArrowDown', 3)).toBe(1);
    expect(resolveSearchResultIndex(2, 'ArrowDown', 3)).toBe(0);
    expect(resolveSearchResultIndex(0, 'ArrowUp', 3)).toBe(2);
    expect(resolveSearchResultIndex(2, 'ArrowUp', 3)).toBe(1);
  });

  it('焦点不在列表里时，向下落到第一条、向上落到最后一条', () => {
    expect(resolveSearchResultIndex(-1, 'ArrowDown', 3)).toBe(0);
    expect(resolveSearchResultIndex(-1, 'ArrowUp', 3)).toBe(2);
  });

  it('Home / End 跳到首尾', () => {
    expect(resolveSearchResultIndex(2, 'Home', 5)).toBe(0);
    expect(resolveSearchResultIndex(1, 'End', 5)).toBe(4);
  });

  it('只有一条结果时上下键停在原地', () => {
    expect(resolveSearchResultIndex(0, 'ArrowDown', 1)).toBe(0);
    expect(resolveSearchResultIndex(0, 'ArrowUp', 1)).toBe(0);
  });
});
