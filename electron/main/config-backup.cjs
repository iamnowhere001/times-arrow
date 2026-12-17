'use strict';

/**
 * 配置备份与恢复。
 *
 * ## 解决什么问题
 *
 * `config.json.bak` 是「上一次写入之前」的副本，只覆盖一步；迁移或大版本升级
 * 一次改动的是整份结构，出问题时需要的是「升级前那一刻」的完整快照。
 * 而且公开用户不会去 Finder 里翻 `~/Library/Application Support`。
 *
 * 所以这里做两件事：
 *   1. 在**迁移结构 / 应用版本变化**之前自动打一份快照到 `userData/backups/`；
 *   2. 在「数据与备份」面板里给出列表与一键恢复。
 *
 * ## 为什么备份是单个 JSON 而不是目录
 *
 * 用户可能要把这一份拷到别处；单个文件不会漏掉成员、也不会出现「拷了一半」。
 * 内部保留各文件的**原始文本**而不是解析后重新序列化 —— 恢复要 1:1 还原，
 * 包括当前版本还不认识的字段。
 *
 * ## 恢复的顺序
 *
 * 先给「当前状态」再打一份快照（reason = pre-restore），再覆盖。这样即使用户
 * 恢复错了，也能回到恢复之前 —— 恢复本身不能是一次单向操作。
 */

const fs = require('fs');
const path = require('path');
const { CONFIG_VERSION } = require('./migrations.cjs');
const { writeFileDurable } = require('./fs-ops.cjs');

// 逐个文件串行读写：备份只有 3 个文件、恢复也按固定顺序写，
// 并发在这里换不来任何收益，却会让「哪一份写坏了」难以定位。
/* eslint-disable no-await-in-loop */

const BACKUP_DIR = 'backups';
const PREFIX = 'config-backup-';
const NAME_RE = /^config-backup-(\d{10,})\.json$/;
const KEEP = 5;
/**
 * 「上次运行的版本」单独存一个文件，不写进 config.json。
 *
 * 写 config.json 会连带轮转 `.bak`，而启动阶段的 `.bak` 是恢复链路的一部分
 * （损坏留证、迁移回滚都指着它）—— 为了记一个版本号去动它，代价完全不成比例。
 * 这个文件只服务于「要不要打升级前快照」，坏了也只是少一次备份。
 */
const STATE_FILE = 'app-state.json';
/** 单文件上限：ai-cache.json 可能很大，超过就跳过并在备份里注明，不让备份本身失控 */
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const BACKED_UP_FILES = ['config.json', 'ai-cache.json', 'ai-config.json'];

const REASON_LABEL = {
  migration: '配置结构升级前',
  'version-change': '版本变更前',
  manual: '手动备份',
  'pre-restore': '恢复前',
};

/** 配置里的集合规模：快照差异只比较这些可感知的数量，不导出内容本身 */
function summarizeConfigForDiff(config) {
  const source = config && typeof config === 'object' ? config : {};
  const keys = (value) =>
    value && typeof value === 'object' && !Array.isArray(value) ? Object.keys(value).length : 0;
  const tagNames = new Set();
  if (source.tags && typeof source.tags === 'object') {
    for (const list of Object.values(source.tags)) {
      if (!Array.isArray(list)) continue;
      for (const name of list) if (typeof name === 'string' && name) tagNames.add(name);
    }
  }
  const orphanCount = Object.values(source.orphans ?? {}).reduce(
    (total, value) =>
      total + (Array.isArray(value) ? value.length : Object.keys(value ?? {}).length),
    0
  );
  return {
    favorites: Array.isArray(source.favorites) ? source.favorites.length : 0,
    tags: tagNames.size,
    albums: Array.isArray(source.albums) ? source.albums.length : 0,
    manualAlbums: Array.isArray(source.manualAlbums) ? source.manualAlbums.length : 0,
    sources: Array.isArray(source.sources) ? source.sources.length : 0,
    dateOverrides: keys(source.dateOverrides),
    orphans: orphanCount,
  };
}

const DIFF_LABELS = {
  favorites: '收藏',
  tags: '标签',
  albums: '智能相簿',
  manualAlbums: '手动相簿',
  sources: '来源',
  dateOverrides: '时间修正',
  orphans: '待重连记录',
};

/**
 * 快照与当前配置的规模差异（纯函数，供单测与恢复前预览共用）。
 * `snapshot` 是恢复后会变成的数量，`current` 是现在的数量。
 */
function diffConfigSnapshots(snapshotConfig, currentConfig) {
  const snapshot = summarizeConfigForDiff(snapshotConfig);
  const current = summarizeConfigForDiff(currentConfig);
  const items = Object.keys(DIFF_LABELS).map((key) => ({
    key,
    label: DIFF_LABELS[key],
    snapshot: snapshot[key],
    current: current[key],
  }));
  return { items, changed: items.filter((item) => item.snapshot !== item.current) };
}

function createConfigBackup({ userDataDir, logger, appVersion, dialog }) {
  const backupDir = path.join(userDataDir, BACKUP_DIR);
  const statePath = path.join(userDataDir, STATE_FILE);

  /** 上次运行过的版本；读不到返回空串（视为首次运行） */
  async function readLastRunVersion() {
    try {
      const parsed = JSON.parse(await fs.promises.readFile(statePath, 'utf8'));
      return typeof parsed?.lastRunVersion === 'string' ? parsed.lastRunVersion : '';
    } catch {
      return '';
    }
  }

  async function writeLastRunVersion(version) {
    if (typeof version !== 'string' || !version) return false;
    await fs.promises.mkdir(userDataDir, { recursive: true });
    const tmp = `${statePath}.${process.pid}.tmp`;
    try {
      await writeFileDurable(tmp, JSON.stringify({ lastRunVersion: version }, null, 2), 'utf8');
      await fs.promises.rename(tmp, statePath);
      return true;
    } catch (error) {
      try {
        await fs.promises.unlink(tmp);
      } catch {
        /* 已被 rename 走 */
      }
      logger?.warn?.('[backup] 记录运行版本失败:', error.message);
      return false;
    }
  }

  async function ensureDir() {
    await fs.promises.mkdir(backupDir, { recursive: true });
  }

  async function readIfExists(filePath) {
    try {
      const stat = await fs.promises.stat(filePath);
      if (!stat.isFile()) return null;
      if (stat.size > MAX_FILE_BYTES) return { tooLarge: true, size: stat.size };
      return { text: await fs.promises.readFile(filePath, 'utf8'), size: stat.size };
    } catch {
      return null;
    }
  }

  /** 列表：只读 meta，按时间倒序。读不出来的条目如实标记，不假装没有 */
  async function list() {
    let names;
    try {
      names = await fs.promises.readdir(backupDir);
    } catch {
      return [];
    }

    const items = [];
    for (const name of names) {
      if (!NAME_RE.test(name)) continue;
      const filePath = path.join(backupDir, name);
      let stat;
      try {
        stat = await fs.promises.stat(filePath);
      } catch {
        continue;
      }
      const item = {
        id: name,
        at: Number(NAME_RE.exec(name)[1]),
        reason: 'unknown',
        reasonLabel: '未知来源',
        appVersion: null,
        configVersion: null,
        size: stat.size,
        parseOk: false,
        files: [],
      };
      try {
        const parsed = JSON.parse(await fs.promises.readFile(filePath, 'utf8'));
        if (parsed && parsed.kind === 'config-backup') {
          item.reason = parsed.reason ?? 'unknown';
          item.reasonLabel = REASON_LABEL[item.reason] ?? '其他';
          item.appVersion = parsed.appVersion ?? null;
          item.configVersion = parsed.version ?? null;
          item.files = Object.keys(parsed.files ?? {});
          item.parseOk = true;
        }
      } catch {
        /* 解析失败保留 parseOk=false：用户至少能看到「这份坏了」 */
      }
      items.push(item);
    }
    return items.sort((a, b) => b.at - a.at);
  }

  /** 只保留最近 KEEP 份；删不掉也不阻断（告警即可，磁盘还有空间） */
  async function rotate() {
    const items = await list();
    for (const item of items.slice(KEEP)) {
      try {
        await fs.promises.unlink(path.join(backupDir, item.id));
      } catch (error) {
        logger?.warn?.('[backup] 清理旧备份失败:', error.message);
      }
    }
  }

  async function create({ reason = 'manual' } = {}) {
    await ensureDir();
    let at = Date.now();
    // 同一毫秒内连续备份（批量脚本或测试）会撞同一个文件名并互相覆盖：
    // 时间戳递增到空闲时间片，保证每份快照都留得下
    let id = `${PREFIX}${at}.json`;
    while (fs.existsSync(path.join(backupDir, id))) {
      at += 1;
      id = `${PREFIX}${at}.json`;
    }
    const target = path.join(backupDir, id);

    const files = {};
    const skipped = [];
    for (const name of BACKED_UP_FILES) {
      const result = await readIfExists(path.join(userDataDir, name));
      if (!result) continue;
      if (result.tooLarge) {
        skipped.push({ name, reason: 'too-large', size: result.size });
        continue;
      }
      files[name] = result.text;
    }

    const payload = {
      // 格式标识沿用 PhotoMinder（与 export-config 同口径，显示名不参与持久化）
      app: 'PhotoMinder',
      kind: 'config-backup',
      version: CONFIG_VERSION,
      at,
      reason,
      appVersion: appVersion ?? null,
      files,
      skipped,
    };

    const tmp = `${target}.${process.pid}.tmp`;
    try {
      await writeFileDurable(tmp, JSON.stringify(payload, null, 2), 'utf8');
      await fs.promises.rename(tmp, target);
    } catch (error) {
      try {
        await fs.promises.unlink(tmp);
      } catch {
        /* 已被 rename 走 */
      }
      throw error;
    }

    await rotate();
    logger?.info?.('[backup] 已创建配置备份:', id, reason);
    return {
      id,
      at,
      reason,
      reasonLabel: REASON_LABEL[reason] ?? '其他',
      files: Object.keys(files),
      skipped,
      size: Buffer.byteLength(JSON.stringify(payload), 'utf8'),
    };
  }

  /**
   * 自动备份的判定。
   *
   * 只在「这次启动真的会改结构」或「应用版本变了」时打快照：每次启动都备份
   * 只会让 5 个名额被同一份内容占满，真正需要回溯的那份反而被挤掉。
   */
  async function maybeAutoBackup({ needsMigration }) {
    const reason = needsMigration ? 'migration' : 'version-change';
    try {
      return await create({ reason });
    } catch (error) {
      // 备份失败不能阻断启动：它只是「出事时的退路」，不是运行前提
      logger?.warn?.('[backup] 自动备份失败，继续启动:', error.message);
      return null;
    }
  }

  /** 恢复前预览：只读，比较这份快照与当前配置的规模差异 */
  async function preview(id) {
    if (typeof id !== 'string' || !NAME_RE.test(id)) {
      throw new Error('备份标识无效');
    }
    const source = path.join(backupDir, id);
    let payload;
    try {
      payload = JSON.parse(await fs.promises.readFile(source, 'utf8'));
    } catch {
      throw new Error('这份备份已损坏，无法读取');
    }
    if (!payload || payload.kind !== 'config-backup' || typeof payload.files !== 'object') {
      throw new Error('这不是显影的配置备份');
    }
    const snapshotText = payload.files['config.json'];
    let snapshotConfig = {};
    let hasConfig = false;
    if (typeof snapshotText === 'string') {
      try {
        snapshotConfig = JSON.parse(snapshotText);
        hasConfig = true;
      } catch {
        throw new Error('备份里的 config.json 无法解析，恢复后配置会失效');
      }
    }
    let currentConfig;
    try {
      currentConfig = JSON.parse(
        await fs.promises.readFile(path.join(userDataDir, 'config.json'), 'utf8')
      );
    } catch {
      currentConfig = {};
    }
    const diff = diffConfigSnapshots(snapshotConfig, currentConfig);
    return {
      id,
      at: Number.isFinite(Number(payload.at)) ? Number(payload.at) : null,
      reason: payload.reason ?? 'unknown',
      reasonLabel: REASON_LABEL[payload.reason] ?? '其他',
      appVersion: payload.appVersion ?? null,
      hasConfig,
      items: diff.items,
      changed: diff.changed,
    };
  }

  /** 恢复：先备份当前状态，再按原文本写回 */
  async function restore(id) {
    if (typeof id !== 'string' || !NAME_RE.test(id)) {
      throw new Error('备份标识无效');
    }
    const source = path.join(backupDir, id);
    let payload;
    try {
      payload = JSON.parse(await fs.promises.readFile(source, 'utf8'));
    } catch {
      throw new Error('这份备份已损坏，无法读取');
    }
    if (!payload || payload.kind !== 'config-backup' || typeof payload.files !== 'object') {
      throw new Error('这不是显影的配置备份');
    }

    const entries = Object.entries(payload.files).filter(([name]) =>
      BACKED_UP_FILES.includes(name)
    );
    if (entries.length === 0) throw new Error('这份备份里没有可恢复的配置');

    // 每个条目先校验能解析：宁可整份拒绝，也不要写进半份好半份坏的配置
    for (const [name, text] of entries) {
      if (typeof text !== 'string') throw new Error(`备份里的 ${name} 不是文本`);
      try {
        JSON.parse(text);
      } catch {
        throw new Error(`备份里的 ${name} 无法解析，已取消恢复`);
      }
    }

    const preRestore = await create({ reason: 'pre-restore' });

    const restored = [];
    for (const [name, text] of entries) {
      const target = path.join(userDataDir, name);
      const tmp = `${target}.${process.pid}.restore.tmp`;
      try {
        await writeFileDurable(tmp, text, 'utf8');
        await fs.promises.rename(tmp, target);
        restored.push(name);
      } catch (error) {
        try {
          await fs.promises.unlink(tmp);
        } catch {
          /* 已被 rename 走 */
        }
        throw new Error(`恢复 ${name} 失败：${error.message}`, { cause: error });
      }
    }

    logger?.info?.('[backup] 配置已恢复:', id, restored.join(','));
    return { id, preRestoreId: preRestore?.id ?? null, restored };
  }

  function registerIpc({ handle, ok, fail, onRestored }) {
    handle('config-backup-list', async () => ok(await list()));

    handle('config-backup-create', async () => {
      try {
        return ok(await create({ reason: 'manual' }));
      } catch (error) {
        return fail(`备份失败：${error.message}`);
      }
    });

    handle('config-backup-preview', async (event, id) => {
      try {
        return ok(await preview(id));
      } catch (error) {
        return fail(error.message);
      }
    });

    handle('config-backup-restore', async (event, id) => {
      // 先做格式校验再弹确认：非法标识不该让用户先点一次「恢复」
      if (typeof id !== 'string' || !NAME_RE.test(id)) return fail('备份标识无效');

      // 二次确认放在主进程：与「导入配置」同一套口径，且不依赖渲染层是否加了确认
      if (dialog?.showMessageBox) {
        const answer = await dialog.showMessageBox({
          type: 'warning',
          buttons: ['取消', '恢复并重新加载'],
          defaultId: 0,
          cancelId: 0,
          message:
            '恢复会用这份备份覆盖当前的收藏 / 标签 / 相簿 / 来源等设置。恢复前会自动为当前状态再打一份快照，可以再恢复回来。确定继续？',
        });
        if (answer.response !== 1) return ok(null);
      }

      try {
        const result = await restore(id);
        // 内存里的 storeCache 还是旧内容：不清掉的话，下一次任意写入
        // 都会把刚恢复的配置整体覆盖回去 —— 恢复看起来「成功」但立刻失效
        onRestored?.();
        return ok({ ...result, needReload: true });
      } catch (error) {
        return fail(error.message);
      }
    });
  }

  return {
    dir: backupDir,
    list,
    create,
    preview,
    restore,
    maybeAutoBackup,
    readLastRunVersion,
    writeLastRunVersion,
    registerIpc,
  };
}

module.exports = {
  createConfigBackup,
  diffConfigSnapshots,
  summarizeConfigForDiff,
  BACKUP_DIR,
  STATE_FILE,
  REASON_LABEL,
  KEEP,
};
