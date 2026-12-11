'use strict';

/**
 * dHash 跨会话索引（`fileId → 64 bit 感知哈希`）的校验与规范化。
 *
 * ## 为什么需要主进程保管
 * 这份索引原先放在渲染层 `localStorage`：约 2 MB、达到常见配额的三分之一、
 * 同步序列化会卡住渲染线程，而且它不参与备份 / 迁移 / 诊断 —— 一个「重要但不
 * 受任何保护」的中间态。它与 `metadata-size-cache.json`（图片尺寸）是同一类
 * 可再生派生数据，理应和它一样落在 `userData` 的独立文件里。
 *
 * ## 为什么校验必须在这里
 * 索引的 key 是内容指纹，不是路径。渲染层任何一处回归写进 `path:` 开头的键，
 * 都会把「按内容记录」悄悄变回「按路径记录」——那是本项目的核心红线之一。
 * 校验放在写盘前：坏键不进文件，读回来时再过滤一遍，索引不会越用越脏。
 *
 * ## 边界
 * - 只收 16 位十六进制的哈希，其余一律丢弃（损坏条目进距离计算会制造假重复）；
 * - 超出上限时保留**最新的**条目（对象键序 = 渲染层写入顺序，即最近使用在末尾）；
 * - 这是缓存：任何一条丢失都只意味着重新解码一次，不承载用户数据。
 */

/** 条数上限：一条约 50 字节，4 万条约 2 MB */
const MAX_ENTRIES = 40000;

const HASH_PATTERN = /^[0-9a-f]{16}$/i;

/**
 * 过滤并裁剪索引；入参不是普通对象时返回 `null`（调用方据此拒绝写入）。
 *
 * @param {unknown} entries
 * @param {number} [limit]
 * @returns {Record<string, string> | null}
 */
function sanitizeHashIndex(entries, limit = MAX_ENTRIES) {
  if (!entries || typeof entries !== 'object' || Array.isArray(entries)) return null;

  const pairs = [];
  for (const [fileId, hash] of Object.entries(entries)) {
    // 身份必须是内容指纹：路径键会随改名 / 移动失效，正是要杜绝的降级形态
    if (!fileId || fileId.startsWith('path:')) continue;
    if (typeof hash !== 'string' || !HASH_PATTERN.test(hash)) continue;
    pairs.push([fileId, hash]);
  }

  const kept = pairs.length > limit ? pairs.slice(pairs.length - limit) : pairs;
  return Object.fromEntries(kept);
}

module.exports = { sanitizeHashIndex, MAX_ENTRIES };
