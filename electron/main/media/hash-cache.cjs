'use strict';

/**
 * 感知哈希（dHash）的两层缓存：进程内 LRU + 跨会话派生缓存。
 *
 * 缩略图生成时顺手算出的哈希与主进程单独解码算出的哈希走同一份存储，
 * 所以从管线工厂里抽出来作为两个服务共享的依赖：
 * - `thumbnail-service` 只写（`remember`）；
 * - `index-service` 读 / 写 / 查缓存 / 按内存压力裁剪。
 *
 * 两套键各管一层：
 * - `keyOf`（路径 + 体积 + 修改时间）与渲染层 `hashKeyOf` 完全一致，用于进程内 LRU；
 * - `memoKeyOf` 走派生缓存的 sha1 前缀，用于可跨会话复用的磁盘载体。
 * 磁盘上不放原始路径，因此两者不能混用。
 */
function createHashCache({ hashMemo }) {
  const imageHashCache = new Map();
  const HASH_CACHE_LIMIT = 50000;
  /** 触发清理后保留的比例：逐项淘汰最久未用的，而不是整表清空（整表清空会造成一次明显的卡顿尖峰） */
  const HASH_CACHE_KEEP_RATIO = 0.7;

  const keyOf = (filePath, stats) => `${filePath}|${stats.size}|${Math.floor(stats.mtimeMs)}`;
  const memoKeyOf = (filePath, stats) => hashMemo.keyOf(filePath, stats);

  /** 读取并刷新为最近使用（Map 迭代顺序 = 插入顺序） */
  function cacheGet(key) {
    if (!imageHashCache.has(key)) return undefined;
    const value = imageHashCache.get(key);
    imageHashCache.delete(key);
    imageHashCache.set(key, value);
    return value;
  }

  function cacheSet(key, value) {
    imageHashCache.set(key, value);
    if (imageHashCache.size <= HASH_CACHE_LIMIT) return;
    const keep = Math.floor(HASH_CACHE_LIMIT * HASH_CACHE_KEEP_RATIO);
    const it = imageHashCache.keys();
    while (imageHashCache.size > keep) {
      const next = it.next();
      if (next.done) break;
      imageHashCache.delete(next.value);
    }
  }

  /** 内存 + 派生缓存一起写：缩略图链路顺手算出的哈希走这里 */
  function remember(filePath, stats, hash) {
    cacheSet(keyOf(filePath, stats), hash);
    hashMemo.set(memoKeyOf(filePath, stats), hash);
  }

  /**
   * 先查内存、再查派生缓存；命中派生态时回填内存。
   * 都没有返回 null（哈希本身是 16 位十六进制串，不会是空值）。
   */
  function lookup(filePath, stats) {
    const cached = cacheGet(keyOf(filePath, stats));
    if (cached !== undefined) return cached;
    const memo = hashMemo.get(memoKeyOf(filePath, stats));
    if (!memo) return null;
    cacheSet(keyOf(filePath, stats), memo);
    return memo;
  }

  /** 两层都为空：批量查缓存时可以整体短路，不必逐张 stat */
  function isEmpty() {
    return hashMemo.size === 0 && imageHashCache.size === 0;
  }

  /** 内存吃紧时由看门狗调用：大幅裁剪指纹缓存 */
  function trim(keepRatio = 0.25) {
    const keep = Math.floor(imageHashCache.size * keepRatio);
    const it = imageHashCache.keys();
    while (imageHashCache.size > keep) {
      const next = it.next();
      if (next.done) break;
      imageHashCache.delete(next.value);
    }
  }

  /** 等待派生缓存异步加载完成：首轮查找想命中时先 await 一次 */
  const ready = () => hashMemo.ready?.() ?? Promise.resolve();

  return { keyOf, memoKeyOf, cacheGet, cacheSet, remember, lookup, isEmpty, trim, ready };
}

module.exports = { createHashCache };
