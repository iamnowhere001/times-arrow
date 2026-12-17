'use strict';

/**
 * 本文件里的 IO 循环一律刻意串行，因此统一关闭 no-await-in-loop：
 *   - 废纸篓匹配必须「找到即停」，并发反而会误伤同名候选；
 *   - 目录遍历串行是为了控制同时打开的文件句柄数；
 *   - 备份串行是为了按文件顺序回报进度，并且不与用户的其他磁盘操作抢 IO。
 */
/* eslint-disable no-await-in-loop */

/**
 * 「数据与备份」专项的主进程 IPC 集合。
 *
 * 一组能力，一个共同目标：用户的标注与文件不该因为路径变化或误操作而丢失。
 * 集中在同一模块里，是为了让所有「接收渲染层路径」的入口集中做白名单校验 ——
 * 这是本项目的安全约定，散到多个文件里最容易漏。
 *
 * 包含：内容指纹、配置导出 / 导入、路径重连、操作日志与撤销、按原目录增量备份。
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { computeFileFingerprint, computeFileFingerprints } = require('../lib/fingerprint.cjs');
const { createFileIdCache } = require('./media/identity-cache.cjs');
const { moveAcrossDevices } = require('./fs-ops.cjs');
const { CONFIG_VERSION } = require('./migrations.cjs');

const STORE_CONFIG = 'config.json';
const STORE_PREFERENCES = 'preferences.json';
const PREFERENCE_KEYS = ['preferences', 'windowBounds', 'windowMaximized'];
const STORE_AI_CACHE = 'ai-cache.json';
// 视频元数据有自己的文件（见 store.cjs）：导入配置时也要落到那里，否则会把它重新写回 config.json
const STORE_VIDEO_META = 'video-meta.json';
const LOG_FILE = 'operation-log.jsonl';
const LOG_LIMIT = 2000;
const MAX_BACKUP_DEPTH = 12;

/** 「已隐藏」功能已移除：导出 / 导入 / 路径重连时统一剔除旧配置里的遗留字段 */
function stripHiddenData(config) {
  const out = { ...(config ?? {}) };
  delete out.hidden;
  if (out.orphans) {
    out.orphans = { ...out.orphans };
    delete out.orphans.hidden;
  }
  return out;
}

function orphanEntries(orphans, rekey) {
  const items = [];
  for (const [field, value] of Object.entries(orphans ?? {})) {
    if (Array.isArray(value)) {
      for (const old of value) {
        const next = rekey(old);
        if (next) items.push({ field, old, next, isArray: true });
      }
    } else {
      for (const [old, record] of Object.entries(value ?? {})) {
        const next = rekey(old);
        if (next) items.push({ field, old, next, record, isArray: false });
      }
    }
  }
  return items;
}

function createDataAssets({
  handle,
  ok,
  fail,
  isPathAuthorized,
  logger,
  dialog,
  store,
  userDataDir,
  send,
  onOperationLogged,
  computeFileIds,
  flushFileIds,
}) {
  const { readStore, mergeStore } = store;
  const logPath = path.join(userDataDir, LOG_FILE);
  /**
   * 内容指纹的持久缓存：启动恢复图库时，绝大多数文件上次已经算过且体积 / mtime 未变，
   * 命中即跳过读盘。它只是派生缓存，不参与持久化身份（见 media/identity-cache.cjs）。
   *
   * 生产入口由媒体管线注入同一份实例（缩略图 / 预览 key 也在用）；只有单测直接构造
   * data-assets 时才按需自建一份，避免同一文件出现两份内存快照互相覆盖。
   */
  let localFileIdCache = null;
  const getLocalFileIdCache = () => {
    if (!localFileIdCache) {
      localFileIdCache = createFileIdCache({
        filePath: path.join(userDataDir, 'file-ids.json'),
        logger,
      });
    }
    return localFileIdCache;
  };

  // -------------------------------------------------------------------------
  // 操作日志：追加式 jsonl，撤销另写一行而不是改写历史
  // -------------------------------------------------------------------------
  /**
   * 操作日志的写队列与行数缓存。
   *
   * 旧实现每追加一行就把**整个日志读回来**数行数 —— 批量重命名 500 张，
   * 就是 500 次越来越大的读盘（平方级 IO），而且直接卡在每条 rename 的落盘链上。
   *
   * 现在行数只在首次写入时读一次，之后在内存里累加；只有超过上限才整文件滚动。
   * 写必须串行：否则「读回 → 重写」会把队列里后追加的行覆盖掉，
   * 而并发的批量操作（move-files 的 Promise.all 埋点）正是常态。
   *
   * 单实例锁（v0.7.1）保证不会有第二个进程同时写这份日志，
   * 因此内存行数不会与磁盘分叉。
   */
  let logWriteChain = Promise.resolve();
  let logLineCount = null;
  let logTmpSeq = 0;
  let logDirReady = false;

  async function appendLine(line) {
    if (!logDirReady) {
      await fs.promises.mkdir(userDataDir, { recursive: true });
      logDirReady = true;
    }
    if (logLineCount === null) {
      const raw = await fs.promises.readFile(logPath, 'utf8').catch(() => '');
      logLineCount = raw.trim().split('\n').filter(Boolean).length;
    }

    await fs.promises.appendFile(logPath, line, 'utf8');
    logLineCount += 1;
    if (logLineCount <= LOG_LIMIT) return;

    // 按条数上限滚动：临时文件 + rename，避免中途断电留下半截日志
    const raw = await fs.promises.readFile(logPath, 'utf8').catch(() => '');
    const kept = raw.trim().split('\n').filter(Boolean).slice(-LOG_LIMIT);
    const tmp = `${logPath}.${process.pid}.${(logTmpSeq += 1)}.tmp`;
    await fs.promises.writeFile(tmp, kept.join('\n') + '\n', 'utf8');
    await fs.promises.rename(tmp, logPath);
    logLineCount = kept.length;
  }

  async function appendOperation(entry) {
    try {
      const line = JSON.stringify({ id: crypto.randomUUID(), at: Date.now(), ...entry }) + '\n';
      const task = logWriteChain.then(() => appendLine(line));
      // 队列不能被上一次失败卡死：失败只影响调用方拿到的返回值
      logWriteChain = task.catch(() => {});
      await task;
      // 日志变了，菜单里的「撤销」可用性与标题要跟着变（失败不影响文件操作）
      try {
        onOperationLogged?.();
      } catch {
        // 菜单刷新失败不能冒泡成文件操作失败
      }
      return true;
    } catch (error) {
      // 日志写失败绝不能阻断已完成的文件操作
      logger?.warn?.('[operations] 写入操作日志失败:', error.message);
      return false;
    }
  }

  /** 供 main.cjs 的文件操作 handler 埋点；内部吞掉所有异常 */
  const recordOperation = appendOperation;

  async function listOperations({ offset = 0, limit = 50, type = 'all' } = {}) {
    const raw = await fs.promises.readFile(logPath, 'utf8').catch(() => '');
    const all = raw
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
    const undone = new Set(all.filter((e) => e.type === 'undo' && e.target).map((e) => e.target));
    const ops = all
      .filter((e) => e.type !== 'undo')
      .reverse()
      .map((e) => ({ ...e, undone: undone.has(e.id) }));
    const filtered = type === 'all' ? ops : ops.filter((e) => e.type === type);
    return { entries: filtered.slice(offset, offset + limit), total: filtered.length };
  }

  /**
   * 撤销删除：Electron 的 shell.trashItem 是单向的，没有「取回」API。
   * macOS 上废纸篓就是 ~/.Trash，按 文件名 + size + mtime 三重校验后 rename 回原位；
   * 找不到就明确报错，绝不静默假装成功，也绝不覆盖原位置已有的文件。
   */
  async function restoreFromTrash(op) {
    if (process.platform !== 'darwin') {
      return fail('自动取回目前仅支持 macOS，请在废纸篓中手动找回');
    }
    const trashDir = path.join(os.homedir(), '.Trash');
    const base = path.basename(op.from);
    const names = await fs.promises.readdir(trashDir).catch(() => null);
    if (!names) return fail('无法读取废纸篓');

    for (const name of names) {
      // 同名冲突时 macOS 会给废纸篓里的文件加后缀
      if (name !== base && !name.startsWith(`${base} `)) continue;
      const candidate = path.join(trashDir, name);
      const stat = await fs.promises.stat(candidate).catch(() => null);
      if (!stat?.isFile()) continue;
      if (op.size && stat.size !== op.size) continue;
      if (op.mtime && Math.abs(stat.mtimeMs - op.mtime) > 5000) continue;
      if (fs.existsSync(op.from)) {
        return fail('原位置已有同名文件，为避免覆盖未自动取回');
      }
      await fs.promises.rename(candidate, op.from);
      return null;
    }
    return fail('废纸篓里未找到匹配的文件（可能已被清空或改名），请手动取回');
  }

  /**
   * 撤销**一批**重命名（v0.7.0）。
   *
   * 与 `undoOperation` 的区别只在粒度：这里把同一次批量重命名（共享 `batch` 标识）
   * 的全部 rename 记录按**逆序**改回。逆序不是洁癖 —— 批内可能存在
   * 「A 改成 B 的旧名」这类链式改名，正序回滚会撞上还没腾空的路径。
   *
   * 单条失败不影响其余条目：能改回多少改回多少，并把失败原因逐条回报，
   * 由界面明确告知「N 项未能改回」，不做「全部成功」的假象。
   */
  async function undoRenameBatch(batchId) {
    if (!batchId || typeof batchId !== 'string') return fail('无效的批次标识');

    const { entries } = await listOperations({ offset: 0, limit: LOG_LIMIT, type: 'rename' });
    // listOperations 已按最新在前排序，正是需要的逆序
    const batch = entries.filter((entry) => entry.batch === batchId && !entry.undone);
    if (batch.length === 0) return fail('这批重命名已撤销，或日志中已不存在');

    const restored = [];
    const failed = [];

    for (const op of batch) {
      if (!op.from || !op.to) {
        failed.push({ from: op.from, to: op.to, reason: '日志缺少路径' });
        continue;
      }
      if (!isPathAuthorized(op.from) || !isPathAuthorized(op.to)) {
        failed.push({ from: op.from, to: op.to, reason: '路径不在当前会话的授权范围' });
        continue;
      }
      if (!fs.existsSync(op.to)) {
        failed.push({ from: op.from, to: op.to, reason: '改名后的文件已不在原处' });
        continue;
      }
      // 仅大小写变化时，原路径在当前文件系统上「存在」—— 它和 op.to 是同一份文件，
      // 不能按「已被占用」拒绝
      const caseOnly = op.from.toLowerCase() === op.to.toLowerCase();
      if (!caseOnly && fs.existsSync(op.from)) {
        failed.push({ from: op.from, to: op.to, reason: '原文件名已被占用' });
        continue;
      }
      try {
        await fs.promises.rename(op.to, op.from);
        await appendOperation({ type: 'undo', target: op.id, result: 'renamed-back' });
        restored.push({ from: op.from, to: op.to });
      } catch (error) {
        failed.push({ from: op.from, to: op.to, reason: error.message });
      }
    }

    logger?.debug?.(
      `[operations] 撤销批次 ${batchId}: ${restored.length} 成功 / ${failed.length} 失败`
    );
    return ok({ restored, failed });
  }

  /**
   * 撤销**一批**移动（2026-12 审查 2.6）。
   *
   * 为什么需要单独一条：重命名有「撤销本次改名」，删除有废纸篓，只有移动
   * 成功后什么入口都没有 —— 而它恰恰最容易点错目标文件夹，还会顺手把移到
   * 库外的条目从列表里摘掉。撤销能力的分布不对称，说明它不是一个统一设计。
   *
   * 与 `undoRenameBatch` 同一套口径：按逆序逐条移回，逐条回报失败原因，
   * 绝不覆盖原位置已有的同名文件，原文件夹已被删掉时明确失败而不是凭空复活目录。
   */
  async function undoMoveBatch(batchId) {
    if (!batchId || typeof batchId !== 'string') return fail('无效的批次标识');

    const { entries } = await listOperations({ offset: 0, limit: LOG_LIMIT, type: 'move' });
    // listOperations 已按最新在前排序，正是需要的逆序
    const batch = entries.filter((entry) => entry.batch === batchId && !entry.undone);
    if (batch.length === 0) return fail('这批移动已撤销，或日志中已不存在');

    const restored = [];
    const failed = [];

    for (const op of batch) {
      if (!op.from || !op.to) {
        failed.push({ from: op.from, to: op.to, reason: '日志缺少路径' });
        continue;
      }
      if (!isPathAuthorized(op.from) || !isPathAuthorized(op.to)) {
        failed.push({ from: op.from, to: op.to, reason: '路径不在当前会话的授权范围' });
        continue;
      }
      if (!fs.existsSync(op.to)) {
        failed.push({ from: op.from, to: op.to, reason: '移动后的文件已不在原处' });
        continue;
      }
      if (!fs.existsSync(path.dirname(op.from))) {
        failed.push({ from: op.from, to: op.to, reason: '原文件夹已不存在' });
        continue;
      }
      if (fs.existsSync(op.from)) {
        failed.push({ from: op.from, to: op.to, reason: '原位置已有同名文件' });
        continue;
      }
      try {
        try {
          await fs.promises.rename(op.to, op.from);
        } catch (error) {
          if (error.code !== 'EXDEV') throw error;
          // 移回同样可能跨卷：复制后删副本，与 move-files 的 partial 语义一致
          const moved = await moveAcrossDevices(op.to, op.from);
          if (moved.partial) {
            failed.push({
              from: op.from,
              to: op.to,
              reason: `已复制回原位置，但未能删除目标副本：${moved.error}`,
            });
            continue;
          }
        }
        await appendOperation({ type: 'undo', target: op.id, result: 'moved-back' });
        restored.push({ from: op.from, to: op.to });
      } catch (error) {
        failed.push({ from: op.from, to: op.to, reason: error.message });
      }
    }

    logger?.debug?.(
      `[operations] 撤销移动批次 ${batchId}: ${restored.length} 成功 / ${failed.length} 失败`
    );
    return ok({ restored, failed });
  }

  async function undoOperation(id) {
    const { entries } = await listOperations({ offset: 0, limit: LOG_LIMIT, type: 'all' });
    const op = entries.find((e) => e.id === id);
    if (!op) return fail('找不到这条操作记录');
    if (op.undone) return fail('这条操作已经撤销过了');

    if (op.type === 'rename') {
      if (!isPathAuthorized(op.from) || !isPathAuthorized(op.to)) {
        return fail('路径不在当前会话的授权范围内，请先重新导入该目录');
      }
      if (!fs.existsSync(op.to)) return fail('改名后的文件已不在原处，无法自动改回');
      if (fs.existsSync(op.from)) return fail('原文件名已被占用，为避免覆盖未自动改回');
      await fs.promises.rename(op.to, op.from);
      await appendOperation({ type: 'undo', target: id, result: 'renamed-back' });
      // 一并回报类型与前后路径：渲染层要据此把列表里的条目换回原名，
      // 只给 path 的话「磁盘还原了、界面还显示新名字」这种不一致就会再现。
      return ok({ path: op.from, type: op.type, from: op.from, to: op.to });
    }

    if (op.type === 'delete') {
      if (!isPathAuthorized(op.from)) {
        return fail('原路径不在当前会话的授权范围内，请先重新导入该目录');
      }
      const error = await restoreFromTrash(op);
      if (error) return error;
      await appendOperation({ type: 'undo', target: id, result: 'restored' });
      // 删除没有 `to`：渲染层靠 `from` 从会话登记里把条目放回列表
      return ok({ path: op.from, type: op.type, from: op.from });
    }

    if (op.type === 'move') {
      if (!isPathAuthorized(op.from) || !isPathAuthorized(op.to)) {
        return fail('路径不在当前会话的授权范围内，请先重新导入该目录');
      }
      if (!fs.existsSync(op.to)) return fail('移动后的文件已不在原处，无法自动移回');
      // 原文件夹被删掉时不重建目录：凭空复活一个空目录比明确失败更让人困惑
      if (!fs.existsSync(path.dirname(op.from))) {
        return fail('原文件夹已不存在，无法自动移回');
      }
      // 与重命名同一套「绝不覆盖」口径：原位置已有同名文件就停手
      if (fs.existsSync(op.from)) {
        return fail('原位置已有同名文件，为避免覆盖未自动移回');
      }
      try {
        await fs.promises.rename(op.to, op.from);
      } catch (error) {
        if (error.code === 'EXDEV') {
          const moved = await moveAcrossDevices(op.to, op.from);
          if (moved.partial) {
            return fail(`已复制回原位置，但未能删除目标副本：${moved.error}`);
          }
        } else {
          return fail(`自动移回失败：${error.message}`);
        }
      }
      await appendOperation({ type: 'undo', target: id, result: 'moved-back' });
      return ok({ path: op.from, type: op.type, from: op.from, to: op.to });
    }

    return fail(`${op.type} 类型的操作暂不支持自动撤销，请按日志里的路径手工处理`);
  }

  /** 自动撤销支持的类型：菜单据此决定「撤销」是否可用 */
  const UNDOABLE_TYPES = new Set(['rename', 'delete', 'move']);
  const UNDO_LABELS = { rename: '重命名', delete: '删除', move: '移动' };

  /**
   * 菜单状态的唯一来源。
   *
   * 操作日志是主进程的资产（渲染层只读），所以「有没有可撤销的操作」也由这里算，
   * 避免渲染层再维护一份可能漂移的镜像。只取最近一条：撤销栈本来就只做单级。
   */
  async function getUndoState() {
    const { entries } = await listOperations({ offset: 0, limit: 1, type: 'all' });
    const latest = entries[0];
    const undoable = Boolean(latest && !latest.undone && UNDOABLE_TYPES.has(latest.type));
    return {
      canUndo: undoable,
      undoLabel: undoable ? (UNDO_LABELS[latest.type] ?? '') : '',
    };
  }

  // -------------------------------------------------------------------------
  // IPC
  // -------------------------------------------------------------------------
  handle('compute-file-ids', async (event, paths) => {
    if (!Array.isArray(paths)) return fail('无效的路径列表');
    const allowed = paths.filter((p) => typeof p === 'string' && p && isPathAuthorized(p));
    if (allowed.length === 0) return ok({});
    const ids = computeFileIds
      ? await computeFileIds(allowed)
      : await getLocalFileIdCache().computeIds(allowed);
    return ok(ids);
  });

  /** 导出配置：只带用户数据，刻意不含 ai-config.json（含密钥密文，导出即脱离本机保护边界） */
  handle('export-config', async () => {
    const config = await readStore(STORE_CONFIG);
    const prefStore = await readStore(STORE_PREFERENCES).catch(() => ({}));
    const aiCache = await readStore(STORE_AI_CACHE);
    const chosen = await dialog.showSaveDialog({
      title: '导出显影配置',
      defaultPath: '显影-config.json',
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (chosen.canceled || !chosen.filePath) return ok(null);

    // 视图 / 窗口偏好单独落盘，但导出格式与旧版一致：拼回 config 一起带走
    const exportedConfig = { ...config };
    for (const key of PREFERENCE_KEYS) {
      if (prefStore?.[key] !== undefined) exportedConfig[key] = prefStore[key];
    }

    const payload = {
      // 格式标识，不是显示名：v0.6.1 及更早导出的配置里写的就是 'PhotoMinder'，
      // 改掉会让用户已有的备份全部无法导入。界面文案统一为「显影」不影响这里。
      app: 'PhotoMinder',
      exportedAt: new Date().toISOString(),
      version: CONFIG_VERSION,
      config: stripHiddenData(exportedConfig),
      aiCache,
      note: '不含 AI 设置里的 API Key；导入后需重新填写。',
    };
    await fs.promises.writeFile(chosen.filePath, JSON.stringify(payload, null, 2), 'utf8');
    return ok({ path: chosen.filePath });
  });

  /** 导入配置：二次确认 + 完整替换主要分段；当前配置已由 .bak 轮转留底 */
  handle('import-config', async () => {
    const chosen = await dialog.showOpenDialog({
      title: '导入显影配置',
      properties: ['openFile'],
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (chosen.canceled || !chosen.filePaths?.[0]) return ok(null);

    let payload;
    try {
      payload = JSON.parse(await fs.promises.readFile(chosen.filePaths[0], 'utf8'));
    } catch {
      return fail('文件不是有效的 JSON');
    }
    if (
      !payload ||
      // 见 export-config：'PhotoMinder' 是历史导出文件的格式标识，不能随显示名改
      payload.app !== 'PhotoMinder' ||
      !payload.config ||
      typeof payload.config !== 'object'
    ) {
      return fail('这不是显影导出的配置文件');
    }

    const answer = await dialog.showMessageBox({
      type: 'warning',
      buttons: ['取消', '导入并覆盖'],
      defaultId: 0,
      cancelId: 0,
      message:
        '导入会覆盖当前的收藏 / 标签 / 相簿 / 来源等设置；当前标注配置已自动备份为 config.json.bak（视图偏好不备份）。确定继续？',
    });
    if (answer.response !== 1) return ok(null);

    const src = payload.config;
    const clean = stripHiddenData(src);
    /**
     * 视频元数据写到它自己的文件：它是可再生派生数据，不属于「用户配置 + 标注」。
     * 老版本导出的配置里带着 videoMeta，这里一并接住并搬到新位置。
     */
    if (src.videoMeta && typeof src.videoMeta === 'object') {
      await mergeStore(STORE_VIDEO_META, {
        version: CONFIG_VERSION,
        entries: src.videoMeta,
      });
    }
    /**
     * 视图偏好写它自己的文件（ADR-041）；旧导出文件里的 `preferences` 照样接住。
     * 窗口几何不在导入范围内（保持当前窗口位置与大小），与旧版行为一致。
     */
    await mergeStore(STORE_PREFERENCES, {
      version: 1,
      preferences: src.preferences ?? {},
    });
    await mergeStore(STORE_CONFIG, {
      version: CONFIG_VERSION,
      favorites: src.favorites ?? [],
      // 旧字段不再使用；写入 undefined 后 JSON 序列化会彻底抹掉它
      hidden: undefined,
      tags: src.tags ?? {},
      dateOverrides: src.dateOverrides ?? {},
      // 新布局下 videoMeta 不进 config.json（见 store.cjs）；写 undefined 顺便清掉旧值
      videoMeta: undefined,
      albums: src.albums ?? [],
      // 手动相簿：成员是内容指纹，与收藏 / 标签同一套身份，导入后直接可用。
      // 缺失时写空数组，避免「导入旧配置后旧相簿还留在界面上」。
      manualAlbums: Array.isArray(src.manualAlbums) ? src.manualAlbums : [],
      sources: src.sources ?? [],
      // 旧布局的偏好字段若还留在 config.json 里，一并清掉（新布局只认 preferences.json）
      preferences: undefined,
      windowBounds: undefined,
      windowMaximized: undefined,
      duplicate: src.duplicate ?? {},
      orphans: clean.orphans ?? {},
    });
    if (payload.aiCache) {
      await mergeStore(STORE_AI_CACHE, {
        version: CONFIG_VERSION,
        entries: payload.aiCache.entries ?? {},
        orphans: payload.aiCache.orphans ?? {},
      });
    }
    return ok({ path: chosen.filePaths[0], needReload: true });
  });

  /** 路径重连面板的数据：来源可用性 + 待续接的孤儿记录数 */
  handle('get-relink-candidates', async () => {
    const config = await readStore(STORE_CONFIG);
    const sources = (config.sources ?? []).filter((s) => s && typeof s.path === 'string');
    const list = await Promise.all(
      sources.map(async (s) => ({
        path: s.path,
        kind: s.kind,
        available: await fs.promises
          .access(s.path)
          .then(() => true)
          .catch(() => false),
      }))
    );
    const orphans = config.orphans ?? {};
    const orphanCount = Object.values(orphans).reduce(
      (n, v) => n + (Array.isArray(v) ? v.length : Object.keys(v ?? {}).length),
      0
    );
    return ok({ sources: list, orphanCount });
  });

  /**
   * 把某个来源从 oldRoot 重连到 newRoot：
   * 改 sources 路径，并把 orphans 里该前缀下的旧记录按新路径重算指纹、写回主字段。
   * 冲突（同一 id 已有记录）保留现值并计数，不静默覆盖。
   */
  handle('relink-source', async (event, oldRoot, newRoot) => {
    if (typeof oldRoot !== 'string' || typeof newRoot !== 'string' || !oldRoot || !newRoot) {
      return fail('无效的目录路径');
    }
    if (!isPathAuthorized(newRoot)) {
      return fail('目标目录尚未授权，请先通过「选择目录」选中它');
    }

    const config = await readStore(STORE_CONFIG);
    const sources = (config.sources ?? []).map((s) =>
      s.path === oldRoot ? { ...s, path: newRoot } : s
    );
    const rekey = (p) =>
      p === oldRoot || p.startsWith(oldRoot + path.sep) ? newRoot + p.slice(oldRoot.length) : null;

    const orphans = stripHiddenData(config).orphans ?? {};
    const items = orphanEntries(orphans, rekey);
    const ids = await computeFileFingerprints(
      items.map((x) => x.next),
      8
    );

    const patch = { version: CONFIG_VERSION, sources, hidden: undefined };
    const ensure = (field) => {
      if (patch[field]) return;
      patch[field] =
        field === 'favorites' ? [...(config[field] ?? [])] : { ...(config[field] ?? {}) };
    };
    const adopted = { count: 0, conflicts: 0, unresolved: 0 };

    for (const item of items) {
      const id = ids[item.next];
      if (!id) {
        adopted.unresolved += 1;
        continue;
      }
      ensure(item.field);
      const bucket = patch[item.field];
      if (item.isArray) {
        if (bucket.includes(id)) adopted.conflicts += 1;
        else bucket.push(id);
        orphans[item.field] = (orphans[item.field] ?? []).filter((p) => p !== item.old);
      } else {
        if (id in bucket) adopted.conflicts += 1;
        else bucket[id] = item.record;
        if (orphans[item.field]) delete orphans[item.field][item.old];
      }
      adopted.count += 1;
    }
    patch.orphans = orphans;
    /**
     * 重连可能续接到 `videoMeta` 的孤儿记录（v1 迁移留下的）。
     * 它有自己的文件，别写回 config.json —— 那会让写放大问题原地复活。
     */
    if (patch.videoMeta) {
      await mergeStore(STORE_VIDEO_META, {
        version: CONFIG_VERSION,
        entries: { ...(config.videoMeta ?? {}), ...patch.videoMeta },
      });
      patch.videoMeta = undefined;
    }
    await mergeStore(STORE_CONFIG, patch);
    return ok(adopted);
  });

  handle('get-operation-log', async (event, query) => ok(await listOperations(query ?? {})));
  handle('undo-operation', async (event, id) => undoOperation(id));
  handle('undo-rename-batch', async (event, batchId) => undoRenameBatch(batchId));
  handle('undo-move-batch', async (event, batchId) => undoMoveBatch(batchId));

  // -------------------------------------------------------------------------
  // 按原目录结构增量备份
  // -------------------------------------------------------------------------
  let backupRunning = false;
  let backupCancelled = false;
  /** 每 N 个「看起来已备份」的文件抽 1 个核对内容指纹（含第 0 个） */
  const BACKUP_VERIFY_SAMPLE = 20;

  async function walk(dir, depth, out) {
    if (depth > MAX_BACKUP_DEPTH) return;
    const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full, depth + 1, out);
      else if (entry.isFile()) out.push(full);
    }
  }

  handle('start-backup', async (event, targetDir) => {
    if (backupRunning) return fail('已有备份任务在进行中');
    if (typeof targetDir !== 'string' || !targetDir || !isPathAuthorized(targetDir)) {
      return fail('目标目录无效或尚未授权');
    }
    const config = await readStore(STORE_CONFIG);
    const roots = (config.sources ?? [])
      .filter((s) => s && s.kind === 'directory' && typeof s.path === 'string')
      .map((s) => s.path);
    if (roots.length === 0) return fail('没有可备份的目录来源');

    backupRunning = true;
    backupCancelled = false;
    const files = [];
    try {
      for (const root of roots) {
        if (
          !(await fs.promises
            .access(root)
            .then(() => true)
            .catch(() => false))
        )
          continue;
        const found = [];
        await walk(root, 0, found);
        for (const src of found) {
          // 保留原目录结构：备份根下按来源目录名分一层，再跟相对路径
          files.push({ src, rel: path.join(path.basename(root), path.relative(root, src)) });
        }
      }

      const result = {
        total: files.length,
        copied: 0,
        skipped: 0,
        verified: 0,
        failed: 0,
        cancelled: false,
      };
      for (let i = 0; i < files.length; i += 1) {
        if (backupCancelled) {
          result.cancelled = true;
          break;
        }
        const { src, rel } = files[i];
        const dest = path.join(targetDir, rel);
        try {
          const st = await fs.promises.stat(src);
          let skip = false;
          const dt = await fs.promises.stat(dest).catch(() => null);
          if (dt) skip = dt.size === st.size && Math.abs(dt.mtimeMs - st.mtimeMs) < 1000;
          // 体积 + mtime 可能被「等长改写并保留时间戳」骗过：按固定间隔抽一份比内容指纹，
          // 不一致就当作没备份过重新复制；抽样只为控成本，不假装是全量校验。
          if (skip && i % BACKUP_VERIFY_SAMPLE === 0) {
            const [srcId, destId] = await Promise.all([
              computeFileFingerprint(src, st),
              computeFileFingerprint(dest, dt),
            ]);
            if (srcId && destId && srcId === destId) result.verified += 1;
            else skip = false;
          }
          if (skip) {
            result.skipped += 1;
          } else {
            await fs.promises.mkdir(path.dirname(dest), { recursive: true });
            await fs.promises.copyFile(src, dest);
            result.copied += 1;
          }
        } catch (error) {
          result.failed += 1;
          logger?.warn?.('[backup] 复制失败:', src, error.message);
        }
        send('backup-progress', { ...result, done: i + 1, current: rel });
      }
      return ok(result);
    } finally {
      backupRunning = false;
    }
  });

  handle('cancel-backup', async () => {
    backupCancelled = true;
    return ok(true);
  });

  return {
    recordOperation,
    getUndoState,
    /** 退出前同步落盘指纹缓存（异步 flush 可能来不及跑完） */
    flushCaches: () => (flushFileIds ? flushFileIds() : getLocalFileIdCache().flushSync()),
  };
}

module.exports = { createDataAssets };
