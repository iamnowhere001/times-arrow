/**
 * 删除前的相簿影响估算。
 *
 * 只算**手动相簿**：智能相簿只存筛选条件，照片删掉后计数自然跟着变，
 * 没有成员表会「少一张」。手动相簿的成员按内容指纹记录，删掉照片后
 * 那几条成员会变成找不到文件的孤儿记录 —— 值得在确认框里先说出来。
 */

import type { ManualAlbum, Photo } from '@/types';
import { memberKeyOf } from './manualAlbums';

export interface AlbumDeleteImpact {
  /** 待删照片里至少属于一本手动相簿的张数 */
  photoCount: number;
  /** 会受影响的手动相簿数量 */
  albumCount: number;
  /** 受影响的手动相簿名称（按侧栏顺序，最多 3 个，用于文案） */
  albumNames: string[];
}

const EMPTY_IMPACT: AlbumDeleteImpact = { photoCount: 0, albumCount: 0, albumNames: [] };

export function computeAlbumDeleteImpact(
  selectedPhotos: readonly Photo[],
  albums: readonly ManualAlbum[]
): AlbumDeleteImpact {
  if (selectedPhotos.length === 0 || albums.length === 0) return { ...EMPTY_IMPACT };

  const selectedKeys = new Set(selectedPhotos.map(memberKeyOf));
  const albumNames: string[] = [];
  for (const album of albums) {
    if (album.itemKeys.some((key) => selectedKeys.has(key))) albumNames.push(album.name);
  }
  if (albumNames.length === 0) return { ...EMPTY_IMPACT };

  const memberKeys = new Set<string>();
  for (const album of albums) {
    for (const key of album.itemKeys) memberKeys.add(key);
  }
  const photoCount = selectedPhotos.reduce(
    (count, photo) => count + (memberKeys.has(memberKeyOf(photo)) ? 1 : 0),
    0
  );

  return {
    photoCount,
    albumCount: albumNames.length,
    albumNames: albumNames.slice(0, 3),
  };
}

/** 确认框里的影响说明；没有影响时返回 null，不占位置 */
export function describeAlbumDeleteImpact(impact: AlbumDeleteImpact): string | null {
  if (impact.photoCount === 0 || impact.albumCount === 0) return null;
  const names = impact.albumNames.join('、');
  const suffix = impact.albumCount > impact.albumNames.length ? ' 等' : '';
  return `其中 ${impact.photoCount} 张在 ${impact.albumCount} 个相簿中（${names}${suffix}），删除后这些相簿会少照片；相簿本身与其它成员不受影响。`;
}
