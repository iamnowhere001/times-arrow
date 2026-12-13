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
 */

import type { Photo } from '@/types';
import { hammingDistance } from '@/lib/media/photoHash';
import { cameraKeyOf } from '@/lib/filter/filters';
import { isVideoPhoto } from '@/lib/media/mediaTypes';
import { photoTakenTime } from '@/lib/media/photoTime';

export interface BurstGroupingOptions {
  /** 相邻两张的最大拍摄间隔（毫秒） */
  maxGapMs?: number;
  /** 相邻两张 dHash 的最大汉明距离（64 bit 里不同位的个数） */
  maxHamming?: number;
}

export const BURST_MAX_GAP_MS = 2000;
export const BURST_MAX_HAMMING = 10;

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

const sameCamera = (a: Photo, b: Photo): boolean => {
  const left = cameraKeyOf(a);
  if (!left) return false;
  return left === cameraKeyOf(b);
};

/** 尺寸已知且不同：不是同一串连拍（避免不同镜头 / 裁切被连在一起） */
const sizeDiffers = (a: Photo, b: Photo): boolean => {
  const left = a.dimensions;
  const right = b.dimensions;
  if (!left || !right) return false;
  return left.width !== right.width || left.height !== right.height;
};

/**
 * 把一组照片按拍摄时间排序后切成连拍组。
 *
 * `getHash` 只对「时间 / 相机 / 尺寸已经像连拍」的相邻对调用，
 * 不会为了分组把整个图库都解码一遍 —— 这是它能在大库上跑起来的前提。
 */
export async function groupBursts(
  photos: readonly Photo[],
  getHash: BurstHashLookup,
  options: BurstGroupingOptions = {}
): Promise<BurstGroup[]> {
  const maxGapMs = options.maxGapMs ?? BURST_MAX_GAP_MS;
  const maxHamming = options.maxHamming ?? BURST_MAX_HAMMING;

  const candidates: Array<{ photo: Photo; time: number }> = [];
  for (const photo of photos) {
    if (isVideoPhoto(photo)) continue;
    const time = photoTakenTime(photo);
    if (!time) continue;
    candidates.push({ photo, time });
  }
  candidates.sort((a, b) => a.time - b.time || a.photo.id.localeCompare(b.photo.id));

  const hashCache = new Map<string, Promise<string | null>>();
  const hashOf = (photo: Photo): Promise<string | null> => {
    const cached = hashCache.get(photo.id);
    if (cached) return cached;
    const pending = getHash(photo);
    hashCache.set(photo.id, pending);
    return pending;
  };

  const groups: BurstGroup[] = [];
  let current: Array<{ photo: Photo; time: number }> = [];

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

  for (const item of candidates) {
    const previous = current[current.length - 1];
    if (!previous) {
      current = [item];
      continue;
    }

    const gap = item.time - previous.time;
    let isBurst = gap >= 0 && gap <= maxGapMs;
    if (
      isBurst &&
      (!sameCamera(previous.photo, item.photo) || sizeDiffers(previous.photo, item.photo))
    ) {
      isBurst = false;
    }
    if (isBurst) {
      const [leftHash, rightHash] = await Promise.all([hashOf(previous.photo), hashOf(item.photo)]);
      const distance =
        leftHash && rightHash ? hammingDistance(leftHash, rightHash) : Number.MAX_SAFE_INTEGER;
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

export interface BurstQualityLike {
  /** 综合分（越高越好，0–1） */
  score: number;
}

/**
 * 组内建议保留项：画质分最高；同分时取文件更大的一张（通常压缩更少），再同分取更早的一张。
 * 没有画质分时退回「文件更大 → 更早」，保证任何情况下都有一张建议保留。
 */
export function pickBurstBest(
  photos: readonly Photo[],
  scores?: ReadonlyMap<string, BurstQualityLike>
): Photo | null {
  if (photos.length === 0) return null;
  let best = photos[0];
  const scoreOf = (photo: Photo): number => scores?.get(photo.id)?.score ?? Number.NaN;

  for (const photo of photos.slice(1)) {
    const mine = scoreOf(photo);
    const bestScore = scoreOf(best);
    const mineKnown = Number.isFinite(mine);
    const bestKnown = Number.isFinite(bestScore);
    if (mineKnown !== bestKnown) {
      if (mineKnown) best = photo;
      continue;
    }
    if (mineKnown && bestKnown && mine !== bestScore) {
      if (mine > bestScore) best = photo;
      continue;
    }
    const mySize = photo.size || 0;
    const bestSize = best.size || 0;
    if (mySize !== bestSize) {
      if (mySize > bestSize) best = photo;
      continue;
    }
    const mineTime = photoTakenTime(photo) ?? 0;
    const bestTime = photoTakenTime(best) ?? 0;
    if (mineTime && (!bestTime || mineTime < bestTime)) best = photo;
  }
  return best;
}

/**
 * 并排对比要摆哪几张。
 *
 * 组内超过上限时不能简单截前几张：建议保留项可能排在很后面，而「拿它的邻居跟它比」
 * 才是这个视图唯一的用途。所以超限时保留推荐项与最早的那张（通常是参照基准），
 * 其余按拍摄顺序补足 —— 顺序保持时间升序，避免每次打开面板位置都在跳。
 */
export function selectComparePhotos(
  photos: readonly Photo[],
  bestId: string | null,
  max: number
): Photo[] {
  if (photos.length <= max) return [...photos];
  const limit = Math.max(1, max);
  const picked = new Set<string>();
  if (bestId) picked.add(bestId);
  for (const photo of photos) {
    if (picked.size >= limit) break;
    picked.add(photo.id);
  }
  return photos.filter((photo) => picked.has(photo.id));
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
