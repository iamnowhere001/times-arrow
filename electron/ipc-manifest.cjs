/**
 * IPC 契约清单 —— 唯一源。
 *
 * ## 为什么要有这份清单
 *
 * 新增一个通道过去要手改五处：preload 暴露面、`src/types/global.d.ts` 类型、
 * `handle()` 注册、`ipc-contract` 的冻结清单、调用点。前两处 + 冻结清单是**同一份
 * 契约的三种写法**，靠人肉同步，历史上 `moveFiles` 的 `priorTargets` 就在 preload
 * 漏传过 —— 后果不是报错，而是跨卷重试时静默多出一份副本。
 *
 * 现在收敛为：这里写一次，`npm run ipc:gen` 生成
 *
 *   - `electron/preload.cjs`（暴露面）
 *   - `src/types/ipc-api.generated.d.ts`（类型面）
 *
 * 冻结清单由 `tests/main-process/ipc-contract.test.cjs` 直接 require 本文件得到，
 * 不再单独维护。**注册仍然手写**：handler 里要不要 `isPathAuthorized()` 是人要
 * 看一眼的判断，生成不了。
 *
 * ## 字段
 *
 * - `method`   暴露给渲染层的名字（`window.electronAPI.<method>`）
 * - `channel`  invoke 通道名（与主进程 `handle()` 的字符串必须一致，由测试比对）
 * - `params`   `{ name, type, optional }[]`，同时用于生成 preload 形参与 d.ts 类型
 * - `ret`      返回值类型文本（会被包成 `Promise<IpcResult<…>>`）
 * - `doc`      注释，生成时原样落在两个产物里
 * - `preloadArgs`  需要重新组装参数时覆盖 invoke 的实参（如把两个参数并成一个对象）
 * - `preloadBody`  完全手写的暴露体（数组形式，每项一行），用于本地工具函数
 * - 事件条目用 `payload` / `payloadName` / `payloadOptional`，生成 `onXxx` 订阅函数
 */

/** invoke 类通道（渲染 → 主，请求 / 响应） */
const INVOKE = [
  {
    group: '统一导入',
    method: 'selectPaths',
    channel: 'select-paths',
    params: [],
    ret: 'PickedPaths | null',
    doc: '打开统一导入对话框（可多选图片 / 视频文件与文件夹）；用户取消时 data 为 null',
  },
  {
    method: 'chooseDirectory',
    channel: 'choose-directory',
    params: [{ name: 'options', type: '{ allowCreate?: boolean }', optional: true }],
    ret: 'string | null',
    doc: '选择单个目标目录；allowCreate 时面板内可直接新建文件夹；取消时 data 为 null',
  },

  {
    group: '系统外观',
    method: 'getAppearance',
    channel: 'appearance-get',
    params: [],
    ret: 'AppearanceSnapshot',
    doc: [
      '系统外观事实。目前只有「系统是否要求降低透明度」：',
      '`prefers-reduced-transparency` 在 Chromium 里没有实现，只能由主进程转述。',
      '深浅色不走这里 —— prefers-color-scheme 已经够了，多一条通道只会多一份真相。',
    ].join('\n'),
  },

  {
    group: '文件系统操作',
    method: 'renameFile',
    channel: 'rename-file',
    params: [
      { name: 'oldPath', type: 'string' },
      { name: 'newPath', type: 'string' },
      { name: 'batchId', type: 'string', optional: true },
    ],
    ret: '{ path: string; conflicted: boolean }',
    doc: [
      '重命名文件；目标已存在时自动追加序号（conflicted=true），data.path 是最终路径。',
      'batchId 让同一次批量重命名的多条记录聚成一组，供整批撤销使用（单张可省略）。',
    ].join('\n'),
  },
  {
    method: 'probeRenameTargets',
    channel: 'probe-rename-targets',
    params: [{ name: 'entries', type: '{ oldPath: string; desiredPath: string }[]' }],
    ret: '{ finalName: string; conflicted: boolean }[]',
    doc: [
      '只读预演重命名结果，按主进程 reserveUniquePath 的同一套规则算出最终文件名。',
      '不写盘、不返回目录内容；结果条数与入参一一对应。路径未授权时整体失败。',
    ].join('\n'),
  },
  {
    method: 'deleteFile',
    channel: 'delete-file',
    params: [{ name: 'path', type: 'string' }],
    ret: 'boolean',
    doc: '删除到废纸篓（可撤销）',
  },
  {
    method: 'moveFiles',
    channel: 'move-files',
    params: [
      { name: 'filePaths', type: 'string[]' },
      { name: 'targetDir', type: 'string' },
      { name: 'priorTargets', type: 'Record<string, string>', optional: true },
    ],
    ret: 'MoveFilesPayload',
    doc: [
      '批量移动文件到目标文件夹；逐项返回成功 / 跳过 / 失败结果。',
      'priorTargets（源路径 → 上次跨卷移动已落盘的副本路径）用于幂等重试补删源，',
      '必须透传：漏传会让「复制成功但删源失败」的重试再复制一份。',
    ].join('\n'),
  },
  {
    method: 'readFile',
    channel: 'read-file',
    params: [{ name: 'path', type: 'string' }],
    ret: 'string',
    doc: '读取文件为 base64（HEIC 自动转为 JPEG）；data 即 base64 字符串',
  },
  {
    method: 'showInFolder',
    channel: 'show-in-folder',
    params: [{ name: 'filePath', type: 'string' }],
    ret: 'boolean',
    doc: '在访达中定位文件',
  },
  {
    method: 'startDrag',
    channel: 'start-drag',
    params: [{ name: 'paths', type: 'string[]' }],
    ret: 'boolean',
    doc: '交给系统拖放会话：拖到访达、邮件或任何接受文件的 App',
  },
  {
    method: 'copyImage',
    channel: 'copy-image',
    params: [{ name: 'filePath', type: 'string' }],
    ret: 'boolean',
    doc: '复制图片到系统剪贴板',
  },
  {
    method: 'copyText',
    channel: 'copy-text',
    params: [{ name: 'text', type: 'string' }],
    ret: 'boolean',
    doc: '复制纯文本（如文件路径）到系统剪贴板',
  },
  {
    method: 'openPath',
    channel: 'open-path',
    params: [{ name: 'filePath', type: 'string' }],
    ret: 'boolean',
    doc: '用系统默认应用 / 外部编辑器打开文件',
  },
  {
    method: 'writeFileUnique',
    channel: 'write-file-unique',
    params: [
      { name: 'targetDir', type: 'string' },
      { name: 'fileName', type: 'string' },
      { name: 'base64', type: 'string' },
      { name: 'subDir', type: 'string', optional: true },
    ],
    ret: '{ path: string }',
    doc: '写入 base64 二进制文件，同名冲突自动追加序号；subDir 为目标目录下的相对子目录（保留目录结构），data.path 是最终写入路径',
  },
  {
    method: 'copyFileUnique',
    channel: 'copy-file-unique',
    params: [
      { name: 'sourcePath', type: 'string' },
      { name: 'targetDir', type: 'string' },
      { name: 'fileName', type: 'string' },
      { name: 'subDir', type: 'string', optional: true },
    ],
    ret: '{ path: string }',
    doc: '按字节复制文件（原格式导出），同名冲突自动追加序号；subDir 为相对子目录，data.path 是最终写入路径',
  },

  {
    group: '媒体管线：缩略图走磁盘缓存 + pm:// 协议，元数据一次读取',
    method: 'scanDirectory',
    channel: 'scan-directory',
    params: [
      { name: 'dirPath', type: 'string' },
      { name: 'scanId', type: 'string', optional: true },
    ],
    ret: 'ScanDirectoryResult',
    doc: '递归扫描目录；scanId 用于取消',
  },
  {
    method: 'cancelScan',
    channel: 'cancel-scan',
    params: [{ name: 'scanId', type: 'string' }],
    ret: 'boolean',
    doc: '取消进行中的目录扫描',
  },
  {
    method: 'getThumbnail',
    channel: 'get-thumbnail',
    params: [
      { name: 'filePath', type: 'string' },
      { name: 'maxSize', type: 'number', optional: true },
    ],
    ret: '{ url: string | null; pending?: boolean }',
    doc: [
      '生成或命中磁盘缩略图，返回 pm:// 地址。',
      '视频无法在主进程解码：`pending: true` 表示需要渲染进程抓取首帧后回写。',
    ].join('\n'),
  },
  {
    method: 'peekThumbnail',
    channel: 'peek-thumbnail',
    params: [
      { name: 'filePath', type: 'string' },
      { name: 'maxSize', type: 'number', optional: true },
    ],
    ret: '{ url: string | null }',
    doc: '只查磁盘缩略图缓存，**不生成**：未命中返回 url: null（HEIC 用它在命中缓存与需要渲染层硬解之间做区分）',
  },
  {
    method: 'peekThumbnails',
    channel: 'peek-thumbnails',
    params: [{ name: 'filePaths', type: 'string[]' }],
    ret: 'Array<string | null>',
    doc: '批量只查磁盘缩略图缓存：返回与入参等长的 pm:// 地址或 null（去重页用它判断能否用缩略图代原图算哈希）',
  },
  {
    method: 'audioTags',
    channel: 'audio-tags',
    params: [{ name: 'filePath', type: 'string' }],
    ret: '{ duration: number | null; title: string | null; artist: string | null; album: string | null }',
    doc: '读取音频标签：时长 / 曲名 / 艺术家 / 专辑；封面走 get-thumbnail，不在 IPC 里回传 base64',
  },
  {
    method: 'cacheThumbnail',
    channel: 'cache-thumbnail',
    params: [
      { name: 'filePath', type: 'string' },
      { name: 'maxSize', type: 'number' },
      { name: 'base64', type: 'string' },
    ],
    ret: '{ url: string }',
    doc: '回写渲染进程抓取的视频首帧，返回 pm:// 地址',
  },
  {
    method: 'getMetadata',
    channel: 'get-metadata',
    params: [{ name: 'filePath', type: 'string' }],
    ret: [
      '{',
      '  dimensions?: { width: number; height: number };',
      '  dateTaken?: number;',
      "  exif?: import('@/types').ExifData;",
      '}',
    ].join('\n'),
    doc: '一次读取返回尺寸 + EXIF + 拍摄时间',
  },
  {
    method: 'getImageHashes',
    channel: 'get-image-hashes',
    params: [{ name: 'filePaths', type: 'string[]' }],
    ret: 'Array<string | null>',
    doc: '批量计算感知哈希（主进程执行，返回与入参等长的数组）',
  },
  {
    method: 'statFiles',
    channel: 'stat-files',
    params: [{ name: 'filePaths', type: 'string[]' }],
    ret: 'StatFilesResult',
    doc: '批量获取文件 size/mtime/created；失败路径显式返回 failedPaths',
  },
  {
    method: 'checkPaths',
    channel: 'check-paths',
    params: [{ name: 'paths', type: 'string[]' }],
    ret: 'Record<string, boolean>',
    doc: [
      '批量检查路径是否存在（不递归），返回「原路径 → 是否存在」。',
      '启动时用于标注「不可用来源」（目录被挪走 / 卷未挂载）。',
      '这是**探测**，不产生授权 —— 授权只由用户显式选择写入白名单。',
    ].join('\n'),
  },
  {
    method: 'authorizePaths',
    channel: 'authorize-paths',
    params: [{ name: 'paths', type: 'string[]' }],
    ret: '{ count: number }',
    doc: [
      '登记「拖放进窗口」的路径为本次会话可访问。',
      '拖放不经过系统对话框，是除对话框之外的另一个用户主动选择入口。',
    ].join('\n'),
  },

  {
    group: '目录监听：感知当前目录的外部增删，主进程聚合后回推事件',
    method: 'watchDirectory',
    channel: 'watch-directory',
    params: [{ name: 'dirPath', type: 'string' }],
    ret: '{ already: boolean }',
    doc: '监听目录（递归）；切换目录时主进程自动替换旧 watcher',
  },
  {
    method: 'unwatchDirectory',
    channel: 'unwatch-directory',
    params: [],
    ret: 'boolean',
    doc: '停止监听并清空聚合状态',
  },

  {
    group: '用户配置（收藏 / 标签 / 拍摄时间修正 / 智能相簿）',
    method: 'loadConfig',
    channel: 'load-config',
    params: [],
    ret: "import('@/types').PersistedConfig",
    doc: '读取用户配置',
  },
  {
    method: 'saveConfig',
    channel: 'save-config',
    params: [{ name: 'patch', type: "Partial<import('@/types').PersistedConfig>" }],
    ret: 'boolean',
    doc: '合并写入配置片段',
  },
  {
    method: 'loadAiCache',
    channel: 'load-ai-cache',
    params: [],
    ret: "import('@/types').PersistedAiCache",
    doc: '读取 AI 分析结果缓存（单独文件，便于限量与清理）',
  },
  {
    method: 'saveAiCache',
    channel: 'save-ai-cache',
    params: [{ name: 'entries', type: "Record<string, import('@/types').AiCacheEntry>" }],
    ret: 'boolean',
    doc: '整体写入 AI 分析结果缓存（由渲染进程维护条数上限）',
  },
  {
    method: 'loadHashIndex',
    channel: 'load-hash-index',
    params: [],
    ret: 'Record<string, string>',
    doc: 'dHash 跨会话索引（fileId → 16 位十六进制哈希）；可再生缓存，读不到就当空表',
  },
  {
    method: 'saveHashIndex',
    channel: 'save-hash-index',
    params: [{ name: 'entries', type: 'Record<string, string>' }],
    ret: 'boolean',
    doc: '整体替换索引；主进程会丢弃 `path:` 开头的键与非法哈希，并按条数上限裁剪',
  },
  {
    method: 'storageNotices',
    channel: 'storage-notices',
    params: [],
    ret: 'StorageRecoveryNotice[]',
    doc: '取走「存储损坏并已备份」的通知（取走即清空）；启动加载完配置后调用一次',
  },
  {
    method: 'crashNotices',
    channel: 'crash-notices',
    params: [],
    ret: 'CrashNotice[]',
    doc: '取走「上次运行崩溃」的通知（取走即清空）；启动时调用一次',
  },
  {
    method: 'openCrashLog',
    channel: 'open-crash-log',
    params: [],
    ret: 'boolean',
    doc: '打开崩溃日志（路径由主进程决定，渲染层不传路径）',
  },
  {
    method: 'getDataHealth',
    channel: 'get-data-health',
    params: [],
    ret: 'DataHealthReport',
    doc: '数据健康检查：配置备份、orphans、来源、缩略图缓存、存储分布、崩溃与迁移记录',
  },
  {
    method: 'clearThumbCache',
    channel: 'clear-thumb-cache',
    params: [{ name: 'mode', type: "'all' | 'corrupt'" }],
    ret: '{ removed: number; freedBytes: number } | null',
    doc: '清理缩略图缓存；用户取消时 data 为 null。缩略图可再生，不影响照片与标注',
  },
  {
    method: 'clearAiCache',
    channel: 'clear-ai-cache',
    params: [],
    ret: '{ removed: number; freedBytes: number } | null',
    doc: '清空 AI 分析缓存（描述与标签）；用户取消时 data 为 null',
  },
  {
    method: 'clearRuntimeCache',
    channel: 'clear-runtime-cache',
    params: [],
    ret: '{ cleared: boolean } | null',
    doc: '清理 Chromium 运行缓存（网页 / 脚本缓存）；用户取消时 data 为 null',
  },
  {
    method: 'getPerfSnapshot',
    channel: 'perf-snapshot',
    params: [],
    ret: 'PerfMetricsPayload',
    doc: '本地性能汇总：主进程内存中的阶段耗时分位数 / 命中计数 / 读写字节 / 事件循环延迟；只读、不含路径与照片内容',
  },
  {
    method: 'reportActivity',
    channel: 'activity-report',
    params: [{ name: 'activity', type: 'ActivityReportPayload' }],
    ret: 'boolean',
    doc: '上报长任务平台反馈（Dock 进度条 / 窗口不在前台时的完成本地通知）；只接收任务名、0–1 进度与摘要，不接收路径',
  },
  {
    method: 'updateMenuState',
    channel: 'update-menu-state',
    params: [{ name: 'state', type: '{ hasSelection: boolean; hasPhotos: boolean }' }],
    ret: 'boolean',
    doc: [
      '同步菜单上下文：渲染层只报告「是否有选中 / 是否有照片」。',
      '「能否撤销 / 撤销什么」由主进程从操作日志推导，避免两份状态漂移。',
    ].join('\n'),
  },
  {
    method: 'computeFileIds',
    channel: 'compute-file-ids',
    params: [{ name: 'paths', type: 'string[]' }],
    ret: 'Record<string, string>',
    doc: '批量计算内容指纹（标注资产的跨重启身份）；未授权路径不出现在结果里',
  },
  {
    method: 'prepareIngest',
    channel: 'prepare-ingest',
    params: [{ name: 'paths', type: 'string[]' }],
    ret: 'Record<string, IngestPrepEntry>',
    doc: [
      '导入准备：一次读盘同时得到内容指纹与元数据（尺寸 / EXIF / 拍摄时间）。',
      '未授权路径不出现在结果里；`metadataComplete` 为 true 表示元数据已补齐，渲染层无需再逐张索取。',
    ].join('\n'),
  },
  {
    method: 'lookupImageHashes',
    channel: 'lookup-image-hashes',
    params: [{ name: 'paths', type: 'string[]' }],
    ret: 'Array<string | null>',
    doc: [
      '只查感知哈希缓存，不解码。命中返回 64 bit 十六进制，未命中返回 null。',
      '用于重复检测在渲染层解码前预检，未授权 / 视频同样返回 null。',
    ].join('\n'),
  },
  {
    method: 'verifyFileContent',
    channel: 'verify-file-content',
    params: [{ name: 'paths', type: 'string[]' }],
    ret: 'Record<string, string>',
    doc: [
      '批量全文 sha256（path → 哈希）。',
      '用于删除「完全重复」前的逐字节确认：内容指纹只覆盖头尾各 64KB。',
      '未授权 / 读不到的路径不出现在结果里，调用方必须按「未通过校验」处理。',
    ].join('\n'),
  },
  {
    method: 'exportConfig',
    channel: 'export-config',
    params: [],
    ret: '{ path: string } | null',
    doc: '配置导出（不含 AI 密钥）；用户取消时 data 为 null',
  },
  {
    method: 'importConfig',
    channel: 'import-config',
    params: [],
    ret: '{ path: string; needReload: boolean } | null',
    doc: '配置导入；用户取消时 data 为 null',
  },
  {
    method: 'getRelinkCandidates',
    channel: 'get-relink-candidates',
    params: [],
    ret: [
      '{',
      "  sources: { path: string; kind: 'directory' | 'file'; available: boolean }[];",
      '  orphanCount: number;',
      '}',
    ].join('\n'),
    doc: '路径重连候选：来源可用性与待归位记录数',
  },
  {
    method: 'relinkSource',
    channel: 'relink-source',
    params: [
      { name: 'oldRoot', type: 'string' },
      { name: 'newRoot', type: 'string' },
    ],
    ret: '{ count: number; conflicts: number; unresolved: number }',
    doc: '把旧根目录下的记录重连到新根目录',
  },
  {
    method: 'getOperationLog',
    channel: 'get-operation-log',
    params: [
      {
        name: 'query',
        type: '{ offset?: number; limit?: number; type?: string }',
        optional: true,
      },
    ],
    ret: '{ entries: OperationEntry[]; total: number }',
    doc: '操作日志分页查询',
  },
  {
    method: 'undoOperation',
    channel: 'undo-operation',
    params: [{ name: 'id', type: 'string' }],
    ret: '{ path: string; type: "rename" | "delete" | "move"; from: string; to?: string }',
    doc: '撤销单条操作（按操作日志 id）；回报类型与前后路径，供界面把列表同步回磁盘状态',
  },
  {
    method: 'undoRenameBatch',
    channel: 'undo-rename-batch',
    params: [{ name: 'batchId', type: 'string' }],
    ret: [
      '{',
      '  restored: Array<{ from: string; to: string }>;',
      '  failed: Array<{ from?: string; to?: string; reason: string }>;',
      '}',
    ].join('\n'),
    doc: [
      '撤销一批重命名：按 batchId 找到这次批量的全部 rename 记录并**逆序**改回。',
      '逐条返回结果 —— 部分失败时 restored / failed 同时非空，界面必须如实说明。',
    ].join('\n'),
  },
  {
    method: 'undoMoveBatch',
    channel: 'undo-move-batch',
    params: [{ name: 'batchId', type: 'string' }],
    ret: [
      '{',
      '  restored: Array<{ from: string; to: string }>;',
      '  failed: Array<{ from?: string; to?: string; reason: string }>;',
      '}',
    ].join('\n'),
    doc: [
      '撤销一批移动：按 batchId 找到这次移动的全部记录并**逆序**移回。',
      '绝不覆盖原位置已有同名文件，原文件夹已不存在时明确失败。',
    ].join('\n'),
  },
  {
    method: 'startBackup',
    channel: 'start-backup',
    params: [{ name: 'targetDir', type: 'string' }],
    ret: 'BackupSummary',
    doc: '按原目录增量备份',
  },
  {
    method: 'cancelBackup',
    channel: 'cancel-backup',
    params: [],
    ret: 'boolean',
    doc: '取消进行中的备份',
  },
  {
    method: 'listConfigBackups',
    channel: 'config-backup-list',
    params: [],
    ret: 'ConfigBackupItem[]',
    doc: '配置备份列表（按时间倒序，最多保留 5 份）',
  },
  {
    method: 'createConfigBackup',
    channel: 'config-backup-create',
    params: [],
    ret: 'ConfigBackupCreateResult',
    doc: '手动打一份配置快照',
  },
  {
    method: 'previewConfigBackup',
    channel: 'config-backup-preview',
    params: [{ name: 'id', type: 'string' }],
    ret: 'ConfigBackupPreview | null',
    doc: [
      '恢复前预览：把某份快照与当前配置做规模对比（收藏 / 标签 / 相簿 / 来源等）。',
      '只读，不写盘；标识无效或快照损坏时返回失败。',
    ].join('\n'),
  },
  {
    method: 'restoreConfigBackup',
    channel: 'config-backup-restore',
    params: [{ name: 'id', type: 'string' }],
    ret: 'ConfigBackupRestoreResult | null',
    doc: [
      '用某一备份覆盖当前配置；恢复前会自动再备份当前状态。用户取消时 data 为 null。',
      '只接受主进程列出来的备份标识，不接受渲染层拼的路径。',
    ].join('\n'),
  },
  {
    method: 'exportDiagnostics',
    channel: 'export-diagnostics',
    params: [],
    ret: 'DiagnosticExportResult | null',
    doc: '导出脱敏诊断包；不含照片与密钥。用户取消时 data 为 null',
  },
  {
    method: 'diagnosticsIssueDraft',
    channel: 'diagnostics-issue-draft',
    params: [],
    ret: 'string',
    doc: '生成可复制的 issue 草稿（Markdown）：环境 + 健康摘要 + 下一步建议，不含照片路径与密钥',
  },

  {
    group: 'AI 图片分析：主进程代理兼容 OpenAI 协议的接口，密钥不出主进程',
    method: 'analyzeImage',
    channel: 'ai-analyze',
    params: [{ name: 'payload', type: '{ base64: string; mimeType: string }' }],
    ret: '{ description?: string; tags?: string[] } | null',
    doc: '单张图片分析',
  },
  {
    method: 'getAiConfig',
    channel: 'ai-config-get',
    params: [],
    ret: "import('@/types').AiConfigSnapshot",
    doc: '读取当前生效的 AI 配置；密钥只回 hasApiKey + 尾号掩码，不回明文',
  },
  {
    method: 'setAiConfig',
    channel: 'ai-config-set',
    params: [{ name: 'patch', type: "import('@/types').AiConfigPatch" }],
    ret: "{ keySource: import('@/types').AiKeySource }",
    doc: '保存 AI 配置；apiKey 空串表示清除该覆盖项，不传该字段表示保持现有值',
  },
  {
    method: 'testAiConfig',
    channel: 'ai-config-test',
    params: [{ name: 'draft', type: "import('@/types').AiConfigPatch", optional: true }],
    ret: '{ model: string }',
    doc: '用草稿值测试连接（未保存也能先验证密钥 / 地址 / 模型）',
  },

  {
    group: '更新检查（GitHub Releases）：检查与下载都由主进程执行，渲染层不直连',
    method: 'updateCheck',
    channel: 'update-check',
    params: [],
    ret: "import('@/types').UpdateCheckResult",
    doc: '检查 GitHub Releases 是否有新版本',
  },
  {
    method: 'updateStatus',
    channel: 'update-status',
    params: [],
    ret: "import('@/types').UpdateStatus",
    doc: '当前版本 + 上次检查结果 + 下载状态（面板重开时恢复）',
  },
  {
    method: 'updateDownload',
    channel: 'update-download',
    params: [],
    ret: '{ started: boolean }',
    doc: '一键更新：下载到应用内部缓存、校验 SHA256 后自动替换并重启；进度通过 onUpdateDownloadProgress 推送',
  },
  {
    method: 'updateCancelDownload',
    channel: 'update-cancel-download',
    params: [],
    ret: '{ cancelled: boolean }',
    doc: '取消下载中的更新包（下载阶段可取消，开始安装后不可取消）',
  },
  {
    method: 'updateOpenRelease',
    channel: 'update-open-release',
    params: [],
    ret: 'boolean',
    doc: '用系统浏览器打开发布页（仅允许 GitHub 域名）',
  },

  {
    group: '本地人物识别：模型首次使用时由主进程下载，推理与聚类全程在本机完成',
    method: 'getFaceStatus',
    channel: 'face-status',
    params: [],
    ret: "import('@/types').FaceStatus",
    doc: '人物识别：模型 / 扫描 / 索引状态（首次进入人物页时调用）',
  },
  {
    method: 'downloadFaceModel',
    channel: 'face-model-download',
    params: [],
    ret: '{ started: boolean; reason?: string }',
    doc: '下载人脸模型（约 15MB，仅用户显式触发时联网）；进度走 onFaceModelProgress',
  },
  {
    method: 'cancelFaceModelDownload',
    channel: 'face-model-cancel',
    params: [],
    ret: '{ cancelled: boolean }',
    doc: '取消模型下载',
  },
  {
    method: 'startFaceScan',
    channel: 'face-scan-start',
    params: [
      { name: 'photos', type: '{ path: string; fileId: string }[]' },
      { name: 'options', type: '{ force?: boolean }', optional: true },
    ],
    ret: '{ started: boolean; total: number }',
    preloadArgs: '{ photos, ...(options || {}) }',
    doc: '开始扫描；photos 必须来自当前图库（path + fileId），force 时忽略已扫描记录',
  },
  {
    method: 'cancelFaceScan',
    channel: 'face-scan-cancel',
    params: [],
    ret: '{ cancelled: boolean }',
    doc: '取消进行中的人物扫描',
  },
  {
    method: 'listFacePeople',
    channel: 'face-people-list',
    params: [],
    ret: "import('@/types').FacePerson[]",
    doc: '列出人物',
  },
  {
    method: 'getFacePersonPhotos',
    channel: 'face-person-photos',
    params: [{ name: 'personId', type: 'string' }],
    ret: "import('@/types').FacePersonPhotoRef[]",
    doc: '某个人物下的照片引用',
  },
  {
    method: 'renameFacePerson',
    channel: 'face-person-rename',
    params: [
      { name: 'personId', type: 'string' },
      { name: 'name', type: 'string' },
    ],
    ret: '{ id: string; name: string }',
    preloadArgs: '{ personId, name }',
    doc: '给人物改名',
  },
  {
    method: 'mergeFacePeople',
    channel: 'face-person-merge',
    params: [
      { name: 'targetId', type: 'string' },
      { name: 'sourceIds', type: 'string[]' },
    ],
    ret: '{ moved: number; targetId: string }',
    preloadArgs: '{ targetId, sourceIds }',
    doc: '把若干人物合并进目标人物（记录合并来源，可再用 splitFacePerson 拆回）',
  },
  {
    method: 'splitFacePerson',
    channel: 'face-person-split',
    params: [{ name: 'personId', type: 'string' }],
    ret: '{ targetId: string; restored: number; moved: number; people: { id: string; name: string }[] }',
    preloadArgs: '{ personId }',
    doc: '把合并后的人物拆回合并前的各位人物；只改人物归属，不动照片',
  },
  {
    method: 'reassignFacePhotos',
    channel: 'face-person-reassign',
    params: [
      {
        name: 'payload',
        type: '{ personId: string; targetId: string | null; fileIds: string[] }',
      },
    ],
    ret: "import('@/types').FaceReassignResult",
    doc: '照片级纠正：targetId 为 null 表示从该人物移除，否则移动到目标人物',
  },
  {
    method: 'findSimilarFacePeople',
    channel: 'face-people-similar',
    params: [],
    ret: "import('@/types').FaceSimilarResult",
    doc: '相似人物建议：按人物质心余弦相似度列出可能同一人的组合',
  },
  {
    method: 'clearFaceIndex',
    channel: 'face-index-clear',
    params: [],
    ret: '{ cleared: boolean }',
    doc: '清空人脸索引与封面（不删原图）',
  },

  {
    group: '本地工具（不经过 IPC）',
    method: 'getFilePath',
    local: true,
    params: [{ name: 'file', type: 'File' }],
    ret: 'string',
    preloadBody: [
      '  getFilePath: (file) => {',
      '    try {',
      '      return webUtils.getPathForFile(file);',
      '    } catch {',
      '      // 拿不到路径（非 Electron 的 File 对象等）时返回空串，',
      '      // 由调用方走「无磁盘路径」的降级分支，不在这里抛错打断拖放',
      "      return '';",
      '    }',
      '  },',
    ],
    doc: '从拖放的 File 对象解析真实磁盘路径',
  },
];

/** 主进程 → 渲染层事件（`webContents.send` ↔ `ipcRenderer.on`） */
const EVENTS = [
  {
    method: 'onAppearanceChanged',
    channel: 'appearance-changed',
    payload: 'AppearanceSnapshot',
    payloadName: 'snapshot',
    doc: '系统外观偏好变化；返回取消订阅函数',
  },
  {
    method: 'onDirectoryChanged',
    channel: 'directory-changed',
    payload: 'DirectoryChangeEvent',
    payloadName: 'event',
    doc: '外部变动事件（已按扩展名过滤 + 防抖聚合）；返回取消订阅函数',
  },
  {
    method: 'onDirectoryWatchError',
    channel: 'directory-watch-error',
    payload: 'DirectoryWatchErrorEvent',
    payloadName: 'event',
    doc: 'watcher 异常（目录被外部删除 / 卷被卸载）；返回取消订阅函数',
  },
  {
    method: 'onOpenDataAssets',
    channel: 'open-data-assets',
    payload: null,
    doc: '菜单「数据与备份…」；返回取消订阅函数',
  },
  {
    method: 'onUndoLastOperation',
    channel: 'undo-last-operation',
    payload: null,
    doc: '应用菜单「编辑 → 撤销上次文件操作」（⌥⌘Z）；返回取消订阅函数',
  },
  {
    method: 'onUndoRequest',
    channel: 'undo-request',
    payload: null,
    doc: [
      '应用菜单「编辑 → 撤销」（⌘Z）的请求。',
      '',
      '菜单里的 ⌘Z 不再注册成原生文本撤销（`registerAccelerator: false`）：',
      '键盘事件直接落到页面，由渲染层按焦点分流 —— 输入框内不拦截、交给 Chromium',
      '自己的编辑撤销；其余情况走「撤销上次文件操作」。菜单被点击时走这条事件。',
    ].join('\n'),
  },
  {
    method: 'onBackupProgress',
    channel: 'backup-progress',
    payload: 'BackupProgress',
    payloadName: 'progress',
    doc: '备份进度广播；返回取消订阅函数',
  },
  {
    method: 'onOpenSettings',
    channel: 'open-settings',
    payload: 'SettingsTabPayload',
    payloadName: 'tab',
    payloadOptional: true,
    doc: '应用菜单「设置…」（⌘,）：payload 决定落在哪一页签；返回取消订阅函数',
  },
  {
    method: 'onMenuCommand',
    channel: 'menu-command',
    payload: 'MenuCommand',
    payloadName: 'command',
    doc: [
      '视图类菜单命令（显示侧栏 / 详情面板 / 网格大小 / 快捷键总览）。',
      '它们都只改渲染层状态，因此共用一条事件，不各开一条通道。',
    ].join('\n'),
  },
  {
    method: 'onOpenAiSettings',
    channel: 'ai-open-settings',
    payload: null,
    doc: '应用菜单「AI 分析设置…」；返回取消订阅函数',
  },
  {
    method: 'onOpenUpdatePanel',
    channel: 'update-open-panel',
    payload: null,
    doc: '应用菜单「检查更新…」；返回取消订阅函数',
  },
  {
    method: 'onUpdateDownloadProgress',
    channel: 'update-download-progress',
    payload: "import('@/types').UpdateProgress",
    payloadName: 'progress',
    doc: '更新包下载进度；返回取消订阅函数',
  },
  {
    method: 'onFaceModelProgress',
    channel: 'face-model-progress',
    payload: "import('@/types').FaceModelStatus",
    payloadName: 'progress',
    doc: '模型下载进度；返回取消订阅函数',
  },
  {
    method: 'onFaceModelError',
    channel: 'face-model-error',
    payload: '{ message: string }',
    payloadName: 'payload',
    doc: '模型下载失败；返回取消订阅函数',
  },
  {
    method: 'onFaceScanProgress',
    channel: 'face-scan-progress',
    payload: "import('@/types').FaceScanState",
    payloadName: 'progress',
    doc: '扫描进度；返回取消订阅函数',
  },
  {
    method: 'onFaceScanDone',
    channel: 'face-scan-done',
    payload: "import('@/types').FaceScanDone",
    payloadName: 'summary',
    doc: '扫描完成；返回取消订阅函数',
  },
  {
    method: 'onFaceScanError',
    channel: 'face-scan-error',
    payload: '{ message: string }',
    payloadName: 'payload',
    doc: '扫描失败；返回取消订阅函数',
  },
  {
    method: 'onFaceStatusChanged',
    channel: 'face-status-changed',
    payload: null,
    doc: '人物状态变化；返回取消订阅函数',
  },
  {
    method: 'onImportPaths',
    channel: 'import-paths',
    payload: 'PickedPaths',
    payloadName: 'picked',
    doc: '⌘O 应用菜单「导入」：主进程完成选择后回传分类好的路径',
  },
  {
    method: 'onMemoryPressure',
    channel: 'memory-pressure',
    payload: "'soft' | 'hard'",
    payloadName: 'level',
    preloadBody: [
      '  onMemoryPressure: (callback) => {',
      "    const listener = (event, level) => callback(level === 'hard' ? 'hard' : 'soft');",
      "    ipcRenderer.on('memory-pressure', listener);",
      "    return () => ipcRenderer.removeListener('memory-pressure', listener);",
      '  },',
    ],
    doc: '主进程内存吃紧时广播：soft = 常规回收，hard = 清空易失缓存；返回取消订阅',
  },
];

/** invoke 通道名清单（冻结清单的唯一源，供测试比对主进程注册） */
const INVOKE_CHANNELS = INVOKE.filter((entry) => !entry.local).map((entry) => entry.channel);

module.exports = { INVOKE, EVENTS, INVOKE_CHANNELS };
