/**
 * 感知哈希（dHash）与汉明距离。
 *
 * ## 算法本体在哪
 * 真正的算法在 `electron/lib/dhash.cjs` —— **主进程与渲染层共用同一份实现**。
 * 改造前两处各有一份手写副本，任一处被改动都会让同一张图算出不同哈希，
 * 而重复检测正是拿哈希互相比较的，于是会静默漏判或误判。
 *
 * ## 三级解码降级
 * 计算哈希需要先把图缩到 9x8，不同来源的解码能力不同，因此依次尝试：
 *   1. 渲染进程 `createImageBitmap` —— 并行解码，最快；
 *   2. 主进程 `nativeImage` —— 可复用已落盘缩略图，覆盖浏览器解不了的格式（HEIC 等）；
 *   3. 渲染进程 `<img>` + canvas —— SVG 等最后的兜底。
 * 本模块提供第 1、3 级；第 2 级由调用方经 `get-image-hashes` IPC 走主进程。
 *
 * HEIC 不在上面三级里：走 `getHeicImageHash` 的 WebCodecs 硬解（优先内嵌缩略图），
 * 避开主进程 libheif 软解（单张以秒计）。
 *
 * ## 跨会话复用
 * 哈希只取决于图片内容，因此按 `fileId` 记入 localStorage 索引（可再生缓存），
 * 重启后重复检测直接命中，不再解码 —— 冷启动后的第一次检测不再是最慢的一次。
 */

import { Photo } from '@/types';
import { createLruCache, type LruCache } from '@/lib/cache/cacheManager';
import { decodeHeicImage } from '@/lib/heic/heicDecode';
import { pmRawFileUrl } from '@/lib/fs/pathUtils';
import { HASH_WIDTH, HASH_HEIGHT, dHashFromRGBA } from '../../../electron/lib/dhash.cjs';

/** HEIC 内嵌缩略图通常 320×240；解码上限与缩略图缓存的基础档位保持一致 */
const HEIC_HASH_MAX_SIZE = 320;

type HashCanvas = OffscreenCanvas | HTMLCanvasElement;
type HashContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/**
 * 全局复用的 9x8 采样画布。
 *
 * 万级检测要画一万次、读一万次像素。逐张 `document.createElement('canvas')`
 * 会制造一万个画布与上下文（还有它们的回收），这部分分配/GC 与哈希本身无关。
 * 画布只有一块，但绘制与读取必须在同一个同步块内完成 —— 中间一旦 `await`，
 * 并发的另一张图就会把它覆盖。
 */
let hashCanvas: HashCanvas | null = null;
let hashContext: HashContext | null = null;

const getHashContext = (): HashContext | null => {
  if (hashContext) return hashContext;
  try {
    hashCanvas =
      typeof OffscreenCanvas !== 'undefined'
        ? new OffscreenCanvas(HASH_WIDTH, HASH_HEIGHT)
        : Object.assign(document.createElement('canvas'), {
            width: HASH_WIDTH,
            height: HASH_HEIGHT,
          });
    // willReadFrequently：这张画布只用于读回像素，别让浏览器把它放到 GPU 上再同步回读
    hashContext = hashCanvas.getContext('2d', { willReadFrequently: true });
  } catch {
    hashCanvas = null;
    hashContext = null;
  }
  return hashContext;
};

/** 把任意可绘制对象缩到 9x8 并算哈希；同步完成，失败返回 null */
const hashFromDrawable = (drawable: CanvasImageSource): string | null => {
  const context = getHashContext();
  if (!context) return null;
  context.drawImage(drawable, 0, 0, HASH_WIDTH, HASH_HEIGHT);
  return dHashFromRGBA(
    context.getImageData(0, 0, HASH_WIDTH, HASH_HEIGHT).data,
    HASH_WIDTH,
    HASH_HEIGHT
  );
};

/**
 * 改进的差异哈希(dHash)算法实现，对压缩和尺寸变化更鲁棒。
 * 走 `<img>` + canvas：兼容性最好（含 SVG），但需要先物化整张图。
 */
export const getImageHash = async (imageUrl: string): Promise<string> => {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'Anonymous';
    img.onload = () => {
      try {
        const hash = hashFromDrawable(img);
        if (hash) resolve(hash);
        else reject(new Error('Failed to get canvas context'));
      } catch (error) {
        reject(error);
      }
    };

    img.onerror = () => {
      reject(new Error(`Failed to load image`));
    };

    img.src = imageUrl;
  });
};

/**
 * 更快的 dHash：`createImageBitmap` 解码成位图后直接缩到 9x8，
 * 省掉物化整张 canvas 的步骤；解码本身在 Chromium 的工作线程上并行执行。
 *
 * 注意：`resizeWidth/resizeHeight` 只是缩小了输出位图，实测并不会让解码器按 9x8 解码
 * （原图仍按原分辨率解一遍），因此这张图的耗时主要由原图分辨率决定。
 *
 * 少数格式（SVG、部分 HEIC）不支持该路径，会抛错交由调用方兜底。
 */
export const getImageHashFast = async (imageUrl: string): Promise<string> => {
  const response = await fetch(imageUrl);
  if (!response.ok) throw new Error(`Failed to fetch image: ${response.status}`);
  const blob = await response.blob();

  const bitmap = await createImageBitmap(blob, {
    resizeWidth: HASH_WIDTH,
    resizeHeight: HASH_HEIGHT,
    // 用 medium 而非 low：9x8 的降采样跨度极大，过低质量会引入混叠噪声，
    // 使本不相似的图片哈希距离变小（假重复）
    resizeQuality: 'medium',
  });

  try {
    const hash = hashFromDrawable(bitmap);
    if (!hash) throw new Error('Failed to get canvas context');
    return hash;
  } finally {
    bitmap.close?.();
  }
};

/**
 * HEIC / HEIF 专用快速哈希：走渲染层 WebCodecs 硬解，**优先解容器内嵌的缩略图**。
 *
 * 为什么必须单独一条路：`pm://file` 对 HEIC 会触发主进程 libheif 软解并转成整张 JPEG
 * （实测 25MB 样张约 7 秒），而内嵌缩略图只有 320×240，VideoToolbox 约几十毫秒。
 * 同一条检测管线里，这两条路对万级 iPhone 图库是「几小时」与「几分钟」的差别。
 *
 * 拿不到缩略图时 `decodeHeicImage` 会退到主图硬解 —— 仍然远快于 libheif。
 */
export const canDecodeHeicInRenderer = (): boolean =>
  typeof VideoDecoder !== 'undefined' && typeof EncodedVideoChunk !== 'undefined';

export const getHeicImageHash = async (filePath: string): Promise<string> => {
  if (!canDecodeHeicInRenderer()) throw new Error('HEIC：当前环境不支持 WebCodecs');
  const response = await fetch(pmRawFileUrl(filePath));
  if (!response.ok) throw new Error(`HEIC：读取原文件失败（HTTP ${response.status}）`);

  const bytes = new Uint8Array(await response.arrayBuffer());
  // 静态引入：heicDisplay / heicThumbnail 已经把它带进主包，动态 import
  // 并不会产生独立 chunk（构建期会报 INEFFECTIVE_DYNAMIC_IMPORT），只多一次空转。
  const image = await decodeHeicImage(bytes, {
    maxSize: HEIC_HASH_MAX_SIZE,
    preferThumbnail: true,
  });
  try {
    const hash = hashFromDrawable(image.canvas);
    if (!hash) throw new Error('HEIC：哈希为空');
    return hash;
  } finally {
    // 画布持有整块位图；万级扫描时晚一步释放就会堆出几百 MB
    image.canvas.width = 0;
    image.canvas.height = 0;
  }
};

/** 十六进制字符 → 0–15；非法字符记 -1（`charCodeAt` 查表，比 `parseInt` 快一个量级） */
const HEX_VALUE = new Int8Array(128).fill(-1);
for (let value = 0; value < 16; value += 1) {
  HEX_VALUE[value < 10 ? 48 + value : 87 + value] = value; // 0-9 / a-f
  if (value >= 10) HEX_VALUE[55 + value] = value; // A-F
}

/** nibble 的置位数（0–15 → 0–4） */
const NIBBLE_POPCOUNT = new Uint8Array([0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4]);

/** 取第 index 位的 nibble：超出长度按 '0' 处理（与旧实现的 `hash[i] || '0'` 一致） */
const nibbleAt = (text: string, index: number): number => {
  if (index >= text.length) return 0;
  const code = text.charCodeAt(index);
  return code < 128 ? HEX_VALUE[code] : -1;
};

/** 16 位整数的置位数表：一次查表代替 16 次位移循环 */
const POPCOUNT16 = new Uint8Array(65536);
for (let i = 1; i < 65536; i += 1) POPCOUNT16[i] = POPCOUNT16[i >> 1] + (i & 1);

/**
 * 已解析的 64 bit 哈希：4 个 16 位字。
 *
 * 为什么需要这个类型：重复检测在万级图库上要做数十万到数百万次距离计算，
 * 每次都把 16 个十六进制字符重新解析一遍是纯粹的重复劳动。解析一次、复用多次，
 * 单次距离计算从「16 次字符解析 + 位循环」降到「4 次查表」。
 */
export type PackedHash = Uint16Array;

/**
 * 把 16 个十六进制字符打包成 4 个 16 位字。
 * 长度不是 16 或含非法字符时返回 null（调用方退回字符串版本，行为保持一致）。
 */
export const packHash = (hash: string): PackedHash | null => {
  if (hash.length !== 16) return null;
  const words = new Uint16Array(4);
  for (let word = 0; word < 4; word += 1) {
    const base = word * 4;
    const a = nibbleAt(hash, base);
    const b = nibbleAt(hash, base + 1);
    const c = nibbleAt(hash, base + 2);
    const d = nibbleAt(hash, base + 3);
    if (a < 0 || b < 0 || c < 0 || d < 0) return null;
    words[word] = (a << 12) | (b << 8) | (c << 4) | d;
  }
  return words;
};

/** 打包后的汉明距离：4 次异或 + 4 次查表 */
export const hammingDistancePacked = (a: PackedHash, b: PackedHash): number =>
  POPCOUNT16[a[0] ^ b[0]] +
  POPCOUNT16[a[1] ^ b[1]] +
  POPCOUNT16[a[2] ^ b[2]] +
  POPCOUNT16[a[3] ^ b[3]];

/**
 * 汉明距离：两个 16 进制哈希之间不同 bit 的数量。
 *
 * 必须逐字符解析后按位异或，不能按字符比较 —— 一个 nibble 差 1 bit 与差 4 bit
 * 在字符串比较里都是「不相等」，但相似度差了四倍。
 * 任一哈希缺失或含非法字符时返回 `MAX_SAFE_INTEGER`（视为最不相似）。
 */
export const hammingDistance = (hash1: string, hash2: string): number => {
  if (!hash1 || !hash2) return Number.MAX_SAFE_INTEGER;

  let distance = 0;
  const length = Math.max(hash1.length, hash2.length);

  for (let i = 0; i < length; i += 1) {
    const a = nibbleAt(hash1, i);
    const b = nibbleAt(hash2, i);
    if (a < 0 || b < 0) return Number.MAX_SAFE_INTEGER;
    distance += NIBBLE_POPCOUNT[a ^ b];
  }

  return distance;
};

/**
 * 哈希缓存以「路径 + 大小 + 修改时间」为 key。
 * 不每次检测前清空，重复检测可以增量复用。
 *
 * 必须限量：key 是完整磁盘路径（通常 60~120 字节），
 * 无上限时十万级图库会永久占用几十 MB 且不释放。
 * 这里用 LRU（命中刷新、超限逐项淘汰），淘汰只影响重算一次的代价。
 *
 * 上限取 5 万：跨会话索引（见下方 `seedHashesFromIndex`）一次最多接回 4 万条，
 * 若内存缓存比它小，接回过程中就会把自己刚塞进去的条目挤掉，等于白接。
 */
const HASH_CACHE_LIMIT = 50000;
export const imageHashCache = createLruCache<string, string>(
  'imageHash',
  HASH_CACHE_LIMIT,
  'sticky'
);

/** 清空指纹缓存：切换图库 / 释放内存时用 */
export const clearImageHashCache = (): void => imageHashCache.clear();

/** 缓存 key：优先用「路径 + 大小 + 修改时间」（文件换内容即失效），无路径时退回 id */
export const hashKeyOf = (photo: Photo): string =>
  photo.path
    ? `${photo.path}|${photo.size}|${photo.lastModified}`
    : `${photo.id}|${photo.lastModified}`;

/** 取哈希（命中缓存直接返回），失败返回 null —— 单张算不出哈希不该中断整轮检测 */
export const getHashWithCache = async (photo: Photo): Promise<string | null> => {
  const key = hashKeyOf(photo);
  const cached = imageHashCache.get(key);
  if (cached) return cached;

  // 优先用缩略图计算 dHash：解码成本远低于全尺寸图
  const source = photo.thumbnail || photo.url;
  if (!source) return null;

  try {
    const hash = await getImageHash(source);
    imageHashCache.set(key, hash);
    return hash;
  } catch {
    return null;
  }
};

// ---------------------------------------------------------------------------
// 跨会话哈希索引（按内容指纹复用，落 userData）
// ---------------------------------------------------------------------------
//
// 哈希是图片内容的纯函数：同一份文件只要没变，算一次就够了。
// 内存 LRU 只活到应用退出，重启后万级图库又要重新解码一遍 —— 冷启动后的
// 第一次重复检测因此总是「很慢」。这里把 `fileId → dHash` 交给主进程保管，
// 落在 `userData/hash-index.json`（与 `metadata-size-cache.json` 同一类派生数据）：
//
// - key 用 `fileId`（内容指纹）而不是路径：改名 / 移动后依然命中；
// - 内容变了 `fileId` 就变，旧条目自然失效，不需要额外的失效逻辑；
// - 这是**可再生缓存**：损坏、丢失、被用户删掉都只意味着重算，不承载任何用户数据；
// - 有上限且按写入顺序淘汰，不会无限增长；主进程写盘前会再过滤一遍。
//
// 为什么不再用 localStorage：约 2 MB 的索引接近渲染层配额，序列化会同步阻塞渲染线程，
// 而它不参与备份 / 迁移 / 诊断 —— 一个「重要却不受任何保护」的中间态。

/** 索引条数上限：4 万条约 2 MB；主进程按同一上限再裁一次 */
const HASH_INDEX_LIMIT = 40000;
/** 连续计算时不必每张都落盘：攒几秒再提交，避免反复序列化两兆 JSON */
const HASH_INDEX_FLUSH_DELAY = 3000;

/**
 * 解析索引载荷；损坏 / 版本不符一律当空表 —— 缓存坏了最多重算，不该阻断检测。
 *
 * 接受两种形态：主进程返回的 `{ v: 1, entries }` 对象，
 * 以及旧版 localStorage 里那份 JSON 字符串（升级后仍能读，便于手工迁移排查）。
 */
export const parseHashIndex = (payload: unknown): Map<string, string> => {
  const index = new Map<string, string>();
  let parsed: unknown = payload;
  if (typeof payload === 'string') {
    try {
      parsed = JSON.parse(payload);
    } catch {
      return index;
    }
  }
  if (!parsed || typeof parsed !== 'object') return index;

  const { v, entries } = parsed as { v?: unknown; entries?: unknown };
  if (v !== 1 || !entries || typeof entries !== 'object') return index;

  for (const [fileId, hash] of Object.entries(entries as Record<string, unknown>)) {
    // 只接受形如 16 位十六进制的哈希，避免把损坏条目带进距离计算
    if (fileId && typeof hash === 'string' && /^[0-9a-f]{16}$/i.test(hash)) {
      index.set(fileId, hash);
    }
  }
  return index;
};

/**
 * 进程内的索引副本。
 *
 * 用 `createLruCache` 而不是裸 Map + 手写淘汰：这是 AGENTS §4.6 的唯一淘汰实现要求，
 * 也顺带获得「写入即刷新最近使用、超限淘汰最旧」的语义。
 * 内存紧张时它可能被统一裁剪 —— 没关系，索引只是可再生缓存，缺的条目下次重算。
 */
let persistedHashIndex: LruCache<string, string> | null = null;
let hashIndexLoadPromise: Promise<void> | null = null;
let hashIndexFlushTimer: ReturnType<typeof setTimeout> | null = null;

const hashIndexBridge = (): Window['electronAPI'] | undefined =>
  typeof window !== 'undefined' ? window.electronAPI : undefined;

const getPersistedHashIndex = (): LruCache<string, string> => {
  if (!persistedHashIndex) {
    persistedHashIndex = createLruCache<string, string>('dHashIndex', HASH_INDEX_LIMIT, 'sticky');
  }
  return persistedHashIndex;
};

/** 把一批「fileId → 哈希」灌进索引；返回新增条数（已存在的位置不覆盖） */
const absorbHashEntries = (entries: Map<string, string>): number => {
  const index = getPersistedHashIndex();
  let added = 0;
  for (const [fileId, hash] of entries) {
    if (index.get(fileId) === hash) continue;
    index.set(fileId, hash);
    added += 1;
  }
  return added;
};

/**
 * 从主进程读回跨会话索引（每次会话一次）。
 *
 * 必须赶在 `seedHashesFromIndex` 之前 await：否则第一次检测会在空索引上跑，
 * 「命中缓存」的统计与 ETA 都是假的。读失败不抛，下次调用再试一次。
 */
export const loadHashIndex = (): Promise<void> => {
  if (hashIndexLoadPromise) return hashIndexLoadPromise;
  hashIndexLoadPromise = (async () => {
    const bridge = hashIndexBridge();
    if (!bridge) return;
    try {
      const result = await bridge.loadHashIndex();
      if (!result.ok) {
        hashIndexLoadPromise = null;
        return;
      }
      absorbHashEntries(parseHashIndex(result.data));
    } catch {
      // 读不出来就当没有缓存：接下来重算一遍即可
      hashIndexLoadPromise = null;
    }
  })();
  return hashIndexLoadPromise;
};

/** 可被 lookup 的最小接口：内存索引（LRU）与测试里的 Map 都满足 */
export interface HashLookup {
  get(key: string): string | undefined;
}

/**
 * 把索引里已有的指纹灌进内存缓存；返回接回的张数。
 * @param index 仅测试注入；默认读取跨会话索引（需先 `await loadHashIndex()`）
 */
export const seedHashesFromIndex = (
  photos: Photo[],
  index: HashLookup = getPersistedHashIndex()
): number => {
  let seeded = 0;
  for (const photo of photos) {
    if (!photo.fileId) continue;
    const key = hashKeyOf(photo);
    if (imageHashCache.has(key)) continue;
    const hash = index.get(photo.fileId);
    if (!hash) continue;
    imageHashCache.set(key, hash);
    seeded += 1;
  }
  return seeded;
};

const scheduleHashIndexFlush = (): void => {
  if (hashIndexFlushTimer !== null) return;
  hashIndexFlushTimer = setTimeout(() => {
    hashIndexFlushTimer = null;
    flushHashIndex();
  }, HASH_INDEX_FLUSH_DELAY);
};

/** 记录一条新算出的指纹；同一 fileId 重复写入时刷新其「最近使用」位置 */
export const rememberHashForFileId = (fileId: string | undefined, hash: string): void => {
  if (!fileId || !hash) return;
  const index = getPersistedHashIndex();
  if (index.get(fileId) === hash) return;
  index.set(fileId, hash);
  scheduleHashIndexFlush();
};

/** 立即落盘（检测结束 / 页面卸载时调用）；失败静默 —— 缓存丢了最多重算 */
export const flushHashIndex = (): void => {
  const index = getPersistedHashIndex();
  const bridge = hashIndexBridge();
  if (!bridge || index.size === 0) return;
  const entries = Object.fromEntries(index.entries());
  void bridge.saveHashIndex(entries).catch(() => {
    /* 写失败只意味着下次重新解码，不提示用户 */
  });
};
