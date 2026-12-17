/**
 * 挑片模式的纯逻辑。
 *
 * 刻意不碰 React、磁盘与持久化：标记只是会话内的一次判断，
 * 真正落盘仍走 useFileOperations 的废纸篓链路。
 */

import type { Photo } from '@/types';
import { cameraKeyOf } from '@/lib/filter/filters';
import { BURST_MAX_GAP_MS, BURST_MAX_HAMMING } from '@/lib/culling/burst';
import { hammingDistance } from '@/lib/media/photoHash';
import { calendarDayKey, hasUsableTime, photoTakenTime } from '@/lib/media/photoTime';

/** 标记一张照片待删（返回新 Set，避免就地修改引发 React 漏渲染） */
export function markForDelete(marked: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(marked);
  next.add(id);
  return next;
}

/** 撤销一张照片的待删标记 */
export function unmarkForDelete(marked: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(marked);
  next.delete(id);
  return next;
}

/** 一次标记多张（区间标记用）；返回新 Set，不修改入参 */
export function markManyForDelete(marked: ReadonlySet<string>, ids: Iterable<string>): Set<string> {
  const next = new Set(marked);
  for (const id of ids) next.add(id);
  return next;
}

/** 挑片分组：同一天的非连拍段，或一段连拍（组内范围闭区间） */
export interface CullingGroupRange {
  start: number;
  /** 闭区间末端下标 */
  end: number;
}

const sameCullingDay = (a: Photo, b: Photo): boolean => {
  const timeA = photoTakenTime(a);
  const timeB = photoTakenTime(b);
  // 无时间的照片各自成组：不能让缺失时间把它们全挤进同一天（1970-01-01），
  // 否则区间标记会一次选中整批、按组跳转也失去意义。与 formsBurstLink 的口径一致。
  if (!hasUsableTime(timeA) || !hasUsableTime(timeB)) return false;
  return calendarDayKey(timeA) === calendarDayKey(timeB);
};

/**
 * 相邻两张是否连成同一串连拍。
 *
 * 条件与连拍挑选页（lib/culling/burst）保持同口径：拍摄间隔 ≤ 2 秒、
 * 同一台相机、感知哈希汉明距离 ≤ 10。哈希尚未算出时不猜，退回按日期分组。
 */
const formsBurstLink = (previous: Photo, current: Photo): boolean => {
  const timeA = photoTakenTime(previous);
  const timeB = photoTakenTime(current);
  if (!timeA || !timeB) return false;
  if (Math.abs(timeB - timeA) > BURST_MAX_GAP_MS) return false;
  const cameraA = cameraKeyOf(previous);
  const cameraB = cameraKeyOf(current);
  if (!cameraA || cameraA !== cameraB) return false;
  if (!previous.hash || !current.hash) return false;
  return hammingDistance(previous.hash, current.hash) <= BURST_MAX_HAMMING;
};

/**
 * 把挑片列表切成组：日期变化必断组；同一天里成串的连拍单独成组。
 * 既给 `Shift+X` 提供「区间末尾」，也给 `⌘→/⌘←` 提供跳转目标。
 */
export function buildCullingGroups(photos: readonly Photo[]): CullingGroupRange[] {
  const ranges: CullingGroupRange[] = [];
  if (photos.length === 0) return ranges;

  let dayStart = 0;
  while (dayStart < photos.length) {
    let dayEnd = dayStart;
    while (dayEnd + 1 < photos.length && sameCullingDay(photos[dayEnd], photos[dayEnd + 1])) {
      dayEnd += 1;
    }

    const links: boolean[] = [];
    for (let i = dayStart; i < dayEnd; i += 1) {
      links.push(formsBurstLink(photos[i], photos[i + 1]));
    }

    const bursts: CullingGroupRange[] = [];
    let cursor = 0;
    while (cursor < links.length) {
      if (!links[cursor]) {
        cursor += 1;
        continue;
      }
      let end = cursor;
      while (end < links.length && links[end]) end += 1;
      bursts.push({ start: dayStart + cursor, end: dayStart + end });
      cursor = end;
    }

    let chunkStart = dayStart;
    for (const burst of bursts) {
      if (burst.start > chunkStart) {
        ranges.push({ start: chunkStart, end: burst.start - 1 });
      }
      ranges.push(burst);
      chunkStart = burst.end + 1;
    }
    if (chunkStart <= dayEnd) ranges.push({ start: chunkStart, end: dayEnd });

    dayStart = dayEnd + 1;
  }
  return ranges;
}

/** 当前下标所在的挑片组；越界返回 null */
export function cullingGroupAt(photos: readonly Photo[], index: number): CullingGroupRange | null {
  if (index < 0 || index >= photos.length) return null;
  const groups = buildCullingGroups(photos);
  return groups.find((group) => index >= group.start && index <= group.end) ?? null;
}

/**
 * 按组跳转：`direction = 1` 去下一组的首张，`-1` 去上一组的首张。
 * 没有可跳的组时返回 -1，由调用方保持原位。
 */
export function jumpCullingGroup(
  photos: readonly Photo[],
  index: number,
  direction: 1 | -1
): number {
  if (index < 0 || index >= photos.length) return -1;
  const groups = buildCullingGroups(photos);
  const currentIndex = groups.findIndex((group) => index >= group.start && index <= group.end);
  if (currentIndex < 0) return -1;
  const target = groups[currentIndex + direction];
  return target ? target.start : -1;
}

export interface CullingPace {
  /** 平均每张耗时（毫秒）；尚未看过任何一张时为 null */
  perPhotoMs: number | null;
  /** 按当前均速估算的剩余时间（毫秒）；无法估算时为 null */
  remainingMs: number | null;
  /** 尚未看过的张数（不为负） */
  remaining: number;
}

/**
 * 挑片节奏：按本轮已用时与已看张数给出均速与剩余估计。
 * 只是参考值，不写盘；索引越界或时间为 0 时返回 null，不编造数字。
 */
export function cullingPace(input: {
  elapsedMs: number;
  seen: number;
  total: number;
}): CullingPace {
  const total = Math.max(0, input.total);
  const seen = Math.max(0, input.seen);
  const remaining = Math.max(0, total - seen);
  if (seen === 0 || total === 0 || input.elapsedMs <= 0 || !Number.isFinite(input.elapsedMs)) {
    return { perPhotoMs: null, remainingMs: null, remaining };
  }
  const perPhotoMs = input.elapsedMs / seen;
  return {
    perPhotoMs,
    remainingMs: perPhotoMs * remaining,
    remaining,
  };
}

/** 把毫秒格式化成「45 秒」「3 分 20 秒」；不足 1 秒按 1 秒显示 */
export function formatCullingDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0 秒';
  const totalSeconds = Math.max(1, Math.round(ms / 1000));
  if (totalSeconds < 60) return `${totalSeconds} 秒`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes < 60) return seconds === 0 ? `${minutes} 分` : `${minutes} 分 ${seconds} 秒`;
  const hours = Math.floor(minutes / 60);
  const restMinutes = minutes % 60;
  return restMinutes === 0 ? `${hours} 小时` : `${hours} 小时 ${restMinutes} 分`;
}

export interface CullingProgress {
  /** 已看到第几张（1-based；不在范围内时为 0） */
  seen: number;
  total: number;
  markedCount: number;
}

/** 底部进度带的数据；越界输入一律夹到合法范围 */
export function cullingProgress(
  total: number,
  currentIndex: number,
  markedCount: number
): CullingProgress {
  const safeTotal = Math.max(0, total);
  const seen = safeTotal === 0 || currentIndex < 0 ? 0 : Math.min(currentIndex + 1, safeTotal);
  return { seen, total: safeTotal, markedCount: Math.max(0, markedCount) };
}

export interface CullingSummaryInput {
  /** 本轮实际看过的照片 id */
  seenIds: ReadonlySet<string>;
  /** 当前列表里的照片：只用来统计「看过的里面现在有多少是收藏」 */
  photos: readonly { id: string; isFavorite: boolean }[];
  /** 本次提交刚删除的 id：这些照片可能还没从 photos 里移除 */
  deletedIds?: ReadonlySet<string>;
  /** 本次提交之前已经删除的数量 */
  deletedBefore?: number;
  /** 退出时仍标记待删的数量 */
  pendingMarks: number;
  /** 进入挑片时的总数 */
  total: number;
}

export interface CullingSummary {
  seen: number;
  total: number;
  favorites: number;
  deleted: number;
  pendingMarks: number;
}

/**
 * 一轮挑片的结束总结。
 *
 * 只回答四个数字：看过多少、其中收藏多少、这次删了多少、还剩多少标记未删。
 * 收藏按「看过的照片当前是否收藏」算，而不是统计本轮点了多少次 F——
 * 用户更关心结果，且反复收藏 / 取消不会把数字刷大。
 */
export function buildCullingSummary(input: CullingSummaryInput): CullingSummary {
  const seen = input.seenIds.size;
  const deletedNow = input.deletedIds?.size ?? 0;
  const favorites = input.photos.filter(
    (photo) =>
      input.seenIds.has(photo.id) && photo.isFavorite && !(input.deletedIds?.has(photo.id) ?? false)
  ).length;
  return {
    seen,
    total: Math.max(input.total, seen),
    favorites,
    deleted: Math.max(0, (input.deletedBefore ?? 0) + deletedNow),
    pendingMarks: Math.max(0, input.pendingMarks),
  };
}

/**
 * 删除后停在下一张：从当前项向下找第一张没被删掉的照片，找不到就绕回开头。
 * 全被删光时返回 null，由调用方退出挑片。
 */
export function pickNextAfterRemoval(
  ids: readonly string[],
  currentId: string | null,
  removed: ReadonlySet<string>
): string | null {
  if (ids.length === 0) return null;
  const start = currentId ? ids.indexOf(currentId) : -1;
  for (let offset = 1; offset <= ids.length; offset += 1) {
    const id = ids[(start + offset + ids.length) % ids.length];
    if (id && !removed.has(id)) return id;
  }
  return null;
}
