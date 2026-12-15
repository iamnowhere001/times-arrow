'use strict';

const fs = require('fs');
const path = require('path');
const { promisify } = require('util');
const { CONFIG_VERSION } = require('./migrations.cjs');

const readFile = promisify(fs.readFile);
const rename = promisify(fs.rename);
const unlink = promisify(fs.unlink);
const copyFile = promisify(fs.copyFile);
const link = promisify(fs.link);
// 原子写必须配 fsync：临时文件写完就 rename，断电后可能得到「名字在、内容空」
const { writeFileDurable, fsyncDirectory } = require('./fs-ops.cjs');
const { sanitizeHashIndex } = require('./media/hash-index.cjs');
const { nativeTheme } = require('electron');

/**
 * 应用主题是原生外观的唯一来源。
 *
 * 侧栏的 vibrancy 材质、红绿灯与原生菜单由 macOS 按窗口 appearance 绘制，
 * 它们不读渲染层的 `.light-theme` 类。因此主题落盘时必须同时同步给 Electron，
 * 否则「界面切浅色、玻璃还是深色」会在下一次启动前一直存在。
 * 测试环境的 electron 桩没有 nativeTheme，这里必须能安全跳过。
 */
function applyNativeTheme(theme) {
  if (!nativeTheme) return;
  if (theme !== 'dark' && theme !== 'light' && theme !== 'system') return;
  nativeTheme.themeSource = theme;
}

function createStore({ userDataDir, logger }) {
  // ---------------------------------------------------------------------------
  // 本地 JSON 存储
  // - config.json：收藏 / 标签 / 时间修正 / 智能相簿 / 视图偏好 / 窗口尺寸
  // - ai-cache.json：AI 分析结果（体量较大，单独成文件便于限量与清理）
  // - video-meta.json：视频时长 / 分辨率（可再生，单独成文件避免写放大）
  // - ai-config.json：AI 服务配置（API Key / Base URL / 模型），由应用内「AI 设置」写入
  // 都先写临时文件再 rename（原子替换），避免写入中途被打断而损坏整个文件。
  // ---------------------------------------------------------------------------
  const STORE_CONFIG = 'config.json';
  const STORE_AI_CACHE = 'ai-cache.json';
  const STORE_AI_CONFIG = 'ai-config.json';
  /**
   * 视频元数据（时长 / 分辨率）单独落盘。
   *
   * 它曾放在 config.json 里：本机实测 140 KB / 1586 条，而每一次收藏、标签、
   * 视图偏好写入都要把整份 270 KB 序列化一遍，并且复制一份 `.bak` —— 写放大三倍。
   * 它与 `metadata-size-cache.json`（图片尺寸）是同一类可再生的派生数据，
   * 没有理由占着「用户配置 + 标注资产」那份文件的体积。
   *
   * **对渲染层的契约不变**：`load-config` 把它拼回去、`save-config` 把它摘出来，
   * 渲染层仍然按 `config.videoMeta` 读写。
   */
  const STORE_VIDEO_META = 'video-meta.json';

  /**
   * dHash 跨会话索引：`fileId → 感知哈希`。
   *
   * 它原先在渲染层 `localStorage`（约 2 MB、接近配额、同步序列化、不参与任何
   * 备份与诊断）。哈希是图片内容的纯函数，属于和 `metadata-size-cache.json`
   * 同一类的可再生派生数据，因此和后者的尺寸缓存一样单独落盘。
   *
   * 与 `config.json` 的关系是「不参与」：不进备份、不进诊断包、坏了就当空表。
   */
  const STORE_HASH_INDEX = 'hash-index.json';

  /**
   * 视图 / 窗口偏好（主题 / 排序 / 缩放 / 面板宽度 / lastLocation / 窗口几何）。
   *
   * 从 config.json 拆出来的理由：这些字段变化频繁（窗口缩放每次都会触发），
   * 而 config.json 里装着可达数百 KB 的标注资产 —— 每次偏好落盘都整份序列化
   * 并轮转 `.bak` 属于纯写放大。偏好的读写入口集中在 `save-config` 的顶层键路由
   * 与 `saveWindowState`，对渲染层的契约不变（`load-config` 拼回去、`save-config` 拆出来）。
   *
   * 它有自己的结构版本（与标注迁移的 CONFIG_VERSION 无关），不轮转 `.bak`，
   * 也不进 `backups/` 自动快照：丢了只是回到默认布局，不是整理成果丢失。
   */
  const STORE_PREFERENCES = 'preferences.json';
  const PREFERENCES_VERSION = 1;
  /** 路由到 preferences.json 的顶层键（渲染层看到的是同一个 PersistedConfig） */
  const PREFERENCE_KEYS = ['preferences', 'windowBounds', 'windowMaximized'];

  /** fileName → 解析后的对象（内存缓存，避免每次读盘） */
  const storeCache = new Map();

  function storePath(fileName) {
    return path.join(userDataDir, fileName);
  }

  /**
   * 存储损坏的通知队列。
   *
   * 损坏文件已经被改名留证（见 readStore），但**用户不知道** —— 他只会发现
   * 「我的相簿/收藏没了」，既不知道原因，也不知道有备份可捞。
   * 这里把恢复事件攒起来，由渲染进程在启动后取走并提示一次。
   *
   * 用「取走即清空」而不是持续状态：这是一次性事件，反复提示只会变成噪音。
   */
  const storageNotices = [];

  /** 取出并清空待提示的存储恢复事件 */
  function drainStorageNotices() {
    const notices = storageNotices.splice(0, storageNotices.length);
    return notices;
  }

  /** 读取阶段失败（不是文件损坏）的 store：禁止用空对象覆盖它 */
  const loadFailures = new Map();

  /** 统一的「拒绝覆盖」文案：读取失败与写入守卫两处必须说同一句话 */
  const overwriteBlockedMessage = (error) =>
    `配置上次读取失败（${error?.code || error?.message || '未知原因'}），已阻止覆盖写入；请检查文件权限后重启应用`;

  async function readStore(fileName) {
    if (storeCache.has(fileName)) return storeCache.get(fileName);

    let raw;
    try {
      raw = await readFile(storePath(fileName), 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') {
        // 首次运行：空存储，可写
        storeCache.set(fileName, {});
        return storeCache.get(fileName);
      }
      /**
       * 权限 / 句柄耗尽 / IO 错误：文件很可能**完好**，只是现在读不出来。
       *
       * 这里绝不能走「改名备份 + 从空开始」：那会把一份好配置挪走，
       * 应用以空配置启动，下一次写入就把用户真正的收藏 / 标签覆盖掉 ——
       * 一个临时性的 EACCES 会变成一次永久的数据丢失。
       *
       * 记下失败原因并向上抛：写入侧据此拒绝覆盖（见 writeStore）。
       */
      loadFailures.set(fileName, error);
      throw error;
    }

    let data = {};
    let corrupted = false;
    try {
      const parsed = JSON.parse(raw);
      // 合法配置必须是一个对象：null / 字符串 / 数字都说明文件已被写坏
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) data = parsed;
      else corrupted = true;
    } catch {
      corrupted = true;
    }

    if (corrupted) {
      // 解析失败才是真损坏：先挪开留证，否则紧接着的任意一次写入都会把它整体覆盖，
      // 原本还有救的收藏 / 相簿 / 标签就真的没了。
      const backupPath = `${storePath(fileName)}.corrupt-${Date.now()}`;
      try {
        await rename(storePath(fileName), backupPath);
        // 只有真的挪成功了才算「损坏」：文件不存在（首次运行）不该提示用户
        storageNotices.push({
          file: fileName,
          backupPath,
          at: Date.now(),
        });
        logger.warn(`[store] ${fileName} 无法解析，已备份到 ${backupPath}`);
      } catch {
        // 文件本来就不存在（首次运行），无需处理
      }
      data = {};
    }

    loadFailures.delete(fileName);
    storeCache.set(fileName, data);
    return data;
  }

  /**
   * 同名文件的写队列：把「读-改-写」串行化。
   *
   * 渲染进程有多处并发落盘（视频元数据 1.5s 防抖、偏好 600ms 防抖、收藏 / 标签 / 相簿即时写），
   * 不排队的话两次写入会共用同一个内存快照，后一次直接覆盖前一次的结果。
   */
  const storeWriteChains = new Map();
  let storeTmpSeq = 0;

  function withStoreLock(fileName, task) {
    const prev = storeWriteChains.get(fileName) ?? Promise.resolve();
    const next = prev.then(task);
    // 队列本身不能被上一次失败卡死：失败只影响调用方拿到的返回值
    storeWriteChains.set(
      fileName,
      next.catch(() => {})
    );
    return next;
  }

  /** 临时文件名必须唯一：固定 .tmp 会让两次并发写入互相截断 */
  function nextTempPath(target) {
    storeTmpSeq += 1;
    return `${target}.${process.pid}.${storeTmpSeq}.tmp`;
  }

  /**
   * 写盘前滚动保留上一版 config.json。
   * 迁移 / 误写把配置改坏时，.bak 与 .bak.1 是最后一道可回退的副本。
   * 备份失败只告警，绝不阻断主写入：写不进配置比少一份备份严重得多。
   *
   * 旧实现用 copyFile 复制一整份（270 KB+）；改成硬链接：
   * writeStore 永远写新临时文件再 rename，target 的旧 inode 不会再被改写，
   * 把旧 inode 链到 .bak 就是一份冻结快照，O(1) 且不复制数据。
   * 先链到唯一临时名再 rename，避免 .bak 停在「半份」状态；
   * 不支持硬链接的文件系统（EXDEV / EPERM / ENOTSUP）退回 copyFile。
   */
  async function rotateConfigBackup(target) {
    try {
      await fs.promises.access(target);
    } catch {
      return; // 首次运行，没有上一版可留
    }
    const bak = `${target}.bak`;
    const older = `${target}.bak.1`;
    try {
      // rename 到已存在目标在 POSIX 上是覆盖，无需先 unlink
      try {
        await rename(bak, older);
      } catch {
        /* 还没有上一版 .bak */
      }
      const bakTmp = nextTempPath(bak);
      try {
        await link(target, bakTmp);
        await rename(bakTmp, bak);
      } catch {
        // 硬链接不可用时退回整份复制（先清掉可能留下的临时链接）
        await unlink(bakTmp).catch(() => {});
        await copyFile(target, bak);
      }
    } catch (error) {
      logger.warn('[store] config 备份轮转失败:', error.message);
    }
  }

  async function writeStore(fileName) {
    // 上一次读取失败（权限 / 句柄 / IO）时禁止覆盖：
    // 内存里那份 {} 只是「读不出来」的降级结果，不是用户真实的数据。
    // 拿它覆盖磁盘，等于把一次可恢复的读取故障变成永久的数据丢失。
    const loadFailure = loadFailures.get(fileName);
    if (loadFailure) {
      throw new Error(overwriteBlockedMessage(loadFailure));
    }

    const target = storePath(fileName);
    if (fileName === STORE_CONFIG) await rotateConfigBackup(target);
    const tmp = nextTempPath(target);
    const payload = JSON.stringify(storeCache.get(fileName) ?? {}, null, 2);
    try {
      // 先 fsync 临时文件，再 rename：否则 rename 之后可能指向一个还没落盘的空文件
      await writeFileDurable(tmp, payload, 'utf8');
      await rename(tmp, target);
      // rename 本身也是元数据变更，目录项同样要刷一次
      await fsyncDirectory(path.dirname(target));
    } catch (error) {
      // 留下半截临时文件会持续占用磁盘，且下次启动不会被清理
      try {
        await unlink(tmp);
      } catch {
        /* 已被 rename 走，忽略 */
      }
      throw error;
    }
  }

  /**
   * 组提交队列：每个 store 一个待合并补丁列表。
   *
   * 写盘（序列化 + fsync + rename + 目录 fsync）是串行的重活；上一次写盘还没结束时
   * 到达的多次保存（收藏 / 标签 / 偏好 / 相簿）没必要各写一遍整份文件。
   * 这里把它们攒成同一批，一次落盘覆盖整批补丁，所有等待者在那次写盘成功后一起
   * resolve —— 语义不变：调用方的 Promise 返回时，它的修改已经在磁盘上。
   */
  const mergeQueues = new Map();

  async function drainMergeQueue(fileName, state) {
    while (state.items.length > 0) {
      const batch = state.items.splice(0, state.items.length);
      try {
        let store;
        try {
          // 逐批串行是组提交的前提：同一文件的写盘绝不并行
          // eslint-disable-next-line no-await-in-loop
          store = await readStore(fileName);
        } catch (error) {
          // 「读-改-写」的第一步就失败：内存里没有可信的基线，继续写等于拿空对象覆盖
          throw new Error(overwriteBlockedMessage(error), { cause: error });
        }
        for (const item of batch) Object.assign(store, item.patch);
        // eslint-disable-next-line no-await-in-loop
        await writeStore(fileName);
        for (const item of batch) item.resolve(true);
      } catch (error) {
        for (const item of batch) item.reject(error);
      }
    }
    // 与下一次入队的「检查 scheduled」之间没有 await，不会漏掉到达的请求
    state.scheduled = false;
  }

  function mergeStore(fileName, patch) {
    if (!patch || typeof patch !== 'object') return Promise.resolve(false);
    return new Promise((resolve, reject) => {
      let state = mergeQueues.get(fileName);
      if (!state) {
        state = { items: [], scheduled: false };
        mergeQueues.set(fileName, state);
      }
      state.items.push({ patch, resolve, reject });
      if (state.scheduled) return;
      state.scheduled = true;
      // 排进同一把写锁：与 writeStore 直调（窗口尺寸）、迁移等任务保持先后顺序
      withStoreLock(fileName, () => drainMergeQueue(fileName, state)).catch(() => {
        /* drain 自己处理每个请求的 resolve / reject，这里只防止未捕获拒绝 */
      });
    });
  }

  /**
   * 同步读取已加载的配置（窗口尺寸 / 主题等主进程内部数据用）。
   *
   * 返回 config.json + preferences.json 的合并只读视图：窗口启动时读
   * `preferences.theme` / `windowBounds` / `windowMaximized` 与以前完全一致。
   * 只用于读 —— 写偏好必须走 `save-config` 或 `saveWindowState`，不要改返回值。
   */
  function currentConfig() {
    const config = storeCache.get(STORE_CONFIG) ?? {};
    const prefs = storeCache.get(STORE_PREFERENCES);
    if (!prefs || typeof prefs !== 'object') return config;
    const merged = { ...config };
    for (const key of PREFERENCE_KEYS) {
      if (prefs[key] !== undefined) merged[key] = prefs[key];
    }
    return merged;
  }

  /**
   * 把视频元数据从 config.json 挪到 video-meta.json（一次性迁移）。
   *
   * 升级到新布局后的第一次启动会走这里：旧配置里的 `videoMeta` 整块搬到新文件，
   * 然后从 config.json 里抹掉（`Object.assign` 写 undefined，JSON 序列化会删掉键）。
   *
   * 顺序刻意是「先写新文件、再清旧字段」：中途失败时旧数据仍在 config.json 里，
   * 下次启动会重试，最坏情况只是多写一次，不会丢数据。
   *
   * @returns {Promise<boolean>} 是否真的搬了
   */
  async function splitVideoMetaOut() {
    let config;
    try {
      config = await readStore(STORE_CONFIG);
    } catch (error) {
      // 读不出来就不动：这时候写任何东西都可能覆盖用户真实数据
      logger.warn('[store] 读取配置失败，跳过 videoMeta 拆分:', error.message);
      return false;
    }

    const legacy = config?.videoMeta;
    if (!legacy || typeof legacy !== 'object' || Object.keys(legacy).length === 0) return false;

    const existing = await readStore(STORE_VIDEO_META).catch(() => ({}));
    // 新文件里已有的条目优先（它才是最新的），旧配置补齐缺失的
    const entries = { ...legacy, ...(existing?.entries ?? {}) };
    await mergeStore(STORE_VIDEO_META, { version: CONFIG_VERSION, entries });
    await mergeStore(STORE_CONFIG, { videoMeta: undefined });
    logger.info?.(
      `[store] 已把 ${Object.keys(legacy).length} 条视频元数据迁到 ${STORE_VIDEO_META}`
    );
    return true;
  }

  /**
   * 把视图 / 窗口偏好从 config.json 搬到 preferences.json（一次性迁移）。
   *
   * 与 `splitVideoMetaOut` 同型：先写新文件、再清旧字段，中途失败时旧数据仍在
   * config.json 里，下次启动会重试；已经是新布局时是 no-op（不写盘）。
   * 新旧两处都有值时以 preferences.json 为准（那边才是迁移后写入的目标），
   * 只把 config.json 里缺的键补过去。
   *
   * @returns {Promise<boolean>} 是否真的搬了
   */
  async function splitPreferencesOut() {
    let config;
    try {
      config = await readStore(STORE_CONFIG);
    } catch (error) {
      logger.warn('[store] 读取配置失败，跳过视图偏好拆分:', error.message);
      return false;
    }

    const legacyKeys = PREFERENCE_KEYS.filter((key) => config?.[key] !== undefined);
    if (legacyKeys.length === 0) return false;

    const existing = await readStore(STORE_PREFERENCES).catch(() => ({}));
    const patch = {};
    for (const key of legacyKeys) {
      if (existing?.[key] === undefined) patch[key] = config[key];
    }
    if (Object.keys(patch).length > 0) {
      await mergeStore(STORE_PREFERENCES, { ...patch, version: PREFERENCES_VERSION });
    }
    // 旧字段用 undefined 覆盖，JSON 序列化会删掉键
    const clear = {};
    for (const key of legacyKeys) clear[key] = undefined;
    await mergeStore(STORE_CONFIG, clear);
    logger.info?.(`[store] 已把 ${legacyKeys.join(' / ')} 迁到 ${STORE_PREFERENCES}`);
    return true;
  }

  /**
   * 写入窗口几何 / 最大化状态（只落 preferences.json，不碰 config.json）。
   * 走 `mergeStore` 的组提交队列：拖拽窗口产生的连续保存会合并成一次写盘。
   */
  function saveWindowState(patch) {
    if (!patch || typeof patch !== 'object') return Promise.resolve(false);
    const clean = {};
    if (patch.windowBounds !== undefined) clean.windowBounds = patch.windowBounds;
    if (patch.windowMaximized !== undefined) clean.windowMaximized = patch.windowMaximized;
    if (Object.keys(clean).length === 0) return Promise.resolve(false);
    return mergeStore(STORE_PREFERENCES, { ...clean, version: PREFERENCES_VERSION });
  }

  /**
   * 清理写盘中遗留的临时文件。
   *
   * `writeStore` 的 catch 会 unlink 自己的临时文件，但**进程在 write 与 rename 之间
   * 被杀**就留下垃圾，且启动时从不清理 —— 本机实测积了 13 个（11-20 至 12-10）。
   * 只清本项目自己的命名形态（`<store>.json.<pid>.<seq>.tmp`），且只清超过一天的：
   * 一天之内可能是另一个实例正在写，宁可留着。
   */
  async function cleanupStaleTemps(maxAgeMs = 24 * 60 * 60 * 1000) {
    const ownStore =
      /^(?:config|ai-cache|ai-config|video-meta|hash-index|preferences)\.json\.\d+\.\d+\.tmp$/;
    // 派生缓存（尺寸 / EXIF / 指纹）走 `<name>.json.tmp` 的临时名，同样可能在 rename 前被杀
    const derivedCache = /^(?:metadata-size-cache|metadata-exif|file-ids)\.json\.tmp$/;
    let removed = 0;
    try {
      const names = await fs.promises.readdir(userDataDir);
      const now = Date.now();
      for (const name of names) {
        if (!ownStore.test(name) && !derivedCache.test(name)) continue;
        const full = path.join(userDataDir, name);
        try {
          // eslint-disable-next-line no-await-in-loop
          const stats = await fs.promises.stat(full);
          if (now - stats.mtimeMs < maxAgeMs) continue;
          // eslint-disable-next-line no-await-in-loop
          await unlink(full);
          removed += 1;
        } catch {
          /* 已被其它实例清掉 / 没权限：忽略，不影响启动 */
        }
      }
    } catch (error) {
      logger.warn('[store] 清理遗留临时文件失败:', error.message);
    }
    if (removed > 0) logger.info?.(`[store] 清理了 ${removed} 个遗留临时文件`);
    return removed;
  }

  /**
   * 等待所有写队列排空。退出前调用。
   *
   * 为什么需要：`save-config` 是「合并 → 写盘」的异步链，`before-quit` 不等它，
   * 关窗瞬间的最后一次保存就会丢 —— 用户看到的是「刚改的又变回去了」。
   * 带超时：一个卡住的写不该让应用退不出去（数据完整性与可用性在这里取后者）。
   *
   * @returns {Promise<boolean>} true = 全部排空；false = 超时
   */
  async function flush(timeoutMs = 2000) {
    const pending = [...storeWriteChains.values()];
    if (pending.length === 0) return true;
    let timer;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => resolve('timeout'), timeoutMs);
      timer.unref?.();
    });
    try {
      const result = await Promise.race([Promise.allSettled(pending), timeout]);
      return result !== 'timeout';
    } finally {
      clearTimeout(timer);
    }
  }

  function registerStoreIpc({ handle, ok, fail }) {
    /**
     * 读取配置。
     * 注意这里的 fail-soft：配置文件损坏时返回空配置而不是 fail —— 配置读不出来
     * 不应该让应用起不来（用户会看到「图库打不开」而不是「配置坏了」，更难自救）。
     * 损坏本身记在日志里；「备份损坏文件并提示用户」是另一个独立事项。
     */
    handle('load-config', async () => {
      try {
        const config = await readStore(STORE_CONFIG);
        /**
         * 视图 / 窗口偏好从 preferences.json 拼回来，渲染层看到的是同一个
         * PersistedConfig；读不到就当没有（回到默认布局）。
         * `version` 始终取 config.json 的标注版本，不把偏好文件自己的版本号混进来。
         */
        const prefStore = await readStore(STORE_PREFERENCES).catch(() => ({}));
        const merged = { ...config };
        for (const key of PREFERENCE_KEYS) {
          if (prefStore?.[key] !== undefined) merged[key] = prefStore[key];
        }
        /**
         * 视频元数据从独立文件拼回去，渲染层看到的仍是 `config.videoMeta`。
         * 读不到（首次运行 / 损坏）就当没有：它是可再生数据，重看一遍视频即可重建。
         */
        const videoMeta = await readStore(STORE_VIDEO_META)
          .then((store) => store?.entries)
          .catch(() => undefined);
        return ok(videoMeta ? { ...merged, videoMeta } : merged);
      } catch (error) {
        // 读不出来 ≠ 配置为空。返回 fail 而不是 ok({})：
        // 后者会让渲染层以为「用户没有任何收藏」，随后的一次写入就把真配置覆盖掉。
        logger.warn('Failed to load config:', error.message);
        return fail(`无法读取配置：${error.message}`, error.code || 'CONFIG_READ_FAILED');
      }
    });

    // 每次保存都直接落盘：写入量很小，但「改完就退出」不应丢数据
    handle('save-config', async (event, patch) => {
      if (!patch || typeof patch !== 'object') {
        return fail('无效的配置内容');
      }
      /**
       * `videoMeta` 单独写：它由渲染层整体快照提交（1500ms 防抖），
       * 混在 config.json 里会让每一次收藏 / 标签写入都带上 140 KB 的无关数据。
       * 摘出来之后 config.json 只装真正属于「用户配置 + 标注」的东西。
       */
      const { videoMeta, ...rest } = patch;
      if (videoMeta && typeof videoMeta === 'object') {
        const savedMeta = await mergeStore(STORE_VIDEO_META, {
          version: CONFIG_VERSION,
          entries: videoMeta,
        });
        if (!savedMeta) return fail('视频元数据保存失败');
      }

      /**
       * 视图 / 窗口偏好拆到 preferences.json：偏好保存不序列化标注资产，
       * 标注保存也不携带偏好；只带 version 的提交不写任何文件。
       */
      const prefPatch = {};
      for (const key of PREFERENCE_KEYS) {
        if (rest[key] !== undefined) {
          prefPatch[key] = rest[key];
          delete rest[key];
        }
      }

      let wrotePrefs = false;
      if (Object.keys(prefPatch).length > 0) {
        const savedPrefs = await mergeStore(STORE_PREFERENCES, {
          ...prefPatch,
          version: PREFERENCES_VERSION,
        });
        if (!savedPrefs) return fail('偏好设置保存失败');
        wrotePrefs = true;
      }

      // 只有 version（渲染层每次保存都会附上它）时不必重写整份配置
      const wroteConfig = Object.keys(rest).some((key) => key !== 'version');
      if (wroteConfig) {
        const saved = await mergeStore(STORE_CONFIG, rest);
        if (!saved) return fail('配置保存失败');
      }
      if (!wrotePrefs && !wroteConfig) return ok(true);

      // 主题与原生材质必须同步切换（见 applyNativeTheme 的注释）。
      // 主题存在 preferences.theme 里；同时兼容顶层写法与旧布局。
      const preferenceTheme =
        prefPatch.preferences && typeof prefPatch.preferences === 'object'
          ? prefPatch.preferences.theme
          : undefined;
      applyNativeTheme(preferenceTheme ?? rest.theme ?? rest.preferences?.theme);
      return ok(true);
    });

    handle('load-ai-cache', async () => {
      try {
        return ok(await readStore(STORE_AI_CACHE));
      } catch (error) {
        // 与配置同理：AI 缓存只是可再生的加速数据，读不出来就当没有
        logger.warn('Failed to load AI cache, falling back to empty:', error.message);
        return ok({});
      }
    });

    // AI 结果由渲染进程整体维护（含条数上限），这里直接替换 entries
    handle('save-ai-cache', async (event, entries) => {
      const saved = await mergeStore(STORE_AI_CACHE, { version: CONFIG_VERSION, entries });
      if (!saved) {
        return fail('AI 缓存保存失败');
      }
      return ok(true);
    });

    /**
     * 读取 dHash 跨会话索引。
     * 读不出来就是没有缓存：重复检测重算一遍即可，不阻断任何操作。
     */
    handle('load-hash-index', async () => {
      try {
        const store = await readStore(STORE_HASH_INDEX);
        return ok(sanitizeHashIndex(store?.entries) ?? {});
      } catch (error) {
        logger.warn('Failed to load hash index, falling back to empty:', error.message);
        return ok({});
      }
    });

    /**
     * 整体替换索引（渲染层持有 LRU，负责淘汰顺序）。
     * 校验放在写盘前：`path:` 开头的键与非 16 位十六进制一律丢弃 ——
     * 索引的身份只能是内容指纹，不能悄悄退回按路径记录。
     */
    handle('save-hash-index', async (event, entries) => {
      const clean = sanitizeHashIndex(entries);
      if (!clean) return fail('哈希索引内容无效');
      const saved = await mergeStore(STORE_HASH_INDEX, { version: 1, entries: clean });
      if (!saved) return fail('哈希索引保存失败');
      return ok(true);
    });
  }

  return {
    STORE_CONFIG,
    STORE_AI_CACHE,
    STORE_AI_CONFIG,
    STORE_VIDEO_META,
    STORE_HASH_INDEX,
    STORE_PREFERENCES,
    storeCache,
    readStore,
    mergeStore,
    currentConfig,
    flush,
    drainStorageNotices,
    withStoreLock,
    writeStore,
    splitVideoMetaOut,
    splitPreferencesOut,
    saveWindowState,
    cleanupStaleTemps,
    registerStoreIpc,
  };
}

module.exports = { createStore };
