'use strict';

const fs = require('fs');
const path = require('path');
const { promisify } = require('util');
const { CONFIG_VERSION } = require('./migrations.cjs');

const readFile = promisify(fs.readFile);
const rename = promisify(fs.rename);
const unlink = promisify(fs.unlink);
const copyFile = promisify(fs.copyFile);
// 原子写必须配 fsync：临时文件写完就 rename，断电后可能得到「名字在、内容空」
const { writeFileDurable, fsyncDirectory } = require('./fs-ops.cjs');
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
  // - ai-config.json：AI 服务配置（API Key / Base URL / 模型），由应用内「AI 设置」写入
  // 都先写临时文件再 rename（原子替换），避免写入中途被打断而损坏整个文件。
  // ---------------------------------------------------------------------------
  const STORE_CONFIG = 'config.json';
  const STORE_AI_CACHE = 'ai-cache.json';
  const STORE_AI_CONFIG = 'ai-config.json';

  /** fileName → 解析后的对象（内存缓存，避免每次读盘） */
  const storeCache = new Map();

  function storePath(fileName) {
    return path.join(userDataDir, fileName);
  }

  /**
   * 存储损坏的通知队列。
   *
   * 损坏文件已经被改名留证（见 readStore），但**用户不知道** —— 他只会发现
   * 「我的相册/收藏没了」，既不知道原因，也不知道有备份可捞。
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
      // 原本还有救的收藏 / 相册 / 标签就真的没了。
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

  /**
   * 写盘前滚动保留上一版 config.json。
   * 迁移 / 误写把配置改坏时，.bak 与 .bak.1 是最后一道可回退的副本。
   * 备份失败只告警，绝不阻断主写入：写不进配置比少一份备份严重得多。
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
      await copyFile(target, bak);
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
    // 临时文件名必须唯一：固定 .tmp 会让两次并发写入互相截断
    //（后一次以 w 模式打开即清空前一次尚未落盘的内容）
    const tmp = `${target}.${process.pid}.${(storeTmpSeq += 1)}.tmp`;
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

  async function mergeStore(fileName, patch) {
    if (!patch || typeof patch !== 'object') return false;
    return withStoreLock(fileName, async () => {
      let store;
      try {
        store = await readStore(fileName);
      } catch (error) {
        // 「读-改-写」的第一步就失败：内存里没有可信的基线，继续写等于拿空对象覆盖
        throw new Error(overwriteBlockedMessage(error), { cause: error });
      }
      Object.assign(store, patch);
      await writeStore(fileName);
      return true;
    });
  }

  /** 同步读取已加载的配置（窗口尺寸等主进程内部数据用） */
  function currentConfig() {
    return storeCache.get(STORE_CONFIG) ?? {};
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
     * 损坏本身记在日志里；「备份损坏文件并提示用户」是 P2 的独立事项。
     */
    handle('load-config', async () => {
      try {
        return ok(await readStore(STORE_CONFIG));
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
      const saved = await mergeStore(STORE_CONFIG, patch);
      if (!saved) {
        return fail('配置保存失败');
      }
      // 主题与原生材质必须同步切换（见 applyNativeTheme 的注释）。
      // 主题存在 preferences.theme 里；同时兼容将来可能出现的顶层写法。
      applyNativeTheme(patch.theme ?? patch.preferences?.theme);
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
  }

  return {
    STORE_CONFIG,
    STORE_AI_CACHE,
    STORE_AI_CONFIG,
    storeCache,
    readStore,
    mergeStore,
    currentConfig,
    flush,
    drainStorageNotices,
    withStoreLock,
    writeStore,
    registerStoreIpc,
  };
}

module.exports = { createStore };
