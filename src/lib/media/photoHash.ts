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
 *   1. 渲染进程 `createImageBitmap` —— 解码期直接缩放到 9x8，并行执行，最快；
 *   2. 主进程 `nativeImage` —— 可复用已落盘缩略图，覆盖浏览器解不了的格式（HEIC 等）；
 *   3. 渲染进程 `<img>` + canvas —— SVG 等最后的兜底。
 * 本模块提供第 1、3 级；第 2 级由调用方经 `get-image-hashes` IPC 走主进程。
 */

import { Photo } from '@/types';
import { createLruCache } from '@/lib/cache/cacheManager';
import { HASH_WIDTH, HASH_HEIGHT, dHashFromRGBA } from '../../../electron/lib/dhash.cjs';

/** 由 9x8 的 RGBA 像素计算 64 bit dHash（十六进制） */
const dHashFromPixels = (data: Uint8ClampedArray): string => {
  const hash = dHashFromRGBA(data, HASH_WIDTH, HASH_HEIGHT);
  if (!hash) {
    throw new Error(
      `dHash 输入尺寸不合法：期望 ${HASH_WIDTH * HASH_HEIGHT * 4} 字节，实际 ${data?.length ?? 0}`
    );
  }
  return hash;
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
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Failed to get canvas context'));
        return;
      }

      canvas.width = HASH_WIDTH;
      canvas.height = HASH_HEIGHT;
      ctx.drawImage(img, 0, 0, HASH_WIDTH, HASH_HEIGHT);

      resolve(dHashFromPixels(ctx.getImageData(0, 0, HASH_WIDTH, HASH_HEIGHT).data));
    };

    img.onerror = () => {
      reject(new Error(`Failed to load image`));
    };

    img.src = imageUrl;
  });
};

/**
 * 更快的 dHash：用 createImageBitmap 让浏览器在「解码阶段」就把图像缩到 9x8，
 * 不再物化整张全尺寸位图。相比「完整解码 → canvas 缩小」可快数倍，
 * 且 Chromium 的解码在工作线程上并行执行，几千张时是主要的提速点。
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
    const canvas = document.createElement('canvas');
    canvas.width = HASH_WIDTH;
    canvas.height = HASH_HEIGHT;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Failed to get canvas context');

    ctx.drawImage(bitmap, 0, 0, HASH_WIDTH, HASH_HEIGHT);
    return dHashFromPixels(ctx.getImageData(0, 0, HASH_WIDTH, HASH_HEIGHT).data);
  } finally {
    bitmap.close?.();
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
 */
const HASH_CACHE_LIMIT = 20000;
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
