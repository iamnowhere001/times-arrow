/**
 * 缩略图级别的画质评分（渲染层 I/O 层）。
 *
 * 只做三件事：取 320 档磁盘缩略图 → 解码成像素 → 交给纯函数打分。
 * 结果按 `fileId`（没有时退回路径）缓存，切换视图 / 重新分组都不必重复解码。
 */

import type { Photo } from '@/types';
import { createLruCache } from '@/lib/cache/cacheManager';
import { requestThumbnail } from '@/lib/cache/thumbCache';
import { scoreImageData, type QualityScore } from './quality';

/** 评分尺寸：与网格小图同一档，通常已落盘，命中即零解码成本 */
const QUALITY_THUMB_SIZE = 320;
/** 4000 条约几百 KB，覆盖远大于连拍集合的规模 */
const QUALITY_CACHE_LIMIT = 4000;

const qualityCache = createLruCache<string, QualityScore>(
  'burstQuality',
  QUALITY_CACHE_LIMIT,
  'volatile'
);

const keyOf = (photo: Photo): string => photo.fileId ?? photo.path ?? photo.id;

/** 已算过的分数（同步，渲染期可直接读） */
export const peekQuality = (photo: Photo): QualityScore | undefined =>
  qualityCache.get(keyOf(photo));

interface DecodedPixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/** 解码一张缩略图并取像素；失败返回 null（单张失败不中断整组） */
function decodePixels(url: string): Promise<DecodedPixels | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0);
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        const width = canvas.width;
        const height = canvas.height;
        // 显式释放：大图解码缓存不留在内存里
        canvas.width = 0;
        canvas.height = 0;
        resolve({ data, width, height });
      } catch {
        resolve(null);
      } finally {
        img.src = '';
        img.onload = null;
        img.onerror = null;
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/** 取一张照片的画质分；失败返回 null，由调用方退回「文件更大 / 更早」 */
export async function qualityOfPhoto(photo: Photo): Promise<QualityScore | null> {
  const key = keyOf(photo);
  const cached = qualityCache.get(key);
  if (cached) return cached;
  if (!photo.path) return null;

  const url = await requestThumbnail(photo.path, QUALITY_THUMB_SIZE).promise;
  if (!url) return null;
  const pixels = await decodePixels(url);
  if (!pixels) return null;

  const score = scoreImageData(pixels.data, pixels.width, pixels.height);
  qualityCache.set(key, score);
  return score;
}

/** 清空评分缓存（切换图库 / 释放内存时用） */
export const clearQualityCache = (): void => qualityCache.clear();
