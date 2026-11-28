import type { Photo, DuplicateScope } from '@/types';
import { hammingDistance } from '@/utils';

/** 检测完成后默认展开的组数：首屏直接看到内容，又不至于把页面拉得过长 */
export const DEFAULT_EXPANDED_GROUPS = 10;

/**
 * 取末两级目录做展示标签（`…/2024/01`）。
 *
 * 与 `@/lib/fs/pathUtils` 的 `folderOfPath`（取完整目录）**用途不同，不要合并**：
 * 这里要的是「短到能放进一行、又能区分不同来源」的标签；完整路径在窄列里会被截断，
 * 反而看不出区别。代价是两个来源下的同名目录（如 `/A/2024/01` 与 `/B/2024/01`）
 * 会显示成相同 —— 这是刻意的取舍。
 */
export const getFolderPath = (path: string): string => {
  if (!path) return '';
  const fullPath = path.substring(0, path.lastIndexOf('/'));
  if (!fullPath) return '';

  const segments = fullPath.split('/').filter((segment) => segment);
  if (segments.length <= 2) return fullPath;

  return segments.slice(-2).join('/');
};

/** 紧凑时间格式，便于同组内逐行对齐比较：2024-05-02 14:30 */
export const formatDateTime = (ts?: number): string => {
  if (!ts) return '—';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** 把毫秒转成「1 分 20 秒」这类易读的时长 */
export const formatDuration = (ms: number): string => {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  if (totalSeconds < 60) return `${totalSeconds} 秒`;
  const minutes = Math.floor(totalSeconds / 60);
  if (minutes < 60) return `${minutes} 分 ${totalSeconds % 60} 秒`;
  return `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分`;
};

/** 图片与「保留项」的相似度百分比（以 64 bit dHash 的汉明距离换算） */
export const similarityVs = (photo: Photo, base: Photo): number | null => {
  if (!photo.hash || !base.hash) return null;
  const distance = hammingDistance(photo.hash, base.hash);
  if (distance === Number.MAX_SAFE_INTEGER) return null;
  return Math.max(0, Math.round((1 - distance / 64) * 100));
};

/**
 * 组的稳定身份：组内按时间升序，第一张即最早的原图。
 * 用照片 id 而非数组下标 —— 删除整组后，后面的组不会因下标前移而「替位继承」展开态。
 */
export const groupKeyOf = (group: Photo[]): string => group[0]?.id ?? '';

export interface GroupMeta {
  /** 建议保留的那张（组内最早） */
  original: Photo;
  /** 其余照片相对保留项的相似度；保留项自身固定 100 */
  sims: Map<string, number>;
  /** 拷贝的平均相似度；无可算项时为 null */
  avgSim: number | null;
}

/**
 * 每组一次算清「保留项 / 相似度 / 平均相似度」。
 * 之前这些是写在渲染里的：每次点选或折叠都会对全部重复照片重跑 hammingDistance，
 * 上千张时足够造成明显掉帧。
 */
export const computeGroupMeta = (groups: Photo[][]): GroupMeta[] =>
  groups.map((group) => {
    const original = group.find((p) => p.isRecommended) || group[0];
    const sims = new Map<string, number>();
    let sum = 0;
    let count = 0;
    group.forEach((p) => {
      if (p.id === original.id) {
        sims.set(p.id, 100);
        return;
      }
      const value = similarityVs(p, original);
      if (value !== null) {
        sims.set(p.id, value);
        sum += value;
        count += 1;
      }
    });
    return {
      original,
      sims,
      avgSim: count > 0 ? Math.round(sum / count) : null,
    };
  });

/**
 * 顶栏副标题负责「这一页在做什么」，具体数量交给下面的情境条，
 * 避免同一组数字在同一屏里出现两次。
 */
export const summaryLineOf = (options: {
  isRepartitioning: boolean;
  isProcessing: boolean;
  comparing: boolean;
  scope: DuplicateScope;
  selectedCount: number;
}): string => {
  const { isRepartitioning, isProcessing, comparing, scope, selectedCount } = options;
  if (isRepartitioning) return '正在按新参数重新分组…';
  if (isProcessing) return comparing ? '正在比对分组…' : '正在为图片计算指纹并分组…';
  if (scope === 'selected') return `仅检测选中的 ${selectedCount} 项，全部在本机完成`;
  return '以感知哈希比对相似图片，全部在本机完成';
};
