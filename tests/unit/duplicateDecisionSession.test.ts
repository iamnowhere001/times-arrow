import { beforeEach, describe, expect, it } from 'vitest';
import type { DuplicateGroup, Photo } from '@/types';
import {
  clearDecisionSession,
  createEmptyDecisionSession,
  loadDecisionSession,
  sanitizeDecisionSession,
  saveDecisionSession,
  type DuplicateDecisionSession,
} from '@/lib/duplicate/decisionSession';
import { makePhoto } from './fixtures';

/**
 * 会话内决策恢复：离开重复检测页再回来时，标记 / 保留 / 展开 / 筛选 / 排序要还在；
 * 但已经不在当前分组里的幽灵项必须被丢掉。
 */

const groupOf = (photos: Photo[], kind: DuplicateGroup['kind'] = 'similar'): DuplicateGroup => ({
  photos,
  kind,
  minSimilarity: kind === 'similar' ? 90 : 100,
});

const sessionOf = (overrides: Partial<DuplicateDecisionSession>): DuplicateDecisionSession => ({
  ...createEmptyDecisionSession(),
  ...overrides,
});

describe('重复检测决策会话', () => {
  beforeEach(() => {
    clearDecisionSession();
  });

  it('没有保存过时返回 null —— 用来区分「从未展开」与「用户收起全部」', () => {
    expect(loadDecisionSession()).toBeNull();
  });

  it('保存与读取互不共享引用：调用方后续修改不会污染仓库', () => {
    const session = sessionOf({
      markedIds: new Set(['a2']),
      keepIds: new Map([['a1', 'a2']]),
      expandedGroups: new Set(['a1']),
      listFilter: 'pending',
      sortMode: 'space',
    });
    saveDecisionSession(session);
    session.markedIds.add('x');
    session.keepIds.set('a1', 'changed');
    session.expandedGroups.clear();

    const loaded = loadDecisionSession();
    expect(loaded?.markedIds).toEqual(new Set(['a2']));
    expect(loaded?.keepIds).toEqual(new Map([['a1', 'a2']]));
    expect(loaded?.expandedGroups).toEqual(new Set(['a1']));
    expect(loaded?.listFilter).toBe('pending');
    expect(loaded?.sortMode).toBe('space');

    loaded?.markedIds.clear();
    expect(loadDecisionSession()?.markedIds).toEqual(new Set(['a2']));
  });

  it('清空后回到 null', () => {
    saveDecisionSession(sessionOf({}));
    clearDecisionSession();
    expect(loadDecisionSession()).toBeNull();
  });

  it('按当前分组收敛：丢掉已不存在的照片、失效的组 key 与错组的保留项', () => {
    const groups = [
      groupOf([makePhoto({ id: 'a1', isRecommended: true }), makePhoto({ id: 'a2' })]),
      groupOf([makePhoto({ id: 'b1', isRecommended: true }), makePhoto({ id: 'b2' })]),
    ];
    const session = sessionOf({
      markedIds: new Set(['a2', 'ghost']),
      keepIds: new Map([
        ['a1', 'a2'],
        // 保留项仍存在，但已不属于这个组 key：不能套到别的组上
        ['b1', 'a1'],
        ['gone', 'b2'],
      ]),
      expandedGroups: new Set(['a1', 'gone']),
      listFilter: 'pending',
      sortMode: 'oldest',
    });

    const cleaned = sanitizeDecisionSession(session, groups);
    expect(cleaned.markedIds).toEqual(new Set(['a2']));
    expect(cleaned.keepIds).toEqual(new Map([['a1', 'a2']]));
    expect(cleaned.expandedGroups).toEqual(new Set(['a1']));
    expect(cleaned.listFilter).toBe('pending');
    expect(cleaned.sortMode).toBe('oldest');
  });
});
