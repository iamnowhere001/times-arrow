/**
 * 主进程集成测试的共用脚手架。
 *
 * 思路：用 `Module._load` 拦截 `require('electron')` 返回桩对象，
 * 捕获 `ipcMain.handle` / `protocol.handle` 注册的 handler，直接调用它们断言行为 ——
 * **全程不启动 Electron**。因此这套测试能在无显示服务、无法初始化 Chromium 沙箱、
 * 甚至 `ELECTRON_RUN_AS_NODE` 被注入的环境里跑。
 *
 * 三个必须处理的坑（都已在下面处理）：
 *  1. `setupProtocol()` 注册在 `app.on('ready')` 回调里，桩必须收集回调并手动触发，
 *     否则 `protocolHandlers` 永远是空的。
 *  2. `app.getAppPath` 也要桩，否则启动时会打印 env 加载警告，掩盖真实输出。
 *  3. `session.defaultSession.webRequest.onHeadersReceived` 要桩（CSP 装在这里）。
 */
const Module = require('module');
const os = require('os');
const fs = require('fs');
const path = require('path');

const APP_ROOT = path.resolve(__dirname, '../..');
const MAIN_ENTRY = path.join(APP_ROOT, 'electron/main.cjs');

/**
 * 加载真实 main.cjs，返回捕获到的 handler 与调用工具。
 *
 * @param {object} [options]
 * @param {string} [options.userData] 指定 userData 目录（默认新建临时目录）
 * @param {(userData: string) => void} [options.beforeRequire]
 *   在 `require(main.cjs)` **之前**执行。存储类测试必须走这个钩子 ——
 *   `app.on('ready')` 会预读 config.json / ai-config.json 并进 storeCache，
 *   加载之后再往目录里放损坏文件是不会被重读的。
 */
function loadMainProcess(options = {}) {
  const handlers = {};
  const protocolHandlers = {};
  const readyCallbacks = [];
  const appEvents = {};
  const trashCalls = [];
  const openPathCalls = [];
  const exitCalls = [];
  // 主进程启动时会 app.setPath('userData', join(appData, 'PhotoMinder'))，
  // 桩要能承载这个调用：appData 用独立临时目录，userData 初值与钉死后的目标同名，
  // 于是 setPath 在桩里是幂等的，beforeRequire 写的文件仍然落在主进程读取的位置。
  const appDataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-appdata-'));
  const pinnedByOption = Boolean(options.userData);
  let userData = options.userData ?? path.join(appDataRoot, 'PhotoMinder');
  /** 渲染层事件（will-navigate 等）与 window.open 处理器：导航守卫测试要触发它们 */
  const webContentsEvents = {};
  let windowOpenHandler = null;
  let permissionHandler = null;
  let permissionCheckHandler = null;
  let windowInstances = 0;

  const fakeElectron = {
    app: {
      commandLine: { appendSwitch() {} },
      on: (event, fn) => {
        if (event === 'ready') readyCallbacks.push(fn);
        (appEvents[event] ??= []).push(fn);
      },
      /**
       * 单实例锁。默认「拿到锁」；传 singleInstanceLock: false 模拟第二个实例。
       * 拿不到锁时 main.cjs 调 app.exit() —— 桩用抛出哨兵的方式终止模块求值，
       * 这样测试能真实断言「第二个实例没有注册任何 handler」。
       */
      requestSingleInstanceLock: () => options.singleInstanceLock !== false,
      exit: (code) => {
        exitCalls.push(code);
        const error = new Error(`APP_EXIT_${code}`);
        error.code = 'APP_EXIT';
        throw error;
      },
      getPath: (key) => (key === 'appData' ? appDataRoot : userData),
      // 调用方显式指定 userData 时以它为准：测试隔离不能被主进程的钉死覆盖
      setPath: (key, value) => {
        if (key === 'userData' && !pinnedByOption) userData = value;
      },
      getAppPath: () => APP_ROOT,
      isPackaged: false,
      quit() {},
      dock: { setIcon() {} },
      getVersion: () => '0.0.0-test',
      setName() {},
    },
    /**
     * nativeTheme 桩。
     *
     * 真实 Electron 里它是 EventEmitter；main.cjs 的 appearance 桥只用到
     * `prefersReducedTransparency` 与 `on('updated')`。这里给一个最小实现，
     * 让「系统要求降低透明度 → 推给渲染层」这条链路可以被断言，
     * 而不是只能靠肉眼看玻璃有没有变实。
     */
    nativeTheme: {
      themeSource: 'system',
      shouldUseDarkColors: false,
      prefersReducedTransparency: options.prefersReducedTransparency === true,
      _listeners: {},
      on(event, fn) {
        (this._listeners[event] ??= []).push(fn);
      },
      removeListener(event, fn) {
        const list = this._listeners[event];
        if (!list) return;
        const index = list.indexOf(fn);
        if (index >= 0) list.splice(index, 1);
      },
      emit(event) {
        for (const fn of this._listeners[event] ?? []) fn();
      },
    },
    BrowserWindow: class {
      constructor() {
        windowInstances += 1;
        this.webContents = {
          send() {},
          openDevTools() {},
          on: (event, fn) => {
            (webContentsEvents[event] ??= []).push(fn);
          },
          // 与 Electron 同名：真实实现只触发一次，这里复用同一份事件表即可
          once: (event, fn) => {
            (webContentsEvents[event] ??= []).push(fn);
          },
          setWindowOpenHandler: (fn) => {
            windowOpenHandler = fn;
          },
          getURL: () => '',
        };
        this.windowEvents = {};
      }
      loadURL(url) {
        this.loadedUrl = url;
      }
      on(event, fn) {
        (this.windowEvents[event] ??= []).push(fn);
      }
      once(event, fn) {
        (this.windowEvents[event] ??= []).push(fn);
      }
      /** 测试环境默认视为「已显示」：show:false + ready-to-show 的显示链路无需真的驱动 */
      isVisible() {
        return true;
      }
      show() {}
      maximize() {}
      isMaximized() {
        return false;
      }
      isMinimized() {
        return false;
      }
      isDestroyed() {
        return false;
      }
      restore() {}
      focus() {}
      getBounds() {
        return { x: 0, y: 0, width: 1200, height: 800 };
      }
    },
    Menu: { buildFromTemplate: () => ({}), setApplicationMenu() {} },
    ipcMain: {
      handle: (name, fn) => {
        handlers[name] = fn;
      },
      on() {},
    },
    dialog: {
      showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
      showSaveDialog: async () => ({ canceled: true, filePath: undefined }),
      showMessageBox: async () => ({ response: 0 }),
    },
    shell: {
      trashItem: async (p) => {
        trashCalls.push(p);
      },
      showItemInFolder() {},
      openPath: async (p) => {
        openPathCalls.push(p);
        return '';
      },
    },
    protocol: {
      registerSchemesAsPrivileged() {},
      handle: (scheme, fn) => {
        protocolHandlers[scheme] = fn;
      },
    },
    nativeImage: { createFromPath: () => ({ isEmpty: () => true }) },
    /**
     * safeStorage 桩（F37）。
     *
     * 不是真的加密，只保证两件事：能往返，且落盘后的 base64 里不出现明文子串
     * —— 测试要断言的是「磁盘上没有明文」，不是密码学强度。
     * 传 `encryptionAvailable: false` 模拟钥匙串不可用（Linux CI / 锁屏状态）。
     */
    safeStorage: {
      isEncryptionAvailable: () => options.encryptionAvailable !== false,
      encryptString: (plain) => {
        if (options.encryptionAvailable === false) {
          throw new Error('encryption unavailable');
        }
        return Buffer.from(String(plain).split('').reverse().join(''), 'utf8');
      },
      decryptString: (buffer) => {
        if (options.encryptionAvailable === false) {
          throw new Error('encryption unavailable');
        }
        return Buffer.from(buffer).toString('utf8').split('').reverse().join('');
      },
    },
    clipboard: { writeImage() {}, writeText() {} },
    session: {
      defaultSession: {
        webRequest: { onHeadersReceived() {} },
        setPermissionRequestHandler(handler) {
          permissionHandler = handler;
        },
        setPermissionCheckHandler(handler) {
          permissionCheckHandler = handler;
        },
      },
    },
  };

  // 允许调用方在加载前布置磁盘状态（见 options.beforeRequire 的说明）
  options.beforeRequire?.(userData);

  const originalLoad = Module._load;
  Module._load = function (request) {
    if (request === 'electron') return fakeElectron;
    return originalLoad.apply(this, arguments);
  };

  let exited = false;
  try {
    require(MAIN_ENTRY);
  } catch (error) {
    // 单实例锁未拿到时 main.cjs 会调 app.exit()，桩抛哨兵终止模块求值。
    // 这不是失败：它正是「第二个实例什么都不做」的证据。
    if (error && error.code === 'APP_EXIT') exited = true;
    else throw error;
  } finally {
    Module._load = originalLoad;
  }

  // ready 回调必须手动触发（见文件头坑 1）
  for (const fn of readyCallbacks) {
    try {
      fn();
    } catch (e) {
      console.log('[ready 回调异常]', e.message);
    }
  }

  /** 调用一个 IPC handler。fakeEvent 用最小可用对象即可 */
  const call = (name, ...args) => {
    const fn = handlers[name];
    if (!fn) throw new Error('未注册的 handler: ' + name);
    return fn({ sender: { send() {} } }, ...args);
  };

  /** 构造一个 pm:// 请求，喂给协议 handler */
  const pmFetch = (filePath) =>
    protocolHandlers.pm({
      url: 'pm://local/file/' + Buffer.from(filePath, 'utf8').toString('base64url'),
      headers: { get: () => null },
      method: 'GET',
    });

  return {
    handlers,
    protocolHandlers,
    call,
    pmFetch,
    trashCalls,
    openPathCalls,
    /** 桩出来的 userData 目录：存储类测试要往这里放损坏文件 */
    userData,
    APP_ROOT,
    MAIN_ENTRY,
    /** 桩对象本身：测试可替换 dialog 等方法以驱动导出 / 导入等分支 */
    fakeElectron,
    /** 第二个实例：main.cjs 调过 app.exit() 即视为「已退出，未注册任何东西」 */
    exited,
    exitCalls,
    /** app 级事件（second-instance / ready / before-quit …）的回调集合 */
    appEvents,
    /** 渲染层事件（will-navigate / did-fail-load …）的回调集合 */
    webContentsEvents,
    /** window.open 的处理器（未设置时为 null） */
    getWindowOpenHandler: () => windowOpenHandler,
    /** 权限请求处理器（未设置时为 null） */
    getPermissionHandler: () => permissionHandler,
    getPermissionCheckHandler: () => permissionCheckHandler,
    /** 已创建的 BrowserWindow 数量：断言「没有重复建窗」 */
    getWindowInstances: () => windowInstances,
    /** nativeTheme 桩：测试可改 prefersReducedTransparency 后 emit('updated') 驱动推送 */
    nativeTheme: fakeElectron.nativeTheme,
  };
}

/** 极简断言器：打印 PASS/FAIL 并累计计数 */
function createChecker() {
  let pass = 0;
  let fail = 0;
  return {
    check(label, cond, extra, fix) {
      if (cond) {
        pass++;
        console.log('  PASS  ' + label);
      } else {
        fail++;
        console.log('  FAIL  ' + label + (extra ? '  → ' + extra : ''));
        if (fix) console.log('        FIX   → ' + fix);
      }
    },
    section(title) {
      console.log('\n=== ' + title + ' ===');
    },
    summary() {
      console.log('\n' + '='.repeat(40));
      console.log(`通过 ${pass} 项，失败 ${fail} 项`);
      console.log('='.repeat(40));
      return fail;
    },
  };
}

/** 造一个临时目录 */
const tempDir = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

/**
 * 等主窗口建出来。
 *
 * 窗口建在 ready 的异步装配链里（读配置 → 迁移 → create），实测 70–80ms，
 * 机器有负载时更久。用例**不要**写死 `setTimeout(50)` —— 那会在发版跑全量时
 * 假失败（2026-12-01 先后在单实例与导航守卫两处复现）。
 * 这里只负责等，断言仍由调用方做：等不到就是 0 个窗口，测试照样失败。
 */
async function waitForMainWindow(app, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (app.getWindowInstances() === 0 && Date.now() < deadline) {
    // eslint-disable-next-line no-await-in-loop -- 轮询等待必须一次接一次
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return app.getWindowInstances();
}

/**
 * 等 ready 的异步装配链真正跑完（读配置 → 密钥迁移 → 结构迁移 → 写报告）。
 *
 * `migration-report.json` 是这条链的**最后一个落盘动作**，因此它的出现
 * 等价于「启动期不会再改 storeCache / 磁盘」。用例若只等固定 80ms，
 * 迁移可能恰好在测试写入之后才执行：测试刚存进去的 v1 配置会被迁移
 * 当成旧结构拆成 orphans，断言随机失败（2026-12-09 在 storage-recovery 复现）。
 *
 * 不用 `waitForMainWindow` 代替：建窗在迁移之后，但它依赖窗口桩；
 * 这里只需要「存储装配完成」这一个事实，用报告文件更直接。
 */
async function waitForStartup(userData, timeoutMs = 5000) {
  const marker = path.join(userData, 'migration-report.json');
  const deadline = Date.now() + timeoutMs;
  while (!fs.existsSync(marker) && Date.now() < deadline) {
    // eslint-disable-next-line no-await-in-loop -- 轮询等待必须一次接一次
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  if (!fs.existsSync(marker)) {
    throw new Error(`等待启动装配超时（${timeoutMs}ms）：未出现 ${marker}`);
  }
}

module.exports = {
  loadMainProcess,
  createChecker,
  tempDir,
  waitForMainWindow,
  waitForStartup,
  APP_ROOT,
  MAIN_ENTRY,
};
