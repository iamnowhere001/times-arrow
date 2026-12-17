import { createLruCache } from '@/lib/cache/cacheManager';
import { createThumbQueue, type ThumbPriority } from '@/lib/cache/thumbQueue';
import { isThumbPerfEnabled, recordThumbDuration } from '@/lib/cache/thumbPerf';
import { isHeicPath } from '@/lib/heic/heicContainer';
import { resolveHeicThumbnail } from '@/lib/heic/heicThumbnail';

/**
 * 磁盘缩略图的「按需解析」层（与 React 无关，供图片与感知哈希共用）。
 *
 * 设计要点：
 * - 导入时不再逐张预生成缩略图（几万张会耗掉数分钟并占满磁盘缓存），
 *   改为卡片真正进入视口时才请求；生成结果由主进程落盘缓存，二次访问零成本。
 * - 渲染进程侧是**双优先级队列**（视口内 high / 预取 low）+ 同 key 去重 + 可取消；
 * 低优先级只能占用保留位之外的槽，预取永远不会把前台挤出队列（v0.7.2）。
 * - **任何一条请求都必须有一个会落定的 promise**：同 key 已在执行时直接跟着那次执行，
 *   不再另造一个只有自己在等的 promise —— 那是「卡片一直转圈、队列却已空闲」的根因。
 * - 缓存区分两类值：pm:// 地址（只是一串短字符串，可以多留）与 data: URL
 *   （视频首帧兜底时是完整 JPEG base64，必须严格限量，否则几百个视频就能吃掉几百 MB）。
 */

/** 默认缩略图档位：卡片按需提升清晰度、哈希 / 去重基线都用这一档 */
export const BASE_THUMB_SIZE = 320;
/**
 * 落盘档位：6 档，覆盖「胶片条 / 小图 / 常规 / 大图 / Retina 大图 / 4K 宽图与全景」。
 *
 * 旧实现按 160px 步进（320…1280 共 7 档），缩放滑块每进一档就多一份落盘副本 ——
 * 卡片宽度随宽高比变化，实际会用到其中大多数档位，缓存体积因此被放大。
 * 现在保留 6 档：160 只给 QuickLook 胶片条这种 72px 级小格；
 * 普通卡片在 Retina（2x）与 4K 缩放下最多用到 1024；
 * 只有 16:9 宽图 / 全景这类最长边超过 1024 物理像素的卡片才会请求 1600 / 2560，
 * 不会让整库都多出大副本。改这里必须同步 `media/thumbnail-service.cjs` 的 THUMB_SIZE_STEPS。
 */
const THUMB_SIZE_STEPS = [160, 320, 640, 1024, 1600, 2560] as const;
const MAX_THUMB_SIZE = THUMB_SIZE_STEPS[THUMB_SIZE_STEPS.length - 1];

/** 渲染进程侧并发上限：略高于主进程 thumbLimiter，保证主进程始终处于饱和 */
const MAX_CONCURRENT_REQUESTS = 12;
/** 低优先级（预取）最多占 8 个槽，始终留 4 个给视口内请求 */
const LOW_PRIORITY_RESERVE = 4;

/**
 * 缓存上限。早先的做法是「超过上限直接 clear()」，
 * 大库下会造成整屏缩略图重新请求，这里改为逐项 LRU 淘汰。
 */
const MAX_RESOLVED_CACHE = 6000;
/** data: URL 体积远大于 pm:// 地址，单独设一个很小的上限 */
const MAX_DATA_URL_CACHE = 96;

/**
 * 「这个文件确定没有缩略图」的会话内记号。
 *
 * 音频是最常见的一类：标签里没有内嵌封面时，主进程每次都只能回 null。
 * 没有这个记号，卡片每被虚拟化回收一次就要再走一遍 IPC 与一次文件头解析 ——
 * 一个几百首的曲库来回滚动就是几百次白读。
 *
 * 只由调用方显式标记（当前只有音频），图片的解码失败仍走 `invalidateThumbUrl` 那条重试链路。
 */
const noThumbPaths = new Set<string>();
const MAX_NO_THUMB = 4000;

export function markNoThumbnail(filePath: string): void {
  if (noThumbPaths.size >= MAX_NO_THUMB) noThumbPaths.clear();
  noThumbPaths.add(filePath);
}

export const hasNoThumbnail = (filePath: string): boolean => noThumbPaths.has(filePath);

const resolvedCache = createLruCache<string, string>('thumbUrl', MAX_RESOLVED_CACHE, 'volatile');
const dataUrlCache = createLruCache<string, string>('thumbDataUrl', MAX_DATA_URL_CACHE, 'volatile');

/**
 * 文件路径 → 最近一次解析过的缩略图地址（任意尺寸）。
 *
 * 精确缓存按「路径 + 尺寸」存，缩放、换窗口宽度或虚拟化重挂载后目标尺寸一变就落空；
 * 而磁盘上的小图明明还在，卡片却要重新走一遍请求与解码，表现为「白一下再亮一下」。
 * 这里按路径记一个最近可用的地址：先立刻出图，再在后台升级到目标尺寸。
 *
 * 只索引 `pm://` 地址：data: URL（视频首帧兜底）体积是完整 JPEG base64，
 * 已在 dataUrlCache 里严格限量，不能再被这份索引长期持有。
 */
const pathUrlCache = createLruCache<string, string>('thumbPath', 4000, 'volatile');

/**
 * 解析中的任务：同 key 去重，避免快速滚动时重复请求同一张图。
 * 同时存句柄，卡片卸载时可以把「还没开始」的那条直接摘掉。
 */
interface InflightEntry {
  promise: Promise<string | null>;
  cancel: () => void;
}
const inflight = new Map<string, InflightEntry>();

/** 视口内高优先、预取低优先；两者共享并发上限，但低优先有保留位 */
const queue = createThumbQueue(MAX_CONCURRENT_REQUESTS, LOW_PRIORITY_RESERVE);

/**
 * 缓存世代：清空缓存后自增。
 * 用于丢弃「清空前已发出、清空后才返回」的结果 —— 否则刚清掉的缓存会立刻被旧任务写回。
 */
let generation = 0;

/**
 * 把目标像素对齐到固定档位，让不同缩放级别 / 窗口宽度复用同一份磁盘缓存。
 *
 * 取**向上取整**的档位（不小于目标像素的最小一档）：缩略图按最长边缩放，
 * 若取更小的一档，浏览器只能把它放大到卡片上 —— 手机截屏 / 竖拍这类竖图
 * 在 200% 密度下会被放大到 2 倍以上，文字整片发糊。
 * 代价是档位之间最多约 2× 的过采样（如 400px 显示取 640 档），但 640px 仍远小于
 * 原图，且同一档位由整库共享；超过最大档位时统一落到最大档（不放大原图）。
 */
export function quantizeThumbSize(px: number): number {
  const clamped = Math.max(THUMB_SIZE_STEPS[0], Math.min(MAX_THUMB_SIZE, Math.round(px || 0)));
  for (const step of THUMB_SIZE_STEPS) {
    if (step >= clamped) return step;
  }
  return MAX_THUMB_SIZE;
}

/**
 * 由卡片的渲染盒（CSS px）换算缩略图请求尺寸（物理 px）。
 *
 * 主进程生成缩略图时把 `maxSize` 套在**最长边**上（见 thumbnail-service.cjs
 * 的 `buildThumbBuffer`）。只拿卡片宽度去请求，横图碰巧正确，竖图却会被按
 * 窄边生成：一张 9:19.5 的手机截屏在 400px 行高下只请求到 320 档（实际是
 * 148×320），再拉高到 800px 显示 —— 这正是「截图一片糊」的根因。
 * 因此必须用卡片渲染盒的最长边 × 设备像素比。
 */
export function thumbRequestSize(width: number, height: number, dpr = 1): number {
  const ratio = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  const longest = Math.max(width || 0, height || 0);
  return longest > 0 ? longest * ratio : 0;
}

const isDataUrl = (url: string): boolean => url.startsWith('data:');

/** 写入缓存：data: URL 走小容量分区，pm:// 地址走常规分区 */
export function cacheThumbUrl(key: string, url: string, sourcePath?: string): void {
  if (isDataUrl(url)) {
    dataUrlCache.set(key, url);
    return;
  }
  resolvedCache.set(key, url);
  if (sourcePath) pathUrlCache.set(sourcePath, url);
}

/** 读取缓存（刷新 LRU 顺序） */
export function peekThumbUrl(key: string): string | undefined {
  return resolvedCache.get(key) ?? dataUrlCache.get(key);
}

/**
 * 读取「这个文件已解析过的任意尺寸缩略图地址」。
 *
 * O(1)，可以在每张卡片渲染时同步调用；用来在精确尺寸就绪前先铺一张图，
 * 而不是先画空白。返回的地址可能是比当前卡片尺寸更小的版本，仅作占位。
 */
export function peekAnyThumbUrl(filePath: string): string | undefined {
  if (!filePath) return undefined;
  return pathUrlCache.get(filePath);
}

/** 读取缓存但不改变 LRU 顺序：用于「顺手复用」的场景（如感知哈希取源图） */
export function touchThumbUrl(key: string): string | undefined {
  return resolvedCache.peek(key) ?? dataUrlCache.peek(key);
}

/**
 * 某条缩略图地址加载失败时作废它。
 *
 * 磁盘缓存会被主进程按访问时间裁剪，内存里的地址可能指向已被删掉的文件；
 * 不作废的话，卡片每次重挂载都会先命中这条坏地址、再走一次错误态。
 * 只清「确实坏掉的那条」，同一路径的其它尺寸（仍然有效）不受影响。
 */
export function invalidateThumbUrl(filePath: string, size: number, failedUrl?: string): void {
  if (!filePath) return;
  const key = `${filePath}|${quantizeThumbSize(size)}`;
  // 调用方通常拿得到真正失败的那个地址（可能是更小的垫底尺寸）；拿不到时按目标档位推断
  const bad = failedUrl ?? resolvedCache.peek(key);
  if (!bad) return;
  if (resolvedCache.peek(key) === bad) resolvedCache.delete(key);
  if (pathUrlCache.peek(filePath) === bad) pathUrlCache.delete(filePath);
}

export interface ThumbRequestOptions {
  /** 视口内 = high（默认），近视口预取 = low */
  priority?: ThumbPriority;
}

export interface ThumbRequestHandle {
  promise: Promise<string | null>;
  /** 取消：还没开始就直接摘掉；已开始则由调用方丢弃结果 */
  cancel: () => void;
}

/**
 * 解析某张图的磁盘缩略图地址（按需生成 + 落盘缓存）。
 * 失败返回 null，且不缓存失败结果，下次进入视口可重试。
 *
 * 命中内存缓存时同步返回已落定的 promise，不占队列名额。
 */
export function requestThumbnail(
  filePath: string,
  size: number,
  options: ThumbRequestOptions = {}
): ThumbRequestHandle {
  const target = quantizeThumbSize(size);
  const key = `${filePath}|${target}`;

  const cached = peekThumbUrl(key);
  if (cached) return { promise: Promise.resolve(cached), cancel: () => {} };

  const existing = inflight.get(key);
  if (existing) {
    // 预取过的图进入视口：把队列里的任务提升为 high，句柄与 promise 共用
    if (options.priority === 'high') queue.enqueue(key, 'high', async () => {});
    return { promise: existing.promise, cancel: existing.cancel };
  }

  const born = generation;
  let settle: (value: string | null) => void = () => {};
  const promise = new Promise<string | null>((resolve) => {
    settle = resolve;
  });

  const handle = queue.enqueue(key, options.priority ?? 'high', async () => {
    const startedAt = isThumbPerfEnabled() ? performance.now() : 0;
    try {
      // HEIC 走渲染层 WebCodecs 硬解（命中磁盘缓存则零解码），
      // 其余格式仍由主进程 nativeImage 生成；两条路都返回同一套 pm:// 地址。
      let url: string | null;
      if (isHeicPath(filePath)) {
        url = await resolveHeicThumbnail(filePath, target);
      } else {
        const res = await window.electronAPI.getThumbnail(filePath, target);
        url = res.ok ? res.data.url : null;
      }
      if (startedAt) recordThumbDuration(performance.now() - startedAt);
      // 缓存已被清空：丢弃这次结果，否则刚释放的内存立刻被写回
      if (url && born === generation) cacheThumbUrl(key, url, filePath);
      settle(url);
    } catch {
      settle(null);
    } finally {
      inflight.delete(key);
    }
  });

  /**
   * 队列里同 key 正在执行（上一个任务的 inflight 已摘掉、running 还没清理的那一瞬间）。
   * 此时不能再造一个只有自己会等的 promise —— 直接跟着那次执行，结束后读缓存。
   */
  if (!handle.scheduled) {
    return {
      promise: handle.promise.then(() => peekThumbUrl(key) ?? null),
      cancel: () => {},
    };
  }

  const entry: InflightEntry = {
    promise,
    cancel: () => {
      /** 只有「还没开始」的请求能真的取消 */
      if (!handle.cancel()) {
        /**
         * 已经在跑：不要摘掉 inflight —— 让后续请求搭同一趟车，
         * 否则切换文件夹时同一张图会被重复解码一遍（这正是「切一下要等很久」的一部分）。
         * 任务结束时会自己 settle 并清理 inflight。
         */
        return;
      }
      // 尚未开始：放行等待方（调用方据此回退），并释放 key
      settle(null);
      inflight.delete(key);
    },
  };
  inflight.set(key, entry);
  return entry;
}

/** 兼容旧调用：只要 promise，不要取消句柄 */
export async function resolveThumbnail(filePath: string, size: number): Promise<string | null> {
  return requestThumbnail(filePath, size).promise;
}

/**
 * 近视口预取：只吃低优先级队列的剩余产能。
 *
 * 不返回句柄 —— 预取的价值是「停下来时已经好了」，为了取消它去追踪每一项，
 * 收益不抵复杂度。真正的保护有三道：低优先级出队顺序、低优先保留位、队列深度上限。
 *
 * 每一项各自带尺寸：卡片宽度 = 行高 × 该图宽高比，横图与竖图差得很多。
 * 早先按「行高 × 像素比」预取，横图会取到明显偏小的档位，结果预取生成的图
 * 永远等不到卡片来用，卡片还要再生成一遍 —— 白烧一遍解码与磁盘写入。
 */
const PREFETCH_QUEUE_LIMIT = 32;

export interface ThumbPrefetchRequest {
  path: string;
  /** 期望的渲染尺寸（CSS px × devicePixelRatio），内部会对齐到缓存档位 */
  size: number;
}

export function prefetchThumbnails(requests: ThumbPrefetchRequest[]): void {
  if (requests.length === 0) return;
  const stats = queue.stats();
  if (stats.low >= PREFETCH_QUEUE_LIMIT) return;
  let accepted = 0;
  for (const request of requests) {
    const { path: filePath, size } = request;
    if (!filePath) continue;
    if (accepted >= PREFETCH_QUEUE_LIMIT - stats.low) break;
    const target = quantizeThumbSize(size);
    const key = `${filePath}|${target}`;
    if (touchThumbUrl(key) || inflight.has(key)) continue;
    requestThumbnail(filePath, target, { priority: 'low' });
    accepted += 1;
  }
}

/** 队列读数：只在性能排查时用（见 `window.__pmPerf.queue()`） */
export const thumbnailQueueStats = () => queue.stats();

/** 诊断用：inflight 数量 */
export const thumbnailInflightCount = () => inflight.size;

/**
 * 只查主进程磁盘缓存 / 生成缩略图，但**不**写入渲染进程的地址缓存。
 * 供视频首帧等需要自定义 key 的调用方复用，避免它们直接接触 `window.electronAPI`。
 */
export async function fetchDiskThumbnail(filePath: string, size: number): Promise<string | null> {
  const api = window.electronAPI;
  if (!api?.getThumbnail) return null;
  const res = await api.getThumbnail(filePath, quantizeThumbSize(size));
  return res.ok ? res.data.url : null;
}

/** 把渲染进程抓到的帧写回主进程磁盘缓存，返回落盘后的地址（失败返回 null） */
export async function storeThumbnail(
  filePath: string,
  size: number,
  base64: string
): Promise<string | null> {
  const api = window.electronAPI;
  if (!api?.cacheThumbnail) return null;
  const res = await api.cacheThumbnail(filePath, quantizeThumbSize(size), base64);
  return res.ok ? res.data.url : null;
}

/** 仅查询本地缓存中的缩略图地址，不发请求（感知哈希优先用小图做源） */
export function cachedThumbUrl(filePath: string, size: number): string | undefined {
  return touchThumbUrl(`${filePath}|${quantizeThumbSize(size)}`);
}

/**
 * 批量探测「磁盘上已经有哪张缩略图」，**不触发生成**。
 *
 * 重复检测的核心成本是「把每张原图读进来解码」，万级库动辄几十 GB 读盘。
 * 320px 级别的缩略图只有几十 KB，用它做 dHash 与用原图几乎没有精度差别
 * （dHash 最终仍要缩到 9x8），却能把读盘量降两个数量级。
 *
 * 只查不生成：生成缩略图要先完整解码再编码，比直接把原图缩到 9x8 还贵，
 * 所以「没有缓存就老实读原图」，不为了省事制造更多工作。
 *
 * 返回与入参等长的数组；未命中 / 未授权 / 调用失败一律为 `null`。
 */
export async function peekDiskThumbnails(filePaths: string[]): Promise<Array<string | null>> {
  const empty = filePaths.map(() => null);
  const api = window.electronAPI;
  if (!api?.peekThumbnails || filePaths.length === 0) return empty;
  try {
    const res = await api.peekThumbnails(filePaths);
    if (!res.ok || !Array.isArray(res.data) || res.data.length !== filePaths.length) return empty;
    return res.data;
  } catch {
    return empty;
  }
}

/** 清空缓存（清空照片列表时调用） */
export function clearThumbnailCache(): void {
  generation += 1;
  resolvedCache.clear();
  dataUrlCache.clear();
  pathUrlCache.clear();
  inflight.forEach((entry) => entry.cancel());
  inflight.clear();
  queue.clear();
}
