/**
 * 应用菜单。
 *
 * 菜单只做一件事：把用户点击翻译成「窗口事件」或「调用一个已存在的函数」。
 * 业务逻辑一律留在渲染层或对应域模块 —— 菜单项里塞逻辑，会让「同一个动作
 * 从快捷键走」「从按钮走」两条路径各自演化。
 *
 * 三个容易踩的点：
 * 1. macOS 上关掉最后一个窗口后进程仍在运行（`window-all-closed` 不退出），
 *    此时从菜单导入会拿到空窗口 —— 必须先重建窗口再投递。
 * 2. `⌘Z` 不能直接绑成 `role:'undo'`：那样键盘事件被菜单吃掉，网格上按 ⌘Z
 *    什么都不会发生。这里改用 `registerAccelerator: false` 让按键落到页面，
 *    由渲染层按焦点分流（输入框内交给 Chromium 原生编辑撤销，其余撤销文件操作）；
 *    菜单被点击时走 `undo-request` 事件，两条路径在渲染层汇合。
 *    `⇧⌘Z` 仍是原生重做，`⌥⌘Z` 保留为「撤销上次文件操作」的显式入口。
 * 3. 文件 / 显示 / 帮助里的动作（挑片、清空列表、侧栏开关、网格大小等）
 *    走同一条 `menu-command` 事件，而不是给每项加一个通道 —— 菜单只投递
 *    命令，确认与执行都留在渲染层，一条事件 + 一个字符串命令就够。
 *
 * 菜单结构按 macOS 惯例排：应用 → 文件 → 编辑 → 显示 → 窗口 → 帮助。
 * 顶层不再有「设置」菜单：⌘, 属于应用菜单，其余平台才补一个。
 */
const { Menu, app } = require('electron');

/**
 * @param {object} deps
 * @param {{ send: Function, get: Function, create: Function }} deps.win 窗口管理器
 * @param {() => Promise<object | null>} deps.openImportDialog 统一导入对话框
 */
function createMenu({ win, openImportDialog }) {
  const isMac = process.platform === 'darwin';
  // 界面里显示的应用名只认品牌名「显影」：Electron 的 app 名称在开发环境是 Electron、
  // 打包后是 PhotoMinder（技术标识，与 .app 文件名 / Helper 进程名 / 数据目录绑定），
  // 两者都不是用户看到的名称。`CFBundleName` 也不能改成中文（会找不到 Helper），
  // 所以菜单里所有带应用名的条目（关于 / 隐藏 / 退出）必须在这里写死显示名。
  const appName = '显影';

  /** 侧栏开关：macOS 沿用系统照片的 ⌃⌘S，其他平台退到 Ctrl+Shift+S */
  const sidebarAccel = isMac ? 'Control+Command+S' : 'Ctrl+Shift+S';

  /**
   * 菜单的上下文状态（2026-12-02）。
   *
   * 菜单不能只是静态清单：没有选中时「移到废纸篓」不该点得动，
   * 撤销栈为空时「撤销」必须置灰，标题还应说清撤的是什么。
   * 状态由渲染层（是否有选中）与主进程（操作日志）共同提供，
   * 任一变化都重建一次菜单 —— 菜单不是高频交互，重建比逐项 mutate 更不易漏。
   */
  const state = { hasSelection: false, hasPhotos: true, canUndo: false, undoLabel: '' };

  const buildTemplate = () => [
    ...(isMac
      ? [
          {
            label: appName,
            submenu: [
              {
                label: `关于 ${appName}`,
                click: () => {
                  // 设置模块以「关于」页签打开；不再单独做一个关于窗口
                  win.send('open-settings', 'about');
                },
              },
              {
                label: '检查更新…',
                click: () => {
                  win.send('update-open-panel');
                },
              },
              { type: 'separator' },
              {
                label: '设置…',
                accelerator: 'CmdOrCtrl+,',
                click: () => {
                  win.send('open-settings', 'general');
                },
              },
              { type: 'separator' },
              { role: 'services', label: '服务' },
              { type: 'separator' },
              { role: 'hide', label: `隐藏 ${appName}` },
              { role: 'hideOthers', label: '隐藏其他' },
              { role: 'unhide', label: '全部显示' },
              { type: 'separator' },
              { role: 'quit', label: `退出 ${appName}` },
            ],
          },
        ]
      : []),
    {
      label: '文件',
      submenu: [
        {
          label: '导入文件或文件夹…',
          accelerator: 'CmdOrCtrl+O',
          click: async () => {
            const picked = await openImportDialog();
            // 窗口可能已被关闭（macOS 进程仍在），先重建再投递结果
            if (picked) {
              if (!win.get()) win.create();
              win.send('import-paths', picked);
            }
          },
        },
        {
          type: 'separator',
        },
        {
          label: '挑片…',
          enabled: state.hasPhotos,
          click: () => {
            win.send('menu-command', 'start-culling');
          },
        },
        {
          type: 'separator',
        },
        {
          label: '清空照片列表…',
          enabled: state.hasPhotos,
          click: () => {
            // 侧栏不再放这行：菜单与网格空白处右键共用同一条确认链路
            win.send('menu-command', 'clear-list');
          },
        },
        {
          type: 'separator',
        },
        {
          label: '移到废纸篓',
          // 不注册原生加速键：⌘⌫ 由渲染层统一处理，
          // 否则菜单与网格快捷键会各走一次确认
          accelerator: 'CmdOrCtrl+Backspace',
          registerAccelerator: false,
          enabled: state.hasSelection,
          click: () => {
            win.send('menu-command', 'delete-selection');
          },
        },
        {
          type: 'separator',
        },
        {
          label: '数据与备份…',
          accelerator: 'CmdOrCtrl+Shift+D',
          click: () => {
            // 配置导出 / 导入、路径重连、操作日志与撤销、增量备份共用一个入口
            win.send('open-data-assets');
          },
        },
        {
          type: 'separator',
        },
        ...(isMac
          ? [{ role: 'close', label: '关闭窗口' }]
          : [
              {
                label: '退出',
                accelerator: 'CmdOrCtrl+Q',
                click: () => app.quit(),
              },
            ]),
      ],
    },
    {
      label: '编辑',
      submenu: [
        {
          // 标题随最近一条操作变化：「撤销重命名」「撤销删除」「撤销移动」
          label: state.undoLabel ? `撤销${state.undoLabel}` : '撤销',
          accelerator: 'CmdOrCtrl+Z',
          // 不注册为原生加速键：按键落到页面，由渲染层按焦点决定撤销文本还是撤销文件操作
          registerAccelerator: false,
          enabled: state.canUndo,
          click: () => {
            win.send('undo-request');
          },
        },
        { label: '重做', accelerator: 'Shift+CmdOrCtrl+Z', role: 'redo' },
        { type: 'separator' },
        { label: '剪切', accelerator: 'CmdOrCtrl+X', role: 'cut' },
        { label: '复制', accelerator: 'CmdOrCtrl+C', role: 'copy' },
        { label: '粘贴', accelerator: 'CmdOrCtrl+V', role: 'paste' },
        { label: '全选', accelerator: 'CmdOrCtrl+A', role: 'selectall' },
        { type: 'separator' },
        {
          label: '撤销上次文件操作',
          accelerator: 'Alt+CmdOrCtrl+Z',
          enabled: state.canUndo,
          click: () => {
            win.send('undo-last-operation');
          },
        },
      ],
    },
    {
      label: '显示',
      submenu: [
        {
          label: '显示 / 隐藏侧栏',
          accelerator: sidebarAccel,
          click: () => {
            win.send('menu-command', 'toggle-sidebar');
          },
        },
        {
          label: '显示 / 隐藏详情面板',
          accelerator: 'CmdOrCtrl+I',
          enabled: state.hasPhotos,
          click: () => {
            win.send('menu-command', 'toggle-details');
          },
        },
        { type: 'separator' },
        {
          label: '网格大小',
          submenu: [
            {
              label: '放大',
              accelerator: 'CmdOrCtrl+Plus',
              click: () => {
                win.send('menu-command', 'grid-larger');
              },
            },
            {
              label: '缩小',
              accelerator: 'CmdOrCtrl+-',
              click: () => {
                win.send('menu-command', 'grid-smaller');
              },
            },
            {
              label: '实际大小',
              accelerator: 'CmdOrCtrl+0',
              click: () => {
                win.send('menu-command', 'grid-reset');
              },
            },
          ],
        },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '进入全屏' },
      ],
    },
    // 非 macOS 没有应用菜单，⌘, 与更新 / AI 入口在这里补一个「设置」
    ...(isMac
      ? []
      : [
          {
            label: '设置',
            submenu: [
              {
                label: '设置…',
                accelerator: 'CmdOrCtrl+,',
                click: () => {
                  win.send('open-settings', 'general');
                },
              },
              {
                label: 'AI 分析设置…',
                click: () => {
                  win.send('ai-open-settings');
                },
              },
              {
                label: '检查更新…',
                click: () => {
                  win.send('update-open-panel');
                },
              },
            ],
          },
        ]),
    ...(isMac
      ? [
          {
            label: '窗口',
            submenu: [
              { role: 'minimize', label: '最小化' },
              { role: 'zoom', label: '缩放' },
              { type: 'separator' },
              { role: 'front', label: '全部置于顶层' },
            ],
          },
        ]
      : []),
    {
      // role: 'help' 让 macOS 在菜单里附带系统级的搜索框
      role: 'help',
      label: '帮助',
      submenu: [
        {
          label: '快捷键总览',
          // 不配加速键：应用内的 `?`（⇧/）由渲染层处理，这里再绑一个会互相打架
          click: () => {
            win.send('menu-command', 'open-shortcuts');
          },
        },
        ...(isMac
          ? []
          : [
              { type: 'separator' },
              {
                label: `关于 ${appName}`,
                click: () => {
                  win.send('open-settings', 'about');
                },
              },
            ]),
      ],
    },
  ];

  /** 只重建变化过的状态；点击照片导致的选择抖动不会反复重建（渲染层还做了去重） */
  const update = (next) => {
    const merged = { ...state };
    if (typeof next?.hasSelection === 'boolean') merged.hasSelection = next.hasSelection;
    if (typeof next?.hasPhotos === 'boolean') merged.hasPhotos = next.hasPhotos;
    if (typeof next?.canUndo === 'boolean') merged.canUndo = next.canUndo;
    if (typeof next?.undoLabel === 'string') merged.undoLabel = next.undoLabel;
    if (
      merged.hasSelection === state.hasSelection &&
      merged.hasPhotos === state.hasPhotos &&
      merged.canUndo === state.canUndo &&
      merged.undoLabel === state.undoLabel
    ) {
      return;
    }
    Object.assign(state, merged);
    Menu.setApplicationMenu(Menu.buildFromTemplate(buildTemplate()));
  };

  Menu.setApplicationMenu(Menu.buildFromTemplate(buildTemplate()));
  return { update };
}

module.exports = { createMenu };
