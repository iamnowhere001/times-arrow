/**
 * 连拍分组的批量哈希管线（渲染层 I/O 层）。
 *
 * 旧实现直接对每张候选照片调用 `getHashWithCache`：图库批量导入的照片没有
 * `photo.thumbnail`，于是 `getHashWithCache` 退回 `photo.url`（原图 pm:// 地址），
 * 把几千万像素的 JPEG 整张解码只为缩到 9x8 —— 而且相邻对是串行 await 的。
 * 在几千张连拍的库上，识别阶段的主要耗时全在这里，而不是分组本身。
 *
 * 这里复用重复检测已经验证过的快慢降级链，但只处理「时间 / 相机 / 尺寸已经像连拍」
 * 的候选照片，不扫描全库：
 *
 * 0. 内存哈希缓存（已由跨会话索引 `fileId → dHash` 灌好）—— 零成本；
 * 1. 主进程哈希缓存 `lookup-image-hashes` —— 只查不算，浏览时生成缩略图顺手算过的直接命中；
 * 2. 小图源：`photo.thumbnail` / 内存缩略图地址 / 磁盘 320px 缩略图（批量探测、不触发生成）；
 * 3. 渲染层 `createImageBitmap` 并发解码（HEIC 走 WebCodecs 硬解内嵌缩略图）；
 * 4. 主进程 `get-image-hashes` 分批兜底（可复用落盘缩略图）；
 * 5. 渲染层 `<img>` + canvas 最后兜底。
 *
 * 新算出的哈希会写回内存缓存与跨会话索引，下次进入连拍页几乎只做时间比较。
 * 全程支持取消：离开视图后不再继续领取新的解码任务。
 */

import type { Photo } from '@/types';
import { BASE_THUMB_SIZE, cachedThumbUrl, peekDiskThumbnails } from '@/lib/cache/thumbCache';
import { mapWithConcurrency } from '@/lib/concurrency';
import { isHeicName } from '@/lib/media/mediaTypes';
import {
  canDecodeHeicInRenderer,
  flushHashIndex,
  getHashWithCache,
  getHeicImageHash,
  getImageHashFast,
  hashKeyOf,
  imageHashCache,
  rememberHashForFileId,
} from '@/lib/media/photoHash';

/** 渲染层并发解码路数：与重复检测同一量级，候选集通常远小于全库 */
const BURST_HASH_CONCURRENCY = 6;
/** 主进程哈希兜底每批张数 */
const HASH_IPC_BATCH = 64;
/** 批量探测磁盘缩略图每批路径数（只做 stat / access，可以开大些） */
const PEEK_IPC_BATCH = 512;

/** 当前环境是否支持 `createImageBitmap` 快速解码（一次性能力判断） */
const FAST_HASH_SUPPORTED = typeof createImageBitmap === 'function';

export interface BurstHashResolutionOptions {
  /** 返回 true 时停止领取新任务（离开连拍页 / 重新识别） */
  shouldCancel?: () => boolean;
  /** 每完成一张回调一次（缓存命中也会计入） */
  onProgress?: (done: number, total: number) => void;
}

/**
 * 为一批候选照片批量解析 dHash。
 *
 * 返回 `photo.id → hash | null`：单张失败只记 null，不中断整批；
 * 调用方（`buildBurstGroups`）会把缺哈希的相邻对视为不相似，与旧行为一致。
 */
export async function resolveBurstHashes(
  photos: readonly Photo[],
  options: BurstHashResolutionOptions = {}
): Promise<Map<string, string | null>> {
  const { shouldCancel, onProgress } = options;
  const result = new Map<string, string | null>();
  const total = photos.length;
  let processed = 0;
  let added = 0;

  const bump = () => {
    processed += 1;
    onProgress?.(processed, total);
  };

  const remember = (photo: Photo, hash: string) => {
    imageHashCache.set(hashKeyOf(photo), hash);
    rememberHashForFileId(photo.fileId, hash);
    added += 1;
  };

  if (total === 0) return result;

  // 0) 内存哈希缓存（跨会话索引已由调用方灌入）
  const pending: Photo[] = [];
  for (const photo of photos) {
    const cached = imageHashCache.get(hashKeyOf(photo));
    if (cached) {
      result.set(photo.id, cached);
      bump();
    } else {
      pending.push(photo);
    }
  }
  if (pending.length === 0) return result;

  const api = typeof window !== 'undefined' ? window.electronAPI : undefined;

  try {
    // 1) 主进程缓存预检：浏览时生成缩略图顺手算过的指纹直接命中，不再解码
    let stillPending = pending;
    if (api?.lookupImageHashes) {
      const withPath = pending.filter((photo) => photo.path);
      if (withPath.length > 0) {
        const resolved = new Set<string>();
        for (let start = 0; start < withPath.length; start += PEEK_IPC_BATCH) {
          if (shouldCancel?.()) return result;
          const slice = withPath.slice(start, start + PEEK_IPC_BATCH);
          let hashes: Array<string | null> | null = null;
          try {
            // eslint-disable-next-line no-await-in-loop -- 分批 IPC 顺序发送，避免一次请求过大
            const response = await api.lookupImageHashes(
              slice.map((photo) => photo.path as string)
            );
            hashes = response.ok ? response.data : null;
          } catch {
            // 主进程不可用：按「没有缓存」继续走后面的解码链路
          }
          if (!hashes || hashes.length !== slice.length) break;
          hashes.forEach((hash, index) => {
            if (!hash) return;
            const photo = slice[index];
            remember(photo, hash);
            result.set(photo.id, hash);
            resolved.add(photo.id);
            bump();
          });
        }
        if (resolved.size > 0) {
          stillPending = pending.filter((photo) => !resolved.has(photo.id));
        }
      }
    }
    if (stillPending.length === 0) return result;
    if (shouldCancel?.()) return result;

    // 2) 解析小图源：内存地址 → 磁盘已有缩略图（只探测不生成）
    const smallSources = new Map<string, string>();
    const needPeek: Photo[] = [];
    for (const photo of stillPending) {
      const direct =
        photo.thumbnail || (photo.path ? cachedThumbUrl(photo.path, BASE_THUMB_SIZE) : '');
      if (direct) {
        smallSources.set(photo.id, direct);
      } else if (photo.path) {
        needPeek.push(photo);
      }
    }
    for (let start = 0; start < needPeek.length; start += PEEK_IPC_BATCH) {
      if (shouldCancel?.()) return result;
      const slice = needPeek.slice(start, start + PEEK_IPC_BATCH);
      // eslint-disable-next-line no-await-in-loop -- 分批探测，顺序发送即可
      const urls = await peekDiskThumbnails(slice.map((photo) => photo.path as string));
      urls.forEach((url, index) => {
        if (url) smallSources.set(slice[index].id, url);
      });
    }
    if (shouldCancel?.()) return result;

    // 3) 渲染层并行解码（主要提速路径）
    const unresolved: Photo[] = [];
    const heicSupported = canDecodeHeicInRenderer();
    if (!FAST_HASH_SUPPORTED) {
      unresolved.push(...stillPending);
    } else {
      await mapWithConcurrency(
        stillPending,
        BURST_HASH_CONCURRENCY,
        async (photo) => {
          if (shouldCancel?.()) return;
          const smallSource = smallSources.get(photo.id) ?? '';
          const heic = isHeicName(photo.name);
          let hash: string | null = null;
          try {
            // 小图源可能失效（缩略图被清理 / 文件被移走），失败后按格式再试一次正确来源
            if (smallSource) {
              hash = await getImageHashFast(smallSource).catch(() => null);
            }
            if (!hash && heic) {
              // 绝不能退回 photo.url：那是 pm://file，会触发主进程 libheif 整图转码
              if (!heicSupported || !photo.path) throw new Error('HEIC：快速解码不可用');
              hash = await getHeicImageHash(photo.path);
            }
            if (!hash && !heic && photo.url) {
              hash = await getImageHashFast(photo.url);
            }
          } catch {
            hash = null;
          }
          if (shouldCancel?.()) return;
          if (hash) {
            remember(photo, hash);
            result.set(photo.id, hash);
            bump();
          } else {
            unresolved.push(photo);
          }
        },
        shouldCancel
      );
    }
    if (shouldCancel?.()) return result;
    if (unresolved.length === 0) return result;

    // 4) 主进程兜底（可复用落盘缩略图）
    const attempted = new Set<string>();
    const withPath = unresolved.filter((photo) => photo.path);
    if (api && withPath.length > 0) {
      for (let start = 0; start < withPath.length; start += HASH_IPC_BATCH) {
        if (shouldCancel?.()) return result;
        const slice = withPath.slice(start, start + HASH_IPC_BATCH);
        let hashes: Array<string | null> | null = null;
        try {
          // eslint-disable-next-line no-await-in-loop -- 分批 IPC，便于取消与错误降级
          const response = await api.getImageHashes(slice.map((photo) => photo.path as string));
          hashes = response.ok ? response.data : null;
        } catch {
          // 主进程不可用：本批不做标记，交给下面的逐张兜底
        }
        if (!hashes || hashes.length !== slice.length) break;
        hashes.forEach((hash, index) => {
          const photo = slice[index];
          attempted.add(photo.id);
          if (hash) {
            remember(photo, hash);
            result.set(photo.id, hash);
          } else {
            result.set(photo.id, null);
          }
          bump();
        });
      }
    }

    // 5) 渲染层 <img> + canvas 最后兜底（SVG / 无路径的照片）
    const lastResort = unresolved.filter((photo) => !attempted.has(photo.id));
    if (lastResort.length > 0) {
      await mapWithConcurrency(
        lastResort,
        BURST_HASH_CONCURRENCY,
        async (photo) => {
          if (shouldCancel?.()) return;
          const hash = await getHashWithCache(photo).catch(() => null);
          if (shouldCancel?.()) return;
          if (hash) remember(photo, hash);
          result.set(photo.id, hash);
          bump();
        },
        shouldCancel
      );
    }
    return result;
  } finally {
    // 即使中途取消也把已算出的指纹落盘：下次进来不必重算这部分
    if (added > 0) flushHashIndex();
  }
}
