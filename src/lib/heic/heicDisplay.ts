/**
 * HEIC 整图预览地址（QuickLook / 详情面板）。
 *
 * 浏览器 `<img>` 解不了 HEIC，主进程的 `pm://file` 又会把整张图转成 JPEG
 * （libheif 软解，几百毫秒起步）。这里改成：WebCodecs 硬解 → JPEG blob →
 * `blob:` 地址给 `<img>`，并把最近几张留在内存里 —— 翻页来回看时不再重解。
 *
 * 缓存上限刻意很小（4 张）：每张 blob 是整幅 JPEG（~1-2MB），
 * 而真正的大头是 `<img>` 自己解码后的位图，缓存太多只会制造内存尖峰。
 */

import type { Photo } from '@/types';
import { pmRawFileUrl } from '@/lib/fs/pathUtils';
import { createLruCache } from '@/lib/cache/cacheManager';
import { isHeicPath } from './heicContainer';
import { canvasToJpegBlob, decodeHeicImage, isHeicDecodeSupported } from './heicDecode';

const MAX_CACHED = 4;

interface CacheEntry {
  url: string;
}

const cache = createLruCache<string, CacheEntry>('heic-display', MAX_CACHED, 'volatile', (entry) =>
  URL.revokeObjectURL(entry.url)
);
const inflight = new Map<string, Promise<string | null>>();

const photoKey = (photo: Photo): string =>
  `${photo.path ?? ''}|${photo.size ?? 0}|${photo.lastModified ?? 0}`;

export function isHeicPhoto(photo: Photo | null): boolean {
  return Boolean(photo?.path) && isHeicPath(photo?.path ?? '');
}

function remember(key: string, url: string): void {
  // 命中时保留旧地址（可能仍被 <img> 引用），只释放这次多解出来的那一个
  if (cache.get(key)) {
    URL.revokeObjectURL(url);
    return;
  }
  cache.set(key, { url });
}

async function decodeToUrl(photo: Photo): Promise<string | null> {
  if (!photo.path) return null;
  const response = await fetch(pmRawFileUrl(photo.path));
  if (!response.ok) throw new Error(`HEIC：读取原文件失败（HTTP ${response.status}）`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const image = await decodeHeicImage(bytes);
  const blob = await canvasToJpegBlob(image.canvas, 0.92);
  return URL.createObjectURL(blob);
}

/**
 * 解析一张照片的预览地址。
 * - 非 HEIC：直接返回 `photo.url`（`pm://` 流式原图）；
 * - HEIC：命中缓存同步返回；否则异步硬解。
 * 失败返回 null，由调用方回退到 `photo.url`（主进程转码）。
 */
export async function resolveHeicDisplayUrl(photo: Photo): Promise<string | null> {
  if (!isHeicPhoto(photo)) return photo.url;
  if (!isHeicDecodeSupported()) return null;

  const key = photoKey(photo);
  const cached = cache.get(key);
  if (cached) return cached.url;

  const existing = inflight.get(key);
  if (existing) return existing;

  const task = decodeToUrl(photo)
    .then((url) => {
      if (url) remember(key, url);
      return url;
    })
    .catch(() => null)
    .finally(() => {
      inflight.delete(key);
    });

  inflight.set(key, task);
  return task;
}

/** 同步查询已解码地址：翻页时给「上一张定格」用，不触发新的解码、也不刷新 LRU 顺序 */
export function peekHeicDisplayUrl(photo: Photo | null): string | null {
  if (!photo) return null;
  if (!isHeicPhoto(photo)) return photo.url;
  return cache.peek(photoKey(photo))?.url ?? null;
}

/** 清空图库 / 内存压力时释放 blob 地址（onEvict 负责 revoke） */
export function releaseHeicDisplayCache(): void {
  cache.clear();
}
