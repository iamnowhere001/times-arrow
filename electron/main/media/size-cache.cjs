'use strict';

const { createDerivedCache, DEFAULT_MAX_ENTRIES } = require('./derived-cache.cjs');

/**
 * 图片尺寸缓存（磁盘，纯派生数据）。
 *
 * 为什么需要：入库时只知道路径与体积，网格只能按兜底比例铺；真实宽高靠主进程逐张读。
 * 而 HEIC 这类格式读不到文件头尺寸时要退回 `nativeImage` 完整解码，一张几十毫秒 ——
 * 四万张的库每次启动都要重来一遍，那段时间里用户看到的就是「满屏留白」。
 * 尺寸只跟文件本身有关（路径 + 体积 + 修改时间），算一次就够，缓存下来重启直接可用。
 *
 * 边界：
 * - 只存宽高两个整数，不存 EXIF（那会让缓存涨到十几 MB，且含机型 / GPS 等隐私字段）；
 * - 键与落盘机制见 `derived-cache.cjs`：缓存文件里不出现原始路径；
 * - 这是派生缓存，不属于配置：不进 `config.json`、不进备份、不进诊断包。
 */

const CACHE_VERSION = 1;
const MAX_CACHE_ENTRIES = DEFAULT_MAX_ENTRIES;

/**
 * @param {{ filePath: string, logger?: { warn: Function }, maxEntries?: number }} options
 */
function createSizeCache({
  filePath,
  logger,
  maxEntries = MAX_CACHE_ENTRIES,
  metrics,
  label = 'sizeCache',
}) {
  const store = createDerivedCache({
    filePath,
    logger,
    version: CACHE_VERSION,
    maxEntries,
    metrics,
    label,
    isValidValue: (value) =>
      Array.isArray(value) &&
      value.length === 2 &&
      value[0] > 0 &&
      value[1] > 0 &&
      Number.isFinite(value[0]) &&
      Number.isFinite(value[1]),
  });

  return {
    keyOf: store.keyOf,
    /** 等待异步加载完成（异步调用方想要确定命中时用） */
    ready: store.ready,
    get: (key) => {
      const hit = store.get(key);
      return hit ? { width: hit[0], height: hit[1] } : null;
    },
    set: (key, dimensions) => {
      if (!dimensions || !(dimensions.width > 0) || !(dimensions.height > 0)) return;
      store.set(key, [dimensions.width, dimensions.height]);
    },
    flush: store.flush,
    flushSync: store.flushSync,
    /** 已缓存条数（诊断 / 测试用） */
    get size() {
      return store.size;
    },
  };
}

module.exports = { createSizeCache, MAX_CACHE_ENTRIES, CACHE_VERSION };
