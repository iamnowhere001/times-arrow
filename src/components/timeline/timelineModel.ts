import { Photo } from '@/types';
import { isVideoPhoto } from '@/utils';
// 时间语义统一入口：原先在主组件内联了 `dateTaken || lastModified || 0`
import { photoTakenTime } from '@/lib/media/photoTime';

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

/** 卡片密度：紧凑 / 适中 / 沉浸（与图库的网格缩放同一心智） */
export const DENSITY_OPTIONS = [
  { key: 'compact', label: '紧凑', hint: '小图，一屏看更多', height: 168 },
  { key: 'comfortable', label: '适中', hint: '默认密度', height: DEFAULT_CARD_HEIGHT },
  { key: 'immersive', label: '沉浸', hint: '大图，近看细节', height: 336 },
] as const;
export type DensityKey = (typeof DENSITY_OPTIONS)[number]['key'];
export const DENSITY_STORAGE_KEY = 'pm:timeline-density';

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
