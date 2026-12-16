/**
 * 缩略图级别的画质评分（渲染层 I/O 层）。
 *
 * 只做三件事：取 320 档磁盘缩略图 → 解码成像素 → 交给纯函数打分。
 * 结果按 `fileId`（没有时退回路径）缓存，切换视图 / 重新分组都不必重复解码。
 *
 * ## 性能取舍（v0.8.0）
 *
 * - **复用一块评分画布**：旧实现每张图都 `createElement('canvas')` 再丢弃，1200 张
 *   就是 1200 个画布与上下文的分配 / 回收；绘制与 `getImageData` 在同一个同步块里
 *   完成，所以全局一块画布是安全的（与感知哈希的画布同一做法）。
 * - **低优先级取缩略图**：后台评分与视口内卡片共用缩略图队列，评分若按 high 入队，
 *   会把用户正在看的卡片挤到后面。默认走 low，卡片加载优先，评分吃剩余产能。
 * - **可取消**：离开连拍页 / 重新识别时 `AbortSignal` 会摘掉还没开始的缩略图请求，
 *   并停止后续解码；调用方按当前可见组控制评分范围，不再对整库一次性铺开。
 * - **失败短期记忆**：同一张图在同一轮会话里反复解不出来（损坏 / 无缩略图），
 *   不再每次重扫都重试；显式「重新识别」会清空失败记忆。
 */

import type { Photo } from '@/types';
import { createLruCache } from '@/lib/cache/cacheManager';
import { peekThumbUrl, quantizeThumbSize, requestThumbnail } from '@/lib/cache/thumbCache';
import { scoreImageData, type QualityScore } from './quality';

/** 评分尺寸：与网格小图同一档，通常已落盘，命中即零解码成本 */
const QUALITY_THUMB_SIZE = 320;
/** 4000 条约几百 KB，覆盖远大于连拍集合的规模 */
const QUALITY_CACHE_LIMIT = 4000;
/** 失败记忆上限：只覆盖本轮会话里真正尝试过的条目 */
const QUALITY_FAILURE_LIMIT = 2000;

const qualityCache = createLruCache<string, QualityScore>(
  'burstQuality',
  QUALITY_CACHE_LIMIT,
  'volatile'
);
const failedQuality = createLruCache<string, true>(
  'burstQualityFailed',
  QUALITY_FAILURE_LIMIT,
  'volatile'
);

const keyOf = (photo: Photo): string => photo.fileId ?? photo.path ?? photo.id;

/** 已算过的分数（同步，渲染期可直接读） */
export const peekQuality = (photo: Photo): QualityScore | undefined =>
  qualityCache.get(keyOf(photo));

/** 清空失败记忆：用户点「重新识别」时重试之前解不出来的照片 */
export const clearQualityFailures = (): void => {
  failedQuality.clear();
};

export interface QualityOfPhotoOptions {
  /** 取消信号：中止后尽快放弃等待与解码 */
  signal?: AbortSignal;
  /** 缩略图请求优先级：后台评分默认 low，避免与视口内卡片抢队列 */
  priority?: 'high' | 'low';
}

interface DecodedPixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/**
 * 全局复用的评分画布。
 *
 * 只在 `onload` 回调的同步块里 draw + getImageData，中间没有 await，
 * 因此并发解码多张图也不会互相覆盖。画布尺寸只增不减，避免每张图重新分配缓冲区；
 * 上限钉在 512px —— 缩略图本身 ≤ 320px，只有退回原图的兜底路径可能更大，
 * 按比例缩到上限内既保住清晰度指标的尺度，也避免一块常驻画布占掉几十 MB。
 */
const MAX_SCORE_DIMENSION = 512;
let scoreCanvas: HTMLCanvasElement | null = null;
let scoreContext: CanvasRenderingContext2D | null = null;

const getScoreContext = (
  width: number,
  height: number
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null => {
  if (!scoreCanvas) {
    scoreCanvas = document.createElement('canvas');
    scoreContext = scoreCanvas.getContext('2d', { willReadFrequently: true });
  }
  if (!scoreContext) return null;
  if (scoreCanvas.width < width) scoreCanvas.width = width;
  if (scoreCanvas.height < height) scoreCanvas.height = height;
  return { canvas: scoreCanvas, ctx: scoreContext };
};

/** 解码一张缩略图并取像素；失败 / 取消返回 null（单张失败不中断整组） */
function decodePixels(url: string, signal?: AbortSignal): Promise<DecodedPixels | null> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve(null);
      return;
    }
    const img = new Image();
    // 必须声明匿名 CORS：缩略图与页面不同源（pm://），不声明时 drawImage 会把画布
    // 标记为 tainted，随后 getImageData 抛 SecurityError，所有照片都会被判为「无法评分」。
    img.crossOrigin = 'Anonymous';
    img.decoding = 'async';
    let settled = false;

    const cleanup = () => {
      img.onload = null;
      img.onerror = null;
      img.src = '';
      signal?.removeEventListener('abort', onAbort);
    };
    const finish = (value: DecodedPixels | null) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };
    const onAbort = () => finish(null);
    signal?.addEventListener('abort', onAbort, { once: true });

    img.onload = () => {
      try {
        const width = img.naturalWidth;
        const height = img.naturalHeight;
        if (!width || !height) {
          finish(null);
          return;
        }
        const scale = Math.min(1, MAX_SCORE_DIMENSION / width, MAX_SCORE_DIMENSION / height);
        const drawWidth = Math.max(1, Math.round(width * scale));
        const drawHeight = Math.max(1, Math.round(height * scale));
        const target = getScoreContext(drawWidth, drawHeight);
        if (!target) {
          finish(null);
          return;
        }
        // 透明像素（PNG / 图标）不能与上一张图的残留像素混合：先清掉绘制区域
        target.ctx.clearRect(0, 0, drawWidth, drawHeight);
        target.ctx.drawImage(img, 0, 0, drawWidth, drawHeight);
        const data = target.ctx.getImageData(0, 0, drawWidth, drawHeight).data;
        finish({ data, width: drawWidth, height: drawHeight });
      } catch {
        finish(null);
      }
    };
    img.onerror = () => finish(null);
    img.src = url;
  });
}

/** 取一张照片的画质分；失败返回 null，由调用方退回「文件更大 / 更早」 */
export async function qualityOfPhoto(
  photo: Photo,
  options: QualityOfPhotoOptions = {}
): Promise<QualityScore | null> {
  const key = keyOf(photo);
  const cached = qualityCache.get(key);
  if (cached) return cached;
  if (failedQuality.has(key)) return null;

  const { signal } = options;
  if (signal?.aborted) return null;

  let url: string | null = null;
  if (photo.path) {
    const target = quantizeThumbSize(QUALITY_THUMB_SIZE);
    const cachedUrl = peekThumbUrl(`${photo.path}|${target}`);
    if (cachedUrl) {
      url = cachedUrl;
    } else {
      const request = requestThumbnail(photo.path, QUALITY_THUMB_SIZE, {
        priority: options.priority ?? 'low',
      });
      const onAbort = () => request.cancel();
      signal?.addEventListener('abort', onAbort, { once: true });
      try {
        url = await request.promise;
      } finally {
        signal?.removeEventListener('abort', onAbort);
      }
    }
  }
  if (signal?.aborted) return null;
  // 缩略图生成失败（如 SVG）时退回已有缩略图 / 原图地址；再失败才记失败
  if (!url) url = photo.thumbnail || photo.url || null;
  if (!url) {
    failedQuality.set(key, true);
    return null;
  }

  let pixels = await decodePixels(url, signal);
  if (signal?.aborted) return null;
  if (!pixels) {
    // 磁盘缩略图可能已被清理或损坏：再试一次原图 / 内嵌缩略图地址，成功仍可评分
    const fallback = photo.thumbnail || photo.url || null;
    if (fallback && fallback !== url) {
      pixels = await decodePixels(fallback, signal);
      if (signal?.aborted) return null;
    }
  }
  if (!pixels) {
    failedQuality.set(key, true);
    return null;
  }

  const score = scoreImageData(pixels.data, pixels.width, pixels.height);
  qualityCache.set(key, score);
  failedQuality.delete(key);
  return score;
}
