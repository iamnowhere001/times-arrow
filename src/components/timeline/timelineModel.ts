import { Photo } from '@/types';
import { isVideoPhoto } from '@/utils';
// 时间语义统一入口：原先在主组件内联了 `dateTaken || lastModified || 0`
import { calendarDayKey, photoTakenTime } from '@/lib/media/photoTime';
import {
  buildGridLayout,
  gridRowWidth,
  type GridLayout,
  type GridRow,
} from '@/lib/grid/justifiedLayout';

/** 月份中文名 */
export const MONTH_LABELS = [
  '一月',
  '二月',
  '三月',
  '四月',
  '五月',
  '六月',
  '七月',
  '八月',
  '九月',
  '十月',
  '十一月',
  '十二月',
];

/** 默认卡片高度；密度选项与兜底值共用，避免两处漂移。
 *  三档整体较初版 +20%（140/200/280 → 168/240/336）：胶片条不再为横向滚动条预留布局高度，
 *  滚动条改为浮在卡片底边上，省下的空间全部还给图片本身。 */
export const DEFAULT_CARD_HEIGHT = 240;

/** 卡片密度：紧凑 / 适中 / 沉浸（与图库的网格缩放同一心智）。
 *  `height` 给胶片视图，`rowHeight` 给长卷视图的目标行高 —— 两个视图共用同一档位，
 *  但横条只有一行、长卷要按宽度重排，所以不能共用一个数。 */
export const DENSITY_OPTIONS = [
  { key: 'compact', label: '紧凑', hint: '小图，一屏看更多', height: 168, rowHeight: 112 },
  {
    key: 'comfortable',
    label: '适中',
    hint: '默认密度',
    height: DEFAULT_CARD_HEIGHT,
    rowHeight: 168,
  },
  { key: 'immersive', label: '沉浸', hint: '大图，近看细节', height: 336, rowHeight: 248 },
] as const;
export type DensityKey = (typeof DENSITY_OPTIONS)[number]['key'];
export const DENSITY_STORAGE_KEY = 'pm:timeline-density';

/** 长卷的行间距：比图库的 2/4px 略宽，让“按天翻页”的节奏看得出来 */
export const MOSAIC_GAP = 4;

/** 浏览方式：长卷（默认）/ 胶片。两者是同一份数据的两种阅读姿势，不新增数据概念 */
export type TimelineLayout = 'mosaic' | 'film';
export const TIMELINE_LAYOUT_OPTIONS = [
  { key: 'mosaic', label: '长卷', hint: '按月铺满整幅，向下漫游' },
  { key: 'film', label: '胶片', hint: '每月一条横向胶片，左右滑动' },
] as const;
export const TIMELINE_LAYOUT_STORAGE_KEY = 'pm:timeline-layout';

export function readTimelineDensity(): DensityKey {
  try {
    const saved = localStorage.getItem(DENSITY_STORAGE_KEY);
    if (saved && DENSITY_OPTIONS.some((o) => o.key === saved)) return saved as DensityKey;
  } catch {
    /* 隐私模式 / 存储被禁用时忽略 */
  }
  return 'comfortable';
}

export function persistTimelineDensity(key: DensityKey): void {
  try {
    localStorage.setItem(DENSITY_STORAGE_KEY, key);
  } catch {
    /* 忽略 */
  }
}

export function readTimelineLayout(): TimelineLayout {
  try {
    const saved = localStorage.getItem(TIMELINE_LAYOUT_STORAGE_KEY);
    if (saved && TIMELINE_LAYOUT_OPTIONS.some((o) => o.key === saved)) {
      return saved as TimelineLayout;
    }
  } catch {
    /* 忽略 */
  }
  return 'mosaic';
}

export function persistTimelineLayout(layout: TimelineLayout): void {
  try {
    localStorage.setItem(TIMELINE_LAYOUT_STORAGE_KEY, layout);
  } catch {
    /* 忽略 */
  }
}

/** 是否开启「减少动态效果」：JS 发起的平滑滚动不受 CSS 规则约束，必须自己让步 */
export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/** 密度档位 → 长卷目标行高（唯一换算入口，避免组件里各自查表） */
export function mosaicRowHeight(key: DensityKey): number {
  return DENSITY_OPTIONS.find((o) => o.key === key)?.rowHeight ?? DENSITY_OPTIONS[1].rowHeight;
}

/**
 * 时间脊的几何常量。
 * 内容列左侧留出一条固定宽度的装订线（gutter），时间脊与年 / 月节点都落在它的中轴上。
 * 所有偏移都由这几个常量推导，避免各处手写魔数后对不齐。
 */
export const SPINE_LEFT = 18;
export const SPINE_WIDTH = 2;
export const CONTENT_PAD = 38;
export const MONTH_DOT = 9;
export const YEAR_DOT = 13;
const SPINE_CENTER = SPINE_LEFT + SPINE_WIDTH / 2;
/** 节点相对「内容列起点」的左偏移（负值，向左探进装订线） */
export const MONTH_DOT_LEFT = SPINE_CENTER - CONTENT_PAD - MONTH_DOT / 2;
export const YEAR_DOT_LEFT = SPINE_CENTER - CONTENT_PAD - YEAR_DOT / 2;
/** 月份胶囊节点在月份块内的垂直偏移：sticky 容器的 py-1.5（6）+ 28px 胶囊的一半（14） */
export const MONTH_NODE_CENTER = 20;

/**
 * 日章节的几何常量（长卷视图）。
 *
 * 日标题吸附在月份胶囊正下方：胶囊外层 py-1.5 + h-7 = 40px。
 * 这三个数与 MonthBlock 的骨架预跑共用，改动时两边必须一起变 ——
 * 否则未挂载的月份高度对不上真实内容，恢复滚动位置会漂移。
 */
export const MONTH_HEADER_HEIGHT = 40;
export const DAY_HEADING_HEIGHT = 28;
export const DAY_HEADING_GAP = 8;
export const DAY_SECTION_GAP = 16;

/** 星期几（周日开头，与日历一致） */
export const WEEKDAY_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

/** 阅读位置（月份 key）在 localStorage 的键：重启后回到上次走过的那一站 */
export const TIMELINE_ANCHOR_STORAGE_KEY = 'pm:timeline-anchor';

export function readTimelineAnchor(): string | null {
  try {
    return localStorage.getItem(TIMELINE_ANCHOR_STORAGE_KEY);
  } catch {
    /* 隐私模式 / 存储被禁用时忽略 */
    return null;
  }
}

export function persistTimelineAnchor(key: string | null): void {
  if (!key) return;
  try {
    localStorage.setItem(TIMELINE_ANCHOR_STORAGE_KEY, key);
  } catch {
    /* 忽略 */
  }
}

/** 取照片的有效时间戳：拍摄时间优先，其次文件修改时间（语义见 @/lib/media/photoTime） */
export const photoTimestamp = photoTakenTime;

export interface MonthGroup {
  key: string; // YYYY-MM（月份 0 基）
  year: number;
  month: number; // 0-11
  photos: Photo[];
  videos: number;
}

export interface YearGroup {
  year: number;
  months: MonthGroup[];
  total: number;
  videos: number;
}

/**
 * 把按时间升序排列的照片分组成「年 → 月」两级结构。
 *
 * 排序遵循「由近及远」：年份倒序、年内月份也倒序，因此整页自上而下是
 * 严格的时间倒序——时间脊与键盘导航（上下 / j k）才读得通，
 * 顶部也才是真正的「最近」。月份内部的照片仍按时间升序（一张胶片从左到右即拍摄顺序）。
 * 缺失时间戳的条目归到「未知时间」。
 */
export function groupByTime(photos: Photo[]): { years: YearGroup[]; unknown: Photo[] } {
  const yearMap = new Map<number, Map<number, Photo[]>>();
  const unknown: Photo[] = [];

  for (const photo of photos) {
    const ts = photoTimestamp(photo);
    if (!ts) {
      unknown.push(photo);
      continue;
    }
    const d = new Date(ts);
    const y = d.getFullYear();
    const m = d.getMonth();
    if (!yearMap.has(y)) yearMap.set(y, new Map());
    const monthMap = yearMap.get(y)!;
    if (!monthMap.has(m)) monthMap.set(m, []);
    monthMap.get(m)!.push(photo);
  }

  const years: YearGroup[] = [];
  for (const [year, monthMap] of yearMap) {
    const months: MonthGroup[] = [];
    let total = 0;
    let videos = 0;
    for (const [month, list] of monthMap) {
      const monthVideos = list.reduce((n, p) => n + (isVideoPhoto(p) ? 1 : 0), 0);
      months.push({ key: `${year}-${month}`, year, month, photos: list, videos: monthVideos });
      total += list.length;
      videos += monthVideos;
    }
    months.sort((a, b) => b.month - a.month); // 倒序：同一年内最近的月份在前
    years.push({ year, months, total, videos });
  }
  years.sort((a, b) => b.year - a.year); // 倒序：最近的年份在顶部

  return { years, unknown };
}

/** 统计有内容的自然日数量（同一日跨多张只算一天） */
export function countPhotoDays(photos: Photo[]): number {
  const days = new Set<number>();
  for (const photo of photos) {
    const ts = photoTimestamp(photo);
    if (ts) days.add(calendarDayKey(ts));
  }
  return days.size;
}

export interface DayGroup {
  /** 本地日历日 key（`calendarDayKey`）；无时间条目为 0 */
  dayKey: number;
  /** 当天第一张的有效时间戳，用作日期 / 星期格式化 */
  timestamp: number;
  photos: Photo[];
  count: number;
}

/**
 * 把一个月内的照片按「自然日」切章。
 *
 * 月份里的照片按时间升序排列，因此日章节天然也是升序：从上往下读，
 * 就是这个月一天一天经过的样子。日标题与照片一起滚动（标题吸附在月份胶囊下），
 * 让「某年某月」之下还有「哪一天」这一层时间刻度。
 */
export function groupPhotosByDay(photos: Photo[]): DayGroup[] {
  const map = new Map<number, { timestamp: number; photos: Photo[] }>();
  for (const photo of photos) {
    const ts = photoTimestamp(photo);
    const key = ts ? calendarDayKey(ts) : 0;
    let entry = map.get(key);
    if (!entry) {
      entry = { timestamp: ts, photos: [] };
      map.set(key, entry);
    } else if (!entry.timestamp && ts) {
      entry.timestamp = ts;
    }
    entry.photos.push(photo);
  }
  return (
    [...map.entries()]
      .map(([dayKey, entry]) => ({
        dayKey,
        timestamp: entry.timestamp,
        photos: entry.photos,
        count: entry.photos.length,
      }))
      // 无时间条目（key=0）排在最后，不让它抢到「月初」的位置
      .sort(
        (a, b) => (a.dayKey === 0 ? 1 : 0) - (b.dayKey === 0 ? 1 : 0) || a.timestamp - b.timestamp
      )
  );
}

export interface DayMosaicSection extends DayGroup {
  layout: GridLayout;
  /** 该日章节总高（含标题区与标题下间距，不含日章节之间的间距） */
  height: number;
}

export interface DayMosaicLayout {
  days: DayMosaicSection[];
  totalHeight: number;
}

/**
 * 末行最多放大到目标行高的 1.25 倍：只修掉「比目标行还小」的刺，
 * 不把一天只有一两张照片的日子放大成整屏——长卷首先是一条能快速走过的长卷。
 */
export const MOSAIC_LAST_ROW_STRETCH = 1.25;

/**
 * 长卷的行几何：在图库 justified 布局之上打开「末行可拉伸 + 封顶」。
 *
 * 图库末行不拉伸是为了不让几张照片突然变大；但时间线按日切章后，
 * 一天常常只有一两张——如果沿用原样，照片会缩在左边、右边空一大块。
 * 这里让末行尽量铺满，超过封顶高度就停在封顶值，再由渲染层把未满行居中。
 */
export function buildMosaicLayout(
  photos: Photo[],
  width: number,
  rowHeight: number,
  gap: number = MOSAIC_GAP
): GridLayout {
  return buildGridLayout(photos, width, rowHeight, gap, {
    stretchLastRow: true,
    lastRowMaxHeight: Math.round(rowHeight * MOSAIC_LAST_ROW_STRETCH),
  });
}

/** 未铺满的行是否应居中；满行返回 false，不做无意义的偏移 */
export function isMosaicRowCentered(row: GridRow, width: number): boolean {
  return gridRowWidth(row) < width - 1;
}

/**
 * 长卷按日章节的几何预跑：每个月块未挂载时也用它算骨架高度，
 * 保证滚动条长度与真实内容完全一致（否则恢复滚动位置会被浏览器夹回去）。
 */
export function buildDayMosaicLayout(
  photos: Photo[],
  width: number,
  rowHeight: number,
  gap: number = MOSAIC_GAP
): DayMosaicLayout {
  if (width <= 0 || photos.length === 0) return { days: [], totalHeight: 0 };
  const days: DayMosaicSection[] = groupPhotosByDay(photos).map((group) => {
    const layout = buildMosaicLayout(group.photos, width, rowHeight, gap);
    return {
      ...group,
      layout,
      height: DAY_HEADING_HEIGHT + DAY_HEADING_GAP + layout.totalHeight,
    };
  });
  const totalHeight =
    days.reduce((sum, day) => sum + day.height, 0) + DAY_SECTION_GAP * Math.max(0, days.length - 1);
  return { days, totalHeight };
}

/** 某一天的章节在长卷内容中的顶部偏移（含前面每天的标题与间距）；找不到返回 null */
export function daySectionOffset(layout: DayMosaicLayout, dayKey: number): number | null {
  let offset = 0;
  for (const day of layout.days) {
    if (day.dayKey === dayKey) return offset;
    offset += day.height + DAY_SECTION_GAP;
  }
  return null;
}

/** 星期几文案（用于日标题与回忆条） */
export function formatWeekday(ts: number): string {
  return WEEKDAY_LABELS[new Date(ts).getDay()];
}

/**
 * 「那年今日」：往年同月同日的照片，按年份由近到远分组。
 *
 * 只收录早于今年的年份 —— 今年今天的照片由「这一天」入口负责，
 * 两者说的是不同的事：一个是回到当下，一个是回望那年。
 */
export interface OnThisDayGroup {
  year: number;
  month: number;
  day: number;
  photos: Photo[];
  count: number;
}

export function buildOnThisDay(photos: Photo[], now: Date = new Date()): OnThisDayGroup[] {
  const nowYear = now.getFullYear();
  const nowMonth = now.getMonth();
  const nowDay = now.getDate();
  const byYear = new Map<number, Photo[]>();

  for (const photo of photos) {
    const ts = photoTimestamp(photo);
    if (!ts) continue;
    const date = new Date(ts);
    if (date.getMonth() !== nowMonth || date.getDate() !== nowDay) continue;
    const year = date.getFullYear();
    if (year >= nowYear) continue;
    const list = byYear.get(year);
    if (list) list.push(photo);
    else byYear.set(year, [photo]);
  }

  return [...byYear.entries()]
    .sort(([a], [b]) => b - a)
    .map(([year, list]) => {
      const sorted = [...list].sort((a, b) => photoTimestamp(a) - photoTimestamp(b));
      return { year, month: nowMonth, day: nowDay, photos: sorted, count: sorted.length };
    });
}

/**
 * 时间罗盘：把「年 → 月」两级结构摊平成一条连续的时间轴。
 *
 * 不只有内容的月份才占位：空档也要留在轴上（高度为 0 的刻度），
 * 否则 2019 与 2024 之间会被挤成一条缝，「我中间到底有没有照片」就看不出来。
 * 未知时间作为最后一段独立刻度，和正文末尾的「未知时间」区块一一对应。
 */
export interface AtlasMonth {
  /** 月份 key（`YYYY-M`）或 `unknown` */
  key: string;
  year: number | null;
  /** 0-11；未知时间为 null */
  month: number | null;
  count: number;
}

export interface AtlasBand {
  /** null 表示未知时间 */
  year: number | null;
  months: AtlasMonth[];
  total: number;
}

export interface AtlasData {
  bands: AtlasBand[];
  /** 展平后的连续月份（含空档，未知时间在最后） */
  months: AtlasMonth[];
  /** 月份 key → 在 months 里的下标 */
  indexByKey: Map<string, number>;
  /** 有内容月份的最大数量（未知时间不参与压缩柱高） */
  maxCount: number;
}

/** 超过 100 年就不再补空档：EXIF 年份错误（如 1900）不该把时间轴拉成一条噪点 */
const MAX_ATLAS_MONTHS = 1200;

export function buildAtlasData(years: YearGroup[], unknownCount: number): AtlasData {
  const countByKey = new Map<string, number>();
  let minYear = Infinity;
  let maxYear = -Infinity;
  let minMonth = 0;
  let maxMonth = 0;

  for (const yearGroup of years) {
    for (const month of yearGroup.months) {
      countByKey.set(month.key, month.photos.length);
      if (yearGroup.year < minYear) {
        minYear = yearGroup.year;
        minMonth = month.month;
      } else if (yearGroup.year === minYear && month.month < minMonth) {
        minMonth = month.month;
      }
      if (yearGroup.year > maxYear) {
        maxYear = yearGroup.year;
        maxMonth = month.month;
      } else if (yearGroup.year === maxYear && month.month > maxMonth) {
        maxMonth = month.month;
      }
    }
  }

  const datedMonths: AtlasMonth[] = [];
  if (years.length > 0) {
    const span = maxYear * 12 + maxMonth - (minYear * 12 + minMonth) + 1;
    if (span <= MAX_ATLAS_MONTHS) {
      for (let y = minYear; y <= maxYear; y += 1) {
        const from = y === minYear ? minMonth : 0;
        const to = y === maxYear ? maxMonth : 11;
        for (let m = from; m <= to; m += 1) {
          const key = `${y}-${m}`;
          datedMonths.push({ key, year: y, month: m, count: countByKey.get(key) ?? 0 });
        }
      }
    } else {
      // 极端跨度只画有内容的月份：宁可失去“空档感”，也不能让时间轴不可点
      const sorted = [...countByKey.entries()].sort(([a], [b]) => {
        const [ay, am] = a.split('-').map(Number);
        const [by, bm] = b.split('-').map(Number);
        return ay * 12 + am - (by * 12 + bm);
      });
      for (const [key, count] of sorted) {
        const [y, m] = key.split('-').map(Number);
        datedMonths.push({ key, year: y, month: m, count });
      }
    }
  }

  const bands: AtlasBand[] = [];
  for (const month of datedMonths) {
    const year = month.year as number;
    let band = bands[bands.length - 1];
    if (!band || band.year !== year) {
      band = { year, months: [], total: 0 };
      bands.push(band);
    }
    band.months.push(month);
    band.total += month.count;
  }

  if (unknownCount > 0) {
    bands.push({
      year: null,
      months: [{ key: 'unknown', year: null, month: null, count: unknownCount }],
      total: unknownCount,
    });
  }

  const months = bands.flatMap((band) => band.months);
  const indexByKey = new Map(months.map((month, index) => [month.key, index]));
  let maxCount = 0;
  for (const month of months) {
    if (month.year !== null && month.count > maxCount) maxCount = month.count;
  }

  return { bands, months, indexByKey, maxCount };
}

/**
 * 拖到空档时落到最近的有内容月份。
 * 时间轴上空档必须可见，但把它当成「跳转目标」只会带用户去一个空白月份。
 */
export function nearestAtlasIndex(months: AtlasMonth[], index: number): number {
  if (months.length === 0) return -1;
  const clamped = Math.max(0, Math.min(months.length - 1, index));
  const isTarget = (i: number) => {
    const month = months[i];
    return Boolean(month && (month.count > 0 || month.key === 'unknown'));
  };
  if (isTarget(clamped)) return clamped;
  for (let distance = 1; distance < months.length; distance += 1) {
    const before = clamped - distance;
    if (before >= 0 && isTarget(before)) return before;
    const after = clamped + distance;
    if (after < months.length && isTarget(after)) return after;
  }
  return clamped;
}

/** 键盘在罗盘上移动时跳过空档：有内容才值得停一站 */
export function stepAtlasIndex(months: AtlasMonth[], from: number, direction: 1 | -1): number {
  if (months.length === 0) return -1;
  let index = from + direction;
  while (index >= 0 && index < months.length) {
    const month = months[index];
    if (month && (month.count > 0 || month.key === 'unknown')) return index;
    index += direction;
  }
  return Math.min(months.length - 1, Math.max(0, from));
}

/** 某个月份内「当天第一张」的日期胶囊：按时间升序扫描，跨天时才记录 */
export function buildDayStartLabels(photos: Photo[]): Map<string, string> {
  const labels = new Map<string, string>();
  let lastDay: number | null = null;
  for (const photo of photos) {
    const ts = photoTimestamp(photo);
    if (!ts) continue;
    const day = calendarDayKey(ts);
    if (day !== lastDay) {
      labels.set(photo.id, formatMonthDay(ts));
      lastDay = day;
    }
  }
  return labels;
}

/** 悬停信息里的日期：有具体时间就带上时间，00:00 只显示日期（EXIF 常常没有时刻） */
export function formatDayTime(ts: number): string {
  const d = new Date(ts);
  const hours = d.getHours();
  const minutes = d.getMinutes();
  if (hours === 0 && minutes === 0) return formatMonthDay(ts);
  return `${formatMonthDay(ts)} ${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

/** 卡片宽度：由原始比例推得，并夹在可读区间内（避免极端长条 / 细条） */
export function cardWidth(photo: Photo, height: number): number {
  const dim = photo.dimensions;
  const aspect =
    dim?.width && dim?.height ? Math.min(2.1, Math.max(0.66, dim.width / dim.height)) : 1;
  return Math.round(height * aspect);
}

/** 「4月2日」 */
export function formatMonthDay(ts: number): string {
  const d = new Date(ts);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

/** 「2007年11月」 */
export function formatYearMonth(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}年${d.getMonth() + 1}月`;
}

/** 单个月份的跨度文案：月份名已经在胶囊里，这里只说「哪几天」，不再重复「8月」 */
export function monthRangeLabel(photos: Photo[]): string {
  if (photos.length === 0) return '';
  const first = new Date(photoTimestamp(photos[0]));
  const last = new Date(photoTimestamp(photos[photos.length - 1]));
  if (first.toDateString() === last.toDateString()) return `${first.getDate()} 日`;
  return `${first.getDate()} – ${last.getDate()} 日`;
}
