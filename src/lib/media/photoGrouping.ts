/**
 * 照片排序与日期分组（从 App 抽出的纯逻辑）。
 *
 * 之前这部分逻辑内联在 App 的 useMemo 中，既负责排序又负责按「今天 / 昨天 / 具体日期」
 * 分组。抽成模块后行为完全不变，但可以被独立阅读、复用与测试。
 */

import { Photo, SortConfig } from '@/types';
import { createLruCache } from '@/lib/cache/cacheManager';
// 时间语义统一从 photoTime 取：本文件原先内联了 5 处 `dateTaken || lastModified || 0`
import { photoTakenTime, calendarDayKey, hasUsableTime } from '@/lib/media/photoTime';

/**
 * 日期分组 key 缓存。
 * toLocaleDateString 每次都会构造 Intl 格式化器，几千张照片时是明显的 CPU 热点，
 * 而同一天的照片分组 key 完全相同，因此按「天」缓存。
 */
const dateKeyCache = createLruCache<number, string>('dateGroupKey', 5000, 'volatile');
let dateKeyCacheDay = '';

export function getDateGroupKey(timestamp: number, todayKey: string, yesterdayKey: string): string {
  if (!hasUsableTime(timestamp)) return 'Unknown Date';

  // 跨天时缓存失效
  if (todayKey !== dateKeyCacheDay) {
    dateKeyCache.clear();
    dateKeyCacheDay = todayKey;
  }

  // 用「本地日历日」做 key（见 photoTime.calendarDayKey 的说明：
  // 不能用 floor(ts / 86400000)，那是 UTC 日界，东八区会把两天并成一天）
  const dayKey = calendarDayKey(timestamp);
  const cached = dateKeyCache.get(dayKey);
  if (cached !== undefined) return cached;

  // 缓存未命中才构造 Date（toDateString / toLocaleDateString 是这里的 CPU 热点）
  const date = new Date(timestamp);
  const dateKey = date.toDateString();
  let key: string;
  if (dateKey === todayKey) {
    key = 'Today';
  } else if (dateKey === yesterdayKey) {
    key = 'Yesterday';
  } else {
    key = date.toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      weekday: 'long',
    });
  }

  dateKeyCache.set(dayKey, key);
  return key;
}

/** 一个日期分组：key 为「Today / Yesterday / 具体日期」，photos 为该组照片（已排序） */
export interface PhotoGroup {
  key: string;
  photos: Photo[];
}

/**
 * 名称排序比较器。
 * `String.prototype.localeCompare` 每次调用都可能构造 / 查找一个 Intl.Collator；
 * 几万张照片的排序意味着几十万次比较，集中复用一个实例开销小得多，排序结果不变。
 */
const nameCollator = new Intl.Collator();

/**
 * 按当前排序配置对照片排序，返回新数组（不修改入参）。
 * 与 UI 上「按名称 / 大小 / 各类时间排序」一一对应。
 *
 * 时间类排序先预计算每张照片的时间键，再对键排序：
 * 原实现把 `photoTakenTime(a)` 写在比较器里，n log n 次比较就要重复取值 n log n 次，
 * 大库（数万张）与导入期间的每次重排都会被放大成明显的 CPU 尖峰。
 */
export function sortPhotos(photos: Photo[], sortConfig: SortConfig): Photo[] {
  const { key, direction } = sortConfig;

  if (key === 'name') {
    return [...photos].sort((a, b) =>
      direction === 'asc'
        ? nameCollator.compare(a.name, b.name)
        : nameCollator.compare(b.name, a.name)
    );
  }

  if (key === 'size') {
    return [...photos].sort((a, b) => (direction === 'asc' ? a.size - b.size : b.size - a.size));
  }

  // 其余是时间维度：统一走「预计算时间键 + 数值排序」，缺失时间按 0 处理（与原实现一致）
  const timeOf =
    key === 'dateModified'
      ? (photo: Photo) => photo.lastModified || 0
      : key === 'dateTaken'
        ? photoTakenTime
        : (photo: Photo) => photo.dateCreated || photo.lastModified || 0;

  const decorated = photos.map((photo) => ({ photo, time: timeOf(photo) }));
  decorated.sort((a, b) => (direction === 'asc' ? a.time - b.time : b.time - a.time));
  return decorated.map((entry) => entry.photo);
}

/**
 * 排序 + 按日期分组。
 * 仅在按「修改 / 拍摄时间」排序时切分成日期分组；其它排序方式返回单个 `all` 组，
 * 由调用方直接展开即可（保持与重构前完全一致的行为）。
 */
export function groupPhotos(photos: Photo[], sortConfig: SortConfig): PhotoGroup[] {
  const sorted = sortPhotos(photos, sortConfig);

  if (sortConfig.key !== 'dateModified' && sortConfig.key !== 'dateTaken') {
    return [{ key: 'all', photos: sorted }];
  }

  const groups: Record<string, Photo[]> = {};
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const todayKey = today.toDateString();
  const yesterdayKey = yesterday.toDateString();

  // 分组键与排序键保持一致：按修改时间排序时，日期分组也要按修改时间切，
  // 否则会出现「组头写今天、里面却是一周前拍的照片」这类错位
  const groupTimeOf = (photo: Photo): number =>
    sortConfig.key === 'dateModified' ? photo.lastModified : photoTakenTime(photo);

  sorted.forEach((photo) => {
    const key = getDateGroupKey(groupTimeOf(photo), todayKey, yesterdayKey);

    if (!groups[key]) {
      groups[key] = [];
    }
    groups[key].push(photo);
  });

  return Object.entries(groups).map(([key, groupPhotos]) => ({ key, photos: groupPhotos }));
}

/**
 * 时光画廊数据源：按拍摄时间升序排列的全部照片（忽略筛选 / 搜索）。
 * 缺失时间戳取 0，升序下会排在最前 —— 这是既有行为，测试已钉死。
 *
 * 与 `sortPhotos` 同理：先预计算时间键再排序，避免比较器里重复求值 n log n 次。
 */
export function sortPhotosByTimeline(photos: Photo[]): Photo[] {
  return photos
    .map((photo) => ({ photo, time: photoTakenTime(photo) }))
    .sort((a, b) => a.time - b.time)
    .map((entry) => entry.photo);
}
