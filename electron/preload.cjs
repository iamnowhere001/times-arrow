const { contextBridge, ipcRenderer, webUtils } = require('electron');

// 向渲染进程暴露安全的API
//
// 返回协议：所有 invoke 类接口都返回 IpcResult<T>（见 src/types/global.d.ts）：
//   成功 → { ok: true,  data: T }
//   失败 → { ok: false, error: string, code?: string }
// 主进程侧由 wrapHandler 统一兜底（异常也会被转成 ok:false），因此这里不需要 try/catch，
// 也不需要为每个接口单独约定返回形状。
//
// 事件订阅类接口（onXxx）返回取消订阅函数，不属于 invoke 协议。
contextBridge.exposeInMainWorld('electronAPI', {
  // 统一导入：同一对话框可多选图片 / 视频文件与文件夹（可混合）
  selectPaths: () => ipcRenderer.invoke('select-paths'),
  /** 导出等场景：选择单个目标目录；allowCreate 时面板内可新建文件夹 */
  chooseDirectory: (options) => ipcRenderer.invoke('choose-directory', options),

  /**
   * 系统外观事实：目前只有「系统是否要求降低透明度」。
   *
   * 深浅色不在这里 —— 主进程把用户选择写进 nativeTheme.themeSource，
   * 渲染层的 prefers-color-scheme 自然就对了；再开一条通道等于第二份真相。
   * `prefers-reduced-transparency` 则在 Chromium 里没有实现，只能由主进程转述。
   */
  getAppearance: () => ipcRenderer.invoke('appearance-get'),
  /** 系统外观偏好变化（透明度等）；返回取消订阅函数 */
  onAppearanceChanged: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('appearance-changed', listener);
    return () => ipcRenderer.removeListener('appearance-changed', listener);
  },

  // 文件系统操作
  /** batchId：同一次批量重命名共用，日志据此聚组，供「撤销本次改名」使用 */
  renameFile: (oldPath, newPath, batchId) =>
    ipcRenderer.invoke('rename-file', oldPath, newPath, batchId),
  /**
   * 只读预演一组重命名的最终文件名（不写盘、不创建占位文件）。
   * 源 / 目标路径都必须在会话白名单内；结果条数与入参一一对应。
   */
  probeRenameTargets: (entries) => ipcRenderer.invoke('probe-rename-targets', entries),
  deleteFile: (filePath) => ipcRenderer.invoke('delete-file', filePath),
  /**
   * 批量移动文件到目标文件夹（重名自动加序号、同目录跳过、跨盘复制兜底）。
   * priorTargets：源路径 → 上次跨卷移动已落盘的副本路径。跨卷「复制成功但删源失败」
   * 后重试时回传，主进程只补删源、不再复制一份 —— 必须透传，否则每次重试都会多一份副本。
   */
  moveFiles: (filePaths, targetDir, priorTargets) =>
    ipcRenderer.invoke('move-files', filePaths, targetDir, priorTargets),
  /** 读取文件为 base64（HEIC 自动转为 JPEG） */
  readFile: (filePath) => ipcRenderer.invoke('read-file', filePath),
  showInFolder: (filePath) => ipcRenderer.invoke('show-in-folder', filePath),
  /** 交给系统拖放会话（拖到访达、邮件、聊天窗口） */
  startDrag: (paths) => ipcRenderer.invoke('start-drag', paths),
  copyImage: (filePath) => ipcRenderer.invoke('copy-image', filePath),
  /** 复制纯文本（如文件路径）到系统剪贴板 */
  copyText: (text) => ipcRenderer.invoke('copy-text', text),
  openPath: (filePath) => ipcRenderer.invoke('open-path', filePath),
  /** 写入 base64 二进制文件，同名冲突自动追加序号，返回最终路径 */
  writeFileUnique: (targetDir, fileName, base64) =>
    ipcRenderer.invoke('write-file-unique', targetDir, fileName, base64),
  /** 按字节复制文件（原格式导出），同名冲突自动追加序号，返回最终路径 */
  copyFileUnique: (sourcePath, targetDir, fileName) =>
    ipcRenderer.invoke('copy-file-unique', sourcePath, targetDir, fileName),

  // 高性能图片管线：缩略图走磁盘缓存 + pm:// 协议，元数据一次读取
  scanDirectory: (dirPath, scanId) => ipcRenderer.invoke('scan-directory', dirPath, scanId),
  /** 取消进行中的目录扫描 */
  cancelScan: (scanId) => ipcRenderer.invoke('cancel-scan', scanId),
  getThumbnail: (filePath, maxSize) => ipcRenderer.invoke('get-thumbnail', filePath, maxSize),
  /** 只查磁盘缩略图缓存，不触发生成（HEIC 由渲染层硬解后回写） */
  peekThumbnail: (filePath, maxSize) => ipcRenderer.invoke('peek-thumbnail', filePath, maxSize),
  peekThumbnails: (filePaths) => ipcRenderer.invoke('peek-thumbnails', filePaths),
  /** 回写渲染进程抓取的视频首帧，返回 pm:// 地址 */
  cacheThumbnail: (filePath, maxSize, base64) =>
    ipcRenderer.invoke('cache-thumbnail', filePath, maxSize, base64),
  getMetadata: (filePath) => ipcRenderer.invoke('get-metadata', filePath),
  /** 批量计算感知哈希，避免渲染进程用 canvas 解码阻塞 UI */
  getImageHashes: (filePaths) => ipcRenderer.invoke('get-image-hashes', filePaths),
  statFiles: (filePaths) => ipcRenderer.invoke('stat-files', filePaths),
  /** 批量检查路径是否存在（启动时标注「不可用来源」） */
  checkPaths: (paths) => ipcRenderer.invoke('check-paths', paths),
  /**
   * 登记「拖放进窗口」的路径为本次会话可访问。
   * 拖放不经过系统对话框，是除对话框之外的另一个用户主动选择入口；
   * 未登记的路径会被主进程的文件类 IPC 与 pm:// 协议拒绝。
   */
  authorizePaths: (paths) => ipcRenderer.invoke('authorize-paths', paths),

  // 目录监听（N5）：感知当前目录的外部增删，主进程聚合后回推事件
  /** 监听目录（递归）；切换目录时自动替换旧 watcher */
  watchDirectory: (dirPath) => ipcRenderer.invoke('watch-directory', dirPath),
  /** 停止监听并清空聚合状态 */
  unwatchDirectory: () => ipcRenderer.invoke('unwatch-directory'),
  /** 外部变动事件（已按扩展名过滤 + 防抖聚合）；返回取消订阅函数 */
  onDirectoryChanged: (callback) => {
    const listener = (event, payload) => callback(payload);
    ipcRenderer.on('directory-changed', listener);
    return () => ipcRenderer.removeListener('directory-changed', listener);
  },
  /** watcher 异常（目录被外部删除 / 卷被卸载）；返回取消订阅函数 */
  onDirectoryWatchError: (callback) => {
    const listener = (event, payload) => callback(payload);
    ipcRenderer.on('directory-watch-error', listener);
    return () => ipcRenderer.removeListener('directory-watch-error', listener);
  },

  // 用户配置（收藏 / 标签 / 拍摄时间修正 / 智能相簿）
  loadConfig: () => ipcRenderer.invoke('load-config'),
  /** 合并写入配置片段 */
  saveConfig: (patch) => ipcRenderer.invoke('save-config', patch),
  /** AI 分析结果缓存（单独文件，便于限量与清理） */
  loadAiCache: () => ipcRenderer.invoke('load-ai-cache'),
  saveAiCache: (entries) => ipcRenderer.invoke('save-ai-cache', entries),
  /**
   * dHash 跨会话索引（`fileId → 感知哈希`）。
   * 可再生缓存：读不到就当空表，写失败只意味着下次重新解码。
   */
  loadHashIndex: () => ipcRenderer.invoke('load-hash-index'),
  saveHashIndex: (entries) => ipcRenderer.invoke('save-hash-index', entries),
  /**
   * 取走「存储损坏并已备份」的通知（取走即清空）。
   * 启动加载完配置后调用一次；非空时应当提示用户，否则他会以为数据凭空消失。
   */
  storageNotices: () => ipcRenderer.invoke('storage-notices'),
  /**
   * 取走「上次运行崩溃」的通知（取走即清空）。
   * 启动时调用一次；非空时提示用户并给出「打开日志」出口。
   */
  crashNotices: () => ipcRenderer.invoke('crash-notices'),
  /** 打开崩溃日志（路径由主进程决定，渲染层不传路径） */
  openCrashLog: () => ipcRenderer.invoke('open-crash-log'),
  /** 数据健康检查：配置备份、orphans、来源、缩略图缓存、存储分布、崩溃与迁移记录 */
  getDataHealth: () => ipcRenderer.invoke('get-data-health'),
  /** 清理缩略图缓存：mode 'corrupt' 只清空 / 无效文件，'all' 全清；用户取消时 data 为 null */
  clearThumbCache: (mode) => ipcRenderer.invoke('clear-thumb-cache', mode),
  /** 清空 AI 分析缓存（描述与标签）；用户取消时 data 为 null */
  clearAiCache: () => ipcRenderer.invoke('clear-ai-cache'),
  /** 清理 Chromium 运行缓存（网页 / 脚本缓存）；用户取消时 data 为 null */
  clearRuntimeCache: () => ipcRenderer.invoke('clear-runtime-cache'),
  /**
   * 同步菜单上下文：渲染层只报告「是否有选中 / 是否有照片」。
   * 「能否撤销 / 撤销什么」由主进程从操作日志推导，避免两份状态漂移。
   */
  updateMenuState: (state) => ipcRenderer.invoke('update-menu-state', state),
  /** 批量计算内容指纹（标注资产的跨重启身份） */
  computeFileIds: (paths) => ipcRenderer.invoke('compute-file-ids', paths),
  /**
   * 全文 sha256（删除「完全重复」前的证据）。
   * 内容指纹只哈希头尾各 64KB，不能证明逐字节相同；这里才回答「真的同一份文件吗」。
   */
  verifyFileContent: (paths) => ipcRenderer.invoke('verify-file-content', paths),
  /** 数据与备份：配置导出 / 导入、路径重连、操作日志、增量备份 */
  exportConfig: () => ipcRenderer.invoke('export-config'),
  importConfig: () => ipcRenderer.invoke('import-config'),
  getRelinkCandidates: () => ipcRenderer.invoke('get-relink-candidates'),
  relinkSource: (oldRoot, newRoot) => ipcRenderer.invoke('relink-source', oldRoot, newRoot),
  getOperationLog: (query) => ipcRenderer.invoke('get-operation-log', query),
  undoOperation: (id) => ipcRenderer.invoke('undo-operation', id),
  /** 撤销一批重命名（按 batchId 逆序改回）；返回逐条成功 / 失败明细 */
  undoRenameBatch: (batchId) => ipcRenderer.invoke('undo-rename-batch', batchId),
  /** 撤销一批移动（按 batchId 逆序移回）；返回逐条成功 / 失败明细 */
  undoMoveBatch: (batchId) => ipcRenderer.invoke('undo-move-batch', batchId),
  startBackup: (targetDir) => ipcRenderer.invoke('start-backup', targetDir),
  cancelBackup: () => ipcRenderer.invoke('cancel-backup'),
  /**
   * 配置备份：列表 / 手动创建 / 恢复。
   * 恢复只接受主进程列出来的备份标识，不接受渲染层拼的路径。
   */
  listConfigBackups: () => ipcRenderer.invoke('config-backup-list'),
  createConfigBackup: () => ipcRenderer.invoke('config-backup-create'),
  restoreConfigBackup: (id) => ipcRenderer.invoke('config-backup-restore', id),
  /** 诊断包：脱敏报告，不含照片与密钥；返回 { path, bytes } 或 null（用户取消） */
  exportDiagnostics: () => ipcRenderer.invoke('export-diagnostics'),
  /** 菜单「数据与备份…」与备份进度广播；返回取消订阅函数 */
  onOpenDataAssets: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('open-data-assets', listener);
    return () => ipcRenderer.removeListener('open-data-assets', listener);
  },
  /** 应用菜单「编辑 → 撤销上次文件操作」（⌥⌘Z）；返回取消订阅函数 */
  onUndoLastOperation: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('undo-last-operation', listener);
    return () => ipcRenderer.removeListener('undo-last-operation', listener);
  },
  /**
   * 应用菜单「编辑 → 撤销」（⌘Z）的请求。
   *
   * 菜单里的 ⌘Z 不再注册成原生文本撤销（`registerAccelerator: false`）：
   * 键盘事件直接落到页面，由渲染层按焦点分流 —— 输入框内不拦截、交给 Chromium
   * 自己的编辑撤销；其余情况走「撤销上次文件操作」。菜单被点击时走这条事件。
   */
  onUndoRequest: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('undo-request', listener);
    return () => ipcRenderer.removeListener('undo-request', listener);
  },
  onBackupProgress: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('backup-progress', listener);
    return () => ipcRenderer.removeListener('backup-progress', listener);
  },

  /** AI 图片分析：主进程代理 DeepSeek，密钥不出主进程 */
  analyzeImage: (payload) => ipcRenderer.invoke('ai-analyze', payload),
  /** AI 配置（API Key / Base URL / 模型）：应用内「AI 设置」读写 */
  getAiConfig: () => ipcRenderer.invoke('ai-config-get'),
  setAiConfig: (patch) => ipcRenderer.invoke('ai-config-set', patch),
  /** 用草稿值测试连接（未保存也能先验证） */
  testAiConfig: (draft) => ipcRenderer.invoke('ai-config-test', draft),
  /** 应用菜单「设置…」（⌘,）；payload 为要落在哪一页签（'general' | 'about'）；返回取消订阅函数 */
  onOpenSettings: (callback) => {
    const listener = (_event, tab) => callback(tab);
    ipcRenderer.on('open-settings', listener);
    return () => ipcRenderer.removeListener('open-settings', listener);
  },
  /**
   * 视图类菜单命令（显示侧栏 / 详情面板 / 网格大小 / 快捷键总览）。
   * 命令字符串见 src/types/global.d.ts 的 MenuCommand —— 它们都只改渲染层状态，
   * 因此共用一条事件，不各开通道。
   */
  onMenuCommand: (callback) => {
    const listener = (_event, command) => callback(command);
    ipcRenderer.on('menu-command', listener);
    return () => ipcRenderer.removeListener('menu-command', listener);
  },
  /** 应用菜单「AI 分析设置…」；返回取消订阅函数 */
  onOpenAiSettings: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('ai-open-settings', listener);
    return () => ipcRenderer.removeListener('ai-open-settings', listener);
  },

  // 更新检查（GitHub Releases）：检查与下载都由主进程执行，渲染层不直连
  updateCheck: () => ipcRenderer.invoke('update-check'),
  /** 当前版本 + 上次检查结果 + 下载状态（面板重开时恢复） */
  updateStatus: () => ipcRenderer.invoke('update-status'),
  /** 开始后台下载更新包；进度通过 onUpdateDownloadProgress 推送 */
  updateDownload: () => ipcRenderer.invoke('update-download'),
  updateCancelDownload: () => ipcRenderer.invoke('update-cancel-download'),
  /** 安装已校验的更新包：主进程退出并由 helper 替换应用（渲染层不传参） */
  updateInstall: () => ipcRenderer.invoke('update-install'),
  /** 打开已下载的更新包（路径由主进程决定，渲染层不传参） */
  updateOpenDownload: () => ipcRenderer.invoke('update-open-download'),
  updateRevealDownload: () => ipcRenderer.invoke('update-reveal-download'),
  /** 用系统浏览器打开发布页（仅允许 GitHub 域名） */
  updateOpenRelease: () => ipcRenderer.invoke('update-open-release'),
  /** 应用菜单「检查更新…」；返回取消订阅函数 */
  onOpenUpdatePanel: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('update-open-panel', listener);
    return () => ipcRenderer.removeListener('update-open-panel', listener);
  },
  /** 更新包下载进度；返回取消订阅函数 */
  onUpdateDownloadProgress: (callback) => {
    const listener = (event, payload) => callback(payload);
    ipcRenderer.on('update-download-progress', listener);
    return () => ipcRenderer.removeListener('update-download-progress', listener);
  },

  // 本地人像识别：模型首次使用时由主进程下载，推理与聚类全程在本机完成
  getFaceStatus: () => ipcRenderer.invoke('face-status'),
  downloadFaceModel: () => ipcRenderer.invoke('face-model-download'),
  cancelFaceModelDownload: () => ipcRenderer.invoke('face-model-cancel'),
  /** photos: { path, fileId }[]；force=true 时忽略已扫描记录重扫 */
  startFaceScan: (photos, options) =>
    ipcRenderer.invoke('face-scan-start', { photos, ...(options || {}) }),
  cancelFaceScan: () => ipcRenderer.invoke('face-scan-cancel'),
  listFacePeople: () => ipcRenderer.invoke('face-people-list'),
  getFacePersonPhotos: (personId) => ipcRenderer.invoke('face-person-photos', personId),
  renameFacePerson: (personId, name) =>
    ipcRenderer.invoke('face-person-rename', { personId, name }),
  mergeFacePeople: (targetId, sourceIds) =>
    ipcRenderer.invoke('face-person-merge', { targetId, sourceIds }),
  /** 照片级纠正：targetId 为空表示从该人物移除，否则移动到目标人物 */
  reassignFacePhotos: (payload) => ipcRenderer.invoke('face-person-reassign', payload),
  findSimilarFacePeople: () => ipcRenderer.invoke('face-people-similar'),
  clearFaceIndex: () => ipcRenderer.invoke('face-index-clear'),
  /** 模型下载进度；返回取消订阅函数 */
  onFaceModelProgress: (callback) => {
    const listener = (event, payload) => callback(payload);
    ipcRenderer.on('face-model-progress', listener);
    return () => ipcRenderer.removeListener('face-model-progress', listener);
  },
  onFaceModelError: (callback) => {
    const listener = (event, payload) => callback(payload);
    ipcRenderer.on('face-model-error', listener);
    return () => ipcRenderer.removeListener('face-model-error', listener);
  },
  /** 扫描进度 / 完成 / 失败；均返回取消订阅函数 */
  onFaceScanProgress: (callback) => {
    const listener = (event, payload) => callback(payload);
    ipcRenderer.on('face-scan-progress', listener);
    return () => ipcRenderer.removeListener('face-scan-progress', listener);
  },
  onFaceScanDone: (callback) => {
    const listener = (event, payload) => callback(payload);
    ipcRenderer.on('face-scan-done', listener);
    return () => ipcRenderer.removeListener('face-scan-done', listener);
  },
  onFaceScanError: (callback) => {
    const listener = (event, payload) => callback(payload);
    ipcRenderer.on('face-scan-error', listener);
    return () => ipcRenderer.removeListener('face-scan-error', listener);
  },
  onFaceStatusChanged: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('face-status-changed', listener);
    return () => ipcRenderer.removeListener('face-status-changed', listener);
  },

  // 从拖放的 File 对象解析真实磁盘路径
  getFilePath: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      // 拿不到路径（非 Electron 的 File 对象等）时返回空串，
      // 由调用方走「无磁盘路径」的降级分支，不在这里抛错打断拖放
      return '';
    }
  },

  // 事件监听
  /** ⌘O 应用菜单「导入」：主进程完成选择后回传分类好的路径 */
  onImportPaths: (callback) => {
    const listener = (event, picked) => callback(picked);
    ipcRenderer.on('import-paths', listener);
    return () => ipcRenderer.removeListener('import-paths', listener);
  },
  /** 主进程内存吃紧时广播：'soft' = 常规回收，'hard' = 清空易失缓存；返回取消订阅 */
  onMemoryPressure: (callback) => {
    const listener = (event, level) => callback(level === 'hard' ? 'hard' : 'soft');
    ipcRenderer.on('memory-pressure', listener);
    return () => ipcRenderer.removeListener('memory-pressure', listener);
  },
});

// TypeScript类型定义应该放在单独的.d.ts文件中
