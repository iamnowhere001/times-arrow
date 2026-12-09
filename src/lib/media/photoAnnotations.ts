/**
 * 把「持久化在磁盘上的标注」合并回一张照片。
 *
 * 收藏 / 标签 / 时间修正 / 视频元数据 / AI 结果这五类数据有同一个主键：
 * `assetKeyOf`（内容指纹优先，见 photoIdentity.ts）。启动恢复与导入新照片
 * 都要做同一件事 —— 按主键查出这五类值，再拼成 `Photo` 的补丁。
 * 以前这段逻辑在 useAppConfig 和 useIngestPipeline 里各写一份，
 * 改字段就得记得改两处；现在只有这一份。
 */

import type { AiCacheEntry, Photo } from '@/types';
import { getVideoMeta } from '@/lib/media/videoMeta';
import { assetKeyOf } from './photoIdentity';

/** 标注的只读快照；三张表与 AI 缓存都以内容指纹为键 */
export interface AnnotationLookup {
  favorites: ReadonlySet<string>;
  tags: ReadonlyMap<string, string[]>;
  dateOverrides: ReadonlyMap<string, number>;
  aiCache: ReadonlyMap<string, AiCacheEntry>;
}

/** 只算出「与标注有关」的字段；照片自身的元数据由调用方负责 */
export const annotationPatch = (
  photo: Pick<Photo, 'id' | 'path' | 'fileId'>,
  lookup: AnnotationLookup
): Partial<Photo> & Pick<Photo, 'isFavorite'> => {
  const key = assetKeyOf(photo);
  const override = lookup.dateOverrides.get(key);
  const video = getVideoMeta(key);
  const ai = lookup.aiCache.get(key);

  return {
    isFavorite: lookup.favorites.has(key),
    tags: lookup.tags.get(key),
    // 时间修正只改应用内记录，不写回 EXIF：dateAdjusted 让界面能标出「已调整」
    ...(override !== undefined ? { dateTaken: override, dateAdjusted: true } : null),
    ...(video
      ? { duration: video.duration, dimensions: { width: video.width, height: video.height } }
      : null),
    ...(ai ? { aiDescription: ai.description, aiTags: ai.tags } : null),
  };
};
