'use strict';

/**
 * 内容指纹：给「哪张照片是同一份文件」一个与路径无关的答案。
 *
 * 取舍：不读整份文件（大视频读全量会把导入拖垮），取 size + 头尾各 64KB
 * 做 sha256，再截 128 bit。小文件（≤128KB）等价于全量哈希。
 * 这不是加密哈希用途，也不需要抗碰撞攻击 —— 它只用于本机图库去重身份，
 * 128 bit 对十万级文件足够。同一张图存成 JPEG / PNG 会拿到**不同** id，
 * 这是刻意的：感知相似由 dHash 负责，身份判定要精确。
 */

const fs = require('fs');
const { createHash } = require('crypto');

const SAMPLE_BYTES = 64 * 1024;
const ID_LENGTH = 32;

/**
 * 单个文件的内容指纹；文件不存在 / 读失败返回 null（调用方决定如何降级）。
 *
 * `knownStats` 只用来省掉一次重复 stat：启动索引缓存已经 stat 过、并据此查过缓存，
 * 不必为了拿体积再问一次文件系统。省略时行为与原来完全一致。
 */
async function computeFileFingerprint(filePath, knownStats) {
  const sample = await computeFileFingerprintWithSample(filePath, knownStats);
  return sample ? sample.id : null;
}

/**
 * 与 `computeFileFingerprint` 同一个算法，但把**已读到的文件头**一并返回。
 *
 * 导入链路接下来就要用同一段头部解析尺寸 / EXIF / 拍摄时间。分开调用会把
 * 头 64 KB 读两遍（几万张照片就是几百 MB 白读），这里只读一遍、两边复用。
 * 返回的 `head` 最多 `SAMPLE_BYTES` 字节（小文件则是整个文件）。
 *
 * 返回 `{ id, stats, head }`；文件不存在 / 读失败返回 null。
 */
async function computeFileFingerprintWithSample(filePath, knownStats) {
  if (typeof filePath !== 'string' || !filePath) return null;

  let stat;
  try {
    stat = knownStats ?? (await fs.promises.stat(filePath));
  } catch {
    return null;
  }
  if (!stat.isFile()) return null;

  const size = stat.size;
  const hash = createHash('sha256');
  hash.update(`size:${size}\0`);

  let handle;
  let head;
  try {
    handle = await fs.promises.open(filePath, 'r');
    if (size <= SAMPLE_BYTES * 2) {
      head = Buffer.allocUnsafe(Math.max(size, 0));
      const { bytesRead } = await handle.read(head, 0, head.length, 0);
      head = head.subarray(0, bytesRead);
      hash.update(head);
    } else {
      head = Buffer.allocUnsafe(SAMPLE_BYTES);
      const headRead = await handle.read(head, 0, SAMPLE_BYTES, 0);
      head = head.subarray(0, headRead.bytesRead);
      hash.update(head);

      const tail = Buffer.allocUnsafe(SAMPLE_BYTES);
      const tailRead = await handle.read(tail, 0, SAMPLE_BYTES, size - SAMPLE_BYTES);
      hash.update(tail.subarray(0, tailRead.bytesRead));
    }
  } catch {
    return null;
  } finally {
    if (handle) {
      try {
        await handle.close();
      } catch {
        /* 已关闭，无需处理 */
      }
    }
  }

  return { id: hash.digest('hex').slice(0, ID_LENGTH), stats: stat, head };
}

/** 批量计算，带受控并发；返回 path → id，算不出的路径不出现在结果里 */
async function computeFileFingerprints(paths, concurrency = 8) {
  const queue = [...new Set((paths ?? []).filter((p) => typeof p === 'string' && p))];
  const result = {};
  if (queue.length === 0) return result;

  let cursor = 0;
  const worker = async () => {
    while (cursor < queue.length) {
      const index = cursor;
      cursor += 1;
      const filePath = queue[index];
      // 每个 worker 内部串行领取任务、worker 之间并行；刻意不一次性铺开，
      // 避免同时打开几千个文件句柄。
      // eslint-disable-next-line no-await-in-loop
      const id = await computeFileFingerprint(filePath);
      if (id) result[filePath] = id;
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, worker));
  return result;
}

/** 全文哈希的读块大小：1 MiB 在 SSD 上是顺序读的甜点，也足够小到不撑爆内存 */
const CONTENT_CHUNK_BYTES = 1024 * 1024;

/**
 * **全文** sha256：回答「这两份文件是不是逐字节相同」。
 *
 * 与 `computeFileFingerprint` 的分工必须说清楚：
 * - 指纹（size + 头尾各 64KB）是**身份**，要便宜、要能在导入时对几万张都跑一遍；
 *   它**不是**「内容相同」的证明 —— 照片几乎都大于 128KB，中间像素完全不参与哈希。
 * - 全文哈希是**证据**，贵得多（要把整份文件读一遍），只在真正要删东西之前用来确认。
 *
 * 两者都不能替换对方：用指纹当证据会误删连拍图（头尾一致、中间不同），
 * 用全文哈希当身份会把导入拖垮。调用方按这个分工使用。
 *
 * @returns {Promise<string|null>} 64 位十六进制；读不到返回 null（调用方必须按「未通过校验」处理）
 */
async function computeFileContentHash(filePath) {
  if (typeof filePath !== 'string' || !filePath) return null;

  let handle;
  try {
    handle = await fs.promises.open(filePath, 'r');
  } catch {
    return null;
  }

  const hash = createHash('sha256');
  const chunk = Buffer.allocUnsafe(CONTENT_CHUNK_BYTES);
  let position = 0;
  try {
    for (;;) {
      // 显式 position：不依赖文件游标，避免与同一 handle 上的其它读取互相干扰
      // eslint-disable-next-line no-await-in-loop
      const { bytesRead } = await handle.read(chunk, 0, CONTENT_CHUNK_BYTES, position);
      if (!bytesRead) break;
      hash.update(chunk.subarray(0, bytesRead));
      position += bytesRead;
    }
  } catch {
    return null;
  } finally {
    try {
      await handle.close();
    } catch {
      /* 已关闭，无需处理 */
    }
  }

  // 空文件也给出一个确定的哈希（sha256 的空输入），不要返回 null 混进「读失败」
  return hash.digest('hex');
}

/**
 * 批量全文哈希，并发刻意压到 2：这是「把整份文件读一遍」的重活，
 * 与导入时的指纹批量（8 路、只读 128KB）不是同一个量级。
 *
 * @returns {Promise<Record<string, string>>} path → 全文哈希；读不到的路径不出现在结果里
 */
async function computeFileContentHashes(paths, concurrency = 2) {
  const queue = [...new Set((paths ?? []).filter((p) => typeof p === 'string' && p))];
  const result = {};
  if (queue.length === 0) return result;

  let cursor = 0;
  const worker = async () => {
    while (cursor < queue.length) {
      const index = cursor;
      cursor += 1;
      const filePath = queue[index];
      // eslint-disable-next-line no-await-in-loop
      const hash = await computeFileContentHash(filePath);
      if (hash) result[filePath] = hash;
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, worker));
  return result;
}

module.exports = {
  computeFileFingerprint,
  computeFileFingerprintWithSample,
  computeFileFingerprints,
  computeFileContentHash,
  computeFileContentHashes,
};
