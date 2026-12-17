/**
 * 由 `npm run ipc:gen` 从 `electron/ipc-manifest.cjs` 生成，不要手改。
 *
 * 返回协议：所有 invoke 类接口都返回 IpcResult<T>（见 src/types/global.d.ts）：
 *   成功 → { ok: true,  data: T }
 *   失败 → { ok: false, error: string, code?: string }
 * 主进程侧由 `handle()` 统一兜底（异常也会被转成 ok:false），因此这里不需要 try/catch，
 * 也不需要为每个接口单独约定返回形状。
 *
 * 事件订阅类接口（onXxx）返回取消订阅函数，不属于 invoke 协议。
 */
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  // 统一导入
  /** 打开统一导入对话框（可多选图片 / 视频文件与文件夹）；用户取消时 data 为 null */
  selectPaths: () => ipcRenderer.invoke('select-paths'),
  /** 选择单个目标目录；allowCreate 时面板内可直接新建文件夹；取消时 data 为 null */
  chooseDirectory: (options) => ipcRenderer.invoke('choose-directory', options),

  // 系统外观
  /**
   * 系统外观事实。目前只有「系统是否要求降低透明度」：
   * `prefers-reduced-transparency` 在 Chromium 里没有实现，只能由主进程转述。
   * 深浅色不走这里 —— prefers-color-scheme 已经够了，多一条通道只会多一份真相。
   */
  getAppearance: () => ipcRenderer.invoke('appearance-get'),

  // 文件系统操作
  /**
   * 重命名文件；目标已存在时自动追加序号（conflicted=true），data.path 是最终路径。
   * batchId 让同一次批量重命名的多条记录聚成一组，供整批撤销使用（单张可省略）。
   */
  renameFile: (oldPath, newPath, batchId) => ipcRenderer.invoke('rename-file', oldPath, newPath, batchId),
  /**
   * 只读预演重命名结果，按主进程 reserveUniquePath 的同一套规则算出最终文件名。
   * 不写盘、不返回目录内容；结果条数与入参一一对应。路径未授权时整体失败。
   */
  probeRenameTargets: (entries) => ipcRenderer.invoke('probe-rename-targets', entries),
  /** 删除到废纸篓（可撤销） */
  deleteFile: (path) => ipcRenderer.invoke('delete-file', path),
  /**
   * 批量移动文件到目标文件夹；逐项返回成功 / 跳过 / 失败结果。
   * priorTargets（源路径 → 上次跨卷移动已落盘的副本路径）用于幂等重试补删源，
   * 必须透传：漏传会让「复制成功但删源失败」的重试再复制一份。
   */
  moveFiles: (filePaths, targetDir, priorTargets) => ipcRenderer.invoke('move-files', filePaths, targetDir, priorTargets),
  /** 读取文件为 base64（HEIC 自动转为 JPEG）；data 即 base64 字符串 */
  readFile: (path) => ipcRenderer.invoke('read-file', path),
  /** 在访达中定位文件 */
  showInFolder: (filePath) => ipcRenderer.invoke('show-in-folder', filePath),
  /** 交给系统拖放会话：拖到访达、邮件或任何接受文件的 App */
  startDrag: (paths) => ipcRenderer.invoke('start-drag', paths),
  /** 复制图片到系统剪贴板 */
  copyImage: (filePath) => ipcRenderer.invoke('copy-image', filePath),
  /** 复制纯文本（如文件路径）到系统剪贴板 */
  copyText: (text) => ipcRenderer.invoke('copy-text', text),
  /** 用系统默认应用 / 外部编辑器打开文件 */
  openPath: (filePath) => ipcRenderer.invoke('open-path', filePath),
  /** 写入 base64 二进制文件，同名冲突自动追加序号；subDir 为目标目录下的相对子目录（保留目录结构），data.path 是最终写入路径 */
  writeFileUnique: (targetDir, fileName, base64, subDir) => ipcRenderer.invoke('write-file-unique', targetDir, fileName, base64, subDir),
  /** 按字节复制文件（原格式导出），同名冲突自动追加序号；subDir 为相对子目录，data.path 是最终写入路径 */
  copyFileUnique: (sourcePath, targetDir, fileName, subDir) => ipcRenderer.invoke('copy-file-unique', sourcePath, targetDir, fileName, subDir),

  // 媒体管线：缩略图走磁盘缓存 + pm:// 协议，元数据一次读取
  /** 递归扫描目录；scanId 用于取消 */
  scanDirectory: (dirPath, scanId) => ipcRenderer.invoke('scan-directory', dirPath, scanId),
  /** 取消进行中的目录扫描 */
  cancelScan: (scanId) => ipcRenderer.invoke('cancel-scan', scanId),
  /**
   * 生成或命中磁盘缩略图，返回 pm:// 地址。
   * 视频无法在主进程解码：`pending: true` 表示需要渲染进程抓取首帧后回写。
   */
  getThumbnail: (filePath, maxSize) => ipcRenderer.invoke('get-thumbnail', filePath, maxSize),
  /** 只查磁盘缩略图缓存，**不生成**：未命中返回 url: null（HEIC 用它在命中缓存与需要渲染层硬解之间做区分） */
  peekThumbnail: (filePath, maxSize) => ipcRenderer.invoke('peek-thumbnail', filePath, maxSize),
  /** 批量只查磁盘缩略图缓存：返回与入参等长的 pm:// 地址或 null（去重页用它判断能否用缩略图代原图算哈希） */
  peekThumbnails: (filePaths) => ipcRenderer.invoke('peek-thumbnails', filePaths),
  /** 读取音频标签：时长 / 曲名 / 艺术家 / 专辑；封面走 get-thumbnail，不在 IPC 里回传 base64 */
  audioTags: (filePath) => ipcRenderer.invoke('audio-tags', filePath),
  /** 回写渲染进程抓取的视频首帧，返回 pm:// 地址 */
  cacheThumbnail: (filePath, maxSize, base64) => ipcRenderer.invoke('cache-thumbnail', filePath, maxSize, base64),
  /** 一次读取返回尺寸 + EXIF + 拍摄时间 */
  getMetadata: (filePath) => ipcRenderer.invoke('get-metadata', filePath),
  /** 批量计算感知哈希（主进程执行，返回与入参等长的数组） */
  getImageHashes: (filePaths) => ipcRenderer.invoke('get-image-hashes', filePaths),
  /** 批量获取文件 size/mtime/created；失败路径显式返回 failedPaths */
  statFiles: (filePaths) => ipcRenderer.invoke('stat-files', filePaths),
  /**
   * 批量检查路径是否存在（不递归），返回「原路径 → 是否存在」。
   * 启动时用于标注「不可用来源」（目录被挪走 / 卷未挂载）。
   * 这是**探测**，不产生授权 —— 授权只由用户显式选择写入白名单。
   */
  checkPaths: (paths) => ipcRenderer.invoke('check-paths', paths),
  /**
   * 登记「拖放进窗口」的路径为本次会话可访问。
   * 拖放不经过系统对话框，是除对话框之外的另一个用户主动选择入口。
   */
  authorizePaths: (paths) => ipcRenderer.invoke('authorize-paths', paths),

  // 目录监听：感知当前目录的外部增删，主进程聚合后回推事件
  /** 监听目录（递归）；切换目录时主进程自动替换旧 watcher */
  watchDirectory: (dirPath) => ipcRenderer.invoke('watch-directory', dirPath),
  /** 停止监听并清空聚合状态 */
  unwatchDirectory: () => ipcRenderer.invoke('unwatch-directory'),

  // 用户配置（收藏 / 标签 / 拍摄时间修正 / 智能相簿）
  /** 读取用户配置 */
  loadConfig: () => ipcRenderer.invoke('load-config'),
  /** 合并写入配置片段 */
  saveConfig: (patch) => ipcRenderer.invoke('save-config', patch),
  /** 读取 AI 分析结果缓存（单独文件，便于限量与清理） */
  loadAiCache: () => ipcRenderer.invoke('load-ai-cache'),
  /** 整体写入 AI 分析结果缓存（由渲染进程维护条数上限） */
  saveAiCache: (entries) => ipcRenderer.invoke('save-ai-cache', entries),
  /** dHash 跨会话索引（fileId → 16 位十六进制哈希）；可再生缓存，读不到就当空表 */
  loadHashIndex: () => ipcRenderer.invoke('load-hash-index'),
  /** 整体替换索引；主进程会丢弃 `path:` 开头的键与非法哈希，并按条数上限裁剪 */
  saveHashIndex: (entries) => ipcRenderer.invoke('save-hash-index', entries),
  /** 取走「存储损坏并已备份」的通知（取走即清空）；启动加载完配置后调用一次 */
  storageNotices: () => ipcRenderer.invoke('storage-notices'),
  /** 取走「上次运行崩溃」的通知（取走即清空）；启动时调用一次 */
  crashNotices: () => ipcRenderer.invoke('crash-notices'),
  /** 打开崩溃日志（路径由主进程决定，渲染层不传路径） */
  openCrashLog: () => ipcRenderer.invoke('open-crash-log'),
  /** 数据健康检查：配置备份、orphans、来源、缩略图缓存、存储分布、崩溃与迁移记录 */
  getDataHealth: () => ipcRenderer.invoke('get-data-health'),
  /** 清理缩略图缓存；用户取消时 data 为 null。缩略图可再生，不影响照片与标注 */
  clearThumbCache: (mode) => ipcRenderer.invoke('clear-thumb-cache', mode),
  /** 清空 AI 分析缓存（描述与标签）；用户取消时 data 为 null */
  clearAiCache: () => ipcRenderer.invoke('clear-ai-cache'),
  /** 清理 Chromium 运行缓存（网页 / 脚本缓存）；用户取消时 data 为 null */
  clearRuntimeCache: () => ipcRenderer.invoke('clear-runtime-cache'),
  /** 本地性能汇总：主进程内存中的阶段耗时分位数 / 命中计数 / 读写字节 / 事件循环延迟；只读、不含路径与照片内容 */
  getPerfSnapshot: () => ipcRenderer.invoke('perf-snapshot'),
  /** 上报长任务平台反馈（Dock 进度条 / 窗口不在前台时的完成本地通知）；只接收任务名、0–1 进度与摘要，不接收路径 */
  reportActivity: (activity) => ipcRenderer.invoke('activity-report', activity),
  /**
   * 同步菜单上下文：渲染层只报告「是否有选中 / 是否有照片」。
   * 「能否撤销 / 撤销什么」由主进程从操作日志推导，避免两份状态漂移。
   */
  updateMenuState: (state) => ipcRenderer.invoke('update-menu-state', state),
  /** 批量计算内容指纹（标注资产的跨重启身份）；未授权路径不出现在结果里 */
  computeFileIds: (paths) => ipcRenderer.invoke('compute-file-ids', paths),
  /**
   * 导入准备：一次读盘同时得到内容指纹与元数据（尺寸 / EXIF / 拍摄时间）。
   * 未授权路径不出现在结果里；`metadataComplete` 为 true 表示元数据已补齐，渲染层无需再逐张索取。
   */
  prepareIngest: (paths) => ipcRenderer.invoke('prepare-ingest', paths),
  /**
   * 只查感知哈希缓存，不解码。命中返回 64 bit 十六进制，未命中返回 null。
   * 用于重复检测在渲染层解码前预检，未授权 / 视频同样返回 null。
   */
  lookupImageHashes: (paths) => ipcRenderer.invoke('lookup-image-hashes', paths),
  /**
   * 批量全文 sha256（path → 哈希）。
   * 用于删除「完全重复」前的逐字节确认：内容指纹只覆盖头尾各 64KB。
   * 未授权 / 读不到的路径不出现在结果里，调用方必须按「未通过校验」处理。
   */
  verifyFileContent: (paths) => ipcRenderer.invoke('verify-file-content', paths),
  /** 配置导出（不含 AI 密钥）；用户取消时 data 为 null */
  exportConfig: () => ipcRenderer.invoke('export-config'),
  /** 配置导入；用户取消时 data 为 null */
  importConfig: () => ipcRenderer.invoke('import-config'),
  /** 路径重连候选：来源可用性与待归位记录数 */
  getRelinkCandidates: () => ipcRenderer.invoke('get-relink-candidates'),
  /** 把旧根目录下的记录重连到新根目录 */
  relinkSource: (oldRoot, newRoot) => ipcRenderer.invoke('relink-source', oldRoot, newRoot),
  /** 操作日志分页查询 */
  getOperationLog: (query) => ipcRenderer.invoke('get-operation-log', query),
  /** 撤销单条操作（按操作日志 id）；回报类型与前后路径，供界面把列表同步回磁盘状态 */
  undoOperation: (id) => ipcRenderer.invoke('undo-operation', id),
  /**
   * 撤销一批重命名：按 batchId 找到这次批量的全部 rename 记录并**逆序**改回。
   * 逐条返回结果 —— 部分失败时 restored / failed 同时非空，界面必须如实说明。
   */
  undoRenameBatch: (batchId) => ipcRenderer.invoke('undo-rename-batch', batchId),
  /**
   * 撤销一批移动：按 batchId 找到这次移动的全部记录并**逆序**移回。
   * 绝不覆盖原位置已有同名文件，原文件夹已不存在时明确失败。
   */
  undoMoveBatch: (batchId) => ipcRenderer.invoke('undo-move-batch', batchId),
  /** 按原目录增量备份 */
  startBackup: (targetDir) => ipcRenderer.invoke('start-backup', targetDir),
  /** 取消进行中的备份 */
  cancelBackup: () => ipcRenderer.invoke('cancel-backup'),
  /** 配置备份列表（按时间倒序，最多保留 5 份） */
  listConfigBackups: () => ipcRenderer.invoke('config-backup-list'),
  /** 手动打一份配置快照 */
  createConfigBackup: () => ipcRenderer.invoke('config-backup-create'),
  /**
   * 恢复前预览：把某份快照与当前配置做规模对比（收藏 / 标签 / 相簿 / 来源等）。
   * 只读，不写盘；标识无效或快照损坏时返回失败。
   */
  previewConfigBackup: (id) => ipcRenderer.invoke('config-backup-preview', id),
  /**
   * 用某一备份覆盖当前配置；恢复前会自动再备份当前状态。用户取消时 data 为 null。
   * 只接受主进程列出来的备份标识，不接受渲染层拼的路径。
   */
  restoreConfigBackup: (id) => ipcRenderer.invoke('config-backup-restore', id),
  /** 导出脱敏诊断包；不含照片与密钥。用户取消时 data 为 null */
  exportDiagnostics: () => ipcRenderer.invoke('export-diagnostics'),
  /** 生成可复制的 issue 草稿（Markdown）：环境 + 健康摘要 + 下一步建议，不含照片路径与密钥 */
  diagnosticsIssueDraft: () => ipcRenderer.invoke('diagnostics-issue-draft'),

  // AI 图片分析：主进程代理兼容 OpenAI 协议的接口，密钥不出主进程
  /** 单张图片分析 */
  analyzeImage: (payload) => ipcRenderer.invoke('ai-analyze', payload),
  /** 读取当前生效的 AI 配置；密钥只回 hasApiKey + 尾号掩码，不回明文 */
  getAiConfig: () => ipcRenderer.invoke('ai-config-get'),
  /** 保存 AI 配置；apiKey 空串表示清除该覆盖项，不传该字段表示保持现有值 */
  setAiConfig: (patch) => ipcRenderer.invoke('ai-config-set', patch),
  /** 用草稿值测试连接（未保存也能先验证密钥 / 地址 / 模型） */
  testAiConfig: (draft) => ipcRenderer.invoke('ai-config-test', draft),

  // 更新检查（GitHub Releases）：检查与下载都由主进程执行，渲染层不直连
  /** 检查 GitHub Releases 是否有新版本 */
  updateCheck: () => ipcRenderer.invoke('update-check'),
  /** 当前版本 + 上次检查结果 + 下载状态（面板重开时恢复） */
  updateStatus: () => ipcRenderer.invoke('update-status'),
  /** 一键更新：下载到应用内部缓存、校验 SHA256 后自动替换并重启；进度通过 onUpdateDownloadProgress 推送 */
  updateDownload: () => ipcRenderer.invoke('update-download'),
  /** 取消下载中的更新包（下载阶段可取消，开始安装后不可取消） */
  updateCancelDownload: () => ipcRenderer.invoke('update-cancel-download'),
  /** 用系统浏览器打开发布页（仅允许 GitHub 域名） */
  updateOpenRelease: () => ipcRenderer.invoke('update-open-release'),

  // 本地人物识别：模型首次使用时由主进程下载，推理与聚类全程在本机完成
  /** 人物识别：模型 / 扫描 / 索引状态（首次进入人物页时调用） */
  getFaceStatus: () => ipcRenderer.invoke('face-status'),
  /** 下载人脸模型（约 15MB，仅用户显式触发时联网）；进度走 onFaceModelProgress */
  downloadFaceModel: () => ipcRenderer.invoke('face-model-download'),
  /** 取消模型下载 */
  cancelFaceModelDownload: () => ipcRenderer.invoke('face-model-cancel'),
  /** 开始扫描；photos 必须来自当前图库（path + fileId），force 时忽略已扫描记录 */
  startFaceScan: (photos, options) => ipcRenderer.invoke('face-scan-start', { photos, ...(options || {}) }),
  /** 取消进行中的人物扫描 */
  cancelFaceScan: () => ipcRenderer.invoke('face-scan-cancel'),
  /** 列出人物 */
  listFacePeople: () => ipcRenderer.invoke('face-people-list'),
  /** 某个人物下的照片引用 */
  getFacePersonPhotos: (personId) => ipcRenderer.invoke('face-person-photos', personId),
  /** 给人物改名 */
  renameFacePerson: (personId, name) => ipcRenderer.invoke('face-person-rename', { personId, name }),
  /** 把若干人物合并进目标人物（记录合并来源，可再用 splitFacePerson 拆回） */
  mergeFacePeople: (targetId, sourceIds) => ipcRenderer.invoke('face-person-merge', { targetId, sourceIds }),
  /** 把合并后的人物拆回合并前的各位人物；只改人物归属，不动照片 */
  splitFacePerson: (personId) => ipcRenderer.invoke('face-person-split', { personId }),
  /** 照片级纠正：targetId 为 null 表示从该人物移除，否则移动到目标人物 */
  reassignFacePhotos: (payload) => ipcRenderer.invoke('face-person-reassign', payload),
  /** 相似人物建议：按人物质心余弦相似度列出可能同一人的组合 */
  findSimilarFacePeople: () => ipcRenderer.invoke('face-people-similar'),
  /** 清空人脸索引与封面（不删原图） */
  clearFaceIndex: () => ipcRenderer.invoke('face-index-clear'),

  // 本地工具（不经过 IPC）
  /** 从拖放的 File 对象解析真实磁盘路径 */
  getFilePath: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      // 拿不到路径（非 Electron 的 File 对象等）时返回空串，
      // 由调用方走「无磁盘路径」的降级分支，不在这里抛错打断拖放
      return '';
    }
  },

  // 事件订阅（主进程 → 渲染层）：均返回取消订阅函数
  /** 系统外观偏好变化；返回取消订阅函数 */
  onAppearanceChanged: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('appearance-changed', listener);
    return () => ipcRenderer.removeListener('appearance-changed', listener);
  },
  /** 外部变动事件（已按扩展名过滤 + 防抖聚合）；返回取消订阅函数 */
  onDirectoryChanged: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('directory-changed', listener);
    return () => ipcRenderer.removeListener('directory-changed', listener);
  },
  /** watcher 异常（目录被外部删除 / 卷被卸载）；返回取消订阅函数 */
  onDirectoryWatchError: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('directory-watch-error', listener);
    return () => ipcRenderer.removeListener('directory-watch-error', listener);
  },
  /** 菜单「数据与备份…」；返回取消订阅函数 */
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
  /** 备份进度广播；返回取消订阅函数 */
  onBackupProgress: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('backup-progress', listener);
    return () => ipcRenderer.removeListener('backup-progress', listener);
  },
  /** 应用菜单「设置…」（⌘,）：payload 决定落在哪一页签；返回取消订阅函数 */
  onOpenSettings: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('open-settings', listener);
    return () => ipcRenderer.removeListener('open-settings', listener);
  },
  /**
   * 视图类菜单命令（显示侧栏 / 详情面板 / 网格大小 / 快捷键总览）。
   * 它们都只改渲染层状态，因此共用一条事件，不各开一条通道。
   */
  onMenuCommand: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('menu-command', listener);
    return () => ipcRenderer.removeListener('menu-command', listener);
  },
  /** 应用菜单「AI 分析设置…」；返回取消订阅函数 */
  onOpenAiSettings: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('ai-open-settings', listener);
    return () => ipcRenderer.removeListener('ai-open-settings', listener);
  },
  /** 应用菜单「检查更新…」；返回取消订阅函数 */
  onOpenUpdatePanel: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('update-open-panel', listener);
    return () => ipcRenderer.removeListener('update-open-panel', listener);
  },
  /** 更新包下载进度；返回取消订阅函数 */
  onUpdateDownloadProgress: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('update-download-progress', listener);
    return () => ipcRenderer.removeListener('update-download-progress', listener);
  },
  /** 模型下载进度；返回取消订阅函数 */
  onFaceModelProgress: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('face-model-progress', listener);
    return () => ipcRenderer.removeListener('face-model-progress', listener);
  },
  /** 模型下载失败；返回取消订阅函数 */
  onFaceModelError: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('face-model-error', listener);
    return () => ipcRenderer.removeListener('face-model-error', listener);
  },
  /** 扫描进度；返回取消订阅函数 */
  onFaceScanProgress: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('face-scan-progress', listener);
    return () => ipcRenderer.removeListener('face-scan-progress', listener);
  },
  /** 扫描完成；返回取消订阅函数 */
  onFaceScanDone: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('face-scan-done', listener);
    return () => ipcRenderer.removeListener('face-scan-done', listener);
  },
  /** 扫描失败；返回取消订阅函数 */
  onFaceScanError: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('face-scan-error', listener);
    return () => ipcRenderer.removeListener('face-scan-error', listener);
  },
  /** 人物状态变化；返回取消订阅函数 */
  onFaceStatusChanged: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('face-status-changed', listener);
    return () => ipcRenderer.removeListener('face-status-changed', listener);
  },
  /** ⌘O 应用菜单「导入」：主进程完成选择后回传分类好的路径 */
  onImportPaths: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('import-paths', listener);
    return () => ipcRenderer.removeListener('import-paths', listener);
  },
  /** 主进程内存吃紧时广播：soft = 常规回收，hard = 清空易失缓存；返回取消订阅 */
  onMemoryPressure: (callback) => {
    const listener = (event, level) => callback(level === 'hard' ? 'hard' : 'soft');
    ipcRenderer.on('memory-pressure', listener);
    return () => ipcRenderer.removeListener('memory-pressure', listener);
  },
});
