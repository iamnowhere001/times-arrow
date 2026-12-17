/**
 * 地图时间滑块的纯逻辑：按拍摄时间算出可用范围，并按当前滑块收窄照片。
 *
 * 没有可用时间的照片不参与范围计算，也不被时间筛选藏掉 ——
 * 它们本来就没法判断落在哪一年，静默消失会让人以为地图漏了照片。
 */

import type { Photo } from '@/types';
import { hasUsableTime, photoTakenTime } from '@/lib/media/photoTime';

export interface MapTimeRange {
  start: number;
  end: number;
}

export interface MapTimeBounds {
  min: number;
  max: number;
  /** 带可用时间的照片数 */
  total: number;
}

export function buildMapTimeBounds(photos: readonly Photo[]): MapTimeBounds | null {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  let total = 0;
  for (const photo of photos) {
    const time = photoTakenTime(photo);
    if (!hasUsableTime(time)) continue;
    total += 1;
    if (time < min) min = time;
    if (time > max) max = time;
  }
  if (total === 0) return null;
  return { min, max, total };
}

/** 按时间范围收窄；range 为 null 或覆盖全范围时原样返回 */
export function filterPhotosByMapTime(
  photos: readonly Photo[],
  range: MapTimeRange | null
): Photo[] {
  if (!range) return [...photos];
  const start = Math.min(range.start, range.end);
  const end = Math.max(range.start, range.end);
  return photos.filter((photo) => {
    const time = photoTakenTime(photo);
    if (!hasUsableTime(time)) return true;
    return time >= start && time <= end;
  });
}

/** 滑块读数：只到月份，避免每天的时间戳把标题挤满 */
export function formatMapTimeLabel(timestamp: number): string {
  if (!Number.isFinite(timestamp)) return '';
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

/** 双滑块的值归一：始终保证 start ≤ end */
export function clampMapTimeRange(bounds: MapTimeBounds, start: number, end: number): MapTimeRange {
  const clampedStart = Math.min(Math.max(bounds.min, start), bounds.max);
  const clampedEnd = Math.min(Math.max(bounds.min, end), bounds.max);
  return clampedStart <= clampedEnd
    ? { start: clampedStart, end: clampedEnd }
    : { start: clampedEnd, end: clampedStart };
}

/** 是否仍在默认的全范围（用于决定要不要显示「已按时间收窄」） */
export function isFullMapTimeRange(bounds: MapTimeBounds, range: MapTimeRange | null): boolean {
  if (!range) return true;
  return range.start <= bounds.min && range.end >= bounds.max;
}
