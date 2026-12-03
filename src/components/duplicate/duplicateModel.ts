import type { DuplicateGroup, DuplicateGroupKind, DuplicateScope, Photo } from '@/types';
import { hammingDistance } from '@/utils';
import { formatBytes } from '@/lib/format/format';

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

/** 时间差：推荐依据用「早 2 小时 30 分 / 早 3 天」表达，比「已用时」更自然 */
const formatTimeGap = (ms: number): string => {
  const minutes = Math.max(1, Math.round(ms / 60000));
  if (minutes < 60) return `${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  const restMinutes = minutes % 60;
  if (hours < 24) return restMinutes === 0 ? `${hours} 小时` : `${hours} 小时 ${restMinutes} 分`;
  const days = Math.floor(hours / 24);
  const restHours = hours % 24;
  return restHours === 0 ? `${days} 天` : `${days} 天 ${restHours} 小时`;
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
export const groupKeyOf = (group: DuplicateGroup): string => group.photos[0]?.id ?? '';

const areaOf = (photo: Photo): number =>
  photo.dimensions ? photo.dimensions.width * photo.dimensions.height : 0;

/** 建议保留项：优先 isRecommended，旧快照没有标记时退回组首（组内已按原始时间升序） */
const recommendedOf = (photos: readonly Photo[]): Photo | undefined =>
  photos.find((photo) => photo.isRecommended) ?? photos[0];

const percentMore = (value: number, base: number): number =>
  base > 0 ? Math.round((value / base - 1) * 100) : 0;

/**
 * 推荐依据的字段顺序，必须与 `compareByOriginalTime` 完全一致：
 * 拍摄 → 创建 → 修改 → 面积 → 体积 → 文件名。最后两档是「全都一样」。
 */
export type RecommendationBasis =
  'taken' | 'created' | 'modified' | 'area' | 'size' | 'name' | 'stable';

export interface RecommendationReason {
  basis: RecommendationBasis;
  /** 短标签，如「拍摄最早」 */
  label: string;
  /** 一句依据，如「比其余早 2 小时 30 分」 */
  detail: string;
}

/**
 * 为什么推荐这张？
 *
 * 组头只写「建议保留」等于让用户相信一个黑盒；并排对比给了元数据，却没给结论。
 * 这里按 `compareByOriginalTime` 的优先级逐档找出**真正决定推荐**的那一项，
 * 并把差距算出来。只在「严格优于组内每一张」时才算数 ——
 * 有一张并列就说明这一档没有分出胜负，必须继续往下找。
 */
export const recommendationReasonOf = (group: DuplicateGroup): RecommendationReason | null => {
  const original = recommendedOf(group.photos);
  if (!original || group.photos.length < 2) return null;
  const others = group.photos.filter((photo) => photo.id !== original.id);

  const timeBasis = (
    field: 'dateTaken' | 'dateCreated' | 'lastModified',
    basis: RecommendationBasis,
    label: string
  ): RecommendationReason | null => {
    const mine = original[field];
    if (!mine) return null;
    // 必须严格早于每一张；缺失时间的照片排在最后，不构成竞争
    if (!others.every((photo) => !photo[field] || mine < photo[field])) return null;

    const rival = others.reduce<number | null>((best, photo) => {
      const value = photo[field];
      if (!value) return best;
      return best === null ? value : Math.min(best, value);
    }, null);

    return {
      basis,
      label,
      detail: rival === null ? '其余照片没有这个时间' : `比其余早 ${formatTimeGap(rival - mine)}`,
    };
  };

  const byTaken = timeBasis('dateTaken', 'taken', '拍摄最早');
  if (byTaken) return byTaken;
  const byCreated = timeBasis('dateCreated', 'created', '创建最早');
  if (byCreated) return byCreated;
  const byModified = timeBasis('lastModified', 'modified', '修改最早');
  if (byModified) return byModified;

  const myArea = areaOf(original);
  const maxOtherArea = Math.max(...others.map(areaOf));
  if (myArea > 0 && myArea > maxOtherArea) {
    return {
      basis: 'area',
      label: '分辨率最高',
      detail:
        maxOtherArea > 0
          ? `比其余最大的一张多 ${percentMore(myArea, maxOtherArea)}% 像素`
          : '其余照片尺寸未知',
    };
  }

  const mySize = original.size || 0;
  const maxOtherSize = Math.max(...others.map((photo) => photo.size || 0));
  if (mySize > 0 && mySize > maxOtherSize) {
    return {
      basis: 'size',
      label: '文件最大',
      detail:
        maxOtherSize > 0
          ? `比其余最大的一份多 ${percentMore(mySize, maxOtherSize)}%`
          : '其余照片体积未知',
    };
  }

  const myName = original.name || '';
  if (myName && others.every((photo) => myName.localeCompare(photo.name || '', 'zh-CN') < 0)) {
    return {
      basis: 'name',
      label: '文件名靠前',
      detail: '时间、尺寸与体积都相同，按文件名排序',
    };
  }

  return { basis: 'stable', label: '元数据相同', detail: '按稳定顺序取第一张' };
};

/**
 * 面积多出 20% 以上才算「分辨率明显更高」：
 * 同一张图的 1–2 px 裁切不该被当成风险，4032 宽 vs 3024 宽这种才值得停下来看。
 */
const RESOLUTION_GAP = 0.2;
/** 体积多出 50% 且至少多 512 KB，才提示「有更大文件」 */
const FILE_GAP = 1.5;
const FILE_GAP_MIN_BYTES = 512 * 1024;

export interface RecommendationCaveat {
  kind: 'lowerResolution' | 'smallerFile';
  /** 组内更值得考虑的那张 */
  better: Photo;
  /** 面积或体积的领先幅度（百分比，四舍五入） */
  gapPercent: number;
  /** 短标签，如「有更大副本」 */
  label: string;
  /** 一句依据，直接给并排对比与悬浮说明用 */
  detail: string;
}

/**
 * 推荐项的风险提示：**更早的那张不一定是更好的那张**。
 *
 * 典型场景：先保存了一张 1280 宽的压缩版，几年后又存了 4032 宽的原图。
 * 推荐规则按「拍摄 → 创建 → 修改」优先，会把压缩版推成「建议保留」，
 * 一键清理就会把真正的高分辨率原图删掉。这里把这种情况显式标出来，
 * 并让批量动作跳过这些组，交给用户逐组确认。
 */
export const recommendationCaveatOf = (group: DuplicateGroup): RecommendationCaveat | null => {
  const original = recommendedOf(group.photos);
  if (!original) return null;
  const others = group.photos.filter((photo) => photo.id !== original.id);
  if (others.length === 0) return null;

  const myArea = areaOf(original);
  if (myArea > 0) {
    let best: Photo | null = null;
    let bestArea = myArea;
    for (const photo of others) {
      const area = areaOf(photo);
      if (area > bestArea) {
        best = photo;
        bestArea = area;
      }
    }
    if (best && bestArea >= myArea * (1 + RESOLUTION_GAP)) {
      const dims = best.dimensions;
      return {
        kind: 'lowerResolution',
        better: best,
        gapPercent: percentMore(bestArea, myArea),
        label: '有更大副本',
        detail: `${best.name} 的分辨率更高${
          dims
            ? `（${dims.width} × ${dims.height}，比建议保留的这张多 ${percentMore(bestArea, myArea)}% 像素）`
            : ''
        }`,
      };
    }
  }

  const mySize = original.size || 0;
  if (mySize > 0) {
    let best: Photo | null = null;
    let bestSize = mySize;
    for (const photo of others) {
      const size = photo.size || 0;
      if (size > bestSize) {
        best = photo;
        bestSize = size;
      }
    }
    if (best && bestSize >= mySize * FILE_GAP && bestSize - mySize >= FILE_GAP_MIN_BYTES) {
      return {
        kind: 'smallerFile',
        better: best,
        gapPercent: percentMore(bestSize, mySize),
        label: '有更大文件',
        detail: `${best.name} 的体积更大（${formatBytes(bestSize)}，比建议保留的这张多 ${percentMore(bestSize, mySize)}%）`,
      };
    }
  }

  return null;
};

/**
 * 本组当前的保留项：显式选择（且未被标记）> 未标记的推荐项 > 未标记的第一张 > 空。
 *
 * 空串只在「整组都被标记为待删」时出现 —— 这时组里没有任何一张是保留项，
 * 组头不能继续写「1 保留」，否则用户会以为删完还剩一张。
 */
export const keepIdOf = (
  group: DuplicateGroup,
  markedIds: ReadonlySet<string>,
  explicitKeepId?: string
): string => {
  const isUnmarked = (photo: Photo) => !markedIds.has(photo.id);
  if (explicitKeepId) {
    const explicit = group.photos.find((photo) => photo.id === explicitKeepId && isUnmarked(photo));
    if (explicit) return explicit.id;
  }
  const recommended = group.photos.find((photo) => photo.isRecommended && isUnmarked(photo));
  if (recommended) return recommended.id;
  const unmarked = group.photos.find(isUnmarked);
  return unmarked?.id ?? '';
};

/** 这一组是否已经做过决定：选过保留项，或至少标记了一张待删 */
export const isGroupDecided = (
  group: DuplicateGroup,
  markedIds: ReadonlySet<string>,
  keepDecided: boolean
): boolean => keepDecided || group.photos.some((photo) => markedIds.has(photo.id));

export interface MarkedSummary {
  count: number;
  bytes: number;
  /** 至少有一张被标记的组数 */
  groupCount: number;
  /** 整组每一张都被标记的组数：删除后这组一张不剩 */
  fullyMarkedGroups: number;
  /** 被标记的组里，类型为「相似」的组数 */
  similarGroups: number;
  /** 被标记的相似组里最低的组内相似度；没有则为 null */
  lowestSimilarity: number | null;
}

/**
 * 待删清单的汇总：一张照片被删掉之前，用户最该知道的三件事 ——
 * 有多少张、会不会把某组清空、其中有多少组只是「相似」而非完全相同。
 *
 * 数字与顶栏、确认框同源，避免出现「顶栏说 112 张、确认框说 110 张」。
 */
export const summarizeMarked = (
  groups: readonly DuplicateGroup[],
  markedIds: ReadonlySet<string>
): MarkedSummary => {
  let count = 0;
  let bytes = 0;
  let groupCount = 0;
  let fullyMarkedGroups = 0;
  let similarGroups = 0;
  let lowestSimilarity: number | null = null;

  for (const group of groups) {
    let markedInGroup = 0;
    for (const photo of group.photos) {
      if (!markedIds.has(photo.id)) continue;
      markedInGroup += 1;
      count += 1;
      bytes += photo.size || 0;
    }
    if (markedInGroup === 0) continue;
    groupCount += 1;
    if (markedInGroup === group.photos.length) fullyMarkedGroups += 1;
    if (group.kind === 'similar') {
      similarGroups += 1;
      lowestSimilarity =
        lowestSimilarity === null
          ? group.minSimilarity
          : Math.min(lowestSimilarity, group.minSimilarity);
    }
  }

  return { count, bytes, groupCount, fullyMarkedGroups, similarGroups, lowestSimilarity };
};

export interface GroupMeta {
  /** 建议保留的那张（组内最早，由 compareByOriginalTime 决出） */
  original: Photo;
  /** 其余照片相对保留项的相似度；保留项自身固定 100 */
  sims: Map<string, number>;
  /** 推荐依据（拍摄最早 / 分辨率最高 …），无法判断时为 null */
  reason: RecommendationReason | null;
  /** 推荐项的风险提示（更早但分辨率更低 …），没有风险时为 null */
  caveat: RecommendationCaveat | null;
}

/**
 * 每组一次算清「保留项 / 各项相似度 / 推荐依据 / 风险提示」。
 * 之前这些是写在渲染里的：每次点选或折叠都会对全部重复照片重跑 hammingDistance，
 * 上千张时足够造成明显掉帧。
 *
 * 组内最低相似度不再在这里算：它是分组的产物（完整链接保证组内两两达标），
 * 由检测管线随组返回，界面直接用 —— 两处各算一次才会出现「69% 与 ≥ 80%」。
 */
export const computeGroupMeta = (groups: DuplicateGroup[]): GroupMeta[] =>
  groups.map((group) => {
    const original = recommendedOf(group.photos) ?? group.photos[0];
    const sims = new Map<string, number>();
    group.photos.forEach((p) => {
      if (p.id === original.id) {
        sims.set(p.id, 100);
        return;
      }
      const value = similarityVs(p, original);
      if (value !== null) sims.set(p.id, value);
    });
    return {
      original,
      sims,
      reason: recommendationReasonOf(group),
      caveat: recommendationCaveatOf(group),
    };
  });

/** 组类型的中文标签：决定组头怎么写、以及「这组有多可信」 */
export const groupKindLabel = (kind: DuplicateGroupKind): string => {
  if (kind === 'identical') return '完全相同';
  if (kind === 'exact') return '几乎相同';
  return '相似';
};

/** 组头的相似度说明：三种类型都必须能一眼看出「凭什么在一起」 */
export const groupConfidenceOf = (group: DuplicateGroup): string => {
  if (group.kind === 'identical') return '内容指纹一致 · 同一份文件';
  if (group.kind === 'exact') return '感知哈希一致 · 像素几乎相同';
  return `组内最低相似 ${group.minSimilarity}%`;
};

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
  exactOnly: boolean;
}): string => {
  const { isRepartitioning, isProcessing, comparing, scope, selectedCount, exactOnly } = options;
  if (isRepartitioning) return '正在按新参数重新分组…';
  if (isProcessing) return comparing ? '正在比对分组…' : '正在为图片计算指纹并分组…';
  if (exactOnly) return '只比对内容指纹，不解码图片';
  if (scope === 'selected') return `仅检测选中的 ${selectedCount} 项，全部在本机完成`;
  return '以感知哈希比对重复照片';
};
