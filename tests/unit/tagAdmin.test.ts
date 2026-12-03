import { describe, expect, it } from 'vitest';
import {
  distinctTagCount,
  planTagTransform,
  tagPhotoCount,
  tagStillExists,
  transformTags,
} from '@/lib/tags/tagAdmin';
import { makePhoto } from './fixtures';
import type { Photo } from '@/types';

const keyOf = (photo: Photo) => photo.fileId || photo.id;

const photoWithTags = (id: string, tags: string[]): Photo =>
  makePhoto({ id, fileId: `fp-${id}`, tags });

describe('transformTags · 单张照片的标签映射', () => {
  it('重命名：命中项换成新名字', () => {
    expect(transformTags(['旅行', '家人'], ['旅行'], '出行')).toEqual(['出行', '家人']);
  });

  it('合并：多个源收敛成一个，且去重', () => {
    expect(transformTags(['a', 'b', 'c'], ['a', 'b'], '汇总')).toEqual(['汇总', 'c']);
  });

  it('合并时目标已存在不会变成两个', () => {
    // 「旅行」本来就有，把「出行」并进去，不该出现两个「旅行」
    expect(transformTags(['出行', '旅行'], ['出行'], '旅行')).toEqual(['旅行']);
  });

  it('删除：命中项消失', () => {
    expect(transformTags(['a', 'b'], ['a'], null)).toEqual(['b']);
  });

  it('大小写不同视为同一个标签（合并去重口径）', () => {
    expect(transformTags(['Travel', 'travel'], ['travel'], 'Travel')).toEqual(['Travel']);
  });

  it('没命中的标签原样保留顺序', () => {
    const before = ['z', 'a', 'm'];
    expect(transformTags(before, ['nope'], 'x')).toEqual(before);
  });

  it('目标名带 # 前缀时同样归一化（与其他入口一致）', () => {
    expect(transformTags(['a'], ['a'], '#新')).toEqual(['新']);
  });
});

describe('planTagTransform · 整库规划', () => {
  const photos = [
    photoWithTags('p1', ['旅行', '家人']),
    photoWithTags('p2', ['旅行']),
    photoWithTags('p3', ['工作']),
  ];

  it('只返回真正变化的照片，影响面不虚高', () => {
    const changes = planTagTransform(
      photos,
      { kind: 'rename', sources: ['旅行'], target: '出行' },
      keyOf
    );
    expect(changes.map((c) => c.id)).toEqual(['p1', 'p2']);
    expect(changes[0].before).toEqual(['旅行', '家人']);
    expect(changes[0].after).toEqual(['出行', '家人']);
  });

  it('撤销快照保留 before，可精确回滚', () => {
    const changes = planTagTransform(
      photos,
      { kind: 'delete', sources: ['旅行'], target: null },
      keyOf
    );
    expect(changes).toHaveLength(2);
    expect(changes.every((c) => c.before.includes('旅行'))).toBe(true);
    expect(changes.every((c) => !c.after.includes('旅行'))).toBe(true);
  });

  it('照片已有目标标签时不会算作变化（合并后不变的照片跳过）', () => {
    const list = [photoWithTags('p1', ['a', 'b']), photoWithTags('p2', ['b'])];
    const changes = planTagTransform(list, { kind: 'merge', sources: ['a'], target: 'b' }, keyOf);
    expect(changes.map((c) => c.id)).toEqual(['p1']);
    expect(changes[0].after).toEqual(['b']);
  });

  it('重命名成同一个名字时视为无操作', () => {
    expect(
      planTagTransform(photos, { kind: 'rename', sources: ['旅行'], target: '旅行' }, keyOf)
    ).toEqual([]);
  });

  it('源标签为空串时不产生变更', () => {
    expect(
      planTagTransform(photos, { kind: 'delete', sources: ['   '], target: null }, keyOf)
    ).toEqual([]);
  });

  it('没有照片带这个标签时返回空数组', () => {
    expect(
      planTagTransform(photos, { kind: 'rename', sources: ['不存在'], target: 'x' }, keyOf)
    ).toEqual([]);
  });

  it('图库为空时安全', () => {
    expect(planTagTransform([], { kind: 'delete', sources: ['a'], target: null }, keyOf)).toEqual(
      []
    );
  });
});

describe('影响面统计', () => {
  const photos = [
    photoWithTags('p1', ['旅行', '家人']),
    photoWithTags('p2', ['旅行']),
    photoWithTags('p3', ['工作']),
  ];

  it('按标签数照片', () => {
    expect(tagPhotoCount(photos, '旅行')).toBe(2);
    expect(tagPhotoCount(photos, '工作')).toBe(1);
    expect(tagPhotoCount(photos, '不存在')).toBe(0);
    expect(tagPhotoCount(photos, '  ')).toBe(0);
  });

  it('数不同标签名时大小写不重复计', () => {
    expect(distinctTagCount([photoWithTags('p1', ['A', 'a', 'b'])])).toBe(2);
  });

  it('判断标签操作后是否还存在', () => {
    const afterDelete = photos.filter((p) => p.id !== 'p3');
    expect(tagStillExists(photos, '工作')).toBe(true);
    expect(tagStillExists(afterDelete, '工作')).toBe(false);
  });
});
