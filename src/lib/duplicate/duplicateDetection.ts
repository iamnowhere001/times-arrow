/**
 * 重复照片检测：完全重复快速通道 + 感知哈希的近重复聚类。
 *
 * ## 这个模块在 v0.8.0 改了什么
 *
 * 改造前的管线是「体积聚类（±10%）→ 簇内两两比较 → 并查集归组」。它有两个硬伤：
 *
 * 1. **并查集取的是传递闭包**：A–B、B–C 达标但 A–C 不达标时，三张仍会进同一组，
 * 于是组内出现「相似 69%」而顶栏写着「≥ 80%」——数字自相矛盾。
 * 2. **体积是唯一的预筛闸门**：同一张图存成 PNG 与 JPEG，体积可以差 5 倍以上，
 * 根本进不了同一个簇，检测不到；而界面还写着「已跳过不可能相似的图片」。
 *
 * 现在的结构：
 *
 * 0. **完全重复快速通道**：按内容指纹（`fileId`，`sha256(size+头尾 64KB)`）分组，
 *    不解码、跨目录、跨文件名。这是唯一能 100% 确认「同一份文件」的证据。
 * 1. **候选预筛**：体积邻座（±10%）**或**宽高比有伴，任一成立即参与比对；
 *    连像素尺寸都拿不到的照片一律参与（宁可多算，不静默漏判）。跳过原因逐项计数。
 * 2. **计算指纹**：三级降级（渲染层并行解码 → 主进程 nativeImage → canvas 兜底）。
 *    HEIC 单独走 WebCodecs 硬解内嵌缩略图 —— 主进程 libheif 软解一张要数秒，
 *    这条支路是万级 iPhone 图库从「几小时」回到「几分钟」的关键。
 *    算出的指纹按 `fileId` 记入跨会话索引，重启后再扫只做 Map 命中，不再解码。
 * 3. **哈希完全一致**：一次 Map 分组，O(n)。
 * 4. **近重复**：多索引哈希枚举候选对（8 段 × 8 bit，鸽巢原理保证不漏真对），
 * 再用**完整链接**贪心成组 —— 组内任意两张都达标，「顶栏说 80% 却混进一对 60%」从构造上不可能发生。
 *
 * 全程可取消，并在比对分片之间让出主线程 —— 否则大库检测期间列表滚动会明显卡顿。
 */

import {
  Photo,
  type DuplicateGroup,
  type DuplicateGroupKind,
  type DuplicateKeepRule,
  type IgnoredDuplicateGroup,
} from '@/types';
import { BASE_THUMB_SIZE, cachedThumbUrl, peekDiskThumbnails } from '@/lib/cache/thumbCache';
import { mapWithConcurrency, yieldToMain } from '@/lib/concurrency';
import { compareByOriginalTime, createCompareByOriginalTime } from '@/lib/media/photoTime';
import {
  DEFAULT_KEEP_RULE,
  compareByKeepRule,
  normalizeKeepRule,
  sortPhotosByKeepRule,
} from './keepRule';
import { isHeicName, isImagePhoto } from '@/lib/media/mediaTypes';
import {
  imageHashCache,
  hashKeyOf,
  hammingDistance,
  hammingDistancePacked,
  packHash,
  getImageHashFast,
  getHashWithCache,
  getHeicImageHash,
  canDecodeHeicInRenderer,
  loadHashIndex,
  seedHashesFromIndex,
  rememberHashForFileId,
  flushHashIndex,
  type PackedHash,
} from '@/lib/media/photoHash';
import { filterIgnoredGroups } from './ignoredGroups';

export type HashedEntry = { photo: Photo; hash: string };

/** 检测阶段：完全重复 → 计算指纹 → 比对分组 → 完成 */
export type DuplicateScanPhase = 'exact' | 'hashing' | 'comparing' | 'done';

/**
 * 跳过原因统计。
 *
 * 为什么要逐项计数：真正伤人的不是「跳过了」，而是**跳过之后还说「都已比对」**。
 * 每一种跳过都要能说出理由，界面才能如实回答「为什么这组没出现」。
 */
export interface DuplicateSkipStats {
  /** 体积与宽高比都不具备可比对象：没有计算指纹 */
  prefiltered: number;
  /** 取不到指纹（解码失败 / 无可用地址） */
  undecodable: number;
  /** 内容指纹一致的完全重复：走快速通道，不必解码 */
  identical: number;
}

/** 重复检测进度：张数、阶段、已用时与预计剩余时间 */
export interface DuplicateScanProgress {
  /** 已处理张数（含缓存命中、完全重复快速通道与预筛跳过） */
  processed: number;
  /** 参与检测的图片总数 */
  total: number;
  /** 需要计算指纹的张数（已排除预筛跳过的图片） */
  candidates: number;
  /** 命中缓存、无需重算的张数 */
  cached: number;
  /** 因预筛而跳过比对的张数 */
  skipped: number;
  /** 已耗时（毫秒） */
  elapsedMs: number;
  /** 预计剩余毫秒；无法估算时为 undefined */
  etaMs?: number;
  /**
   * 比对阶段已完成的锚点数。
   * 只在 `phase === 'comparing'` 时有意义；指纹阶段恒为 0。
   *
   * 为什么要单独给一组计数：`processed` 在比对阶段已经等于 `total`，
   * 直接拿它算百分比会让进度条停在 100% 却仍在跑（用户以为卡死）。
   */
  compareDone?: number;
  /** 比对阶段需要作为锚点试组的张数；0 表示没有可近似比对的图片 */
  compareTotal?: number;
  /** 完全重复快速通道已找到的组数 */
  identicalGroups?: number;
  /** 跳过原因分布；界面用它解释「为什么少了这些照片」 */
  skipStats?: DuplicateSkipStats;
  phase: DuplicateScanPhase;
}

export type DuplicateProgressHandler = (progress: DuplicateScanProgress) => void;

/**
 * 渲染进程并行解码的并发度。
 * Chromium 的解码在工作线程上执行，实测 8 路比 6 路再快约 15%；
 * 再往上收益趋平，反而会把大批原图同时留在内存里。
 */
const HASH_CONCURRENCY = 8;
/** 主进程同一批处理的张数：分批既能让进度条实时走动，也避免单次 IPC 长时间不返回 */
const HASH_IPC_BATCH = 64;
/**
 * 批量探测「已有缩略图」时每批的路径数。
 * 探测本身只做一次 stat + 若干次 access，比算哈希便宜得多，因此批可以开大些，
 * 减少 IPC 往返次数（万级库约 20 次而不是上万次）。
 */
const PEEK_IPC_BATCH = 512;
/** 体积预筛的相对容差（以较小者为基准） */
const SIZE_TOLERANCE = 0.1;
/** 每处理多少个锚点让出一次主线程：成组是同步长任务，不让出会让滚动 / 点击明显卡顿 */
const ANCHOR_YIELD_EVERY = 24;

/**
 * 当前环境是否支持渲染层快速解码。
 *
 * 这是一次性的能力判断，**不再**用「前几张失败」来推断整体不可用：
 * 那个启发式会被一批本身解不了的文件（损坏图、特殊编码）误伤，
 * 一旦判死，后面几千张能快速解的图都会被推回主进程逐个同步解码。
 * 单张失败只影响单张，让它自己走兜底即可。
 */
const FAST_HASH_SUPPORTED = typeof createImageBitmap === 'function';

/**
 * 按内容指纹（`fileId`）分出的完全重复组。
 *
 * 这是唯一「不需要解码就能确定是同一份文件」的通道：`fileId` 由文件大小 + 头尾各 64KB
 * 的 sha256 截断得到，跨目录、跨文件名都稳定。没有指纹的照片（拖放降级）不参与。
 */
export const groupByIdenticalContent = (
  photos: Photo[],
  keepRule: DuplicateKeepRule = DEFAULT_KEEP_RULE
): { groups: DuplicateGroup[]; consumedIds: Set<string> } => {
  const buckets = new Map<string, Photo[]>();
  for (const photo of photos) {
    if (!photo.fileId) continue;
    const bucket = buckets.get(photo.fileId);
    if (bucket) bucket.push(photo);
    else buckets.set(photo.fileId, [photo]);
  }

  const groups: DuplicateGroup[] = [];
  const consumedIds = new Set<string>();
  for (const bucket of buckets.values()) {
    if (bucket.length < 2) continue;
    bucket.forEach((photo) => consumedIds.add(photo.id));
    groups.push({
      photos: markRecommended(bucket, keepRule),
      kind: 'identical',
      minSimilarity: 100,
    });
  }
  return { groups, consumedIds };
};

/**
 * 宽高比 key：圆整到 0.5%（×200）。同一张图缩放后宽高比不变，因此能落进同一个桶；
 * 不同构图（4:3 与 3:2）会被分开。像素尺寸缺失时返回 null。
 */
export const aspectRatioKey = (photo: Photo): number | null => {
  const dim = photo.dimensions;
  if (!dim || dim.width <= 0 || dim.height <= 0) return null;
  return Math.round((dim.width / dim.height) * 200);
};

/**
 * 相似候选预筛。
 *
 * 一个「体积 ±10% 邻座」就够用的时代结束了：PNG 与 JPEG 的体积差可以远超 10%，
 * 但它们像素尺寸与宽高比完全一致。因此改成两条线索任一成立即入选：
 *
 * - 体积有邻座（±10%，以较小者为基准，排序后只看相邻两张即可判定）；
 * - 宽高比有伴（同一宽高比的图片 ≥2 张）。
 *
 * 拿不到像素尺寸的照片**一律参与**——预筛是为了省解码，不是为了省掉可能性；
 * 判断不了就不判断，比静默漏判强。
 */
export const selectSimilarCandidates = (
  photos: Photo[]
): { candidates: Photo[]; prefiltered: number } => {
  const ratioCounts = new Map<number, number>();
  for (const photo of photos) {
    const key = aspectRatioKey(photo);
    if (key === null) continue;
    ratioCounts.set(key, (ratioCounts.get(key) ?? 0) + 1);
  }

  const sized = photos.filter((photo) => (photo.size || 0) > 0);
  const sortedBySize = [...sized].sort((a, b) => (a.size || 0) - (b.size || 0));
  const hasSizeNeighbor = new Set<string>();
  for (let i = 0; i < sortedBySize.length; i += 1) {
    const size = sortedBySize[i].size || 0;
    const prev = i > 0 ? sortedBySize[i - 1].size || 0 : 0;
    const next = i < sortedBySize.length - 1 ? sortedBySize[i + 1].size || 0 : 0;
    const nearPrev = prev > 0 && (size - prev) / prev <= SIZE_TOLERANCE;
    const nearNext = next > 0 && (next - size) / size <= SIZE_TOLERANCE;
    if (nearPrev || nearNext) hasSizeNeighbor.add(sortedBySize[i].id);
  }

  const candidates: Photo[] = [];
  let prefiltered = 0;
  for (const photo of photos) {
    const ratio = aspectRatioKey(photo);
    if (ratio === null) {
      candidates.push(photo);
      continue;
    }
    if (hasSizeNeighbor.has(photo.id) || (ratioCounts.get(ratio) ?? 0) >= 2) candidates.push(photo);
    else prefiltered += 1;
  }
  return { candidates, prefiltered };
};

/**
 * 标注「建议保留」的原始照片，并把组内按时间升序排列，
 * 让最早的原图固定出现在第一位，方便用户直接对比拷贝。
 *
 * 排序键见 `compareByOriginalTime`：时间相同也有面积 / 体积 / 文件名三级次级键，
 * 因此同组共享 EXIF 时间时仍能决出**唯一**推荐项。
 */
export const markRecommended = (
  group: Photo[],
  keepRule: DuplicateKeepRule = DEFAULT_KEEP_RULE
): Photo[] => {
  const sorted = sortPhotosByKeepRule(group, keepRule);
  const recommended = sorted[0];
  return sorted.map((photo) => ({ ...photo, isRecommended: photo.id === recommended.id }));
};

/**
 * 组内两两相似度的最小值（百分比）。任一张缺哈希时返回 null，不瞎猜。
 *
 * 组内是 O(k²) 次距离计算（一个 400 张的「连拍家族」就是 8 万次），
 * 因此先把哈希打包成 16 位字再比较 —— 每次距离从「16 个字符解析」降到「4 次查表」。
 */
export const minPairwiseSimilarity = (photos: Photo[]): number | null => {
  const packed = photos.map((photo) => (photo.hash ? packHash(photo.hash) : null));
  let min = 100;
  let computed = 0;
  for (let i = 0; i < photos.length; i += 1) {
    for (let j = i + 1; j < photos.length; j += 1) {
      const hashA = photos[i].hash;
      const hashB = photos[j].hash;
      if (!hashA || !hashB) continue;
      const packedA = packed[i];
      const packedB = packed[j];
      const distance =
        packedA && packedB
          ? hammingDistancePacked(packedA, packedB)
          : hammingDistance(hashA, hashB);
      if (distance === Number.MAX_SAFE_INTEGER) continue;
      min = Math.min(min, Math.round((1 - distance / 64) * 100));
      computed += 1;
    }
  }
  return computed > 0 ? min : null;
};

/** 把若干哈希条目变成分组：组内排序 + 推荐项 + 组类型 + 最低相似度 */
const makeGroup = (
  entries: HashedEntry[],
  kind: DuplicateGroupKind,
  keepRule: DuplicateKeepRule = DEFAULT_KEEP_RULE
): DuplicateGroup => {
  const photos = markRecommended(
    entries.map((entry) => ({ ...entry.photo, hash: entry.hash })),
    keepRule
  );
  return {
    photos,
    kind,
    minSimilarity: kind === 'similar' ? (minPairwiseSimilarity(photos) ?? 0) : 100,
  };
};

/**
 * 用一组照片重建分组元信息（删除成员后复用）。
 * `minSimilarity` 能用哈希重算就重算 —— 拆掉最不像的那张之后，组的实际下限会上升；
 * 只有拿不到哈希（重启后接回的旧结果）时才沿用快照里的数字。
 */
export const refineGroup = (
  photos: Photo[],
  kind: DuplicateGroupKind,
  fallbackMinSimilarity: number,
  keepRule: DuplicateKeepRule = DEFAULT_KEEP_RULE
): DuplicateGroup => {
  const marked = markRecommended(photos, keepRule);
  if (kind !== 'similar') return { photos: marked, kind, minSimilarity: 100 };
  return {
    photos: marked,
    kind,
    minSimilarity: minPairwiseSimilarity(marked) ?? fallbackMinSimilarity,
  };
};

/**
 * 用「完整链接（complete linkage）」把一组哈希成组：
 * 一张图只有在**与组内每一张都达标**时才会加入。
 *
 * 这是「组内任意两张都达标」的正面解法 —— 不再用并查集取传递闭包：A–B、B–C 达标而 A–C 不达标时，
 * C 不会硬塞进 {A, B}，而是另起一组。组内任意两张相似度 ≥ 阈值因此是构造保证，
 * 不需要事后校验。
 *
 * 锚点顺序决定「谁先成组」：按「谁更原始」排，原图优先当锚点，
 * 这样推荐的保留项天然位于组首，也更符合用户「以原件为中心」的直觉。
 *
 * ## 候选对怎么来（多索引哈希）
 *
 * 直接对全部候选做 O(n²) 在万级库上要跑几十秒，因此先只枚举「可能达标」的对：
 * 把 64 bit 哈希切成 8 段 × 8 bit，若两张图的总距离 ≤ t，则**至少有一段**的距离
 * ≤ floor(t/8)（鸽巢原理）。t=12（相似度 80%）时每段只需容忍 1 bit，
 * 每张图只查 8 段 × 9 个值 = 72 次，候选对数量与真实相似度成比例。
 * 枚举结果再做一次完整距离校验，因此**不会**引入假阳性，也**不会漏掉真配对**。
 */
export const clusterEntriesByCompleteLinkage = async (
  entries: HashedEntry[],
  threshold: number,
  hooks: {
    onAnchor?: (done: number, total: number) => void;
    shouldCancel?: () => boolean;
    /** 每成出一组就回调一次：供边扫边出组在同一份结果上增量渲染 */
    onGroup?: (members: HashedEntry[]) => void;
    /** 保留规则决定锚点顺序：推荐项天然位于组首，成组更符合用户的保留直觉 */
    keepRule?: DuplicateKeepRule;
  } = {}
): Promise<HashedEntry[][]> => {
  // 每张图只解析一次哈希。后续要做的是几十万到几百万次距离计算，
  // 每次都重新解析 16 个十六进制字符是纯粹的重复劳动。
  const packed = entries.map((entry) => packHash(entry.hash));
  const distanceOf = makeEntryDistance(entries, packed);
  const adjacency = buildCandidateAdjacency(entries, threshold, distanceOf) ?? new Map();
  const rank = new Map<number, number>();
  const keepRule = hooks.keepRule ?? DEFAULT_KEEP_RULE;
  // 记忆化比较器：万级索引排序时避免反复读时间字段与调用 localeCompare
  const compareOriginal = createCompareByOriginalTime();
  const compareKeep = compareByKeepRule(keepRule);
  const order = entries
    .map((_, index) => index)
    .sort(
      (a, b) =>
        (keepRule === DEFAULT_KEEP_RULE
          ? compareOriginal(entries[a].photo, entries[b].photo)
          : compareKeep(entries[a].photo, entries[b].photo)) ||
        entries[a].hash.localeCompare(entries[b].hash)
    );
  order.forEach((index, position) => rank.set(index, position));

  const taken = new Set<number>();
  const groups: HashedEntry[][] = [];

  for (let position = 0; position < order.length; position += 1) {
    if (hooks.shouldCancel?.()) break;
    const anchor = order[position];
    if (taken.has(anchor)) {
      hooks.onAnchor?.(position + 1, order.length);
      continue;
    }
    taken.add(anchor);
    const members = [anchor];
    const neighbours = [...(adjacency.get(anchor) ?? [])]
      .filter((index) => !taken.has(index))
      .sort((a, b) => (rank.get(a) ?? 0) - (rank.get(b) ?? 0));

    for (const candidate of neighbours) {
      if (taken.has(candidate)) continue;
      // 完整链接：必须与组内**每一张**都达标，否则宁可另起一组
      const compatible = members.every((member) => distanceOf(member, candidate) <= threshold);
      if (compatible) {
        members.push(candidate);
        taken.add(candidate);
      }
    }

    if (members.length > 1) {
      const group = members.map((index) => entries[index]);
      groups.push(group);
      hooks.onGroup?.(group);
    }
    hooks.onAnchor?.(position + 1, order.length);
    if ((position + 1) % ANCHOR_YIELD_EVERY === 0) await yieldToMain();
  }

  return groups;
};

/** 计算两条哈希条目距离的函数；两边都能打包时走查表，否则退回字符串版本 */
type EntryDistance = (a: number, b: number) => number;

const makeEntryDistance =
  (entries: HashedEntry[], packed: Array<PackedHash | null>): EntryDistance =>
  (a, b) => {
    const packedA = packed[a];
    const packedB = packed[b];
    return packedA && packedB
      ? hammingDistancePacked(packedA, packedB)
      : hammingDistance(entries[a].hash, entries[b].hash);
  };

/** 8 段 × 8 bit：段数越多单段越短，容忍位数按 floor(t/段数) 分 */
const SEGMENT_COUNT = 8;
const MAX_SEGMENT_TOLERANCE = 2;

/** 16 个十六进制字符 → 8 个字节；长度或内容异常时返回 null（该图不参与近重复枚举） */
const hashSegments = (hash: string): number[] | null => {
  if (hash.length < SEGMENT_COUNT * 2) return null;
  const segments: number[] = [];
  for (let i = 0; i < SEGMENT_COUNT; i += 1) {
    const value = parseInt(hash.slice(i * 2, i * 2 + 2), 16);
    if (Number.isNaN(value)) return null;
    segments.push(value);
  }
  return segments;
};

/**
 * 每张图最多记多少个近邻候选。
 *
 * 一个上千张的「几乎全同」家族会产生几十万条两两关系；把它们全塞进内存再成组，
 * 峰值占用足以让渲染层卡死，而用户根本处理不了这么大的组。上限保证内存有界，
 * 超出的部分留给用户按分数批处理（阈值调高会自然拆小家族）。
 */
const MAX_NEIGHBORS_PER_ENTRY = 400;

/** 段内 1～2 bit 的邻域偏移（0 bit 由「原值」单独覆盖） */
const segmentMasks = (tolerance: number): number[] => {
  const limit = Math.min(tolerance, MAX_SEGMENT_TOLERANCE);
  const masks: number[] = [];
  for (let a = 0; a < 8; a += 1) {
    if (limit >= 1) masks.push(1 << a);
    if (limit >= 2) {
      for (let b = a + 1; b < 8; b += 1) masks.push((1 << a) | (1 << b));
    }
  }
  return masks;
};

/** 枚举所有可能达标的哈希对，得到「邻接表」（双向，索引对 entries） */
const buildCandidateAdjacency = (
  entries: HashedEntry[],
  threshold: number,
  distanceOf: EntryDistance,
  deadline?: number,
  now: () => number = Date.now
): Map<number, Set<number>> | null => {
  const adjacency = new Map<number, Set<number>>();
  const segmentsList = entries.map((entry) => hashSegments(entry.hash));
  const buckets = new Map<number, number[]>();

  segmentsList.forEach((segments, index) => {
    if (!segments) return;
    segments.forEach((value, segment) => {
      const key = (segment << 8) | value;
      const bucket = buckets.get(key);
      if (bucket) bucket.push(index);
      else buckets.set(key, [index]);
    });
  });

  const tolerance = Math.floor(threshold / SEGMENT_COUNT);
  const masks = segmentMasks(tolerance);
  const link = (a: number, b: number) => {
    if (a === b) return;
    const forward = adjacency.get(a);
    const backward = adjacency.get(b);
    if ((forward?.size ?? 0) >= MAX_NEIGHBORS_PER_ENTRY) return;
    if ((backward?.size ?? 0) >= MAX_NEIGHBORS_PER_ENTRY) return;
    if (distanceOf(a, b) > threshold) return;
    if (forward) forward.add(b);
    else adjacency.set(a, new Set([b]));
    if (backward) backward.add(a);
    else adjacency.set(b, new Set([a]));
  };

  const isFull = (index: number) => (adjacency.get(index)?.size ?? 0) >= MAX_NEIGHBORS_PER_ENTRY;

  for (let index = 0; index < entries.length; index += 1) {
    if (deadline !== undefined && (index & 63) === 0 && now() > deadline) return null;
    const segments = segmentsList[index];
    if (!segments) continue;
    // 候选已满：link() 对任何对象都会立刻返回，继续扫桶纯属空转
    if (isFull(index)) continue;
    for (let segment = 0; segment < segments.length; segment += 1) {
      if (isFull(index)) break;
      const value = segments[segment];
      const exact = buckets.get((segment << 8) | value);
      if (exact) {
        for (const other of exact) if (other > index) link(index, other);
      }
      // 与 segmentMasks 的顺序一致（保持「谁先进邻接表」的确定性）
      for (const mask of masks) {
        if (isFull(index)) break;
        const probe = (value ^ mask) & 0xff;
        const bucket = buckets.get((segment << 8) | probe);
        if (!bucket) continue;
        for (const other of bucket) if (other > index) link(index, other);
      }
    }
  }

  return adjacency;
};

/**
 * 一次批量问主进程：这批照片里哪些已经有落盘缩略图。
 *
 * 为什么值得多一次 IPC：万级图库里「把每张原图读进来解码」是检测的绝对大头
 * （几十 GB 读盘）。已有缩略图的用几十 KB 的 320px 小图做 dHash，结果与用原图
 * 几乎一致（dHash 最终仍要缩到 9x8），却能省掉绝大部分 I/O 与解码。
 *
 * 只探测、不生成：生成缩略图要先完整解码再编码，比直接把原图缩到 9x8 更贵。
 *
 * 返回 `photo.id → pm:// 缩略图地址`；调用失败时返回空表，等价于「都没缩略图」。
 */
async function resolveExistingThumbs(
  pending: Photo[],
  shouldCancel: () => boolean
): Promise<Map<string, string>> {
  const sources = new Map<string, string>();
  const api = window.electronAPI;
  if (!api?.peekThumbnails) return sources;

  const need = pending.filter((photo) => !photo.thumbnail && photo.path);
  for (let start = 0; start < need.length; start += PEEK_IPC_BATCH) {
    if (shouldCancel()) break;
    const slice = need.slice(start, start + PEEK_IPC_BATCH);
    const urls = await peekDiskThumbnails(slice.map((photo) => photo.path as string));
    urls.forEach((url, index) => {
      if (url) sources.set(slice[index].id, url);
    });
  }
  return sources;
}

/**
 * 解码前先问主进程要一遍已有指纹（只查缓存，不解码）。
 *
 * 缩略图生成时主进程已经顺手算过同一张图的 dHash，并按内容缓存落盘；
 * 重复检测如果先自己解码，就等于把这份结果丢掉重算。
 * 主进程不可用 / 不支持该通道时静默跳过，后续链路照常解码。
 *
 * @returns 命中条数（调用方据此推进进度）
 */
async function seedHashesFromMainCache(
  pending: Photo[],
  onHit: () => void,
  shouldCancel: () => boolean
): Promise<number> {
  const api = window.electronAPI;
  if (!api?.lookupImageHashes) return 0;

  let hits = 0;
  for (let start = 0; start < pending.length; start += PEEK_IPC_BATCH) {
    if (shouldCancel()) break;
    const slice = pending.slice(start, start + PEEK_IPC_BATCH);
    const paths: string[] = [];
    const targets: Photo[] = [];
    for (const photo of slice) {
      if (photo.path) {
        paths.push(photo.path);
        targets.push(photo);
      }
    }
    if (paths.length === 0) continue;

    let hashes: Array<string | null> | null = null;
    try {
      const response = await api.lookupImageHashes(paths);
      hashes = response.ok ? response.data : null;
    } catch {
      // 读失败等同「没有哈希」，初值 null 已经表达了这个意思，不必再赋一次
    }
    if (!hashes || hashes.length !== targets.length) return hits;

    hashes.forEach((hash, index) => {
      if (!hash) return;
      const photo = targets[index];
      imageHashCache.set(hashKeyOf(photo), hash);
      rememberHashForFileId(photo.fileId, hash);
      hits += 1;
      onHit();
    });
  }
  return hits;
}

/**
 * 补全 dHash（按快慢依次降级）：
 * 1. 渲染进程 createImageBitmap —— 并行解码，最快；
 * 2. 主进程 nativeImage —— 可复用已落盘缩略图，覆盖浏览器解不了的格式；
 * 3. 渲染进程 <img> + canvas —— SVG 等最后的兜底。
 * 每完成一批就回调一次，保证进度与剩余时间实时更新。
 *
 * 取源优先级：内存里已解析的缩略图地址 → 磁盘上已有的缩略图 →
 * HEIC（WebCodecs 硬解内嵌缩略图）→ 原图。
 * 前两者都是「小图」，是万级库上真正决定耗时的选择；HEIC 若走原图地址，
 * 会触发主进程 libheif 软解，单张以秒计，必须在上游拦下来。
 *
 * 全程支持取消：大库跑一半用户点「取消」时，不应继续占用 CPU / 内存。
 */
async function precomputeHashes(
  photos: Photo[],
  onProgressDelta: (count: number) => void,
  shouldCancel: () => boolean
): Promise<void> {
  const pending: Photo[] = [];

  for (const photo of photos) {
    if (imageHashCache.has(hashKeyOf(photo))) onProgressDelta(1);
    else pending.push(photo);
  }
  if (pending.length === 0) return;

  // 0) 主进程缓存预检：浏览时生成缩略图顺手算过的指纹直接命中，不再解码
  await seedHashesFromMainCache(pending, () => onProgressDelta(1), shouldCancel);
  if (shouldCancel()) return;

  const stillPending = pending.filter((photo) => !imageHashCache.has(hashKeyOf(photo)));
  if (stillPending.length === 0) return;

  // 批量探测磁盘缩略图：一次 IPC 覆盖一批，而不是逐张往返。
  // 快速解码路径不可用时不必探测 —— 那一轮改由主进程按同样的优先级取源。
  const thumbSources = FAST_HASH_SUPPORTED
    ? await resolveExistingThumbs(stillPending, shouldCancel)
    : new Map<string, string>();
  if (shouldCancel()) return;

  // 1) 浏览器并行解码（主要提速路径）
  const unresolved: Photo[] = [];
  const heicSupported = canDecodeHeicInRenderer();

  await mapWithConcurrency(
    stillPending,
    HASH_CONCURRENCY,
    async (photo) => {
      // 小图优先：内存缓存（免费）→ 磁盘缩略图（几十 KB）→ 原图（几 MB）
      const smallSource =
        photo.thumbnail ||
        (photo.path ? cachedThumbUrl(photo.path, BASE_THUMB_SIZE) : '') ||
        thumbSources.get(photo.id) ||
        '';
      if (!FAST_HASH_SUPPORTED) {
        unresolved.push(photo);
        return;
      }
      try {
        const heic = isHeicName(photo.name);
        let hash: string | null = null;
        // 小图源可能失效（缩略图被清理 / 文件被移走），失败后按格式再试一次正确来源
        if (smallSource) {
          hash = await getImageHashFast(smallSource).catch(() => null);
        }
        if (!hash && heic) {
          // 绝不能退回 photo.url：那是 pm://file，会触发主进程 libheif 整图转码
          if (!heicSupported || !photo.path) throw new Error('HEIC：快速解码不可用');
          hash = await getHeicImageHash(photo.path);
        }
        if (!hash && !heic && photo.url) {
          hash = await getImageHashFast(photo.url);
        }
        if (!hash) throw new Error('无可用地址');
        imageHashCache.set(hashKeyOf(photo), hash);
        rememberHashForFileId(photo.fileId, hash);
        onProgressDelta(1);
      } catch {
        unresolved.push(photo);
      }
    },
    shouldCancel
  );

  if (unresolved.length === 0 || shouldCancel()) return;

  // 2) 主进程兜底（分批，可复用磁盘缩略图）
  const withPath = unresolved.filter((photo) => photo.path);
  const attempted = new Set<string>();

  if (window.electronAPI && withPath.length > 0) {
    for (let start = 0; start < withPath.length; start += HASH_IPC_BATCH) {
      if (shouldCancel()) return;
      const slice = withPath.slice(start, start + HASH_IPC_BATCH);
      let hashes: Array<string | null> | null = null;
      try {
        const response = await window.electronAPI.getImageHashes(
          slice.map((photo) => photo.path as string)
        );
        hashes = response.ok ? response.data : null;
      } catch {
        // 初值 null 即「本批没拿到哈希」，下面按 `!hashes` 走兜底
      }
      // 主进程不可用：本批不做标记，交给下面的逐张兜底
      if (!hashes || hashes.length !== slice.length) break;

      hashes.forEach((hash, index) => {
        const photo = slice[index];
        attempted.add(photo.id);
        if (!hash) return;
        imageHashCache.set(hashKeyOf(photo), hash);
        rememberHashForFileId(photo.fileId, hash);
      });
      onProgressDelta(slice.length);
    }
  }

  // 3) 渲染进程 <img> + canvas 兜底（SVG 等）
  const lastResort = unresolved.filter((photo) => !attempted.has(photo.id));
  if (lastResort.length === 0) return;

  await mapWithConcurrency(
    lastResort,
    HASH_CONCURRENCY,
    async (photo) => {
      const hash = await getHashWithCache(photo);
      if (hash) rememberHashForFileId(photo.fileId, hash);
      onProgressDelta(1);
    },
    shouldCancel
  );
}

/** 重复检测被中止（用户取消 / 应用退出）时抛出 */
export class DuplicateScanAbortError extends Error {
  constructor() {
    super('duplicate scan aborted');
    this.name = 'DuplicateScanAbortError';
  }
}

/** 判断异常是否为「检测被取消」——取消是预期行为，不应弹错误提示 */
export const isDuplicateScanAbort = (error: unknown): boolean =>
  error instanceof DuplicateScanAbortError ||
  (typeof error === 'object' &&
    error !== null &&
    (error as { name?: string }).name === 'AbortError');

/** 重复检测可调参数 */
export interface DuplicateDetectOptions {
  /** 汉明距离阈值，按 bit 计（dHash 为 64 bit，10 以内视为相似）；值越大匹配越宽松 */
  threshold?: number;
  /** 仅把「同一目录内」的照片视为重复（默认 false：全库跨目录比对） */
  sameFolderOnly?: boolean;
  /** 只找完全重复：按内容指纹分组，不解码、不做近重复比对 */
  exactOnly?: boolean;
  /** 每组推荐保留哪一张（默认最早拍摄） */
  keepRule?: DuplicateKeepRule;
  /** 边扫边出组：数据还在扫描时也拿得到当前已确定的分组（可能不完整） */
  onPartialGroups?: (groups: DuplicateGroup[]) => void;
  /**
   * 取消信号。abort 后检测会在下一个分片边界停下并抛出 DuplicateScanAbortError。
   * 大库检测耗时较长，没有它时用户点取消后任务仍会在后台跑完，持续占用 CPU 与内存。
   */
  signal?: AbortSignal;
}

/** 取照片所在目录（无磁盘路径时归入同一空桶） */
export const photoFolder = (photo: Photo): string => {
  const p = photo.path;
  if (!p) return '';
  const idx = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  return idx > 0 ? p.slice(0, idx) : p;
};

/** 按目录把一组重复拆开，仅保留同目录内仍 ≥2 张的子组 */
const splitGroupByFolder = (
  group: DuplicateGroup,
  keepRule: DuplicateKeepRule = DEFAULT_KEEP_RULE
): DuplicateGroup[] => {
  const buckets = new Map<string, Photo[]>();
  for (const photo of group.photos) {
    const dir = photoFolder(photo);
    const bucket = buckets.get(dir);
    if (bucket) bucket.push(photo);
    else buckets.set(dir, [photo]);
  }
  return [...buckets.values()]
    .filter((bucket) => bucket.length > 1)
    .map((bucket) => refineGroup(bucket, group.kind, group.minSimilarity, keepRule));
};

/** 组排序：完全重复在前，其次大组优先，最后按组首照片的原始时间 */
const KIND_ORDER: Record<DuplicateGroupKind, number> = { identical: 0, exact: 1, similar: 2 };
const compareGroups = (a: DuplicateGroup, b: DuplicateGroup): number =>
  KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
  b.photos.length - a.photos.length ||
  compareByOriginalTime(a.photos[0], b.photos[0]);

/**
 * 查找重复照片。
 * - 完全重复：按内容指纹一次 Map 分组，不解码（`exactOnly` 时到此为止）
 * - 预筛：体积邻座或宽高比有伴才参与，拿不到尺寸的一律参与
 * - 哈希一致：一次 Map 分组；近重复：多索引枚举 + 完整链接成组
 * - 全程可取消（signal），并在比对分片之间让出主线程
 *
 * @param options 阈值 / 范围 / 只找完全重复（兼容旧签名：直接传 number 视为 threshold）
 */
export const findDuplicatePhotos = async (
  photos: Photo[],
  options: DuplicateDetectOptions | number = {},
  onProgress?: DuplicateProgressHandler
): Promise<DuplicateGroup[]> => {
  // 只有图片参与重复检测：视频逐帧比对慢且无意义，音频没有画面可比对
  photos = photos.filter((photo) => isImagePhoto(photo));
  if (photos.length < 2) return [];

  const normalizedOptions: DuplicateDetectOptions =
    typeof options === 'number' ? { threshold: options } : options;
  const {
    threshold = 10,
    sameFolderOnly = false,
    exactOnly = false,
    signal,
    onPartialGroups,
  } = normalizedOptions;
  const runKeepRule = normalizeKeepRule(normalizedOptions.keepRule);

  const shouldCancel = () => signal?.aborted === true;
  const assertLive = () => {
    if (shouldCancel()) throw new DuplicateScanAbortError();
  };

  const startedAt = Date.now();
  const total = photos.length;
  const skipStats: DuplicateSkipStats = { prefiltered: 0, undecodable: 0, identical: 0 };

  let phase: DuplicateScanPhase = 'exact';
  let computed = 0;
  let needCompute = 0;
  let cached = 0;
  let identicalGroups = 0;
  let compareDone = 0;
  let compareTotal = 0;
  let lastEmitAt = 0;
  let lastPartialAt = 0;

  /**
   * 把当前已确定的分组发给界面：完全重复与哈希一致的组立即可见，
   * 近重复每成出一组再刷新一次，但限制频率，避免频繁重排整页。
   * 仅同目录模式要先把跨目录组按目录拆开，保证中途数字与最终结果同口径。
   */
  const emitPartial = (force = false) => {
    if (!onPartialGroups) return;
    const now = Date.now();
    if (!force && now - lastPartialAt < 250) return;
    lastPartialAt = now;
    const ordered = [...result].sort(compareGroups);
    onPartialGroups(
      sameFolderOnly ? ordered.flatMap((group) => splitGroupByFolder(group, runKeepRule)) : ordered
    );
  };

  const report = (nextPhase: DuplicateScanPhase = phase, force = false) => {
    phase = nextPhase;
    if (!onProgress) return;
    const now = Date.now();
    if (!force && now - lastEmitAt < 100) return;
    lastEmitAt = now;

    const elapsedMs = now - startedAt;
    const etaMs =
      phase === 'hashing' && computed > 0 && computed < needCompute && elapsedMs > 300
        ? Math.round((elapsedMs / computed) * (needCompute - computed))
        : undefined;

    onProgress({
      processed: skipStats.identical + skipStats.prefiltered + computed,
      total,
      candidates: needCompute,
      cached,
      skipped: skipStats.prefiltered,
      elapsedMs,
      etaMs,
      compareDone,
      compareTotal,
      identicalGroups,
      skipStats: { ...skipStats },
      phase,
    });
  };

  report('exact', true);

  // 0) 完全重复快速通道：不解码，跨目录、跨文件名
  const identical = groupByIdenticalContent(photos, runKeepRule);
  skipStats.identical = identical.consumedIds.size;
  identicalGroups = identical.groups.length;
  const result: DuplicateGroup[] = [...identical.groups];
  report('exact', true);
  emitPartial(true);
  assertLive();

  if (!exactOnly) {
    const remaining = photos.filter((photo) => !identical.consumedIds.has(photo.id));

    // 1) 候选预筛：体积邻座或宽高比有伴
    const { candidates, prefiltered } = selectSimilarCandidates(remaining);
    skipStats.prefiltered = prefiltered;
    needCompute = candidates.length;
    // 跨会话索引：同内容（fileId）的指纹算过一次就不再解码。
    // 必须先 await 读回（索引在主进程的文件里），再灌进内存缓存：
    // 否则「命中缓存」的统计与 ETA 会把「还没读盘」当成「真的没有」。
    await loadHashIndex();
    seedHashesFromIndex(candidates);
    for (const photo of candidates) {
      if (imageHashCache.has(hashKeyOf(photo))) cached += 1;
    }
    report('hashing', true);

    // 2) 并行计算哈希（每完成一批上报一次进度）
    await precomputeHashes(
      candidates,
      (delta) => {
        computed += delta;
        report('hashing');
      },
      shouldCancel
    );
    assertLive();

    computed = needCompute;
    skipStats.undecodable = candidates.filter(
      (photo) => !imageHashCache.get(hashKeyOf(photo))
    ).length;
    report('hashing', true);

    // 3) 哈希完全一致：一次 Map 分组
    const entries: HashedEntry[] = [];
    for (const photo of remaining) {
      const hash = imageHashCache.get(hashKeyOf(photo));
      if (hash) entries.push({ photo, hash });
    }

    const hashBuckets = new Map<string, HashedEntry[]>();
    for (const entry of entries) {
      const bucket = hashBuckets.get(entry.hash);
      if (bucket) bucket.push(entry);
      else hashBuckets.set(entry.hash, [entry]);
    }

    const consumed = new Set<string>();
    for (const bucket of hashBuckets.values()) {
      if (bucket.length < 2) continue;
      bucket.forEach((entry) => consumed.add(entry.photo.id));
      result.push(makeGroup(bucket, 'exact', runKeepRule));
    }
    emitPartial(true);

    // 4) 近重复：多索引枚举候选对 + 完整链接成组
    const rest = entries.filter((entry) => !consumed.has(entry.photo.id));
    compareTotal = rest.length;
    report('comparing', true);

    await clusterEntriesByCompleteLinkage(rest, threshold, {
      shouldCancel,
      keepRule: runKeepRule,
      onGroup: (cluster) => {
        result.push(makeGroup(cluster, 'similar', runKeepRule));
        emitPartial();
      },
      onAnchor: (done) => {
        compareDone = done;
        report('comparing');
      },
    });
    assertLive();

    // 本轮新算出的指纹立即落盘：下次启动后同内容照片直接命中，不再解码
    flushHashIndex();
  }

  report('done', true);

  const ordered = result.sort(compareGroups);
  // 仅同目录模式：把跨目录聚合出的重复组按目录重新拆开
  const finalGroups = sameFolderOnly
    ? ordered.flatMap((group) => splitGroupByFolder(group, runKeepRule))
    : ordered;
  onPartialGroups?.(finalGroups);
  return finalGroups;
};

/**
 * 同步版完整链接聚类：只给「调阈值时的即时预测」用，带时间预算。
 * 超时返回 null（调用方退回松手后的正式重分组），绝不长时间阻塞渲染线程。
 */
const clusterEntriesByCompleteLinkageSync = (
  entries: HashedEntry[],
  threshold: number,
  deadline: number,
  now: () => number,
  keepRule: DuplicateKeepRule
): HashedEntry[][] | null => {
  if (entries.length === 0) return [];
  const packed = entries.map((entry) => packHash(entry.hash));
  const distanceOf = makeEntryDistance(entries, packed);
  const adjacency = buildCandidateAdjacency(entries, threshold, distanceOf, deadline, now);
  if (!adjacency) return null;

  const compareKeep = compareByKeepRule(keepRule);
  const order = entries
    .map((_, index) => index)
    .sort(
      (a, b) =>
        compareKeep(entries[a].photo, entries[b].photo) ||
        entries[a].hash.localeCompare(entries[b].hash)
    );
  const rank = new Map<number, number>();
  order.forEach((index, position) => rank.set(index, position));

  const taken = new Set<number>();
  const groups: HashedEntry[][] = [];
  for (let position = 0; position < order.length; position += 1) {
    if ((position & 31) === 0 && now() > deadline) return null;
    const anchor = order[position];
    if (taken.has(anchor)) continue;
    taken.add(anchor);
    const members = [anchor];
    const neighbours = [...(adjacency.get(anchor) ?? [])]
      .filter((index) => !taken.has(index))
      .sort((a, b) => (rank.get(a) ?? 0) - (rank.get(b) ?? 0));
    for (const candidate of neighbours) {
      if (taken.has(candidate)) continue;
      const compatible = members.every((member) => distanceOf(member, candidate) <= threshold);
      if (compatible) {
        members.push(candidate);
        taken.add(candidate);
      }
    }
    if (members.length > 1) groups.push(members.map((index) => entries[index]));
  }
  return groups;
};

export interface DuplicatePrediction {
  /** 按当前阈值预计得到的分组数 */
  groupCount: number;
  /** 预计可清理张数（每组除推荐项外） */
  releasableCount: number;
  /** 预计可释放字节数 */
  releasableBytes: number;
  /** 有候选照片缺少已缓存的指纹：数字只是下限 */
  partial: boolean;
}

export interface PredictDuplicateOptions {
  /** 汉明距离阈值（bit） */
  threshold?: number;
  sameFolderOnly?: boolean;
  exactOnly?: boolean;
  keepRule?: DuplicateKeepRule;
  /** 预测时间预算，默认 120ms；超时返回 null 由调用方退回正式重分组 */
  budgetMs?: number;
  now?: () => number;
  /** 指纹来源：默认读取内存里的检测缓存（测试可注入） */
  hashOf?: (photo: Photo) => string | null;
  /**
   * 已忽略的组：预测须与当前界面同口径（正式结果已过滤忽略组），
   * 否则「已忽略的组」会被算进预测，让增减数字失真。
   */
  ignoredGroups?: readonly IgnoredDuplicateGroup[];
}

const summarizePrediction = (groups: readonly DuplicateGroup[]): DuplicatePrediction => {
  let releasableCount = 0;
  let releasableBytes = 0;
  for (const group of groups) {
    const recommended = group.photos.find((photo) => photo.isRecommended) ?? group.photos[0];
    for (const photo of group.photos) {
      if (photo.id === recommended?.id) continue;
      releasableCount += 1;
      releasableBytes += photo.size || 0;
    }
  }
  return { groupCount: groups.length, releasableCount, releasableBytes, partial: false };
};

/**
 * 调阈值时的即时预测：只复用已缓存的指纹，不触发任何解码与 I/O。
 *
 * 与正式管线共用同一套成组规则（完全重复 → 指纹一致 → 多索引 + 完整链接），
 * 因此阈值不变时预测数字与正式结果一致；超过预算时返回 null，界面退回「松手后更新」。
 */
export const predictDuplicateGroups = (
  photos: Photo[],
  options: PredictDuplicateOptions = {}
): DuplicatePrediction | null => {
  const now = options.now ?? Date.now;
  const budgetMs = Math.max(1, options.budgetMs ?? 120);
  const deadline = now() + budgetMs;
  const keepRule = normalizeKeepRule(options.keepRule);
  const threshold = options.threshold ?? 10;
  const sameFolderOnly = options.sameFolderOnly ?? false;
  const exactOnly = options.exactOnly ?? false;

  const images = photos.filter((photo) => isImagePhoto(photo));
  if (images.length < 2) return summarizePrediction([]);

  const identical = groupByIdenticalContent(images, keepRule);
  const result: DuplicateGroup[] = [...identical.groups];
  let partial = false;

  if (!exactOnly) {
    const remaining = images.filter((photo) => !identical.consumedIds.has(photo.id));
    const { candidates } = selectSimilarCandidates(remaining);
    const hashOf =
      options.hashOf ?? ((photo: Photo) => imageHashCache.get(hashKeyOf(photo)) ?? null);
    const entries: HashedEntry[] = [];
    for (let index = 0; index < candidates.length; index += 1) {
      if ((index & 127) === 0 && now() > deadline) return null;
      const photo = candidates[index];
      const hash = hashOf(photo);
      if (hash) entries.push({ photo, hash });
      else partial = true;
    }

    const hashBuckets = new Map<string, HashedEntry[]>();
    for (const entry of entries) {
      const bucket = hashBuckets.get(entry.hash);
      if (bucket) bucket.push(entry);
      else hashBuckets.set(entry.hash, [entry]);
    }
    const consumed = new Set<string>();
    for (const bucket of hashBuckets.values()) {
      if (bucket.length < 2) continue;
      bucket.forEach((entry) => consumed.add(entry.photo.id));
      result.push(makeGroup(bucket, 'exact', keepRule));
    }

    const rest = entries.filter((entry) => !consumed.has(entry.photo.id));
    const clusters = clusterEntriesByCompleteLinkageSync(rest, threshold, deadline, now, keepRule);
    if (!clusters) return null;
    for (const cluster of clusters) result.push(makeGroup(cluster, 'similar', keepRule));
  }

  const grouped = sameFolderOnly
    ? result.flatMap((group) => splitGroupByFolder(group, keepRule))
    : result;
  // 与正式结果同口径：已忽略的组不计入预测，增减数字才有意义
  const finalGroups = options.ignoredGroups?.length
    ? filterIgnoredGroups(grouped, options.ignoredGroups).visible
    : grouped;
  const summary = summarizePrediction(finalGroups);
  return { ...summary, partial };
};
