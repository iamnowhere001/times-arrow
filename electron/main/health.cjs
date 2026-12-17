'use strict';

/**
 * 数据健康检查（v1.0.0）。
 *
 * 回答的是「我现在能不能安心把照片库交给它」：
 *   - 配置有没有备份、备份还能不能解析；
 *   - 迁移留下的 orphans 有多少，常驻来源是否都还在；
 *   - 缩略图缓存占了多少磁盘、有多少空 / 无效文件；
 *   - 应用数据目录的空间分布（不含照片）；
 *   - 上次迁移做了什么、有没有失败；
 *   - 崩溃日志里有没有未处理的事件。
 *
 * 全部只读，不发网络请求、不上报。检查结果里的路径只展示给本机用户。
 *
 * 本文件的目录遍历刻意在「每个 worker 内串行」：并发由外层 worker 数控制，
 * 这样打开的文件句柄数有上界，也不会让健康检查自己变成一次磁盘风暴。
 */
/* eslint-disable no-await-in-loop */

const fs = require('fs');
const path = require('path');

const CONFIG_FILE = 'config.json';
const PREFERENCES_FILE = 'preferences.json';
const BACKUP_FILES = ['config.json.bak', 'config.json.bak.1'];
const AI_CACHE_FILE = 'ai-cache.json';
const OPERATION_LOG = 'operation-log.jsonl';
const MIGRATION_REPORT = 'migration-report.json';
const CORRUPT_PREFIX = '.corrupt-';
const CONFIG_CORRUPT_PREFIX = 'config.json.corrupt-';
const DIR_USAGE_CONCURRENCY = 32;
/** 启动索引缓存（尺寸 / EXIF / 内容指纹）：可再生，删掉只会变慢 */
const DERIVED_CACHE_FILES = ['metadata-size-cache.json', 'metadata-exif.json', 'file-ids.json'];
/**
 * Chromium 自己的运行缓存。
 *
 * 它们不属于「用户数据」，但此前没有登记，在存储分布里被算进「其他」——
 * 用户看到一个几百 MB 的「其他」唯一能做的就是删掉它，而它其实可以安全清理。
 */
const RUNTIME_CACHE_DIRS = [
  'Cache',
  'Code Cache',
  'GPUCache',
  'DawnGraphiteCache',
  'DawnWebGPUCache',
  'Shared Dictionary',
  'Session Storage',
  'blob_storage',
  'Service Worker',
];
/** 浏览器存储里的界面偏好（主题镜像 / 网格密度等）：可统计，但**不要**当成缓存清掉 */
const BROWSER_STORAGE_DIRS = ['Local Storage', 'IndexedDB'];

/** 用户数据目录里由本模块单独分组统计的条目；其余落进「其他」 */
const KNOWN_TOP_LEVEL = new Set([
  CONFIG_FILE,
  PREFERENCES_FILE,
  ...BACKUP_FILES,
  ...DERIVED_CACHE_FILES,
  ...RUNTIME_CACHE_DIRS,
  ...BROWSER_STORAGE_DIRS,
  'backups',
  'thumbnails',
  'faces.json',
  'faces',
  'models',
  AI_CACHE_FILE,
  'ai-config.json',
  OPERATION_LOG,
  'crash-log.jsonl',
  'crash-pending.json',
  'update-helper-error.txt',
]);

async function fileSummary(filePath) {
  try {
    const stat = await fs.promises.stat(filePath);
    return { exists: true, size: stat.size, mtime: stat.mtimeMs };
  } catch {
    return { exists: false, size: 0, mtime: null };
  }
}

/** 备份能不能解析：不能解析的备份等于没有备份，必须让用户看见 */
function canParse(filePath) {
  try {
    JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return true;
  } catch {
    return false;
  }
}

/**
 * 目录用量：并发上限内统计文件数与字节数，避免上万缩略图逐个串行等待。
 *
 * `corruptCheck` 只对当前层生效：缩略图目录是平的，定义为 0 字节或非 `.jpg` 文件 ——
 * 这是不读文件内容就能断定的「不可用」，不把健康检查变成一次全量解码。
 * `recursive` 用于人物封面 / 模型这类有子目录的数据，深度有上限。
 */
async function dirUsage(dirPath, { recursive = false, corruptCheck = false } = {}, depth = 0) {
  let names;
  try {
    names = await fs.promises.readdir(dirPath);
  } catch {
    return { files: 0, bytes: 0, corrupt: 0, corruptBytes: 0 };
  }

  let files = 0;
  let bytes = 0;
  let corrupt = 0;
  let corruptBytes = 0;
  let index = 0;
  const subdirs = [];
  const worker = async () => {
    while (true) {
      const i = index;
      index += 1;
      if (i >= names.length) return;
      const name = names[i];
      const fullPath = path.join(dirPath, name);
      const stat = await fs.promises.stat(fullPath).catch(() => null);
      if (!stat) continue;
      if (stat.isFile()) {
        files += 1;
        bytes += stat.size;
        if (corruptCheck && (stat.size === 0 || !name.endsWith('.jpg'))) {
          corrupt += 1;
          corruptBytes += stat.size;
        }
      } else if (recursive && stat.isDirectory() && depth < 8) {
        subdirs.push(fullPath);
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(DIR_USAGE_CONCURRENCY, names.length || 1) }, worker)
  );

  for (const subdir of subdirs) {
    const child = await dirUsage(subdir, { recursive, corruptCheck: false }, depth + 1);
    files += child.files;
    bytes += child.bytes;
  }
  return { files, bytes, corrupt, corruptBytes };
}

/** 单个文件或目录的用量；路径不存在时归零，不抛错 */
async function pathUsage(targetPath) {
  const stat = await fs.promises.stat(targetPath).catch(() => null);
  if (!stat) return { files: 0, bytes: 0 };
  if (stat.isFile()) return { files: 1, bytes: stat.size };
  if (stat.isDirectory()) {
    const usage = await dirUsage(targetPath, { recursive: true });
    return { files: usage.files, bytes: usage.bytes };
  }
  return { files: 0, bytes: 0 };
}

/**
 * 来源可用性：每个来源只 stat 一次，按 kind 判断文件 / 目录是否还在。
 * 不可用不等于数据丢失 —— 外部卷没挂载时也会落到这里，出口是「路径重连」。
 */
async function sourceAvailability(config) {
  const sources = (Array.isArray(config.sources) ? config.sources : []).filter(
    (source) => source && typeof source.path === 'string'
  );
  const results = await Promise.all(
    sources.map(async (source) => {
      const stat = await fs.promises.stat(source.path).catch(() => null);
      const available = Boolean(
        stat && (source.kind === 'file' ? stat.isFile() : stat.isDirectory())
      );
      return { path: source.path, kind: source.kind === 'file' ? 'file' : 'directory', available };
    })
  );
  const unavailable = results
    .filter((item) => !item.available)
    .map(({ path: sourcePath, kind }) => ({ path: sourcePath, kind }));
  return { total: results.length, available: results.length - unavailable.length, unavailable };
}

/**
 * 存储分布：只统计应用自己的数据目录，不扫照片来源。
 * 分组之间互不重叠，合计等于 `userData` 的实际占用；无法读取的条目按 0 计。
 */
async function storageBreakdown(userDataDir, thumbUsage) {
  const names = await fs.promises.readdir(userDataDir).catch(() => []);
  const items = [];

  let configFiles = 0;
  let configBytes = 0;
  const addFile = async (filePath) => {
    const summary = await fileSummary(filePath);
    if (!summary.exists) return;
    configFiles += 1;
    configBytes += summary.size;
  };
  for (const name of [CONFIG_FILE, PREFERENCES_FILE, ...BACKUP_FILES]) {
    await addFile(path.join(userDataDir, name));
  }
  for (const name of names) {
    if (name.startsWith(CONFIG_CORRUPT_PREFIX)) {
      await addFile(path.join(userDataDir, name));
    }
  }
  items.push({ key: 'config', label: '配置与备份', files: configFiles, bytes: configBytes });

  const groups = [
    { key: 'backups', label: '配置快照', paths: [path.join(userDataDir, 'backups')] },
    {
      key: 'faces',
      label: '人物索引与封面',
      paths: [path.join(userDataDir, 'faces.json'), path.join(userDataDir, 'faces')],
    },
    { key: 'models', label: '人物模型', paths: [path.join(userDataDir, 'models')] },
    { key: 'aiCache', label: 'AI 分析缓存', paths: [path.join(userDataDir, AI_CACHE_FILE)] },
    { key: 'aiConfig', label: 'AI 配置', paths: [path.join(userDataDir, 'ai-config.json')] },
    {
      key: 'derived',
      label: '启动索引缓存',
      paths: DERIVED_CACHE_FILES.map((name) => path.join(userDataDir, name)),
    },
    {
      key: 'runtime',
      // 其中 Cache / Code Cache 可通过 Electron session API 清理，其余由 Chromium 自行回收
      label: '应用运行缓存',
      paths: RUNTIME_CACHE_DIRS.map((name) => path.join(userDataDir, name)),
    },
    {
      key: 'browserStorage',
      label: '浏览器存储（界面偏好）',
      paths: BROWSER_STORAGE_DIRS.map((name) => path.join(userDataDir, name)),
    },
    {
      key: 'logs',
      label: '操作与崩溃日志',
      paths: [
        path.join(userDataDir, OPERATION_LOG),
        path.join(userDataDir, 'crash-log.jsonl'),
        path.join(userDataDir, 'crash-pending.json'),
        path.join(userDataDir, 'update-helper-error.txt'),
      ],
    },
  ];

  // 缩略图已在 buildReport 里扫过，直接复用，避免同一目录读两遍
  items.push({
    key: 'thumbnails',
    label: '缩略图缓存',
    files: thumbUsage.files,
    bytes: thumbUsage.bytes,
  });

  for (const group of groups) {
    let files = 0;
    let bytes = 0;
    for (const target of group.paths) {
      const usage = await pathUsage(target);
      files += usage.files;
      bytes += usage.bytes;
    }
    items.push({ key: group.key, label: group.label, files, bytes });
  }

  let otherFiles = 0;
  let otherBytes = 0;
  for (const name of names) {
    if (KNOWN_TOP_LEVEL.has(name) || name.startsWith(CONFIG_CORRUPT_PREFIX)) continue;
    const usage = await pathUsage(path.join(userDataDir, name));
    otherFiles += usage.files;
    otherBytes += usage.bytes;
  }
  items.push({ key: 'other', label: '其他', files: otherFiles, bytes: otherBytes });

  const totalBytes = items.reduce((total, item) => total + item.bytes, 0);
  return {
    totalBytes,
    items: items
      .filter((item) => item.bytes > 0 || item.files > 0)
      .sort((a, b) => b.bytes - a.bytes),
  };
}

/** 操作日志只数条数与最后时间：日志本身可能有上千行，不把内容带进健康报告 */
async function operationLogStats(logPath) {
  try {
    const raw = await fs.promises.readFile(logPath, 'utf8');
    const lines = raw.trim().split('\n').filter(Boolean);
    let lastAt = null;
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      try {
        const entry = JSON.parse(lines[i]);
        if (typeof entry.at === 'number') {
          lastAt = entry.at;
          break;
        }
      } catch {
        /* 单行损坏不影响整体统计 */
      }
    }
    return { entries: lines.length, lastAt, bytes: Buffer.byteLength(raw, 'utf8') };
  } catch {
    return { entries: 0, lastAt: null, bytes: 0 };
  }
}

function readMigrationReport(userDataDir) {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(userDataDir, MIGRATION_REPORT), 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * 写入最近一次启动的迁移结果。
 * 失败不阻断启动：健康面板少一行信息，远好过因为报告写不进去而起不来。
 */
async function writeMigrationReport(userDataDir, result) {
  const target = path.join(userDataDir, MIGRATION_REPORT);
  const tmp = `${target}.${process.pid}.tmp`;
  try {
    await fs.promises.writeFile(tmp, JSON.stringify(result, null, 2), 'utf8');
    await fs.promises.rename(tmp, target);
  } catch {
    try {
      await fs.promises.unlink(tmp);
    } catch {
      /* 已被 rename 走 */
    }
  }
}

function countOrphans(orphans) {
  return Object.values(orphans ?? {}).reduce(
    (n, value) => n + (Array.isArray(value) ? value.length : Object.keys(value ?? {}).length),
    0
  );
}

/** 损坏备份：config.json.corrupt-* / ai-cache.json.corrupt-* 等，最多列 5 个 */
async function corruptBackups(userDataDir) {
  let names;
  try {
    names = await fs.promises.readdir(userDataDir);
  } catch {
    return [];
  }
  const found = [];
  for (const name of names) {
    if (!name.includes(CORRUPT_PREFIX)) continue;
    const summary = await fileSummary(path.join(userDataDir, name));
    found.push({ name, size: summary.size, mtime: summary.mtime });
  }
  return found.sort((a, b) => (b.mtime ?? 0) - (a.mtime ?? 0)).slice(0, 5);
}

/** 主进程里的简短字节格式：只用于确认框文案，不引入渲染层依赖 */
function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${unit === 0 || value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

function createHealthCheck({
  store,
  media,
  userDataDir,
  crashReporter,
  logger,
  /** 磁盘缓存的字节预算（见 media-pipeline.cjs 的 THUMB_CACHE_BUDGET） */
  thumbCacheBudget,
  dialog,
  /** 清理 Chromium 运行缓存（HTTP cache / code cache）；由主进程注入，不接收渲染层路径 */
  clearRuntimeCache,
}) {
  async function buildReport() {
    const configPath = path.join(userDataDir, CONFIG_FILE);
    const config = await store.readStore(CONFIG_FILE);
    const configSummary = await fileSummary(configPath);
    const prefsPath = path.join(userDataDir, PREFERENCES_FILE);
    const prefsSummary = await fileSummary(prefsPath);

    const backups = [];
    for (const name of BACKUP_FILES) {
      const backupPath = path.join(userDataDir, name);
      const summary = await fileSummary(backupPath);
      backups.push({
        name,
        exists: summary.exists,
        size: summary.size,
        mtime: summary.mtime,
        parseOk: summary.exists ? canParse(backupPath) : null,
      });
    }

    const thumbDir = media.getThumbDir();
    const thumbUsage = await dirUsage(thumbDir, { corruptCheck: true });
    const logStats = await operationLogStats(path.join(userDataDir, OPERATION_LOG));
    const crashes = crashReporter.stats();
    const corrupt = await corruptBackups(userDataDir);
    const migration = readMigrationReport(userDataDir);
    const orphanCount = countOrphans(config.orphans);
    const sources = await sourceAvailability(config);
    const storage = await storageBreakdown(userDataDir, thumbUsage);

    const warnings = [];
    /** 每条警告对应的动作：与 warnings 同序；autoFixable 的项可被「一键修复」串行执行 */
    const warningActions = [];
    const warn = (message, action) => {
      warnings.push(message);
      warningActions.push(action);
    };
    const OPEN_CONFIG = { kind: 'open-config', label: '查看配置备份', autoFixable: false };
    const OPEN_RELINK = { kind: 'open-relink', label: '去路径重连', autoFixable: false };
    const OPEN_CRASH_LOG = { kind: 'open-crash-log', label: '打开崩溃日志', autoFixable: false };
    if (configSummary.exists && !canParse(configPath)) {
      warn('当前 config.json 无法解析（启动时会被备份并重置，建议先从备份恢复）', OPEN_CONFIG);
    }
    if (prefsSummary.exists && !canParse(prefsPath)) {
      warn('preferences.json 无法解析（启动时会重置为默认布局，不影响照片与标注）', OPEN_CONFIG);
    }
    for (const backup of backups) {
      if (backup.exists && backup.parseOk === false) {
        warn(`${backup.name} 无法解析，不能作为恢复来源`, OPEN_CONFIG);
      }
    }
    if (orphanCount > 0) {
      warn(`有 ${orphanCount} 条标注等待路径重连（数据与备份 → 路径重连）`, OPEN_RELINK);
    }
    if (sources.unavailable.length > 0) {
      warn(
        `有 ${sources.unavailable.length} 个来源不可用（可能卷未挂载或目录已移动），可在「路径重连」重新定位`,
        OPEN_RELINK
      );
    }
    if (thumbUsage.corrupt > 0) {
      warn(`缩略图缓存里有 ${thumbUsage.corrupt} 个空或无效文件，可清理后按需重建`, {
        kind: 'clear-corrupt-thumbs',
        label: '清理损坏缩略图',
        autoFixable: true,
      });
    }
    if (corrupt.length > 0) {
      warn(
        `存在 ${corrupt.length} 份损坏备份（config.json.corrupt-*），确认无用后可手动清理`,
        OPEN_CONFIG
      );
    }
    if (crashes.entries > 0) {
      warn(`崩溃日志里有 ${crashes.entries} 条记录，可在「打开日志」里查看`, OPEN_CRASH_LOG);
    }
    // 口径是**字节**而不是文件数：15,905 个文件就能占 7.8 GB，数量永远不超限
    const thumbBudget = thumbCacheBudget?.total ?? 0;
    if (thumbBudget > 0 && thumbUsage.bytes > thumbBudget) {
      warn(
        `缩略图缓存占用 ${formatBytes(thumbUsage.bytes)}，超过预算 ${formatBytes(thumbBudget)}，启动时会自动修剪`,
        { kind: 'clear-all-thumbs', label: '清理全部缩略图', autoFixable: false }
      );
    }
    if (migration?.error) {
      warn(`上次启动的配置迁移失败：${migration.error}`, OPEN_CONFIG);
    }

    return {
      checkedAt: Date.now(),
      config: {
        path: configPath,
        exists: configSummary.exists,
        size: configSummary.size,
        mtime: configSummary.mtime,
        parseOk: configSummary.exists ? canParse(configPath) : null,
        version: Number.isFinite(Number(config.version)) ? Number(config.version) : 0,
        backups,
      },
      orphans: orphanCount,
      sources,
      thumbCache: {
        dir: thumbDir,
        files: thumbUsage.files,
        bytes: thumbUsage.bytes,
        corrupt: thumbUsage.corrupt,
        corruptBytes: thumbUsage.corruptBytes,
        budgetBytes: thumbBudget,
      },
      storage,
      operationLog: logStats,
      crashLog: crashes,
      migration,
      corruptBackups: corrupt,
      warnings,
      warningActions,
    };
  }

  /** 待清理的缩略图：corrupt 只收 0 字节 / 非 .jpg，all 收全部文件 */
  async function collectThumbTargets(mode) {
    const dir = media.getThumbDir();
    let names;
    try {
      names = await fs.promises.readdir(dir);
    } catch {
      return [];
    }
    const targets = [];
    for (const name of names) {
      const fullPath = path.join(dir, name);
      const stat = await fs.promises.stat(fullPath).catch(() => null);
      if (!stat?.isFile()) continue;
      if (mode === 'all' || stat.size === 0 || !name.endsWith('.jpg')) {
        targets.push({ fullPath, size: stat.size });
      }
    }
    return targets;
  }

  /**
   * 清理缩略图缓存。只动 `userData/thumbnails/`，不接收渲染层路径。
   * 用户取消返回 null（IpcResult 里表示「用户取消」，不是失败）。
   */
  async function clearThumbCache(mode) {
    const targets = await collectThumbTargets(mode);
    if (targets.length === 0) return { removed: 0, freedBytes: 0 };

    if (dialog?.showMessageBox) {
      const label = mode === 'all' ? '清理全部缩略图缓存' : '清理损坏的缩略图';
      const freed = targets.reduce((total, target) => total + target.size, 0);
      const answer = await dialog.showMessageBox({
        type: 'warning',
        buttons: ['取消', label],
        defaultId: 0,
        cancelId: 0,
        message: `${label}？`,
        detail: `将删除 ${targets.length} 个文件（${formatBytes(freed)}）。缩略图会在下次浏览时按需重建，不影响照片与标注。`,
      });
      if (answer.response !== 1) return null;
    }

    let removed = 0;
    let freedBytes = 0;
    let index = 0;
    const worker = async () => {
      while (true) {
        const i = index;
        index += 1;
        if (i >= targets.length) return;
        const target = targets[i];
        try {
          await fs.promises.unlink(target.fullPath);
          removed += 1;
          freedBytes += target.size;
        } catch {
          /* 单个文件删不掉不影响其余项；计数只算真正删掉的 */
        }
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(DIR_USAGE_CONCURRENCY, targets.length) }, worker)
    );
    // 删完必须重建 key 索引，否则 pm:// 还会尝试读取已删除的缩略图
    await media.loadThumbKeys?.();
    return { removed, freedBytes };
  }

  /**
   * 数一下 ai-cache.json 里有多少条分析结果。
   *
   * 缓存文件是 `{ version, entries }`；之前清空只报「删了 1 个文件」，界面把它说成
   * 「已清空 1 条 AI 分析结果」—— 有一百条时也这么说。这里按 entries 的键数计条数，
   * 文件损坏 / 结构不认识时按 0 计（文件本身仍会被删掉，释放字节照报）。
   */
  async function countAiCacheEntries(cachePath) {
    try {
      const raw = JSON.parse(await fs.promises.readFile(cachePath, 'utf8'));
      const entries = raw?.entries;
      if (entries && typeof entries === 'object') return Object.keys(entries).length;
    } catch {
      /* 损坏 / 非 JSON：无法计数 */
    }
    return 0;
  }

  /**
   * 清空 AI 分析缓存。只动 `userData/ai-cache.json`，不接收渲染层路径。
   * 用户取消返回 null（IpcResult 里表示「用户取消」，不是失败）。
   */
  async function clearAiCache() {
    const cachePath = path.join(userDataDir, AI_CACHE_FILE);
    const summary = await fileSummary(cachePath);
    if (!summary.exists) {
      // 文件已不存在：内存快照也一并作废，避免后续读取拿回旧内容
      store?.storeCache?.delete(AI_CACHE_FILE);
      return { removed: 0, freedBytes: 0 };
    }

    if (dialog?.showMessageBox) {
      const answer = await dialog.showMessageBox({
        type: 'warning',
        buttons: ['取消', '清空缓存'],
        defaultId: 0,
        cancelId: 0,
        message: '清空 AI 分析缓存？',
        detail: `将删除 ${formatBytes(summary.size)} 的描述与标签结果。照片、收藏、手动标签与相簿不受影响；需要时可重新分析。`,
      });
      if (answer.response !== 1) return null;
    }

    const entryCount = await countAiCacheEntries(cachePath);
    try {
      await fs.promises.unlink(cachePath);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    // 内存里的 storeCache 也要作废，否则下一次读取仍会拿到已删除的旧结果
    store?.storeCache?.delete(AI_CACHE_FILE);
    return { removed: entryCount, freedBytes: summary.size };
  }

  function registerIpc({ handle, ok, fail }) {
    handle('get-data-health', async () => {
      try {
        return ok(await buildReport());
      } catch (error) {
        logger?.warn?.('[health] 数据健康检查失败:', error.message);
        return fail(`健康检查失败：${error.message}`);
      }
    });

    handle('clear-thumb-cache', async (event, mode) => {
      if (mode !== 'all' && mode !== 'corrupt') return fail('无效的清理模式');
      try {
        return ok(await clearThumbCache(mode));
      } catch (error) {
        logger?.warn?.('[health] 清理缩略图缓存失败:', error.message);
        return fail(`清理缩略图缓存失败：${error.message}`);
      }
    });

    handle('clear-ai-cache', async () => {
      try {
        return ok(await clearAiCache());
      } catch (error) {
        logger?.warn?.('[health] 清空 AI 分析缓存失败:', error.message);
        return fail(`清空 AI 分析缓存失败：${error.message}`);
      }
    });

    /**
     * 清理 Chromium 运行缓存（`Cache/` / `Code Cache/` 等）。
     * 只调用 Electron 的 session API，不接收渲染层路径 —— 清理范围由主进程决定。
     * 用户取消返回 `ok(null)`，与其它清理入口同一套语义。
     */
    handle('clear-runtime-cache', async () => {
      if (typeof clearRuntimeCache !== 'function') {
        return fail('当前环境不支持清理运行缓存');
      }
      if (dialog?.showMessageBox) {
        const answer = await dialog.showMessageBox({
          type: 'warning',
          buttons: ['取消', '清理运行缓存'],
          defaultId: 0,
          cancelId: 0,
          message: '清理应用运行缓存？',
          detail:
            '会清掉网页缓存与脚本缓存，界面偏好（主题 / 网格密度）不受影响。下次浏览时按需重建，不会删除照片与标注。',
        });
        if (answer.response !== 1) return ok(null);
      }
      try {
        await clearRuntimeCache();
        return ok({ cleared: true });
      } catch (error) {
        logger?.warn?.('[health] 清理运行缓存失败:', error.message);
        return fail(`清理运行缓存失败：${error.message}`);
      }
    });
  }

  return { buildReport, registerIpc };
}

module.exports = {
  createHealthCheck,
  writeMigrationReport,
  MIGRATION_REPORT,
  CONFIG_FILE,
  BACKUP_FILES,
};
