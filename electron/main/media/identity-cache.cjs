'use strict';

const fs = require('fs');
const { createDerivedCache } = require('./derived-cache.cjs');
const { computeFileFingerprintWithSample } = require('../../lib/fingerprint.cjs');

/**
 * 内容指纹的持久缓存（路径 + 体积 + mtime → fileId）。
 *
 * 为什么需要：启动恢复图库会对**每个**文件重算一次指纹（头尾各 64KB）。
 * 本机 1.4 万张照片就是每次启动约 1.8 GB 的读盘，外置盘上会放大成十几秒。
 * 而其中绝大多数文件上次启动已经算过、体积与 mtime 都没变，重算没有任何新信息。
 *
 * **这不是身份**：标注 / 收藏 / 标签仍然只认内容指纹本身。缓存只是「这个文件上次
 * 算出的指纹是什么」的备忘录，键里必须带体积与 mtime，文件一改就失效。
 * 不要让它变成路径主键，也不要拿它当「内容相同」的证据（见 fingerprint.cjs 的分工）。
 *
 * 指纹算法一旦改变（采样范围 / 哈希方式），必须自增 `FILE_ID_CACHE_VERSION`，
 * 否则旧缓存会继续返回按旧算法算出的 id。
 */

const FILE_ID_CACHE_VERSION = 1;

/**
 * @param {{
 *   filePath: string,
 *   logger?: { warn: Function },
 *   maxEntries?: number,
 *   concurrency?: number,
 *   computeFingerprint?: (filePath: string, stats?: fs.Stats) => Promise<string | null>,
 * }} options
 */
function createFileIdCache({
  filePath,
  logger,
  maxEntries,
  concurrency = 8,
  computeFingerprint,
  metrics,
  label = 'fileIds',
}) {
  const cache = createDerivedCache({
    filePath,
    logger,
    version: FILE_ID_CACHE_VERSION,
    maxEntries,
    metrics,
    label,
    isValidValue: (value) => typeof value === 'string' && value.length > 0,
  });

  /**
   * 解析单个文件的内容指纹。
   *
   * 返回 `{ id, stats, head }`：
   * - `head` 只在这次真的读盘算了指纹时才有值（最多 64KB）；命中缓存时为 null，
   *   调用方（导入准备）可据此决定是否还要为元数据再读一次文件头；
   * - 算不出返回 null（读失败 / 不是文件），口径与 computeFileFingerprint 一致。
   */
  async function resolve(targetPath, knownStats) {
    if (typeof targetPath !== 'string' || !targetPath) return null;
    await cache.ready();
    let stats = knownStats;
    if (!stats) {
      try {
        stats = await fs.promises.stat(targetPath);
      } catch {
        return null;
      }
    }
    if (!stats.isFile()) return null;

    const key = cache.keyOf(targetPath, stats);
    const cached = cache.get(key);
    if (cached) return { id: cached, stats, head: null };

    if (typeof computeFingerprint === 'function') {
      const id = await computeFingerprint(targetPath, stats);
      if (!id) return null;
      cache.set(key, id);
      return { id, stats, head: null };
    }

    const startedAt = process.hrtime.bigint();
    const sample = await computeFileFingerprintWithSample(targetPath, stats);
    metrics?.timing?.('fingerprint.compute', Number(process.hrtime.bigint() - startedAt) / 1e6);
    if (!sample) return null;
    metrics?.count?.('fingerprint.computed');
    // 读盘量口径：小文件全读，大文件读头尾各 64KB
    metrics?.recordBytes?.('read', stats.size <= 128 * 1024 ? stats.size : 128 * 1024);
    cache.set(key, sample.id);
    return { id: sample.id, stats: sample.stats ?? stats, head: sample.head ?? null };
  }

  /**
   * 批量取指纹：命中缓存即跳过读盘，未命中照旧算。
   * 返回 path → id，算不出的路径不出现在结果里（与 computeFileFingerprints 同口径）。
   */
  async function computeIds(paths) {
    const queue = [...new Set((paths ?? []).filter((p) => typeof p === 'string' && p))];
    const result = {};
    if (queue.length === 0) return result;

    let cursor = 0;
    const worker = async () => {
      while (cursor < queue.length) {
        const index = cursor;
        cursor += 1;
        const targetPath = queue[index];
        // eslint-disable-next-line no-await-in-loop
        const resolved = await resolve(targetPath);
        if (resolved) result[targetPath] = resolved.id;
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, worker));
    return result;
  }

  return {
    resolve,
    computeIds,
    keyOf: cache.keyOf,
    ready: cache.ready,
    flush: cache.flush,
    flushSync: cache.flushSync,
    /** 已缓存条数（诊断 / 测试用） */
    get size() {
      return cache.size;
    },
  };
}

module.exports = { createFileIdCache, FILE_ID_CACHE_VERSION };
