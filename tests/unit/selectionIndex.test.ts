import { describe, expect, it } from 'vitest';
import { buildPhotoIndex, collectSelectedPhotos } from '@/lib/state/selection';
import { makePhoto } from './fixtures';

/**
 * 选择集索引的纯函数守卫（2026-12-15）。
 *
 * useSelection 改成「索引随列表变化重建一次，点击只查表」后，语义必须与旧实现完全一致：
 * 1. collectSelectedPhotos 与 `photos.filter(p => selectedIds.has(p.id))` 结果逐项相同（含顺序）；
 * 2. 选中集里混进已不在列表的 id（被筛掉 / 被删）时静默忽略，不返回 undefined；
 * 3. 重复调用时不修改入参，空集合返回空数组。
 */
describe('buildPhotoIndex / collectSelectedPhotos', () => {
  const photos = [
    makePhoto({ id: 'p1' }),
    makePhoto({ id: 'p2' }),
    makePhoto({ id: 'p3' }),
    makePhoto({ id: 'p4' }),
  ];

  it('索引记录每张照片在列表中的下标', () => {
    const index = buildPhotoIndex(photos);
    expect(index.get('p1')).toBe(0);
    expect(index.get('p3')).toBe(2);
    expect(index.get('p4')).toBe(3);
    expect(index.has('missing')).toBe(false);
    expect(index.size).toBe(photos.length);
  });

  it('按列表顺序取出选中项（与 filter 等价）', () => {
    const index = buildPhotoIndex(photos);
    // 选中集插入顺序故意与列表顺序相反
    const selected = new Set(['p4', 'p2']);
    const result = collectSelectedPhotos(photos, index, selected);
    expect(result.map((photo) => photo.id)).toEqual(['p2', 'p4']);
    expect(result).toEqual(photos.filter((photo) => selected.has(photo.id)));
  });

  it('空选中集返回空数组', () => {
    const index = buildPhotoIndex(photos);
    expect(collectSelectedPhotos(photos, index, new Set())).toEqual([]);
  });

  it('选中集包含已不在列表的 id 时忽略它，不返回空洞', () => {
    const index = buildPhotoIndex(photos);
    const result = collectSelectedPhotos(photos, index, new Set(['ghost', 'p3', 'p1']));
    expect(result.map((photo) => photo.id)).toEqual(['p1', 'p3']);
    expect(result.every(Boolean)).toBe(true);
  });

  it('不修改入参的选中集与照片数组', () => {
    const index = buildPhotoIndex(photos);
    const ids = [...photos];
    const selected = new Set(['p3', 'p1']);
    collectSelectedPhotos(photos, index, selected);
    expect(photos).toEqual(ids);
    expect([...selected]).toEqual(['p3', 'p1']);
  });
});
