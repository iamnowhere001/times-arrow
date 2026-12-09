'use strict';

const fs = require('fs');
const crypto = require('crypto');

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
 * - key 是路径的 sha1 前缀，缓存文件里不出现原始路径；
 * - 写盘走临时文件 + rename，损坏时按空缓存处理，坏了也只是回到「慢」而不是「错」；
 * - 这是派生缓存，不属于配置：不进 `config.json`、不进备份、不进诊断包。
 */

const CACHE_VERSION = 1;

/** 条数上限：一条约 24 字节，20 万条约 5MB，覆盖远大于 4 万张的库 */
const MAX_CACHE_ENTRIES = 200000;

/** 攒批写盘：滚动浏览时每张新图都会 set，逐次写盘会变成 IO 噪声 */
const SAVE_DEBOUNCE_MS = 2000;

/**
 * @param {{ filePath: string, logger?: { warn: Function }, maxEntries?: number }} options
 */
function createSizeCache({ filePath, logger, maxEntries = MAX_CACHE_ENTRIES }) {
  const limit = Math.max(1, maxEntries);
  /** null = 还没读过盘（懒加载：没人查元数据时不该付这份 IO） */
  let entries = null;
  let timer = null;
  let dirty = false;
  let saving = false;

  const load = () => {
    if (entries) return entries;
    entries = new Map();
    try {
      const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (raw && raw.v === CACHE_VERSION && raw.entries && typeof raw.entries === 'object') {
        for (const [key, value] of Object.entries(raw.entries)) {
          if (!Array.isArray(value) || value.length !== 2) continue;
          const [width, height] = value;
          if (width > 0 && height > 0) entries.set(key, [width, height]);
        }
      }
    } catch (error) {
      // 首次运行（ENOENT）与文件损坏都按空缓存处理：下一次写盘会覆盖它
      if (error && error.code !== 'ENOENT') {
        logger?.warn?.('尺寸缓存读取失败，按空缓存处理:', error.message);
      }
    }
    return entries;
  };

  /** key = 路径 + 体积 + 修改时间：文件被替换后旧尺寸自然失效，不会拿错比例 */
  const keyOf = (targetPath, stats) =>
    crypto
      .createHash('sha1')
      .update(`${targetPath}|${stats.size}|${Math.floor(stats.mtimeMs)}`)
      .digest('hex')
      .slice(0, 20);

  const get = (key) => {
    const hit = load().get(key);
    return hit ? { width: hit[0], height: hit[1] } : null;
  };

  /** 超出上限时砍掉最早插入的三成（Map 迭代顺序 = 写入顺序） */
  const prune = (map) => {
    if (map.size <= limit) return;
    const drop = map.size - Math.floor(limit * 0.7);
    let removed = 0;
    for (const key of map.keys()) {
      if (removed >= drop) break;
      map.delete(key);
      removed += 1;
    }
  };

  const flush = async () => {
    timer = null;
    if (saving || !dirty || !entries) return;
    dirty = false;
    saving = true;
    try {
      prune(entries);
      const payload = JSON.stringify({ v: CACHE_VERSION, entries: Object.fromEntries(entries) });
      const tmpPath = `${filePath}.tmp`;
      await fs.promises.writeFile(tmpPath, payload);
      await fs.promises.rename(tmpPath, filePath);
    } catch (error) {
      logger?.warn?.('尺寸缓存写盘失败（不影响功能）:', error.message);
    } finally {
      saving = false;
    }
  };

  /**
   * 退出路径用同步落盘：此时事件循环马上要停，异步 flush 可能来不及跑完，
   * 而丢掉的正是「这次刚读到的尺寸」—— 下次启动还得重来一遍。
   */
  const flushSync = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (!dirty || !entries) return;
    dirty = false;
    try {
      prune(entries);
      const tmpPath = `${filePath}.tmp`;
      fs.writeFileSync(
        tmpPath,
        JSON.stringify({ v: CACHE_VERSION, entries: Object.fromEntries(entries) })
      );
      fs.renameSync(tmpPath, filePath);
    } catch (error) {
      logger?.warn?.('尺寸缓存退出落盘失败（不影响功能）:', error.message);
    }
  };

  const schedule = () => {
    if (timer) return;
    timer = setTimeout(() => {
      void flush();
    }, SAVE_DEBOUNCE_MS);
    // 不因为一个缓存定时器把进程留在后台
    timer.unref?.();
  };

  const set = (key, dimensions) => {
    if (!dimensions || !(dimensions.width > 0) || !(dimensions.height > 0)) return;
    load().set(key, [dimensions.width, dimensions.height]);
    dirty = true;
    schedule();
  };

  return {
    keyOf,
    get,
    set,
    flush,
    flushSync,
    /** 已缓存条数（诊断 / 测试用） */
    get size() {
      return load().size;
    },
  };
}

module.exports = { createSizeCache, MAX_CACHE_ENTRIES, CACHE_VERSION };
