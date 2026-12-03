import { describe, expect, it } from 'vitest';
import type { ManualAlbum, SmartAlbum } from '@/types';
import {
  addKeysToAlbum,
  allAlbumNames,
  albumKeySet,
  isAlbumNameConflict,
  memberKeyOf,
  missingMemberCount,
  moveManualAlbum,
  photosInAlbum,
  planAddToAlbum,
  planRemoveFromAlbum,
  removeKeysFromAlbum,
  renameManualAlbum,
  revertMembership,
} from '@/lib/album/manualAlbums';
import { makePhoto } from './fixtures';

const album = (overrides: Partial<ManualAlbum> = {}): ManualAlbum => ({
  id: 'm1',
  name: '精选',
  itemKeys: [],
  createdAt: 1,
  ...overrides,
});

const smart = (id: string, name: string): SmartAlbum => ({
  id,
  name,
  filters: {
    favoritesOnly: false,
    tags: [],
    cameras: [],
    formats: [],
    mediaFilter: 'all',
    dateRange: null,
  } as unknown as SmartAlbum['filters'],
  createdAt: 1,
});

describe('手动相簿的基本变换', () => {
  it('追加成员保持顺序并跳过重复', () => {
    const next = addKeysToAlbum(album({ itemKeys: ['a', 'b'] }), ['b', 'c', 'a', 'd']);
    expect(next.itemKeys).toEqual(['a', 'b', 'c', 'd']);
  });

  it('没有任何新成员时返回原对象（避免无意义写盘）', () => {
    const current = album({ itemKeys: ['a'] });
    expect(addKeysToAlbum(current, ['a'])).toBe(current);
    expect(addKeysToAlbum(current, [])).toBe(current);
  });

  it('移除成员；全都不在时返回原对象', () => {
    const current = album({ itemKeys: ['a', 'b', 'c'] });
    expect(removeKeysFromAlbum(current, ['b']).itemKeys).toEqual(['a', 'c']);
    expect(removeKeysFromAlbum(current, ['x'])).toBe(current);
  });

  it('重命名只改名字，trim 后为空则不动', () => {
    const current = album({ name: '旧名' });
    expect(renameManualAlbum(current, ' 新名 ').name).toBe('新名');
    expect(renameManualAlbum(current, '   ')).toBe(current);
    expect(renameManualAlbum(current, '旧名')).toBe(current);
  });
});

describe('排序', () => {
  const list = [album({ id: 'a' }), album({ id: 'b' }), album({ id: 'c' })];

  it('上移 / 下移一格', () => {
    expect(moveManualAlbum(list, 'b', -1).map((a) => a.id)).toEqual(['b', 'a', 'c']);
    expect(moveManualAlbum(list, 'b', 1).map((a) => a.id)).toEqual(['a', 'c', 'b']);
  });

  it('越界时原样返回', () => {
    expect(moveManualAlbum(list, 'a', -1).map((a) => a.id)).toEqual(['a', 'b', 'c']);
    expect(moveManualAlbum(list, 'c', 1).map((a) => a.id)).toEqual(['a', 'b', 'c']);
    expect(moveManualAlbum(list, 'nope', 1).map((a) => a.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('命名空间：手动与智能相簿共用一个查重口径', () => {
  const manual = [album({ id: 'm1', name: '精选' })];
  const albums = [smart('s1', '旅行')];

  it('合并出全部名字', () => {
    expect(allAlbumNames(manual, albums)).toEqual(['精选', '旅行']);
  });

  it('跨类型也算重名（忽略大小写与首尾空格）', () => {
    expect(isAlbumNameConflict(manual, albums, ' 旅行 ')).toBe(true);
    expect(isAlbumNameConflict(manual, albums, '精选')).toBe(true);
    expect(isAlbumNameConflict(manual, albums, '新的')).toBe(false);
  });

  it('重命名时能排除自己', () => {
    expect(isAlbumNameConflict(manual, albums, '精选', 'm1')).toBe(false);
    // 排除的是「自己」这个 id，不会把另一本同名的手动相簿也放过
    const dup = [...manual, album({ id: 'm2', name: '精选' })];
    expect(isAlbumNameConflict(dup, albums, '精选', 'm1')).toBe(true);
  });
});

describe('成员匹配按内容指纹', () => {
  it('fileId 优先，没有时退回会话 id', () => {
    expect(memberKeyOf(makePhoto({ id: 's1', fileId: 'fp' }))).toBe('fp');
    expect(memberKeyOf(makePhoto({ id: 's1' }))).toBe('s1');
  });

  it('命中相簿内成员；重复导入的两份都算命中', () => {
    const photos = [
      makePhoto({ id: 'p1', fileId: 'a' }),
      makePhoto({ id: 'p2', fileId: 'a' }),
      makePhoto({ id: 'p3', fileId: 'b' }),
    ];
    const target = album({ itemKeys: ['a'] });
    expect(photosInAlbum(photos, target).map((p) => p.id)).toEqual(['p1', 'p2']);
  });

  it('统计不在图库里的成员（换库 / 未导入）', () => {
    const photos = [makePhoto({ id: 'p1', fileId: 'a' })];
    expect(missingMemberCount(photos, album({ itemKeys: ['a', 'b', 'c'] }))).toBe(2);
  });

  it('成员集合可用于快速判断', () => {
    expect([...albumKeySet(album({ itemKeys: ['a', 'b'] }))]).toEqual(['a', 'b']);
  });
});

describe('加入 / 移出与撤销', () => {
  const photos = [
    makePhoto({ id: 'p1', fileId: 'a' }),
    makePhoto({ id: 'p2', fileId: 'b' }),
    makePhoto({ id: 'p3', fileId: 'c' }),
  ];

  it('加入只记录真正新增的', () => {
    const change = planAddToAlbum(album({ itemKeys: ['a'] }), photos);
    expect(change).not.toBeNull();
    expect(change!.after).toEqual(['a', 'b', 'c']);
    expect(change!.changedCount).toBe(2);
  });

  it('全都在相簿里时返回 null', () => {
    expect(planAddToAlbum(album({ itemKeys: ['a', 'b', 'c'] }), photos)).toBeNull();
  });

  it('移出只记录真正存在的', () => {
    const change = planRemoveFromAlbum(album({ itemKeys: ['a', 'z'] }), photos);
    expect(change!.after).toEqual(['z']);
    expect(change!.changedCount).toBe(1);
  });

  it('撤销回到完全一致的顺序（不是「差不多」）', () => {
    const before = album({ id: 'm1', itemKeys: ['c', 'a'] });
    const change = planAddToAlbum(before, photos)!;
    expect(change.after).toEqual(['c', 'a', 'b']);

    const reverted = revertMembership([{ ...before, itemKeys: change.after }], change);
    expect(reverted[0].itemKeys).toEqual(['c', 'a']);
  });

  it('撤销移出同样恢复原顺序', () => {
    const before = album({ id: 'm1', itemKeys: ['a', 'b', 'c'] });
    const change = planRemoveFromAlbum(before, photos)!;
    const reverted = revertMembership([{ ...before, itemKeys: change.after }], change);
    expect(reverted[0].itemKeys).toEqual(['a', 'b', 'c']);
  });

  it('撤销只影响目标相簿', () => {
    const change = planAddToAlbum(album({ id: 'm1' }), photos)!;
    const others = album({ id: 'm2', itemKeys: ['x'] });
    const reverted = revertMembership(
      [album({ id: 'm1', itemKeys: change.after }), others],
      change
    );
    expect(reverted[0].itemKeys).toEqual([]);
    expect(reverted[1]).toBe(others);
  });
});
