/**
 * 连拍分组（纯逻辑）。
 *
 * 目标：把「按住快门连拍的一串照片」识别出来，交给挑片流程先淘汰废片。
 * 只依赖已有数据：拍摄时间 + 相机标识 + 感知哈希（dHash 跨会话索引），不引入新模型。
 *
 * 判定口径（三条同时满足才算同一组）：
 * 1. 相邻两张的拍摄间隔 ≤ 2 秒；
 * 2. 同一台相机（`cameraKeyOf` 相同且非空）—— 没有 EXIF 的截图 / 扫描件不参与；
 * 3. 感知哈希汉明距离 ≤ 10（不同场景的连拍通常相差很远）。
 *
 * 采用「相邻成对」而不是组内两两：连拍可能持续十几秒，要求首尾也相似会把长连拍切断。
 * 代价是极端情况下组尾可能已经换了场景 —— 阈值刻意收紧到 2 秒 / 10 bit 来抵消。
 *
 * ## 两阶段（v0.8.0 性能优化）
 *
 * 旧实现每比较一对相邻照片就 `await` 一次哈希：长连拍的第 3 张必须等前两张解码完
 * 才会开始，N 张连拍串行等 N 次，浏览器解码线程大部分时间在空转。
 *
 * 现在拆成两步：
 * 1. `planBursts` 先做纯同步的候选筛选（时间 / 相机 / 尺寸），只把**真正需要比较**
 *    的相邻对涉及的照片列进 `hashTargets`；
 * 2. 调用方并发取回这批哈希（`groupBursts` 默认 6 路；视图层走更快的缩略图管线），
 *    再由 `buildBurstGroups` 纯同步成组。
 *
 * 语义与旧实现逐条一致：非候选照片（视频 / 音频 / 无时间）仍然跳过；
 * 相机为空的照片仍留在候选序列里充当「断点」，不会把两侧的连拍错误接起来。
 */

import type { Photo } from '@/types';
import { mapWithConcurrency } from '@/lib/concurrency';
import {
  hammingDistance,
  hammingDistancePacked,
  packHash,
  type PackedHash,
} from '@/lib/media/photoHash';
import { cameraKeyOf } from '@/lib/filter/filters';
import { isImagePhoto } from '@/lib/media/mediaTypes';
import { photoTakenTime } from '@/lib/media/photoTime';

export interface BurstGroupingOptions {
  /** 相邻两张的最大拍摄间隔（毫秒） */
  maxGapMs?: number;
  /** 相邻两张 dHash 的最大汉明距离（64 bit 里不同位的个数） */
  maxHamming?: number;
  /** 并发取哈希的路径数（只影响 `groupBursts` 的预取阶段） */
  hashConcurrency?: number;
}

export const BURST_MAX_GAP_MS = 2000;
export const BURST_MAX_HAMMING = 10;
/** 并发取哈希的默认路数：与重复检测的解码并发同一量级，避免大批原图同时驻留内存 */
const BURST_HASH_CONCURRENCY = 6;

export interface BurstGroup {
  /** 组内第一张（最早）的 id：删除后不会因下标前移而「替位继承」 */
  id: string;
  /** 组内照片，按拍摄时间升序 */
  photos: Photo[];
  /** 组内最早 / 最晚的拍摄时间 */
  startTime: number;
  endTime: number;
}

export type BurstHashLookup = (photo: Photo) => Promise<string | null>;

/** 进入排序的候选照片：把比较要用的字段一次解析出来，避免每对相邻照片重复算 */
export interface BurstCandidate {
  photo: Photo;
  time: number;
  camera: string | null;
  dimensions: Photo['dimensions'] | null;
}

export interface BurstPlan {
  /** 按拍摄时间升序的候选序列（含无相机照片，用来保持「断点」语义） */
  candidates: BurstCandidate[];
  /** `links[i]` = 候选 i 与 i+1 在时间 / 相机 / 尺寸上像同一串连拍，需要比较哈希 */
  links: boolean[];
  /** 需要取哈希的照片（只包含至少参与一条候选相邻对的照片） */
  hashTargets: Photo[];
}

const compareCandidates = (a: BurstCandidate, b: BurstCandidate): number => {
  if (a.time !== b.time) return a.time - b.time;
  // 纯码点比较：比 localeCompare 快一个量级，且跨环境结果完全确定
  if (a.photo.id === b.photo.id) return 0;
  return a.photo.id < b.photo.id ? -1 : 1;
};

const sameDimensions = (a: Photo['dimensions'] | null, b: Photo['dimensions'] | null): boolean => {
  if (!a || !b) return true;
  return a.width === b.width && a.height === b.height;
};

/**
 * 第一阶段：同步筛出候选并按拍摄时间排序，标出需要比较哈希的相邻对。
 *
 * 这一步不做任何 I/O，也不调用 `getHash`。没有任何候选相邻对时
 * `hashTargets` 为空，调用方可以直接跳过取哈希 —— 空库 / 无 EXIF 库零解码。
 */
export function planBursts(
  photos: readonly Photo[],
  options: BurstGroupingOptions = {}
): BurstPlan {
  const maxGapMs = options.maxGapMs ?? BURST_MAX_GAP_MS;

  const candidates: BurstCandidate[] = [];
  for (const photo of photos) {
    // 只处理图片：音频 / 视频不参与连拍（不能写 !isVideoPhoto，那会把音频算进来）
    if (!isImagePhoto(photo)) continue;
    const time = photoTakenTime(photo);
    if (!time || Number.isNaN(time)) continue;
    candidates.push({
      photo,
      time,
      camera: cameraKeyOf(photo),
      dimensions: photo.dimensions ?? null,
    });
  }
  candidates.sort(compareCandidates);

  const linkCount = Math.max(0, candidates.length - 1);
  const links = new Array<boolean>(linkCount);
  const needed = new Uint8Array(candidates.length);
  for (let index = 0; index < linkCount; index += 1) {
    const previous = candidates[index];
    const current = candidates[index + 1];
    const gap = current.time - previous.time;
    const linked =
      gap >= 0 &&
      gap <= maxGapMs &&
      previous.camera !== null &&
      previous.camera === current.camera &&
      sameDimensions(previous.dimensions, current.dimensions);
    links[index] = linked;
    if (linked) {
      needed[index] = 1;
      needed[index + 1] = 1;
    }
  }

  const hashTargets: Photo[] = [];
  for (let index = 0; index < candidates.length; index += 1) {
    if (needed[index] === 1) hashTargets.push(candidates[index].photo);
  }

  return { candidates, links, hashTargets };
}

interface ResolvedHash {
  raw: string;
  packed: PackedHash | null;
}

/**
 * 第二阶段：在哈希已就绪的前提下纯同步成组。
 *
 * 先打包哈希再做比较：单次距离从「16 次字符解析」降到「4 次查表」。
 */
export function buildBurstGroups(
  plan: BurstPlan,
  hashes: ReadonlyMap<string, string | null>,
  options: BurstGroupingOptions = {}
): BurstGroup[] {
  const maxHamming = options.maxHamming ?? BURST_MAX_HAMMING;

  const resolved = new Map<string, ResolvedHash>();
  for (const [id, raw] of hashes) {
    if (!raw) continue;
    resolved.set(id, { raw, packed: packHash(raw) });
  }
  const distanceOf = (left: ResolvedHash | undefined, right: ResolvedHash | undefined): number => {
    if (!left || !right) return Number.MAX_SAFE_INTEGER;
    if (left.packed && right.packed) return hammingDistancePacked(left.packed, right.packed);
    return hammingDistance(left.raw, right.raw);
  };

  const groups: BurstGroup[] = [];
  let current: BurstCandidate[] = [];

  const closeCurrent = () => {
    if (current.length >= 2) {
      groups.push({
        id: current[0].photo.id,
        photos: current.map((item) => item.photo),
        startTime: current[0].time,
        endTime: current[current.length - 1].time,
      });
    }
    current = [];
  };

  for (let index = 0; index < plan.candidates.length; index += 1) {
    const item = plan.candidates[index];
    if (current.length === 0) {
      current = [item];
      continue;
    }

    let isBurst = plan.links[index - 1] === true;
    if (isBurst) {
      const previous = plan.candidates[index - 1];
      const distance = distanceOf(resolved.get(previous.photo.id), resolved.get(item.photo.id));
      isBurst = distance <= maxHamming;
    }

    if (isBurst) {
      current.push(item);
    } else {
      closeCurrent();
      current = [item];
    }
  }
  closeCurrent();

  return groups;
}

/**
 * 把一组照片按拍摄时间排序后切成连拍组。
 *
 * `getHash` 只对「时间 / 相机 / 尺寸已经像连拍」的相邻对涉及的照片调用，
 * 不会为了分组把整个图库都解码一遍；且这些照片会并发预取（默认 6 路），
 * 不再一张等一张。视图层会绕过这个函数，直接走带缩略图缓存的批量哈希管线。
 */
export async function groupBursts(
  photos: readonly Photo[],
  getHash: BurstHashLookup,
  options: BurstGroupingOptions = {}
): Promise<BurstGroup[]> {
  const plan = planBursts(photos, options);
  if (plan.hashTargets.length === 0) return [];

  const hashCache = new Map<string, Promise<string | null>>();
  const hashOf = (photo: Photo): Promise<string | null> => {
    const cached = hashCache.get(photo.id);
    if (cached) return cached;
    const pending = Promise.resolve()
      .then(() => getHash(photo))
      .catch(() => null);
    hashCache.set(photo.id, pending);
    return pending;
  };

  const hashes = new Map<string, string | null>();
  const concurrency = Math.max(1, Math.floor(options.hashConcurrency ?? BURST_HASH_CONCURRENCY));
  await mapWithConcurrency(plan.hashTargets, concurrency, async (photo) => {
    hashes.set(photo.id, await hashOf(photo));
  });

  return buildBurstGroups(plan, hashes, options);
}

export interface BurstQualityLike {
  /** 综合分（越高越好，0–1） */
  score: number;
}

/**
 * 组内建议保留项：画质分最高；同分时取文件更大的一张（通常压缩更少），再同分取更早的一张。
 * 没有画质分时退回「文件更大 → 更早」，保证任何情况下都有一张建议保留。
 *
 * 评分阶段每批分数到达都会重算全部组的推荐项，因此这里不切片、不重复查表：
 * 把当前最佳项的分数 / 体积 / 时间缓存在局部变量里，单次线性扫描完成。
 */
export function pickBurstBest(
  photos: readonly Photo[],
  scores?: ReadonlyMap<string, BurstQualityLike>
): Photo | null {
  if (photos.length === 0) return null;
  let best = photos[0];
  let bestRaw = scores?.get(best.id)?.score ?? Number.NaN;
  let bestKnown = Number.isFinite(bestRaw);
  let bestSize = best.size || 0;
  let bestTime = photoTakenTime(best) ?? 0;

  const take = (photo: Photo, raw: number, known: boolean) => {
    best = photo;
    bestRaw = raw;
    bestKnown = known;
    bestSize = photo.size || 0;
    bestTime = photoTakenTime(photo) ?? 0;
  };

  for (let index = 1; index < photos.length; index += 1) {
    const photo = photos[index];
    const raw = scores?.get(photo.id)?.score ?? Number.NaN;
    const known = Number.isFinite(raw);

    if (known !== bestKnown) {
      if (known) take(photo, raw, known);
      continue;
    }
    if (known && raw !== bestRaw) {
      if (raw > bestRaw) take(photo, raw, known);
      continue;
    }
    const size = photo.size || 0;
    if (size !== bestSize) {
      if (size > bestSize) take(photo, raw, known);
      continue;
    }
    const time = photoTakenTime(photo) ?? 0;
    if (time && (!bestTime || time < bestTime)) take(photo, raw, known);
  }
  return best;
}

/**
 * 组内首选：用户显式指定优先，否则按画质分 / 体积 / 时间推荐。
 * 指定的照片已不在组内（例如刚被删除）时自动退回推荐项，不留空答案。
 */
export function resolveBurstBest(
  photos: readonly Photo[],
  scores: ReadonlyMap<string, BurstQualityLike> | undefined,
  preferredId: string | null | undefined
): Photo | null {
  if (preferredId) {
    const picked = photos.find((photo) => photo.id === preferredId);
    if (picked) return picked;
  }
  return pickBurstBest(photos, scores);
}

/**
 * 并排对比分页：组内照片按拍摄顺序切成每页 `max` 张。
 *
 * 旧实现为了把建议保留项塞进前 4 张，会直接丢掉组里其余照片 —— 长连拍里
 * 压根没法比对中间那几张。分页保证每一张都能被摆上来，顺序也保持时间升序。
 */
export function buildComparePages(photos: readonly Photo[], max: number): Photo[][] {
  const size = Math.max(1, Math.floor(max));
  const pages: Photo[][] = [];
  for (let start = 0; start < photos.length; start += size) {
    pages.push(photos.slice(start, start + size));
  }
  return pages;
}

/** 首次打开对比时落在「建议保留项所在的那一页」，不让人先翻页找它 */
export function comparePageOfBest(
  photos: readonly Photo[],
  bestId: string | null,
  max: number
): number {
  if (!bestId) return 0;
  const index = photos.findIndex((photo) => photo.id === bestId);
  if (index < 0) return 0;
  const size = Math.max(1, Math.floor(max));
  return Math.floor(index / size);
}

export type BurstSortMode = 'newest' | 'oldest' | 'largest';

/** 连拍组排序（返回新数组，不改输入）：默认最新在前，也可按张数找最长连拍 */
export function sortBurstGroups(groups: readonly BurstGroup[], mode: BurstSortMode): BurstGroup[] {
  const byId = (a: BurstGroup, b: BurstGroup): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const sorted = [...groups];
  if (mode === 'largest') {
    sorted.sort(
      (a, b) => b.photos.length - a.photos.length || b.startTime - a.startTime || byId(a, b)
    );
  } else if (mode === 'newest') {
    sorted.sort((a, b) => b.startTime - a.startTime || byId(a, b));
  } else {
    sorted.sort((a, b) => a.startTime - b.startTime || byId(a, b));
  }
  return sorted;
}

/** 按组内张数筛选：`minPhotos <= 2` 视为不筛选（连拍组本身至少 2 张） */
export function filterBurstGroups(groups: readonly BurstGroup[], minPhotos: number): BurstGroup[] {
  const min = Math.max(2, Math.floor(minPhotos) || 0);
  if (min <= 2) return [...groups];
  return groups.filter((group) => group.photos.length >= min);
}

const pad2 = (value: number) => String(value).padStart(2, '0');

/** 组内时间：`2024-06-12 14:30:05` —— 连拍要精确到秒才看得出间隔 */
export function formatBurstTime(timestamp: number): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '—';
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(
    date.getHours()
  )}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

/** 相对组首的偏移：`+1.4s`；负值按 0 处理（组内排序本应升序） */
export const formatBurstOffset = (ms: number): string => `+${Math.max(0, ms / 1000).toFixed(1)}s`;
