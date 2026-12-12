/**
 * IPC 契约守卫（B4）。
 *
 * 同一份契约此前散落在三处：`electron/preload.cjs`（实现）、`src/types/global.d.ts`
 * （类型）、`src/**`（实际调用），再加主进程的 `ipcMain.handle` 注册。任何一处漂移
 * 都不会被现有测试发现（历史上 `moveFiles` 的 `priorTargets` 就曾在 preload 漏掉）。
 *
 * 本测试**静态解析源码、不启动 Electron**，断言四件事：
 *   1. preload 暴露的方法 ⊇ d.ts 声明 ⊇ src 实际调用（双向都查，防止声明了却未暴露）
 *   2. invoke 通道集合与冻结清单一致，且每个通道只注册一次
 *   3. `pm` 协议 handler 恰好一个
 *   4. `moveFiles` 的形参数量在 preload 与 d.ts 之间一致（曾漏传 priorTargets）
 *
 * 新增 / 删除通道时必须同步修改 CHANNELS 清单 —— 这是刻意的变更成本。
 *
 * 运行：npm run test:main
 */
const fs = require('fs');
const path = require('path');
const { createChecker, APP_ROOT } = require('./harness.cjs');

const { check, section, summary } = createChecker();

function walk(dir, ext, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, ext, acc);
    else if (ext.test(entry.name)) acc.push(full);
  }
  return acc;
}

const read = (p) => fs.readFileSync(path.join(APP_ROOT, p), 'utf8');

/** preload 暴露面：exposeInMainWorld 对象里缩进 2 空格的方法名 */
function preloadMethods() {
  const src = read('electron/preload.cjs');
  const start = src.indexOf('exposeInMainWorld');
  const body = src.slice(start, src.indexOf('\n});', start));
  return new Set([...body.matchAll(/^\s{2}([A-Za-z][\w]*)\s*:/gm)].map((m) => m[1]));
}

/** d.ts 声明：interface Window 内、缩进 6 空格的方法名 */
function declaredMethods() {
  const src = read('src/types/global.d.ts');
  const start = src.indexOf('interface Window');
  const region = src.slice(start, src.indexOf('\n  }', start));
  return new Set([...region.matchAll(/^ {6}([A-Za-z][\w]*)\s*(?:<|[?]?[:(])/gm)].map((m) => m[1]));
}

/** src 实际调用：window.electronAPI?.method / window.electronAPI.method */
/**
 * 去掉注释再做静态扫描。
 *
 * 文档与说明性注释里会写 `window.electronAPI.onXxx` 这种形状来指代「事件订阅接口」，
 * 那不是真实调用。扫进来会报「src 有调用、preload 无」的假失败 ——
 * 守卫要守的是调用，不是注释里的示例。
 */
const stripComments = (source) =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');

function usedMethods() {
  const files = walk(path.join(APP_ROOT, 'src'), /\.(ts|tsx)$/);
  const used = new Map();
  for (const file of files) {
    const source = stripComments(fs.readFileSync(file, 'utf8'));
    for (const m of source.matchAll(/window\.electronAPI\??\.([A-Za-z][\w]*)/g)) {
      if (!used.has(m[1])) used.set(m[1], path.relative(APP_ROOT, file).split(path.sep).join('/'));
    }
  }
  return used;
}

/** 主进程注册的 invoke 通道（命令式 `handle('x')` 包装；排除 pm 协议） */
function invokeChannels() {
  const files = [
    path.join(APP_ROOT, 'electron/main.cjs'),
    ...walk(path.join(APP_ROOT, 'electron/main'), /\.cjs$/),
  ];
  const all = files.map((f) => fs.readFileSync(f, 'utf8')).join('\n');
  // 引号一律兼容：只认单引号时，`handle("x")` 既不进冻结清单比对，
  // 也不触发 ipc-security 的 ipcMain.handle 计数 —— 同一个改动能同时绕过两道守卫。
  return [...all.matchAll(/\bhandle\(\s*['"`]([^'"`]+)['"`]/g)]
    .map((m) => m[1])
    .filter((name) => name !== 'pm');
}

const diff = (a, b) => [...a].filter((x) => !b.has(x)).sort();

/** 冻结清单：与当前实现一致；增删通道需显式修改此处 */
const CHANNELS = [
  'ai-analyze',
  'ai-config-get',
  'ai-config-set',
  'ai-config-test',
  'appearance-get',
  'authorize-paths',
  'cache-thumbnail',
  'cancel-backup',
  'cancel-scan',
  'check-paths',
  'choose-directory',
  'clear-ai-cache',
  'clear-runtime-cache',
  'clear-thumb-cache',
  'compute-file-ids',
  'config-backup-create',
  'config-backup-list',
  'config-backup-restore',
  'copy-file-unique',
  'copy-image',
  'copy-text',
  'crash-notices',
  'delete-file',
  'export-config',
  'export-diagnostics',
  'face-index-clear',
  'face-model-cancel',
  'face-model-download',
  'face-people-list',
  'face-people-similar',
  'face-person-merge',
  'face-person-photos',
  'face-person-reassign',
  'face-person-rename',
  'face-scan-cancel',
  'face-scan-start',
  'face-status',
  'get-data-health',
  'get-image-hashes',
  'get-metadata',
  'get-operation-log',
  'get-relink-candidates',
  'get-thumbnail',
  'import-config',
  'load-ai-cache',
  'load-config',
  'load-hash-index',
  'move-files',
  'open-crash-log',
  'open-path',
  'peek-thumbnail',
  'peek-thumbnails',
  'probe-rename-targets',
  'read-file',
  'relink-source',
  'rename-file',
  'save-ai-cache',
  'save-config',
  'save-hash-index',
  'scan-directory',
  'select-paths',
  'show-in-folder',
  'start-backup',
  'start-drag',
  'stat-files',
  'storage-notices',
  'undo-operation',
  'undo-rename-batch',
  'undo-move-batch',
  'unwatch-directory',
  'update-cancel-download',
  'update-check',
  'update-download',
  'update-install',
  'update-menu-state',
  'update-open-download',
  'update-open-release',
  'update-reveal-download',
  'update-status',
  'verify-file-content',
  'watch-directory',
  'write-file-unique',
];

const preload = preloadMethods();
const declared = declaredMethods();
const used = usedMethods();
const channels = invokeChannels();

section('1. preload ⊇ d.ts ⊇ src（双向差集为空）');
const missingInPreload = diff(declared, preload);
check(
  'd.ts 声明的每个方法 preload 都已暴露',
  missingInPreload.length === 0,
  missingInPreload.map((m) => `${m}（d.ts 有、preload 无）`).join('；')
);
const missingInTypes = diff(preload, declared);
check(
  'preload 暴露的每个方法 d.ts 都已声明',
  missingInTypes.length === 0,
  missingInTypes.map((m) => `${m}（preload 有、d.ts 无）`).join('；')
);
const missingInPreloadFromSrc = diff(new Set(used.keys()), preload);
check(
  'src 调用的每个方法 preload 都存在',
  missingInPreloadFromSrc.length === 0,
  missingInPreloadFromSrc.map((m) => `${m}（src 有调用、preload 无）`).join('；')
);

section('2. 通道集合与冻结清单一致，且每个只注册一次');
const uniqueChannels = new Set(channels);
check(
  '通道无重复注册',
  channels.length === uniqueChannels.size,
  `注册 ${channels.length} 次 / ${uniqueChannels.size} 个`
);
const unexpected = [...uniqueChannels].filter((c) => !CHANNELS.includes(c)).sort();
const absent = CHANNELS.filter((c) => !uniqueChannels.has(c));
check('无清单外的新通道', unexpected.length === 0, unexpected.join('；'));
check('清单内通道都已注册', absent.length === 0, absent.join('；'));
check(
  `通道数为 ${CHANNELS.length}`,
  uniqueChannels.size === CHANNELS.length,
  `实际 ${uniqueChannels.size}`
);

section('3. pm:// 协议 handler 恰好一个');
// 协议实现已抽到 main/protocol.cjs，因此断言扫描**主进程全部源码**：
// 只盯 main.cjs 的话，「挪到另一个文件再复制一份」不会被发现。
const mainSources = [
  path.join(APP_ROOT, 'electron/main.cjs'),
  ...walk(path.join(APP_ROOT, 'electron/main'), /\.cjs$/),
]
  .map((file) => fs.readFileSync(file, 'utf8'))
  .join('\n');
const pmHandlers = [...mainSources.matchAll(/protocol\.handle\(\s*'pm'/g)].length;
check("protocol.handle('pm') 全仓仅出现一次", pmHandlers === 1, `实际 ${pmHandlers}`);

section('4. 形参对齐（moveFiles 曾漏传 priorTargets，2026-11-06 修复）');
const firstGroup = (match) => (match ? match[1] : '');
const preloadArity = firstGroup(read('electron/preload.cjs').match(/moveFiles:\s*\(([^)]*)\)/))
  .split(',')
  .filter((s) => s.trim()).length;
const dtsArity =
  firstGroup(read('src/types/global.d.ts').match(/moveFiles:\s*\(\s*([\s\S]*?)\n {6}\)/)).match(
    /^\s*([A-Za-z_]\w*)\??:/gm
  )?.length ?? 0;
// 修复前这里是 preload 2 / d.ts 3 的「已知缺口」断言。缺口的后果不是报错而是
// **静默产生重复副本**：跨卷移动「复制成功、删源失败」后点重试，主进程拿不到
// priorTargets，会回退正常流程再复制一份。所以这里改成钉「三处必须一致」。
check(
  'moveFiles：preload 与 d.ts 的形参数量一致（均为 3）',
  preloadArity === 3 && dtsArity === 3,
  `preload ${preloadArity} / d.ts ${dtsArity}`
);

section('5. 主进程 → 渲染层事件契约（v0.6.2 批次 2）');
// 新增事件不是 invoke 通道，不进 CHANNELS，但同样要四处对齐，否则菜单点了没反应
// 却没有任何测试会发现。这里钉住 v0.6.2 新增的「撤销上次文件操作」链路。
const undoEvent = {
  // 菜单已抽到 main/menu.cjs：事件的发送方可能是任一主进程模块，
  // 因此用 §3 收集的全量源码，而不是只看入口文件。
  main: mainSources,
  preload: read('electron/preload.cjs'),
  types: read('src/types/global.d.ts'),
  app: read('src/App.tsx'),
};
check(
  'undo-last-operation：main 发送 / preload 转发 / d.ts 声明 / App 订阅 四处齐全',
  undoEvent.main.includes("send('undo-last-operation')") &&
    undoEvent.preload.includes("ipcRenderer.on('undo-last-operation'") &&
    undoEvent.types.includes('onUndoLastOperation') &&
    undoEvent.app.includes('onUndoLastOperation'),
  JSON.stringify({
    main: undoEvent.main.includes("send('undo-last-operation')"),
    preload: undoEvent.preload.includes("ipcRenderer.on('undo-last-operation'"),
    types: undoEvent.types.includes('onUndoLastOperation'),
    app: undoEvent.app.includes('onUndoLastOperation'),
  })
);

// 2026-12-02：⌘Z 从原生文本撤销改为「按焦点分流」，菜单项被点击时走这条事件。
const undoRequestEvent = {
  main: mainSources,
  preload: read('electron/preload.cjs'),
  types: read('src/types/global.d.ts'),
  bridge: read('src/hooks/useAppMenuEvents.ts'),
};
check(
  'undo-request：main 发送 / preload 转发 / d.ts 声明 / 事件桥订阅 四处齐全',
  undoRequestEvent.main.includes("send('undo-request')") &&
    undoRequestEvent.preload.includes("ipcRenderer.on('undo-request'") &&
    undoRequestEvent.types.includes('onUndoRequest') &&
    undoRequestEvent.bridge.includes('onUndoRequest'),
  JSON.stringify({
    main: undoRequestEvent.main.includes("send('undo-request')"),
    preload: undoRequestEvent.preload.includes("ipcRenderer.on('undo-request'"),
    types: undoRequestEvent.types.includes('onUndoRequest'),
    bridge: undoRequestEvent.bridge.includes('onUndoRequest'),
  })
);

// ⌘Z 的按键不再被菜单吃掉：registerAccelerator 必须是 false，否则网格上按 ⌘Z 无反应。
check(
  '⌘Z 不再注册为原生加速键，按键交给渲染层分流',
  read('electron/main/menu.cjs').includes('registerAccelerator: false'),
  'menu.cjs 的「撤销」项缺少 registerAccelerator: false'
);

// 2026-12-02：视图类菜单命令（侧栏 / 详情面板 / 网格大小 / 快捷键总览）共用一条事件。
const menuCommandEvent = {
  main: mainSources,
  preload: read('electron/preload.cjs'),
  types: read('src/types/global.d.ts'),
  bridge: read('src/hooks/useAppMenuEvents.ts'),
  app: read('src/App.tsx'),
};
check(
  'menu-command：main 发送 / preload 转发 / d.ts 声明 / 事件桥订阅 / App 处理 五处齐全',
  menuCommandEvent.main.includes("send('menu-command'") &&
    menuCommandEvent.preload.includes("ipcRenderer.on('menu-command'") &&
    menuCommandEvent.types.includes('MenuCommand') &&
    menuCommandEvent.bridge.includes('onMenuCommand') &&
    menuCommandEvent.app.includes('handleMenuCommand'),
  JSON.stringify({
    main: menuCommandEvent.main.includes("send('menu-command'"),
    preload: menuCommandEvent.preload.includes("ipcRenderer.on('menu-command'"),
    types: menuCommandEvent.types.includes('MenuCommand'),
    bridge: menuCommandEvent.bridge.includes('onMenuCommand'),
    app: menuCommandEvent.app.includes('handleMenuCommand'),
  })
);

process.exit(summary() === 0 ? 0 : 1);
