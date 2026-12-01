import { describe, expect, it } from 'vitest';
import { computeAlbumCounts, type AlbumCountCache } from '@/lib/album/albumCounts';
import { makePhoto } from './fixtures';
import { createEmptyFilters } from '@/lib/filter/filters';
import type { Photo, SmartAlbum } from '@/types';

/** 只在 favoritesOnly 判定时会读 isFavorite，用它数「到底重算了几张」 */
function countingPhoto(id: string, favorite: boolean, reads: { value: number }): Photo {
  const base = makePhoto({ id });
  return {
    ...base,
    get isFavorite() {
      reads.value += 1;
      return favorite;
    },
  } as Photo;
}

const albums: SmartAlbum[] = [
  {
    id: 'fav',
    name: '收藏',
    filters: { ...createEmptyFilters(), favoritesOnly: true },
    createdAt: 1,
  },
  { id: 'all', name: '全部', filters: createEmptyFilters(), createdAt: 2 },
];

describe('computeAlbumCounts', () => {
  // 缓存按引用失效：复用场景必须传同一个 Set 实例
  const liveIds = new Set<string>();
  it('首次计算给出每个相簿的命中数', () => {
    const reads = { value: 0 };
    const photos = [
      countingPhoto('a', true, reads),
      countingPhoto('b', false, reads),
      countingPhoto('c', true, reads),
    ];
    const { counts } = computeAlbumCounts(photos, albums, liveIds, null);
    expect(counts).toEqual({ fav: 2, all: 3 });
    expect(reads.value).toBe(3); // 每张只被判定一次（all 的筛选不会读 isFavorite）
  });

  it('只替换一张照片时，其余照片不重算', () => {
    const reads = { value: 0 };
    const photos = [
      countingPhoto('a', true, reads),
      countingPhoto('b', false, reads),
      countingPhoto('c', true, reads),
    ];
    const first = computeAlbumCounts(photos, albums, liveIds, null);

    reads.value = 0;
    const changed = makePhoto({ id: 'c', isFavorite: false });
    const nextPhotos = [photos[0], photos[1], changed];
    const second = computeAlbumCounts(nextPhotos, albums, liveIds, first.cache);

    expect(second.counts).toEqual({ fav: 1, all: 3 });
    expect(reads.value).toBe(0); // a / b 都是同一对象引用，完全没有再读
  });

  it('相簿集合变化时整表失效', () => {
    const reads = { value: 0 };
    const photos = [countingPhoto('a', true, reads), countingPhoto('b', false, reads)];
    const first = computeAlbumCounts(photos, albums, liveIds, null);

    reads.value = 0;
    const newAlbums = [
      ...albums,
      { id: 'x', name: '新相簿', filters: createEmptyFilters(), createdAt: 3 },
    ];
    const second = computeAlbumCounts(photos, newAlbums, new Set(), first.cache);

    expect(second.counts).toEqual({ fav: 1, all: 2, x: 2 });
    expect(reads.value).toBe(2); // 两张都重算了
  });

  it('实况配对集合变化时整表失效', () => {
    const reads = { value: 0 };
    const photos = [countingPhoto('a', true, reads)];
    const first = computeAlbumCounts(photos, albums, liveIds, null);

    reads.value = 0;
    computeAlbumCounts(photos, albums, new Set(['a']), first.cache);
    expect(reads.value).toBe(1);
  });

  it('照片被移除后计数正确，缓存不残留', () => {
    const reads = { value: 0 };
    const photos = [
      countingPhoto('a', true, reads),
      countingPhoto('b', true, reads),
      countingPhoto('c', false, reads),
    ];
    const first = computeAlbumCounts(photos, albums, liveIds, null);
    const second = computeAlbumCounts([photos[0], photos[2]], albums, liveIds, first.cache);

    expect(second.counts).toEqual({ fav: 1, all: 2 });
    expect(second.cache.matches.has('b')).toBe(false);
  });

  it('传入的缓存不做原地修改', () => {
    const photos = [makePhoto({ id: 'a', isFavorite: true })];
    const first = computeAlbumCounts(photos, albums, liveIds, null);
    const snapshot: AlbumCountCache = first.cache;
    const before = new Map(snapshot.matches);

    computeAlbumCounts([...photos, makePhoto({ id: 'b' })], albums, new Set(), snapshot);
    expect(snapshot.matches.size).toBe(before.size);
    expect(snapshot.matches.has('b')).toBe(false);
  });
});
