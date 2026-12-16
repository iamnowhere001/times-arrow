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
 *   查缓存时缓存再大也不阻塞主进程事件循环；
 * - 加载期间同步 `get()` 返回 null（按未命中处理，只是慢不是错），需要确定性命中的异步调用方
 *   可以 `await ready()` —— 加载完成后同一份 Map 照常命中；
 * - 加载期间到达的 `set()` 先记进 pending，加载完成后再合并，不会因为「读盘比写入慢」丢结果；
 * - 退出路径 `flushSync()` 仍可同步加载 + 合并 pending 后落盘：进程马上要停，此时不能用异步。
 *
 * 写盘语义（增量日志，2026-12-16 P1）：
 * - 旧实现每次防抖落盘都把整个 Map `JSON.stringify` 重写一遍；导入一万张时反复序列化
 *   数 MB 的 JSON，主进程事件循环周期性卡顿，写盘字节也被放大几十倍。
 * - 现在首次写入（或日志积累到 `JOURNAL_COMPACT_ENTRIES` 条）才压缩写主文件；中间的
 *   增量只追加到 `<cache>.journal`（每条 `JSON.stringify([key, value])` 一行）。
 * - 加载 = 读主文件 + 逐行回放日志；坏行跳过（只丢那一条），主文件损坏仍按空缓存处理。
 * - 压缩时先写主文件临时文件 + rename，再清空日志；两份文件都是可丢弃的派生数据。
 * - 「写盘失败保留脏标记」语义不变：任何一次写失败都不清 `dirtyMap`，下一次 flush 重试。
 */

const SAVE_DEBOUNCE_MS = 2000;
/** 一条约 40 字节，20 万条约 8MB，覆盖远大于十万张的库 */
const DEFAULT_MAX_ENTRIES = 200000;
/**
 * 日志积累到这么多条就压缩回主文件并清空日志。
 * 取 2000：主文件大小与日志条数都保持有界，导入一万张时整份重写只发生 5 次左右
 * （旧实现是每次防抖都整写）。
 */
const JOURNAL_COMPACT_ENTRIES = 2000;
const JOURNAL_SUFFIX = '.journal';

/**
 * @param {{
 *   filePath: string,
 *   logger?: { warn: Function },
 *   version?: number,
 *   maxEntries?: number,
 *   isValidValue?: (value: unknown) => boolean,
 *   metrics?: { timing?: Function, count?: Function, recordBytes?: Function },
 *   label?: string,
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
  compactEntries = JOURNAL_COMPACT_ENTRIES,
}) {
  const limit = Math.max(1, maxEntries);
  const compactThreshold = Math.max(1, Math.floor(compactEntries) || JOURNAL_COMPACT_ENTRIES);
  const journalPath = `${filePath}${JOURNAL_SUFFIX}`;
  /** null = 还没读完盘（懒加载：没人查的时候不该付这份 IO） */
  let entries = null;
  /** 进行中的异步加载；null 表示当前没有加载任务 */
  let loading = null;
  /** 加载期间到达的写入：加载完成后合并进 entries */
  let pending = new Map();
  /** 尚未成功落盘的条目（key → 最近一次写入值）：失败时保留，成功后只清对应批次 */
  let dirtyMap = new Map();
  /** 主文件是否已成功读出（决定首次 flush 是否需要压缩成主文件） */
  let mainExists = false;
  /** 日志里已追加的条目数（用于判断何时压缩） */
  let journalEntries = 0;
  let timer = null;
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

  /**
   * 逐行回放追加日志。
   * 返回成功应用的行数；坏行（半行 / 非数组 / 非法值）只跳过该条，不让整份缓存失效。
   */
  const replayJournal = (text, map) => {
    let count = 0;
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      let parsed;
      try {
        parsed = JSON.parse(line);
      } catch {
        continue;
      }
      if (!Array.isArray(parsed) || parsed.length !== 2) continue;
      const [key, value] = parsed;
      if (typeof key !== 'string' || !key || !isValidValue(value)) continue;
      map.set(key, value);
      count += 1;
    }
    return count;
  };

  /** 加载主文件 + 日志（异步） */
  const readAll = async () => {
    let map = new Map();
    let mainOk = false;
    let journalCount = 0;
    try {
      const text = await fs.promises.readFile(filePath, 'utf8');
      metrics?.recordBytes?.('read', Buffer.byteLength(text));
      map = parseEntries(JSON.parse(text));
      mainOk = true;
    } catch (error) {
      // 首次运行（ENOENT）与文件损坏都按空缓存处理：下一次写盘会覆盖它
      if (error && error.code !== 'ENOENT') {
        logger?.warn?.('派生缓存读取失败，按空缓存处理:', error.message);
      }
    }
    // 主文件损坏 / 缺失时不再回放日志：日志只对已有主文件的缓存有意义
    if (mainOk) {
      try {
        const journalText = await fs.promises.readFile(journalPath, 'utf8');
        metrics?.recordBytes?.('read', Buffer.byteLength(journalText));
        journalCount = replayJournal(journalText, map);
      } catch (error) {
        if (error && error.code !== 'ENOENT') {
          logger?.warn?.('派生缓存日志读取失败，仅用主文件:', error.message);
        }
      }
    }
    return { map, mainOk, journalCount };
  };

  const startLoad = () => {
    if (entries || loading) return;
    loading = (async () => {
      const loaded = await readAll();
      entries = loaded.map;
      mainExists = loaded.mainOk;
      journalEntries = loaded.journalCount;
      if (pending.size > 0) {
        for (const [key, value] of pending) entries.set(key, value);
        pending = new Map();
        schedule();
      } else if (dirtyMap.size > 0) {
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
    let mainOk = false;
    let journalCount = 0;
    try {
      const text = fs.readFileSync(filePath, 'utf8');
      metrics?.recordBytes?.('read', Buffer.byteLength(text));
      map = parseEntries(JSON.parse(text));
      mainOk = true;
    } catch (error) {
      if (error && error.code !== 'ENOENT') {
        logger?.warn?.('派生缓存读取失败，按空缓存处理:', error.message);
      }
    }
    if (mainOk) {
      try {
        const journalText = fs.readFileSync(journalPath, 'utf8');
        metrics?.recordBytes?.('read', Buffer.byteLength(journalText));
        journalCount = replayJournal(journalText, map);
      } catch (error) {
        if (error && error.code !== 'ENOENT') {
          logger?.warn?.('派生缓存日志读取失败，仅用主文件:', error.message);
        }
      }
    }
    entries = map;
    mainExists = mainOk;
    journalEntries = journalCount;
    if (pending.size > 0) {
      for (const [key, value] of pending) entries.set(key, value);
      pending = new Map();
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

  /** 超出上限时砍掉最早插入的三成（Map 迭代顺序 = 写入顺序）；返回被移除的 key */
  const prune = (map) => {
    if (map.size <= limit) return [];
    const drop = map.size - Math.floor(limit * 0.7);
    const removed = [];
    for (const key of map.keys()) {
      if (removed.length >= drop) break;
      map.delete(key);
      removed.push(key);
    }
    return removed;
  };

  const serialize = () => JSON.stringify({ v: version, entries: Object.fromEntries(entries) });

  /** 日志追加文本：每行一条 `[key, value]`，崩溃留下的半行在回放时会被跳过 */
  const journalTextOf = (batch) => {
    let text = '';
    for (const [key, value] of batch) {
      text += `${JSON.stringify([key, value])}\n`;
    }
    return text;
  };

  const shouldCompact = (adding) => !mainExists || journalEntries + adding >= compactThreshold;

  /** 压缩成功后的脏标记清理：只清「已随主文件写出的值」，写盘期间的新写入必须保留 */
  const settleCompacted = (compactedValues) => {
    for (const [key, value] of dirtyMap) {
      if (compactedValues.get(key) === value) dirtyMap.delete(key);
    }
  };

  /** 追加成功后的脏标记清理：写盘期间同名 key 被新值覆盖时保留新值 */
  const settleAppended = (batch) => {
    for (const [key, value] of batch) {
      if (dirtyMap.get(key) === value) dirtyMap.delete(key);
    }
  };

  function schedule() {
    if (timer) return;
    timer = setTimeout(() => {
      void flush();
    }, SAVE_DEBOUNCE_MS);
    // 不因为一个缓存定时器把进程留在后台
    timer.unref?.();
  }

  async function flush() {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (!entries) {
      if (pending.size === 0 && dirtyMap.size === 0) return;
      await ready();
    }
    if (!entries || dirtyMap.size === 0) return;
    // 上一轮还在写：不能把 dirty 丢在身后就走（否则这轮修改要等下一次 set 才落盘），
    // 等写盘排空后再来一轮
    if (saving) {
      schedule();
      return;
    }
    saving = true;
    try {
      if (shouldCompact(dirtyMap.size)) {
        const dirtyBefore = new Map(dirtyMap);
        const removed = prune(entries);
        for (const key of removed) {
          if (dirtyMap.get(key) === dirtyBefore.get(key)) dirtyMap.delete(key);
        }
        const compactedValues = new Map(entries);
        const text = serialize();
        const tmpPath = `${filePath}.tmp`;
        await fs.promises.writeFile(tmpPath, text);
        await fs.promises.rename(tmpPath, filePath);
        metrics?.recordBytes?.('written', Buffer.byteLength(text));
        // 主文件已原子替换：清空日志（写空串而不是 unlink，避免目录只读时没有日志也读取报错）
        await fs.promises.writeFile(journalPath, '', 'utf8');
        journalEntries = 0;
        mainExists = true;
        metrics?.count?.(`${label}.journal.compact`);
        settleCompacted(compactedValues);
      } else {
        const batch = new Map(dirtyMap);
        const text = journalTextOf(batch);
        if (text) {
          await fs.promises.appendFile(journalPath, text, 'utf8');
          metrics?.recordBytes?.('written', Buffer.byteLength(text));
          journalEntries += batch.size;
          metrics?.count?.(`${label}.journal.append`);
        }
        settleAppended(batch);
      }
    } catch (error) {
      // 写盘失败：dirtyMap 保持原样，否则这一轮刚算出的结果只能等到下一次 set 才落盘
      logger?.warn?.('派生缓存写盘失败（不影响功能）:', error.message);
    } finally {
      saving = false;
    }
    // 写盘期间又有新写入：排到下一轮（不等下一次 set）
    if (dirtyMap.size > 0) schedule();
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
    if (!entries || dirtyMap.size === 0) return;
    try {
      if (shouldCompact(dirtyMap.size)) {
        const dirtyBefore = new Map(dirtyMap);
        const removed = prune(entries);
        for (const key of removed) {
          if (dirtyMap.get(key) === dirtyBefore.get(key)) dirtyMap.delete(key);
        }
        const compactedValues = new Map(entries);
        const text = serialize();
        const tmpPath = `${filePath}.tmp`;
        fs.writeFileSync(tmpPath, text);
        fs.renameSync(tmpPath, filePath);
        metrics?.recordBytes?.('written', Buffer.byteLength(text));
        fs.writeFileSync(journalPath, '', 'utf8');
        journalEntries = 0;
        mainExists = true;
        metrics?.count?.(`${label}.journal.compact`);
        settleCompacted(compactedValues);
      } else {
        const batch = new Map(dirtyMap);
        const text = journalTextOf(batch);
        if (text) {
          fs.appendFileSync(journalPath, text, 'utf8');
          metrics?.recordBytes?.('written', Buffer.byteLength(text));
          journalEntries += batch.size;
          metrics?.count?.(`${label}.journal.append`);
        }
        settleAppended(batch);
      }
    } catch (error) {
      logger?.warn?.('派生缓存退出落盘失败（不影响功能）:', error.message);
    }
  }

  const set = (key, value) => {
    if (!isValidValue(value)) return;
    dirtyMap.set(key, value);
    if (!entries) {
      pending.set(key, value);
      startLoad();
      return;
    }
    entries.set(key, value);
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

module.exports = {
  createDerivedCache,
  DEFAULT_MAX_ENTRIES,
  SAVE_DEBOUNCE_MS,
  JOURNAL_COMPACT_ENTRIES,
  JOURNAL_SUFFIX,
};
