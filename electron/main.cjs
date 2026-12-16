const {
  app,
  ipcMain,
  dialog,
  shell,
  nativeImage,
  nativeTheme,
  safeStorage,
  session,
  Notification,
} = require('electron');

// 协议特权标记必须在 app ready 之前注册，因此协议模块要在顶层立即加载。
const { registerPmScheme, createPmProtocol } = require('./main/protocol.cjs');
const { createCspInstaller } = require('./main/security.cjs');

// 沙箱默认开启 —— 这是 Electron 的默认值，也是渲染进程与操作系统之间的最后一道隔离。
// 这里不再无条件追加 no-sandbox / disable-setuid-sandbox / disable-gpu-sandbox：
// 那三个开关会整体关掉 Chromium 的进程沙箱，等于放弃隔离，一旦渲染层被注入，
// 攻击者就直接获得主进程级别的系统能力。
//
// 但确实存在一类受限环境（容器、部分 CI、无权限初始化 Chromium 沙箱的内核配置）
// 无法启动沙箱，表现为反复输出 "sandbox initialization failed: Operation not permitted"。
// 因此保留一个「必须主动打开」的逃生口，而不是把不安全配置写死进发布产物：
//   PHOTOMINDER_DISABLE_SANDBOX=1 npm run electron:dev
//
// 注意 !app.isPackaged 这一层：打包产物永远强制开启沙箱，
// 避免这个开关被用户机器上的环境变量静默关掉。
const SANDBOX_DISABLED = !app.isPackaged && process.env.PHOTOMINDER_DISABLE_SANDBOX === '1';
if (SANDBOX_DISABLED) {
  app.commandLine.appendSwitch('no-sandbox');
  app.commandLine.appendSwitch('disable-setuid-sandbox');
  app.commandLine.appendSwitch('disable-gpu-sandbox');
}

// ---------------------------------------------------------------------------
// 单实例锁：必须在创建窗口与读取存储之前。
// ---------------------------------------------------------------------------
// 双实例不是「多开一个窗口」那么无害：两个进程各自把 config.json 读进自己的
// storeCache（store.cjs），而 withStoreLock 只串行化**进程内**写队列。
// 后写的一方会用自己那份旧快照整体覆盖前者 —— 收藏 / 标签 / 相簿 / 时间修正
// 静默丢失，日志里没有任何痕迹。这与「不丢数据」的承诺直接冲突。
//
// 拿不到锁说明已有实例在跑：立即退出，不注册任何 handler、不碰任何文件。
// 第二个实例的「打开窗口」由第一个实例的 second-instance 事件接管（见下方）。
const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.exit(0);
}

// 自定义协议：向渲染进程以流的方式提供「原图」与「磁盘缩略图」，
// 避免把整张图片以 base64 常驻在渲染进程内存中（这是 OOM 的根因）。
// 特权标记（standard / secure / stream）必须在 app ready 之前注册。
registerPmScheme();

const fs = require('fs');
const path = require('path');
const logger = require('./lib/logger.cjs');

const { createAuthorization } = require('./main/authorization.cjs');
const { createStore } = require('./main/store.cjs');
const { createMediaPipeline } = require('./main/media-pipeline.cjs');
const { createAiService } = require('./main/ai.cjs');
const { createUpdater } = require('./main/updater.cjs');
const { createDataAssets } = require('./main/data-assets.cjs');
const { createFileIpc } = require('./main/ipc/files.cjs');
const { createFaceService } = require('./main/face/service.cjs');
const { createWindowManager } = require('./main/window.cjs');
const { createAppearanceBridge } = require('./main/appearance.cjs');
const { createMenu: installAppMenu } = require('./main/menu.cjs');
const { createDirWatcher } = require('./main/watch.cjs');
const { createDialogIpc } = require('./main/ipc/dialog.cjs');
const { startMemoryWatchdog } = require('./main/memory-watchdog.cjs');
const { migrateAllStores, CONFIG_VERSION } = require('./main/migrations.cjs');
const { createCrashReporter } = require('./main/crash-report.cjs');
const { createHealthCheck, writeMigrationReport } = require('./main/health.cjs');
const { createSecretStore } = require('./main/secret-store.cjs');
const { createConfigBackup } = require('./main/config-backup.cjs');
const { createDiagnostics } = require('./main/diagnostics.cjs');
const { createActivityBridge } = require('./main/activity.cjs');
const { createIpcRegistry } = require('./main/ipc/registry.cjs');
const { createPerfMetrics } = require('./main/perf.cjs');

const { UNAUTHORIZED_ERROR, authorizeRoot, authorizePaths, isPathAuthorized } =
  createAuthorization();

/**
 * 数据目录钉死为英文 PhotoMinder —— 与「用户看得见的名字」解耦。
 *
 * 打包产物的 Info.plist 把 CFBundleDisplayName 写成「显影」之后，
 * Electron 的 app.name 会跟着变成中文，`userData` 也随之迁到新的中文目录，
 * 现有 config.json / 收藏 / 标签 / 人脸特征会全部失联 —— 这正是 ADR-002
 * 当初不敢动 productName 的原因。现在显式钉死一次，冲突就消失了：
 * 显示名随便改，数据永远落在同一个地方。
 *
 * macOS 默认的 APFS 大小写不敏感，所以这里的 PhotoMinder 与既有的
 * `~/Library/Application Support/photominder/` 是同一个目录，老数据原地可用。
 */
app.setPath('userData', path.join(app.getPath('appData'), 'PhotoMinder'));

/**
 * 崩溃记录器要在 process.on 注册之前可用：异常可能发生在模块求值期间，
 * 而 handler 里引用的是这个绑定本身，事件触发时它已经初始化完成。
 */
const crashReporter = createCrashReporter({
  userDataDir: app.getPath('userData'),
  logger,
});

process.on('uncaughtException', (error) => {
  logger.error('Uncaught Exception:', error);
  // 同步落盘 + 下次启动提示：DMG 用户没有终端，只打日志等于「悄悄坏了」
  crashReporter.record('uncaught-exception', error);
});

process.on('unhandledRejection', (reason, promise) => {
  logger.error('Unhandled Rejection at:', promise, 'reason:', reason);
  crashReporter.record('unhandled-rejection', reason);
});

const store = createStore({ userDataDir: app.getPath('userData'), logger });
const {
  STORE_CONFIG,
  STORE_PREFERENCES,
  STORE_AI_CONFIG,
  STORE_AI_CACHE,
  readStore,
  currentConfig,
  drainStorageNotices,
  registerStoreIpc,
  mergeStore,
  storeCache,
  splitVideoMetaOut,
  splitPreferencesOut,
  saveWindowState,
  cleanupStaleTemps,
  flush: flushStores,
} = store;

/**
 * 系统密钥串：AI 密钥的加密存储。
 *
 * 装配在最前面是因为两处都要用它 —— AI 服务的读写，以及启动时的明文迁移。
 * 它本身不持有任何状态，`isAvailable()` 每次都实时问系统。
 */
const secretStore = createSecretStore({ safeStorage, logger });

/** 配置备份：迁移 / 版本变更前打快照，供设置页一键恢复 */
const configBackup = createConfigBackup({
  userDataDir: app.getPath('userData'),
  logger,
  appVersion: app.getVersion(),
  dialog,
});

/** 本机性能计量：只留内存汇总，供「数据与备份 · 健康检查」与诊断包读取 */
const perf = createPerfMetrics();
const media = createMediaPipeline({
  userDataDir: app.getPath('userData'),
  nativeImage,
  logger,
  authorizeRoot,
  isPathAuthorized,
  UNAUTHORIZED_ERROR,
  perf,
});
const {
  IMAGE_EXTENSIONS,
  VIDEO_EXTENSIONS,
  THUMB_CACHE_BUDGET,
  isHeicFile,
  isMediaFile,
  mimeTypeFor,
  readHeicAsJpeg,
  readLivpAsJpeg,
  isLivpFile,
  livp,
  getThumbDir,
  ensureThumbnail,
  pruneThumbCache,
  loadThumbKeys,
  trimHashCache,
  scheduleThumbPrune,
  registerMediaPipelineIpc,
} = media;

// pm:// 协议与 CSP 都依赖媒体管线的能力（缩略图目录 / HEIC 转换 / MIME 判定），
// 因此在 media 装配完成后创建；两者都只在 app ready 之后才真正生效。
const pmProtocol = createPmProtocol({
  logger,
  getThumbDir,
  noteThumbAccess: media.noteThumbAccess,
  // 人物封面目录由人物服务创建，但协议注册早于服务装配，这里只做路径推导
  getFaceDir: () => path.join(app.getPath('userData'), 'faces', 'covers'),
  isPathAuthorized,
  isHeicFile,
  readHeicAsJpeg,
  readLivpAsJpeg,
  livp,
  mimeTypeFor,
});
const cspInstaller = createCspInstaller({ logger });

// ---------------------------------------------------------------------------
// IPC 统一返回协议
// ---------------------------------------------------------------------------
// 实现与「为什么统一」的论证见 ./main/ipc/registry.cjs。
// 注册器必须全进程唯一：各域模块共用这一个实例，重复注册检测才有意义。
const { ok, fail, handle } = createIpcRegistry({ ipcMain, logger });

const ai = createAiService({
  store,
  logger,
  appPath: app.getAppPath(),
  userDataDir: app.getPath('userData'),
  secretStore,
});
const { registerAiIpc, resolveAiConfig, migrateStoredApiKey } = ai;

// 窗口是跨域共享资源（菜单 / 目录监听 / 内存看门狗 / 更新器都要投递事件），
// 收进 window.cjs 统一管理：外部只能 send / get / create，不能直接改引用。
// 这也让「窗口被关掉后从菜单导入」这条路径有唯一的重建入口。
const win = createWindowManager({
  logger,
  sandboxDisabled: SANDBOX_DISABLED,
  currentConfig,
  saveWindowState,
});

/** 长任务平台反馈：Dock 进度条 + 完成本地通知（见 main/activity.cjs） */
const activityBridge = createActivityBridge({
  windowManager: win,
  logger,
  NotificationClass: Notification,
});

/**
 * 第二个实例被单实例锁挡下后，把用户意图接回到已有窗口：
 * 还原最小化、提到最前。没有窗口时（窗口已关闭但进程还在）重建一个 ——
 * 与 macOS 的 activate 语义一致，否则用户点了 Dock 却什么也没发生。
 */
app.on('second-instance', () => {
  const existing = win.get();
  if (!existing) {
    win.create();
    return;
  }
  if (existing.isMinimized()) existing.restore();
  existing.focus();
});

// 外观事实桥：只回答「系统是否要求降低透明度」。
// 深浅色不走这条通道 —— nativeTheme.themeSource 已经让 prefers-color-scheme 生效，
// 再推一份就是第二个真相源。理由见 ./main/appearance.cjs 文件头。
createAppearanceBridge({ handle, ok, nativeTheme, win });

// 目录监听（过滤 + 防抖聚合）见 ./main/watch.cjs。
createDirWatcher({ handle, ok, fail, logger, authorizeRoot, isMediaFile, win });

// 路径类通道（导入对话框 / 选择目录 / 授权 / stat / 读文件）见 ./main/ipc/dialog.cjs。
// 这里把返回的 openImportDialog 交给菜单复用：菜单导入与工具栏导入必须是同一个对话框，
// 否则「扩展名过滤 / 授权范围」会在两条入口上分叉。
const { openImportDialog } = createDialogIpc({
  handle,
  ok,
  fail,
  win,
  imageExtensions: IMAGE_EXTENSIONS,
  videoExtensions: VIDEO_EXTENSIONS,
  isMediaFile,
  isHeicFile,
  readHeicAsJpeg,
  isLivpFile,
  readLivpAsJpeg,
  authorizeRoot,
  authorizePaths,
  isPathAuthorized,
  UNAUTHORIZED_ERROR,
});

// 媒体管线（扫描 / 缩略图 / 元数据 / 感知哈希）的通道注册仍在此同步执行
registerMediaPipelineIpc({ handle, ok, fail });

// 三个 JSON 存储的读写通道由 ./main/store.cjs 提供
registerStoreIpc({ handle, ok, fail });

// 人物识别：ONNX 运行时与模型只在用户进入「人物」页时才加载，
// 扫描结果按 fileId 存入 faces.json（与收藏 / 标签同一套身份口径）。
const faces = createFaceService({
  userDataDir: app.getPath('userData'),
  nativeImage,
  store,
  ensureThumbnail,
  getThumbDir,
  isPathAuthorized,
  unauthorizedError: UNAUTHORIZED_ERROR,
  send: (channel, payload) => win.send(channel, payload),
  logger,
});
faces.registerIpc({ handle, ok, fail });

/**
 * 取走「存储损坏并已备份」的通知（取走即清空）。
 *
 * 渲染进程在启动加载完配置后调用一次，非空时提示用户：
 * 「配置已重置，旧文件已备份到 xxx」。没有这条，用户只会发现相簿/收藏消失，
 * 既不知道原因也不知道有备份可捞 —— 那才是真正让人恼火的地方。
 */
handle('storage-notices', async () => ok(drainStorageNotices()));

/**
 * 取走「上次运行崩溃」的通知（取走即清空）。
 * 与存储损坏通知同一语义：只提示一次，避免每次启动都变成噪音。
 */
handle('crash-notices', async () => ok(crashReporter.drain()));

/** 打开崩溃日志：路径由主进程决定，渲染层不传任何路径（因此不需要路径授权） */
handle('open-crash-log', async () => {
  if (!fs.existsSync(crashReporter.logPath)) {
    return fail('还没有崩溃日志可打开');
  }
  const error = await shell.openPath(crashReporter.logPath);
  return error ? fail(`无法打开日志：${error}`) : ok(true);
});

// 数据健康检查：只读统计，不上传任何内容
const health = createHealthCheck({
  store,
  media,
  userDataDir: app.getPath('userData'),
  crashReporter,
  logger,
  thumbCacheBudget: THUMB_CACHE_BUDGET,
  dialog,
  // 运行缓存由 Chromium 管理，只能走 session API 清理；不给渲染层任何路径参数
  clearRuntimeCache: async () => {
    await session.defaultSession.clearCache();
    await session.defaultSession.clearCodeCaches?.({});
  },
});
health.registerIpc({ handle, ok, fail });

/**
 * 本地性能读数：只回当前进程内存里的汇总数字（阶段耗时分位数 / 计数 / 读写字节 /
 * 事件循环延迟），不含任何路径、文件名或照片内容。只读、无参数。
 */
handle('perf-snapshot', async () =>
  ok({ main: perf.snapshot(), collectedAt: new Date().toISOString() })
);

/**
 * 长任务平台反馈入口：渲染层上报当前长任务状态（任务名 / 0–1 进度 / 完成摘要），
 * 主进程只用于 Dock 进度条与「窗口不在前台时」的本地通知，不接收任何路径或文件名。
 */
handle('activity-report', async (activity) => ok(activityBridge.apply(activity)));

/**
 * 配置备份与恢复。
 *
 * 恢复写的是磁盘，内存里的 storeCache 不会自动更新 —— 清掉它，
 * 渲染层随后 reload 会重新从磁盘读，否则下一次写入会把恢复结果盖回去。
 */
configBackup.registerIpc({
  handle,
  ok,
  fail,
  onRestored: () => storeCache.clear(),
});

/** 诊断包：一键导出脱敏报告，不含照片与密钥 */
const diagnostics = createDiagnostics({
  app,
  userDataDir: app.getPath('userData'),
  store,
  crashReporter,
  health,
  configBackup,
  logger,
  dialog,
  resolveAiConfig,
  perf,
});
diagnostics.registerIpc({ handle, ok, fail });

// AI 配置 / 分析 / 测试连接通道由 ./main/ai.cjs 提供
registerAiIpc({ handle, ok, fail });

// 更新检查 / 更新包下载由 ./main/updater.cjs 提供。
// 网络请求全部在主进程发出；IPC 不接收渲染层路径，下载目录与文件名由主进程决定。
const updater = createUpdater({
  app,
  shell,
  logger,
  send: (channel, payload) => win.send(channel, payload),
});
updater.registerUpdaterIpc({ handle, ok });

/**
 * 应用菜单的上下文状态。
 *
 * 两路来源：渲染层报告「是否有选中」，主进程从操作日志推导「能否撤销 / 撤销什么」。
 * 两路都只更新同一份菜单状态；appMenu 在 ready 才创建，之前的调用静默跳过。
 */
let appMenu = null;
async function refreshMenuState(extra = {}) {
  if (!appMenu) return;
  const undo = await dataAssets.getUndoState().catch(() => ({ canUndo: false, undoLabel: '' }));
  appMenu.update({ ...extra, ...undo });
}

/**
 * 批量操作会逐条写日志；合并到一次刷新，避免 30 个文件触发 30 次读日志 + 重建菜单。
 */
let menuRefreshTimer = null;
function scheduleMenuRefresh() {
  if (menuRefreshTimer) clearTimeout(menuRefreshTimer);
  menuRefreshTimer = setTimeout(() => {
    menuRefreshTimer = null;
    void refreshMenuState();
  }, 180);
  menuRefreshTimer.unref?.();
}

const dataAssets = createDataAssets({
  handle,
  ok,
  fail,
  isPathAuthorized,
  logger,
  dialog,
  store,
  userDataDir: app.getPath('userData'),
  computeFileIds: media.computeFileIds,
  flushFileIds: media.flushFileIds,
  send: (channel, payload) => win.send(channel, payload),
  // 操作日志一变，菜单的「撤销」可用性/标题立即跟上
  onOperationLogged: () => {
    scheduleMenuRefresh();
  },
});
const { recordOperation } = dataAssets;

handle('update-menu-state', async (event, state) => {
  await refreshMenuState({
    hasSelection: state?.hasSelection === true,
    hasPhotos: state?.hasPhotos !== false,
  });
  return ok(true);
});

// 文件类通道必须在操作日志装配之后注册：重命名 / 删除 / 移动 / 导出都要写
// recordOperation，否则「撤销上一次操作」会拿到空日志。
createFileIpc({
  handle,
  ok,
  fail,
  logger,
  isPathAuthorized,
  UNAUTHORIZED_ERROR,
  recordOperation,
  isHeicFile,
  readHeicAsJpeg,
  isLivpFile,
  readLivpAsJpeg,
});

app.on('ready', () => {
  perf.timing('startup.appReady', process.uptime() * 1000);
  // 写盘中遗留的临时文件（进程在 write 与 rename 之间被杀会留下）：只清自己的一天前旧文件
  void cleanupStaleTemps();
  pmProtocol.register();
  // CSP 必须在创建窗口之前装好：晚于首次导航就会漏掉第一个文档
  cspInstaller.install();
  appMenu = installAppMenu({ win, openImportDialog });
  void refreshMenuState();
  startMemoryWatchdog({ logger, win, trimHashCache, scheduleThumbPrune });
  // 配置里含窗口尺寸与最大化状态：先读完再建窗口，避免启动时窗口跳一下。
  // AI 配置也一并预读：resolveAiConfig 走内存缓存，首次分析时才不会漏掉应用内设置。
  Promise.all([
    readStore(STORE_CONFIG).catch(() => ({})),
    readStore(STORE_AI_CONFIG).catch(() => ({})),
    readStore(STORE_AI_CACHE).catch(() => ({})),
    // 窗口尺寸 / 主题在 preferences.json：先读进缓存，win.create() 里 currentConfig() 才能同步读到
    readStore(STORE_PREFERENCES).catch(() => ({})),
  ])
    .then(async ([configStore, , aiCacheStore]) => {
      const versionOf = (value) =>
        Number.isFinite(Number(value?.version)) ? Number(value.version) : 0;
      const needsMigration =
        versionOf(configStore) < CONFIG_VERSION || versionOf(aiCacheStore) < CONFIG_VERSION;
      const appVersion = app.getVersion();
      const lastRunVersion = await configBackup.readLastRunVersion();
      const versionChanged = Boolean(lastRunVersion) && lastRunVersion !== appVersion;

      /**
       * 升级前自动备份。
       *
       * 必须在迁移之前：迁移一旦写盘，`config.json.bak` 里留下的就已经是
       * 「升级过程中的中间态」，不是用户能用的那一份。
       * 首次启动不备份 —— 那时磁盘上还没有值得保护的东西。
       */
      if (lastRunVersion && (needsMigration || versionChanged)) {
        await configBackup.maybeAutoBackup({ needsMigration });
      }

      /**
       * 明文密钥迁移：放在任何一次 ai-config-get 之前。
       * 迁移自身失败不阻断启动：旧配置原样还在，密钥仍可用，只是暂时仍是明文。
       */
      try {
        await migrateStoredApiKey();
      } catch (error) {
        logger.warn('[ai] 密钥迁移失败，保留原配置继续启动:', error?.message || error);
      }

      // 记录本次运行的版本：下次启动据此判断「是不是升级」，备份只在这种情况下发生。
      // 写在 app-state.json，不动 config.json —— 见 config-backup.cjs 的说明。
      if (!lastRunVersion || versionChanged) {
        await configBackup.writeLastRunVersion(appVersion);
      }

      /**
       * 视图 / 窗口偏好从 config.json 搬到 preferences.json。
       *
       * 放在结构迁移**之前**、建窗之前：
       * - 迁移只处理标注字段，不碰偏好，先后都能跑；
       * - 先搬的话，迁移写盘时轮转进 `.bak` 的仍是「升级前那一刻」的配置
       *   （若先迁移再搬，清字段那次写盘会把迁移前的 `.bak` 挤到 `.bak.1`）；
       * - 建窗前必须搬完，窗口才能从 preferences.json 读到主题与尺寸。
       * 失败不阻断启动，下次重试。
       */
      try {
        await splitPreferencesOut();
      } catch (error) {
        logger.warn('[store] 视图偏好拆分失败，继续按旧布局启动:', error?.message || error);
      }

      // v1 → v2：标注资产从「路径」换成「内容指纹」。必须在建窗口前跑完，
      // 否则渲染层拿到的是旧结构。迁移失败不能卡住启动 —— 旧配置仍在磁盘上，
      // 且写盘前已轮转 .bak 留了副本。
      const startedAt = Date.now();
      try {
        const result = await migrateAllStores({ readStore, mergeStore, logger });
        await writeMigrationReport(app.getPath('userData'), {
          at: startedAt,
          changed: result.changed,
          stats: result.stats,
        });
      } catch (error) {
        logger.error('[migrate] 配置结构升级失败:', error);
        // 失败也要留证据：下次启动的「数据健康检查」会显示这条记录，
        // 崩溃提示里也能看到，用户至少知道该去 check .bak。
        crashReporter.record('migration', error);
        await writeMigrationReport(app.getPath('userData'), {
          at: startedAt,
          changed: false,
          stats: null,
          error: error?.message || String(error),
        });
      }

      /**
       * 视频元数据从 config.json 搬到 video-meta.json。
       * 放在结构迁移之后：v1 → v2 会把 videoMeta 的键从路径换成指纹，
       * 先迁移再搬文件，才不会把两套键混在一起。失败不阻断启动。
       */
      try {
        await splitVideoMetaOut();
      } catch (error) {
        logger.warn('[store] videoMeta 拆分失败，继续按旧布局启动:', error?.message || error);
      }
    })
    .then(() => {
      win.create();
      perf.timing('startup.windowCreate', process.uptime() * 1000);
      scheduleStartupMaintenance();
    });
});

/**
 * 首屏之后再做缩略图缓存的强制清理。
 *
 * 旧实现在 `ready` 里立刻 `pruneThumbCache({ force: true })` + `loadThumbKeys()`：
 * 本机 1.8 万个缩略图文件要逐个 stat，这些 IO 与首次扫描 / 恢复图库抢同一块磁盘，
 * 冷启动首屏被拖慢。清理本身不是紧急任务 —— 延到窗口首屏可见后再空闲 30 秒执行，
 * 期间正常访问照常按需生成；旧代际文件与超预算缓存只是晚一点回收。
 */
const STARTUP_PRUNE_IDLE_MS = 30_000;
let startupMaintenanceDone = false;
function scheduleStartupMaintenance() {
  if (startupMaintenanceDone) return;
  const window = win.get();
  const runLater = () => {
    if (startupMaintenanceDone) return;
    startupMaintenanceDone = true;
    const timer = setTimeout(() => {
      pruneThumbCache({ force: true })
        .then(loadThumbKeys)
        .catch((error) => logger.warn('[thumb] 启动后空闲清理失败:', error?.message || error));
    }, STARTUP_PRUNE_IDLE_MS);
    timer.unref?.();
  };
  if (!window) {
    runLater();
    return;
  }
  // 窗口本来可见（激活 / 第二实例）就直接等空闲；隐藏窗口等首帧绘制出来再排期
  if (window.isVisible()) {
    runLater();
    return;
  }
  // ready-to-show 后窗口才显示（见 window.cjs）：以「首屏可见」为起点再等 30 秒空闲
  window.once('show', runLater);
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

// 退出前：中止未完成的更新包下载（避免在下载目录留下 .download 半截文件），
// 并等待写队列排空 —— 否则「改完就退出」会丢掉最后一次配置写入。
//
// 为什么要 preventDefault 再手动 quit：`save-config` 是异步链，直接退出会把
// 正在 rename 的写盘截断。这里只延迟一次（用 isQuitting 防止无限递归），
// 且给渲染层 pagehide 里的最后一次 invoke 留一点抵达时间。
let isQuitting = false;
app.on('before-quit', (event) => {
  if (isQuitting) return;
  isQuitting = true;
  event.preventDefault();

  void (async () => {
    try {
      await updater.dispose();
      // 渲染层的 pagehide → saveConfig 是异步 IPC，给它一个事件循环的时间
      await new Promise((resolve) => setTimeout(resolve, 120));
      const drained = await flushStores(2000);
      if (!drained) logger.warn('[quit] 配置写队列在 2s 内未排空，已强制退出');
      // 尺寸缓存是同步写，放在最后：它不参与上面的写队列，但丢了要重新解码一整库
      media.flushSizeCache();
      // EXIF 摘要与内容指纹同理：丢了下次启动要重读整库的文件头
      media.flushMetadataCache();
      // dHash 派生缓存：丢了只意味着重复检测重新解码，但那是分钟级的重活
      media.flushHashMemo();
      dataAssets.flushCaches();
    } catch (error) {
      logger.warn('[quit] 退出前收尾失败:', error?.message || error);
    } finally {
      app.quit();
    }
  })();
});

// 渲染进程崩溃（OOM、GPU 进程连带退出等）同样要留证据：
// 用户看到的是「窗口白了一下」，重启后却没有任何记录可查。
app.on('render-process-gone', (event, webContents, details) => {
  logger.error('Render process gone:', details);
  crashReporter.record(
    'render-process-gone',
    new Error(`渲染进程退出：${details.reason}（exitCode ${details.exitCode}）`)
  );
});

app.on('activate', () => {
  if (!win.get()) {
    win.create();
  }
});
