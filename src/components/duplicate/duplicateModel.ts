import type {
  DuplicateGroup,
  DuplicateGroupKind,
  DuplicateKeepRule,
  DuplicateSortMode,
  Photo,
} from '@/types';
import { hammingDistance, photoOriginalTime } from '@/utils';
import { formatBytes } from '@/lib/format/format';
import { groupKeyOf } from '@/lib/duplicate/groupKey';
import type { DuplicateListFilter } from '@/lib/duplicate/decisionSession';

export { groupKeyOf };
export type { DuplicateSortMode } from '@/types';

/**
 * 检测完成后默认展开的组数。
 *
 * 2026-12-09 由 10 上调到 50（产品要求：打开页面就能连着往下看，不必逐组点开）。
 * 代价是首屏会挂载约 5 倍的卡片 —— 未展开的组仍然完全不产生 DOM 与缩略图请求，
 * 但「已展开」这一层不再是小数目。若之后出现打开页面卡顿 / 缩略图风暴，
 * 先回到这里调低，而不是去改卡片组件的懒加载逻辑。
 */
export const DEFAULT_EXPANDED_GROUPS = 50;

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
 * 实现下沉在 `@/lib/duplicate/groupKey`，这里重导出以保持组件侧原有导入路径不变。
 */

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
export const recommendationReasonOf = (
  group: DuplicateGroup,
  rule: DuplicateKeepRule = 'earliest'
): RecommendationReason | null => {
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

  const timeReason = (): RecommendationReason | null =>
    timeBasis('dateTaken', 'taken', '拍摄最早') ??
    timeBasis('dateCreated', 'created', '创建最早') ??
    timeBasis('lastModified', 'modified', '修改最早');

  const areaReason = (): RecommendationReason | null => {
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
    return null;
  };

  const sizeReason = (): RecommendationReason | null => {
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
    return null;
  };

  const nameReason = (): RecommendationReason | null => {
    const myName = original.name || '';
    if (myName && others.every((photo) => myName.localeCompare(photo.name || '', 'zh-CN') < 0)) {
      return {
        basis: 'name',
        label: '文件名靠前',
        detail: '时间、尺寸与体积都相同，按文件名排序',
      };
    }
    return null;
  };

  const stableReason = (): RecommendationReason => ({
    basis: 'stable',
    label: '元数据相同',
    detail: '按稳定顺序取第一张',
  });

  // 依据的优先级必须与当前保留规则的比较器一致，否则界面会编出一个
  // 看似合理、但解释不了「为什么留这张」的理由。
  if (rule === 'highestResolution') {
    return areaReason() ?? sizeReason() ?? timeReason() ?? nameReason() ?? stableReason();
  }
  if (rule === 'largest') {
    return sizeReason() ?? areaReason() ?? timeReason() ?? nameReason() ?? stableReason();
  }
  return timeReason() ?? areaReason() ?? sizeReason() ?? nameReason() ?? stableReason();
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
  /** 建议保留的那张（由当前保留规则决出） */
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
export const computeGroupMeta = (
  groups: DuplicateGroup[],
  keepRule: DuplicateKeepRule = 'earliest'
): GroupMeta[] =>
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
      reason: recommendationReasonOf(group, keepRule),
      caveat: recommendationCaveatOf(group),
    };
  });

/**
 * 组类型的中文标签：决定组头怎么写、以及「这组有多可信」。
 *
 * `identical` 不再叫「完全相同」：内容指纹只覆盖 `size + 头尾各 64KB`，
 * 它证明的是「指纹一致」，逐字节相同要等删除前的全文校验（见 lib/duplicate/contentVerify.ts）。
 * 界面不能替一个尚未取得的结论打包票。
 */
export const groupKindLabel = (kind: DuplicateGroupKind): string => {
  if (kind === 'identical') return '指纹一致';
  if (kind === 'exact') return '几乎相同';
  return '相似';
};

/** 组头的相似度说明：三种类型都必须能一眼看出「凭什么在一起」 */
export const groupConfidenceOf = (group: DuplicateGroup): string => {
  if (group.kind === 'identical') return '内容指纹一致（大小 + 头尾各 64KB）· 删除前会逐字节核对';
  if (group.kind === 'exact') return '画面完全一致 · 像素几乎相同';
  return `组内最低相似 ${group.minSimilarity}%`;
};

/**
 * 结果列表的排序方式（类型定义在 `@/types`，会话仓库也要用它）。
 *
 * `default` 保留检测管线的顺序（指纹一致 → 几乎相同 → 相似，大组优先，再按最早时间）；
 * 其余三档是「按你现在最想先处理哪一组」重排 —— 排序只影响展示顺序，
 * 不影响分组、可释放统计与批量动作的作用域。
 */
export const DUPLICATE_SORT_OPTIONS: ReadonlyArray<{
  value: DuplicateSortMode;
  label: string;
  hint: string;
}> = [
  { value: 'default', label: '默认', hint: '指纹一致 → 几乎相同 → 相似；大组优先，再按最早时间' },
  { value: 'space', label: '可释放最多', hint: '先处理能腾出最多空间的组' },
  { value: 'similarity', label: '相似度最低', hint: '先看最不确定的相似组' },
  { value: 'oldest', label: '时间最早', hint: '按原图时间从早到晚，顺着相册时间线清理' },
];

/** 一组里除保留项外可释放的体积；保留项缺失时按组首算 */
const releasableBytesOfGroup = (group: DuplicateGroup): number => {
  const original = recommendedOf(group.photos) ?? group.photos[0];
  return group.photos.reduce(
    (sum, photo) => (photo.id === original?.id ? sum : sum + (photo.size || 0)),
    0
  );
};

const similarityScoreOf = (group: DuplicateGroup): number =>
  group.kind === 'similar' ? group.minSimilarity : 100;

const originalTimeOf = (group: DuplicateGroup): number => {
  const original = recommendedOf(group.photos) ?? group.photos[0];
  return original ? photoOriginalTime(original) || 0 : 0;
};

/** 按指定方式重排分组；同值时保持原顺序（稳定排序），不改变入参数组 */
export const sortDuplicateGroups = (
  groups: readonly DuplicateGroup[],
  mode: DuplicateSortMode
): DuplicateGroup[] => {
  if (mode === 'default') return [...groups];
  const indexed = groups.map((group, index) => ({ group, index }));
  indexed.sort((a, b) => {
    let diff = 0;
    if (mode === 'space') {
      diff = releasableBytesOfGroup(b.group) - releasableBytesOfGroup(a.group);
    } else if (mode === 'similarity') {
      diff = similarityScoreOf(a.group) - similarityScoreOf(b.group);
    } else if (mode === 'oldest') {
      const ta = originalTimeOf(a.group);
      const tb = originalTimeOf(b.group);
      // 时间缺失的组排在最后，不冒充「最早」
      if (ta === 0 && tb !== 0) diff = 1;
      else if (tb === 0 && ta !== 0) diff = -1;
      else diff = ta - tb;
    }
    return diff || a.index - b.index;
  });
  return indexed.map((item) => item.group);
};

export interface DuplicateSearchOptions {
  /** 空串 / 全空白视为不过滤；多个词按 AND 组合，覆盖文件名与文件夹 */
  query: string;
}

/**
 * 搜索一组重复照片：文件名、完整磁盘路径与短文件夹标签都参与匹配。
 *
 * 词之间按 AND 组合，方便在 1000 张重复照片里输入「2024 截图」缩小范围；
 * 统一转小写后做子串匹配，不引入正则，避免用户输入特殊字符时误报错。
 */
export const matchesDuplicateSearch = (group: DuplicateGroup, query: string): boolean => {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;
  const haystack = group.photos
    .map((photo) => {
      const filePath = photo.path || '';
      return `${photo.name || ''}\n${filePath}\n${getFolderPath(filePath)}`.toLowerCase();
    })
    .join('\n');
  return tokens.every((token) => haystack.includes(token));
};

export interface DuplicateFilterOptions {
  listFilter: DuplicateListFilter;
  /** 已做决定的组 key：用于「待处理」队列 */
  decidedKeys: ReadonlySet<string>;
  /** 正在展开的组 key：待处理队列里保留它们，避免点第一张卡片后整组消失 */
  expandedKeys: ReadonlySet<string>;
  /** 存在更大副本的风险组 key */
  caveatKeys: ReadonlySet<string>;
}

/** 按「待处理 / 类型 / 风险」筛选展示列表；不改变分组与批量动作的作用域 */
export const filterDuplicateGroups = (
  groups: readonly DuplicateGroup[],
  options: DuplicateFilterOptions
): DuplicateGroup[] => {
  const { listFilter, decidedKeys, expandedKeys, caveatKeys } = options;
  if (listFilter === 'all') return [...groups];
  return groups.filter((group) => {
    const key = groupKeyOf(group);
    if (listFilter === 'pending') {
      return !key || !decidedKeys.has(key) || expandedKeys.has(key);
    }
    if (listFilter === 'identical') return group.kind === 'identical';
    if (listFilter === 'similar') return group.kind !== 'identical';
    return !!key && caveatKeys.has(key);
  });
};

export interface PreviewAspect {
  width: number;
  height: number;
  orientation: 'portrait' | 'landscape' | 'square';
}

/**
 * 同组照片共用的预览框比例。
 *
 * 旧版所有卡片固定 4:5 竖幅：横图与截图被上下裁掉大半，卡片又只有 150px 宽，
 * 2 张一组的右侧还空着半行。现在按组内代表照片的方向选择 4:3 / 3:4 / 1:1，
 * 让预览盒接近原图比例，再由卡片铺满所在列 —— 图片更大，裁切更少。
 */
export const previewAspectOf = (group: DuplicateGroup): PreviewAspect => {
  const sample =
    group.photos.find((photo) => photo.isRecommended && photo.dimensions) ??
    group.photos.find((photo) => photo.dimensions);
  const dims = sample?.dimensions;
  if (!dims || dims.width <= 0 || dims.height <= 0) {
    return { width: 4, height: 3, orientation: 'landscape' };
  }
  const ratio = dims.width / dims.height;
  if (ratio < 0.92) return { width: 3, height: 4, orientation: 'portrait' };
  if (ratio > 1.08) return { width: 4, height: 3, orientation: 'landscape' };
  return { width: 1, height: 1, orientation: 'square' };
};

export interface BulkKeepPlan {
  markedIds: Set<string>;
  keepIds: Map<string, string>;
  /** 因存在更大副本而跳过的组数（这些组保持原样，交给用户逐组确认） */
  skippedGroups: number;
  /** 沿用用户已显式选定的保留项的组数（不覆盖用户的手动决定） */
  respectedGroups: number;
}

/**
 * 「只留每组原图」的完整计划：一次算清新的待删集与保留集。
 *
 * 三条口径，都是为了避免一键动作把用户已经做好的判断覆盖掉：
 *   1. **用户显式选过保留项就沿用** —— 他可能正是对比后改留了另一张，不能被批量动作改回推荐项；
 *   2. **有更大副本且用户没表过态的组跳过** —— 保持原有标记，避免把真正的高分辨率原图删掉；
 *   3. **被跳过的组保留原有待删标记** —— 批量动作只处理它真正处理的组，不顺手抹掉别的决定。
 */
export const planKeepAllOriginals = (
  groups: readonly DuplicateGroup[],
  markedIds: ReadonlySet<string>,
  explicitKeepIds: ReadonlyMap<string, string>
): BulkKeepPlan => {
  const nextMarked = new Set(markedIds);
  const nextKeep = new Map(explicitKeepIds);
  let skippedGroups = 0;
  let respectedGroups = 0;

  for (const group of groups) {
    const key = groupKeyOf(group);
    if (!key) continue;
    const explicitId = explicitKeepIds.get(key);
    const explicitPhoto = explicitId
      ? group.photos.find((photo) => photo.id === explicitId)
      : undefined;
    if (!explicitPhoto && recommendationCaveatOf(group)) {
      skippedGroups += 1;
      continue;
    }
    const keep = explicitPhoto ?? recommendedOf(group.photos) ?? group.photos[0];
    if (!keep) continue;
    if (explicitPhoto) respectedGroups += 1;
    nextKeep.set(key, keep.id);
    group.photos.forEach((photo) => nextMarked.delete(photo.id));
    group.photos.forEach((photo) => {
      if (photo.id !== keep.id) nextMarked.add(photo.id);
    });
  }

  return { markedIds: nextMarked, keepIds: nextKeep, skippedGroups, respectedGroups };
};
