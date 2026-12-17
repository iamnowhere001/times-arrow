/**
 * 重复来源洞察：按文件夹 / 相机聚合重复组。
 *
 * 报告原来只回答「有多少组、可释放多少」，用户仍不知道重复是从哪儿来的：
 * 是某个导出目录整份考了两遍，还是同一台相机连拍了多组。这里只做纯聚合，
 * 不改分组与推荐项；数字与 `releasableSizeOf` 同源（除推荐项外的成员算可清理）。
 */

import type { DuplicateGroup, Photo } from '@/types';

export interface DuplicateSourceInsight {
  label: string;
  /** 命中这个来源的重复组数（一组跨多个来源时，每个来源各计一次） */
  groupCount: number;
  /** 属于这个来源的重复照片张数 */
  photoCount: number;
  /** 这个来源里可清理（非推荐项）的张数 */
  releasableCount: number;
  /** 这个来源里可清理（非推荐项）的字节数 */
  releasableBytes: number;
}

export interface DuplicateInsights {
  byFolder: DuplicateSourceInsight[];
  byCamera: DuplicateSourceInsight[];
}

/** 末两级目录做短标签；没有磁盘路径时归入「未记录路径」 */
export const folderSourceOf = (photo: Photo): string => {
  const path = photo.path;
  if (!path) return '未记录路径';
  const idx = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  if (idx <= 0) return path;
  const dir = path.slice(0, idx);
  const segments = dir.split(/[\\/]/).filter(Boolean);
  if (segments.length <= 2) return dir;
  return segments.slice(-2).join('/');
};

/** 相机标识：厂商 + 机型；缺失时归入「未知相机」 */
export const cameraSourceOf = (photo: Photo): string => {
  const make = photo.exif?.make?.trim() ?? '';
  const model = photo.exif?.model?.trim() ?? '';
  if (!make && !model) return '未知相机';
  if (make && model) {
    return model.toLowerCase().startsWith(make.toLowerCase()) ? model : `${make} ${model}`;
  }
  return make || model;
};

const aggregate = (
  groups: readonly DuplicateGroup[],
  sourceOf: (photo: Photo) => string,
  limit: number
): DuplicateSourceInsight[] => {
  const buckets = new Map<string, DuplicateSourceInsight>();

  for (const group of groups) {
    if (group.photos.length < 2) continue;
    const recommended = group.photos.find((photo) => photo.isRecommended) ?? group.photos[0];
    const seenInGroup = new Set<string>();

    for (const photo of group.photos) {
      const label = sourceOf(photo);
      let bucket = buckets.get(label);
      if (!bucket) {
        bucket = {
          label,
          groupCount: 0,
          photoCount: 0,
          releasableCount: 0,
          releasableBytes: 0,
        };
        buckets.set(label, bucket);
      }
      bucket.photoCount += 1;
      if (!seenInGroup.has(label)) {
        seenInGroup.add(label);
        bucket.groupCount += 1;
      }
      if (photo.id !== recommended?.id) {
        bucket.releasableCount += 1;
        bucket.releasableBytes += photo.size || 0;
      }
    }
  }

  return [...buckets.values()]
    .sort(
      (a, b) =>
        b.releasableCount - a.releasableCount ||
        b.releasableBytes - a.releasableBytes ||
        b.photoCount - a.photoCount ||
        a.label.localeCompare(b.label, 'zh-CN')
    )
    .slice(0, Math.max(0, limit));
};

/** 聚合重复来源：默认各取前 3 名，空组与单张组不计入 */
export const buildDuplicateInsights = (
  groups: readonly DuplicateGroup[],
  limit = 3
): DuplicateInsights => ({
  byFolder: aggregate(groups, folderSourceOf, limit),
  byCamera: aggregate(groups, cameraSourceOf, limit),
});
