'use strict';

const fs = require('fs');
const crypto = require('crypto');

/**
 * 派生缓存的通用磁盘载体。
 *
 * 适用对象：**文件内容的纯函数**——图片尺寸、内容指纹、EXIF 摘要。
 * 它们的共同点是「同一份文件永远算出同一个结果」，所以只要文件没变就不必重算；
 * 而「文件变没变」由 `路径 + 体积 + 修改时间` 回答，这也是缓存键的全部输入。
 *
 * 边界（改动前先读，否则很容易把它当成身份主键）：
 * - 键里必须带体积与修改时间：文件一改，旧值自然失效，不会拿旧结果冒充新文件；
 * - 这是**可再生的派生数据**，不属于配置：不进 `config.json`、不进备份、不进诊断包，
 *   坏了按空缓存处理 —— 结果只是「慢」，不是「错」；
 * - 缓存文件里不出现原始路径，键是路径的 sha1 前缀；
 * - 写盘走临时文件 + rename；退出路径另有同步落盘（异步 flush 可能来不及跑完）。
 */

const SAVE_DEBOUNCE_MS = 2000;
/** 一条约 40 字节，20 万条约 8MB，覆盖远大于十万张的库 */
const DEFAULT_MAX_ENTRIES = 200000;

/**
 * @param {{
 *   filePath: string,
 *   logger?: { warn: Function },
 *   version?: number,
 *   maxEntries?: number,
 *   isValidValue?: (value: unknown) => boolean,
 * }} options
 */
function createDerivedCache({
  filePath,
  logger,
  version = 1,
  maxEntries = DEFAULT_MAX_ENTRIES,
  isValidValue = () => true,
}) {
  const limit = Math.max(1, maxEntries);
  /** null = 还没读过盘（懒加载：没人查的时候不该付这份 IO） */
  let entries = null;
  let timer = null;
  let dirty = false;
  let saving = false;

  const load = () => {
    if (entries) return entries;
    entries = new Map();
    try {
      const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (raw && raw.v === version && raw.entries && typeof raw.entries === 'object') {
        for (const [key, value] of Object.entries(raw.entries)) {
          if (!isValidValue(value)) continue;
          entries.set(key, value);
        }
      }
    } catch (error) {
      // 首次运行（ENOENT）与文件损坏都按空缓存处理：下一次写盘会覆盖它
      if (error && error.code !== 'ENOENT') {
        logger?.warn?.('派生缓存读取失败，按空缓存处理:', error.message);
      }
    }
    return entries;
  };

  /** key = 路径 + 体积 + 修改时间：文件被替换后旧值自然失效 */
  const keyOf = (targetPath, stats) =>
    crypto
      .createHash('sha1')
      .update(`${targetPath}|${stats.size}|${Math.floor(stats.mtimeMs)}`)
      .digest('hex')
      .slice(0, 20);

  const get = (key) => {
    const hit = load().get(key);
    return hit === undefined ? null : hit;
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

  const serialize = () => JSON.stringify({ v: version, entries: Object.fromEntries(load()) });

  function schedule() {
    if (timer) return;
    timer = setTimeout(() => {
      void flush();
    }, SAVE_DEBOUNCE_MS);
    // 不因为一个缓存定时器把进程留在后台
    timer.unref?.();
  }

  async function flush() {
    timer = null;
    if (!dirty || !entries) return;
    // 上一轮还在写：不能把 dirty 丢在身后就走（否则这轮修改要等下一次 set 才落盘），
    // 等写盘排空后再来一轮
    if (saving) {
      schedule();
      return;
    }
    dirty = false;
    saving = true;
    try {
      prune(entries);
      const tmpPath = `${filePath}.tmp`;
      await fs.promises.writeFile(tmpPath, serialize());
      await fs.promises.rename(tmpPath, filePath);
    } catch (error) {
      // 写盘失败：dirty 必须放回去，否则这一轮刚算出的结果只能等到下一次 set 才落盘
      dirty = true;
      logger?.warn?.('派生缓存写盘失败（不影响功能）:', error.message);
    } finally {
      saving = false;
    }
  }

  /**
   * 退出路径用同步落盘：此时事件循环马上要停，异步 flush 可能来不及跑完，
   * 而丢掉的正是「这次刚算出的结果」—— 下次启动还得重来一遍。
   */
  function flushSync() {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (!dirty || !entries) return;
    dirty = false;
    try {
      prune(entries);
      const tmpPath = `${filePath}.tmp`;
      fs.writeFileSync(tmpPath, serialize());
      fs.renameSync(tmpPath, filePath);
    } catch (error) {
      dirty = true;
      logger?.warn?.('派生缓存退出落盘失败（不影响功能）:', error.message);
    }
  }

  const set = (key, value) => {
    if (!isValidValue(value)) return;
    load().set(key, value);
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

module.exports = { createDerivedCache, DEFAULT_MAX_ENTRIES, SAVE_DEBOUNCE_MS };
