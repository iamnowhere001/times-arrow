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
 *
 * 加载语义（异步懒加载）：
 * - 首次访问不再同步 `readFileSync` 整读：启动阶段窗口创建前没人查缓存就不该付这份 IO，
 *   查缓存时缓存再大也不该阻塞主进程事件循环；
 * - 加载期间同步 `get()` 返回 null（按未命中处理，只是慢不是错），需要确定性命中的异步调用方
 *   可以 `await ready()` —— 加载完成后同一份 Map 照常命中；
 * - 加载期间到达的 `set()` 先记进 pending，加载完成后再合并，不会因为「读盘比写入慢」丢结果；
 * - 退出路径 `flushSync()` 仍可同步加载 + 合并 pending 后落盘：进程马上要停，此时不能用异步。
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
  metrics,
  label = 'derived',
}) {
  const limit = Math.max(1, maxEntries);
  /** null = 还没读完盘（懒加载：没人查的时候不该付这份 IO） */
  let entries = null;
  /** 进行中的异步加载；null 表示当前没有加载任务 */
  let loading = null;
  /** 加载期间到达的写入：加载完成后合并进 entries */
  let pending = new Map();
  let timer = null;
  let dirty = false;
  let saving = false;

  const parseEntries = (raw) => {
    const map = new Map();
    if (!raw || raw.v !== version || !raw.entries || typeof raw.entries !== 'object') return map;
    for (const [key, value] of Object.entries(raw.entries)) {
      if (!isValidValue(value)) continue;
      map.set(key, value);
    }
    return map;
  };

  const startLoad = () => {
    if (entries || loading) return;
    loading = (async () => {
      let map = new Map();
      try {
        const text = await fs.promises.readFile(filePath, 'utf8');
        metrics?.recordBytes?.('read', Buffer.byteLength(text));
        const raw = JSON.parse(text);
        map = parseEntries(raw);
        metrics?.count?.(`${label}.load.hit`);
      } catch (error) {
        // 首次运行（ENOENT）与文件损坏都按空缓存处理：下一次写盘会覆盖它
        if (error && error.code !== 'ENOENT') {
          logger?.warn?.('派生缓存读取失败，按空缓存处理:', error.message);
        }
      }
      entries = map;
      if (pending.size > 0) {
        for (const [key, value] of pending) entries.set(key, value);
        pending = new Map();
        dirty = true;
        schedule();
      }
    })().finally(() => {
      loading = null;
    });
  };

  /** 等待加载完成（异步调用方想要确定命中时用；加载完成后立即返回） */
  const ready = () => {
    if (entries) return Promise.resolve();
    startLoad();
    return loading ?? Promise.resolve();
  };

  /** 同步加载：只给退出路径的 flushSync 用 */
  const loadSync = () => {
    if (entries) return entries;
    let map = new Map();
    try {
      const text = fs.readFileSync(filePath, 'utf8');
      metrics?.recordBytes?.('read', Buffer.byteLength(text));
      const raw = JSON.parse(text);
      map = parseEntries(raw);
    } catch (error) {
      if (error && error.code !== 'ENOENT') {
        logger?.warn?.('派生缓存读取失败，按空缓存处理:', error.message);
      }
    }
    entries = map;
    if (pending.size > 0) {
      for (const [key, value] of pending) entries.set(key, value);
      pending = new Map();
      dirty = true;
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
    if (!entries) {
      // 懒加载：首次查询发起异步读盘并返回未命中；调用方按「慢一点」处理即可
      startLoad();
      metrics?.count?.(`${label}.get.miss`);
      return null;
    }
    const hit = entries.get(key);
    if (hit === undefined) {
      metrics?.count?.(`${label}.get.miss`);
      return null;
    }
    metrics?.count?.(`${label}.get.hit`);
    return hit;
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

  const serialize = () => JSON.stringify({ v: version, entries: Object.fromEntries(entries) });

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
    if (!entries) {
      if (pending.size === 0) return;
      await ready();
    }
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
      const text = serialize();
      await fs.promises.writeFile(tmpPath, text);
      await fs.promises.rename(tmpPath, filePath);
      metrics?.recordBytes?.('written', Buffer.byteLength(text));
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
    // 退出时没有等待异步加载的奢侈：同步读回来、合并 pending、一起写出去
    if (!entries) loadSync();
    if (!dirty || !entries) return;
    dirty = false;
    try {
      prune(entries);
      const tmpPath = `${filePath}.tmp`;
      const text = serialize();
      fs.writeFileSync(tmpPath, text);
      fs.renameSync(tmpPath, filePath);
      metrics?.recordBytes?.('written', Buffer.byteLength(text));
    } catch (error) {
      dirty = true;
      logger?.warn?.('派生缓存退出落盘失败（不影响功能）:', error.message);
    }
  }

  const set = (key, value) => {
    if (!isValidValue(value)) return;
    if (!entries) {
      pending.set(key, value);
      startLoad();
      return;
    }
    entries.set(key, value);
    dirty = true;
    schedule();
  };

  return {
    keyOf,
    get,
    set,
    ready,
    flush,
    flushSync,
    /** 已缓存条数（诊断 / 测试用）；未加载时只算加载期间排队的写入 */
    get size() {
      return entries ? entries.size : pending.size;
    },
  };
}

module.exports = { createDerivedCache, DEFAULT_MAX_ENTRIES, SAVE_DEBOUNCE_MS };
