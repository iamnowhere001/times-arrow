declare global {
  // ---------------------------------------------------------------------------
  // IPC 统一返回协议
  // ---------------------------------------------------------------------------
  // 所有 electronAPI 调用都返回 IpcResult<T>：
  //   成功 → { ok: true,  data: T }
  //   失败 → { ok: false, error: string, code?: string }
  //
  // 调用方只需判一个 ok 布尔值，不必再猜这次失败是以 { error } / { success } / null
  // 还是 rejected promise 的形式表达的。失败时 error 一定是可直接展示给用户的中文文案。
  //
  // 注意：IpcResult 表达的是「这次调用有没有成功」，不是「业务结果好坏」。
  // 例如用户在选择对话框里点了取消，那是 ok(true) + data: null，不是 fail。
  type IpcResult<T = null> = { ok: true; data: T } | { ok: false; error: string; code?: string };

  /**
   * 菜单「设置…」可指定的落点页签。
   * 与 `SettingsView` 的 `SettingsTab` 同集合 —— 两处若漂移，App 里的赋值会先报类型错。
   */
  type SettingsTabPayload = 'general' | 'appearance' | 'shortcuts' | 'changelog' | 'about';

  /**
   * 视图类菜单命令。
   * 它们都只改渲染层状态（侧栏 / 详情面板 / 网格缩放 / 快捷键总览），
   * 因此共用一条 `menu-command` 事件，不各开一条通道。
   */
  type MenuCommand =
    | 'toggle-sidebar'
    | 'toggle-details'
    | 'grid-larger'
    | 'grid-smaller'
    | 'grid-reset'
    | 'open-shortcuts'
    /** 文件 → 移到废纸篓：与网格上的 Delete 走同一条确认链路 */
    | 'delete-selection'
    /** 文件 → 挑片：进入逐张过片 */
    | 'start-culling';

  /** 扫描 / stat 返回的单个文件信息 */
  interface FileInfo {
    name: string;
    path: string;
    size: number;
    mtime: number;
    created?: number;
  }

  /**
   * 目录扫描成功时的载荷。
   * 注意这里不再有 error / errorCode 字段 —— 根目录级失败现在由 IpcResult 的
   * ok:false 分支表达，不需要在成功载荷里再塞一个错误字段让调用方二次判断。
   */
  interface ScanDirectoryResult {
    files: FileInfo[];
    /** 无法读取的子目录数（无权限 / 已消失） */
    failedDirs?: number;
    /** 无法 stat 的文件数 */
    failedFiles?: number;
    /** 超过扫描深度上限、未进入的目录数 */
    skippedDeepDirs?: number;
    /**
     * 未跟随的符号链接**目录**数。
     *
     * 符号链接一律不跟随（防环、防止一个链接把整盘拖进扫描），
     * `~/Pictures/Photos -> /Volumes/外置盘/Photos` 这类常见用法因此会「少一批照片」。
     * 计数随结果返回，界面据此说明「如需扫描请直接添加目标目录」。
     */
    skippedSymlinkDirs?: number;
    /** 扫描被用户取消 */
    cancelled?: boolean;
  }

  /** 操作日志条目（数据与备份面板） */
  interface OperationEntry {
    id: string;
    at: number;
    type: 'rename' | 'delete' | 'move' | 'export';
    from?: string;
    to?: string;
    size?: number;
    mtime?: number;
    /** 同一次批量重命名共用的标识（v0.7.0）；单张重命名可能缺省 */
    batch?: string;
    undone?: boolean;
  }
  interface BackupProgress {
    total: number;
    done: number;
    copied: number;
    skipped: number;
    failed: number;
    cancelled: boolean;
    current: string;
  }
  interface BackupSummary {
    total: number;
    copied: number;
    skipped: number;
    failed: number;
    cancelled: boolean;
  }

  /**
   * 配置备份条目。
   * `parseOk` 为 false 表示这份文件已经读不出来了 —— 界面必须显式标注，
   * 不能让用户对着一个坏备份点「恢复」。
   */
  interface ConfigBackupItem {
    id: string;
    at: number;
    reason: string;
    reasonLabel: string;
    appVersion: string | null;
    configVersion: number | null;
    size: number;
    parseOk: boolean;
    files: string[];
  }

  interface ConfigBackupCreateResult {
    id: string;
    at: number;
    reason: string;
    reasonLabel: string;
    files: string[];
    skipped: Array<{ name: string; reason: string; size: number }>;
    size: number;
  }

  interface ConfigBackupRestoreResult {
    id: string;
    /** 恢复前对「当前状态」打的快照：恢复错了还能回去 */
    preRestoreId: string | null;
    restored: string[];
    needReload: boolean;
  }

  interface DiagnosticExportResult {
    path: string;
    bytes: number;
    /** 诊断包里记录的健康警告条数 */
    warnings: number;
  }

  /** 批量 stat 结果：失败路径显式返回，不再静默过滤 */
  interface StatFilesResult {
    infos: FileInfo[];
    failedPaths: string[];
  }

  /** 目录监听的外部变动事件（主进程已按扩展名过滤并防抖聚合） */
  interface DirectoryChangeEvent {
    /** 产生事件的监听目录 */
    dir: string;
    /** 新增的媒体文件绝对路径 */
    added: string[];
    /** 新出现的子目录（拖入监听范围的文件夹，由渲染层走扫描管线） */
    addedDirs: string[];
    /** 已消失的路径（可能是文件或目录，渲染层按前缀匹配剔除） */
    removed: string[];
  }

  /** 目录监听异常事件（目录被外部删除 / 卷被卸载） */
  interface DirectoryWatchErrorEvent {
    dir: string;
    code?: string;
  }

  /** 单个文件的移动结果（与 move-files IPC 入参等长） */
  interface MoveFileResult {
    /** 源路径 */
    from: string;
    /** 移动后的最终路径（成功时） */
    to?: string;
    success?: boolean;
    /** 是否因目标重名被自动追加了序号 */
    conflicted?: boolean;
    /** 未执行移动（如源文件已在目标目录） */
    skipped?: boolean;
    reason?: 'same-directory';
    /** 跨卷移动：副本已落盘但源文件删除失败（中间态） */
    partial?: boolean;
    /** 本次结果来自「补删源」的幂等重试 */
    resumed?: boolean;
    error?: string;
  }

  /** 批量移动成功时的载荷；目标目录无效等整体性失败走 IpcResult 的 ok:false */
  interface MoveFilesPayload {
    results: MoveFileResult[];
    /**
     * 本次移动的批次标识（主进程生成）。
     *
     * 成功 Toast 的「撤销移动」拿它调 `undoMoveBatch` —— 一批只撤一批，
     * 不会连带撤掉用户之前做的移动。没有成功项时可能为空串。
     */
    batch?: string;
  }

  /**
   * 存储损坏并已备份的通知。
   *
   * 主进程在配置文件无法解析时会把它改名为 `*.corrupt-<时间戳>` 留证，
   * 然后从空配置继续启动。这条通知就是让渲染层把「发生了什么、备份在哪」
   * 告诉用户 —— 否则他只会发现相册/收藏消失，无从下手。
   */
  interface StorageRecoveryNotice {
    /** 出问题的存储文件名（如 config.json） */
    file: string;
    /** 备份文件的完整路径 */
    backupPath: string;
    /** 发生时间（毫秒时间戳） */
    at: number;
  }

  /** 上次运行留下的崩溃记录（主进程启动时取走并清空） */
  interface CrashNotice {
    at: number;
    /** 异常来源：uncaught-exception / unhandled-rejection / render-process-gone / migration */
    kind: string;
    message: string;
    stack?: string;
  }

  /** 数据健康检查报告（只读统计，不上传） */
  interface DataHealthReport {
    checkedAt: number;
    config: {
      path: string;
      exists: boolean;
      size: number;
      mtime: number | null;
      parseOk: boolean | null;
      version: number;
      backups: {
        name: string;
        exists: boolean;
        size: number;
        mtime: number | null;
        parseOk: boolean | null;
      }[];
    };
    orphans: number;
    /** 常驻来源可用性：不可用不等于数据丢失，出口是「路径重连」 */
    sources: {
      total: number;
      available: number;
      unavailable: { path: string; kind: 'directory' | 'file' }[];
    };
    thumbCache: {
      dir: string;
      files: number;
      bytes: number;
      /** 0 字节或非 .jpg 的不可用缩略图 */
      corrupt: number;
      corruptBytes: number;
      /** 磁盘缓存的字节预算（普通缩略图 + 整图预览）；超出时启动会修剪 */
      budgetBytes: number;
    };
    /** 应用数据目录的占用分布；不含照片 */
    storage: {
      totalBytes: number;
      items: { key: string; label: string; files: number; bytes: number }[];
    };
    operationLog: { entries: number; lastAt: number | null; bytes: number };
    crashLog: { entries: number; lastAt: number | null; path: string };
    migration: {
      at: number;
      changed: boolean;
      stats: { paths: number; matched: number; orphans: number } | null;
      error?: string;
    } | null;
    corruptBackups: { name: string; size: number; mtime: number | null }[];
    warnings: string[];
  }

  /** 统一导入对话框的选择结果：文件与文件夹可混合多选 */
  interface PickedPaths {
    /** 直接选中的媒体文件（图片 / 视频）路径 */
    files: string[];
    /** 选中的文件夹路径（交由扫描管线递归导入） */
    directories: string[];
    /** 被扩展名过滤掉的非媒体文件数量 */
    ignored: number;
  }

  /**
   * 系统外观事实（`appearance-get` / `appearance-changed`）。
   *
   * 只放 CSS 查不到的东西。深浅色刻意不在里面：那是 `prefers-color-scheme` 的职责，
   * 主进程通过 nativeTheme.themeSource 已经让它正确。
   */
  interface AppearanceSnapshot {
    /** 系统「降低透明度」（辅助功能 → 显示）是否开启 */
    reduceTransparency: boolean;
  }

  interface Window {
    electronAPI: {
      /** 打开统一导入对话框；用户取消时 data 为 null */
      selectPaths: () => Promise<IpcResult<PickedPaths | null>>;
      /** 选择单个目标目录；allowCreate 时面板内可直接新建文件夹；取消时 data 为 null */
      chooseDirectory: (options?: { allowCreate?: boolean }) => Promise<IpcResult<string | null>>;
      /**
       * 系统外观事实。目前只有「系统是否要求降低透明度」：
       * `prefers-reduced-transparency` 在 Chromium 里没有实现，只能由主进程转述。
       * 深浅色不走这里 —— prefers-color-scheme 已经够了，多一条通道只会多一份真相。
       */
      getAppearance: () => Promise<IpcResult<AppearanceSnapshot>>;
      /** 系统外观偏好变化；返回取消订阅函数 */
      onAppearanceChanged: (callback: (snapshot: AppearanceSnapshot) => void) => () => void;
      /** 读取文件为 base64（HEIC 自动转为 JPEG）；data 即 base64 字符串 */
      readFile: (path: string) => Promise<IpcResult<string>>;
      /**
       * 重命名文件；目标已存在时自动追加序号（conflicted=true），data.path 是最终路径。
       * batchId 让同一次批量重命名的多条记录聚成一组，供整批撤销使用（单张可省略）。
       */
      renameFile: (
        oldPath: string,
        newPath: string,
        batchId?: string
      ) => Promise<IpcResult<{ path: string; conflicted: boolean }>>;
      /**
       * 只读预演重命名结果，按主进程 reserveUniquePath 的同一套规则算出最终文件名。
       * 不写盘、不返回目录内容；结果条数与入参一一对应。路径未授权时整体失败。
       */
      probeRenameTargets: (
        entries: { oldPath: string; desiredPath: string }[]
      ) => Promise<IpcResult<{ finalName: string; conflicted: boolean }[]>>;
      deleteFile: (path: string) => Promise<IpcResult<boolean>>;
      /** 批量移动文件到目标文件夹；逐项返回成功 / 跳过 / 失败结果；
       *  priorTargets（源路径 → 上次跨卷移动已落盘的副本路径）用于幂等重试补删源 */
      moveFiles: (
        filePaths: string[],
        targetDir: string,
        priorTargets?: Record<string, string>
      ) => Promise<IpcResult<MoveFilesPayload>>;
      /** 在访达 / 资源管理器中定位文件 */
      showInFolder: (filePath: string) => Promise<IpcResult<boolean>>;
      /** 交给系统拖放会话：拖到访达、邮件或任何接受文件的 App */
      startDrag: (paths: string[]) => Promise<IpcResult<boolean>>;
      /** 复制图片到系统剪贴板 */
      copyImage: (filePath: string) => Promise<IpcResult<boolean>>;
      /** 复制纯文本（如文件路径）到系统剪贴板 */
      copyText: (text: string) => Promise<IpcResult<boolean>>;
      /** 用系统默认应用 / 外部编辑器打开文件 */
      openPath: (filePath: string) => Promise<IpcResult<boolean>>;
      /** 写入 base64 二进制文件，同名冲突自动追加序号；data.path 是最终写入路径 */
      writeFileUnique: (
        targetDir: string,
        fileName: string,
        base64: string
      ) => Promise<IpcResult<{ path: string }>>;
      /** 按字节复制文件（原格式导出），同名冲突自动追加序号；data.path 是最终写入路径 */
      copyFileUnique: (
        sourcePath: string,
        targetDir: string,
        fileName: string
      ) => Promise<IpcResult<{ path: string }>>;

      /** 递归扫描目录；scanId 用于取消 */
      scanDirectory: (dirPath: string, scanId?: string) => Promise<IpcResult<ScanDirectoryResult>>;
      /** 取消进行中的目录扫描 */
      cancelScan: (scanId: string) => Promise<IpcResult<boolean>>;
      /**
       * 生成或命中磁盘缩略图，返回 pm:// 地址。
       * 视频无法在主进程解码：`pending: true` 表示需要渲染进程抓取首帧后回写。
       */
      getThumbnail: (
        filePath: string,
        maxSize?: number
      ) => Promise<IpcResult<{ url: string | null; pending?: boolean }>>;
      /**
       * 只查磁盘缩略图缓存，**不生成**：未命中返回 url: null。
       * HEIC 用它在「命中缓存」与「需要渲染层硬解」之间做区分。
       */
      peekThumbnail: (
        filePath: string,
        maxSize?: number
      ) => Promise<IpcResult<{ url: string | null }>>;
      /**
       * 批量只查磁盘缩略图缓存，**不生成**：返回与入参等长的 pm:// 地址或 null。
       * 重复检测用它判断「能否用几十 KB 的缩略图代替几 MB 的原图」算感知哈希。
       */
      peekThumbnails: (filePaths: string[]) => Promise<IpcResult<Array<string | null>>>;
      /** 回写渲染进程抓取的视频首帧，返回 pm:// 地址 */
      cacheThumbnail: (
        filePath: string,
        maxSize: number,
        base64: string
      ) => Promise<IpcResult<{ url: string }>>;
      /** 一次读取返回尺寸 + EXIF + 拍摄时间 */
      getMetadata: (filePath: string) => Promise<
        IpcResult<{
          dimensions?: { width: number; height: number };
          dateTaken?: number;
          exif?: import('@/types').ExifData;
        }>
      >;
      /** 批量计算感知哈希（主进程执行，返回与入参等长的数组） */
      getImageHashes: (filePaths: string[]) => Promise<IpcResult<Array<string | null>>>;
      /** 批量获取文件 size/mtime/created；失败路径显式返回 failedPaths */
      statFiles: (filePaths: string[]) => Promise<IpcResult<StatFilesResult>>;
      /**
       * 批量检查路径是否存在（不递归），返回「原路径 → 是否存在」。
       * 启动时用于标注「不可用来源」（目录被挪走 / 卷未挂载）。
       */
      checkPaths: (paths: string[]) => Promise<IpcResult<Record<string, boolean>>>;
      /**
       * 登记「拖放进窗口」的路径为本次会话可访问。
       * 拖放不经过系统对话框，是除对话框之外的另一个用户主动选择入口。
       */
      authorizePaths: (paths: string[]) => Promise<IpcResult<{ count: number }>>;
      /** 监听目录（递归，感知外部增删）；切换目录时主进程自动替换旧 watcher */
      watchDirectory: (dirPath: string) => Promise<IpcResult<{ already: boolean }>>;
      /** 停止目录监听 */
      unwatchDirectory: () => Promise<IpcResult<boolean>>;
      /** 订阅外部变动事件（已聚合）；返回取消订阅函数 */
      onDirectoryChanged: (callback: (event: DirectoryChangeEvent) => void) => () => void;
      /** 订阅 watcher 异常（目录被外部删除 / 卷被卸载）；返回取消订阅函数 */
      onDirectoryWatchError: (callback: (event: DirectoryWatchErrorEvent) => void) => () => void;
      /** 从拖放的 File 对象解析磁盘路径 */
      getFilePath: (file: File) => string;

      /** 读取用户配置（收藏 / 标签 / 拍摄时间修正 / 智能相簿） */
      loadConfig: () => Promise<IpcResult<import('@/types').PersistedConfig>>;
      /** 合并写入配置片段 */
      saveConfig: (
        patch: Partial<import('@/types').PersistedConfig>
      ) => Promise<IpcResult<boolean>>;
      /** 读取 AI 分析结果缓存 */
      loadAiCache: () => Promise<IpcResult<import('@/types').PersistedAiCache>>;
      /** 整体写入 AI 分析结果缓存（由渲染进程维护条数上限） */
      saveAiCache: (
        entries: Record<string, import('@/types').AiCacheEntry>
      ) => Promise<IpcResult<boolean>>;
      /**
       * dHash 跨会话索引（`fileId → 16 位十六进制哈希`）。
       * 可再生缓存：读不到就当空表，写失败只意味着下次重新解码一遍。
       */
      loadHashIndex: () => Promise<IpcResult<Record<string, string>>>;
      /** 整体替换索引；主进程会丢弃 `path:` 开头的键与非法哈希，并按条数上限裁剪 */
      saveHashIndex: (entries: Record<string, string>) => Promise<IpcResult<boolean>>;
      /**
       * 取走「存储损坏并已备份」的通知（取走即清空）。
       * 启动加载完配置后调用一次；非空时应当提示用户。
       */
      storageNotices: () => Promise<IpcResult<StorageRecoveryNotice[]>>;
      /**
       * 取走「上次运行崩溃」的通知（取走即清空）。
       * 启动时调用一次；非空时提示用户并给出「打开日志」出口。
       */
      crashNotices: () => Promise<IpcResult<CrashNotice[]>>;
      /** 打开崩溃日志（路径由主进程决定，渲染层不传路径） */
      openCrashLog: () => Promise<IpcResult<boolean>>;
      /** 数据健康检查：配置备份、orphans、缩略图缓存、崩溃与迁移记录 */
      getDataHealth: () => Promise<IpcResult<DataHealthReport>>;
      /** 清理缩略图缓存；用户取消时 data 为 null。缩略图可再生，不影响照片与标注 */
      clearThumbCache: (
        mode: 'all' | 'corrupt'
      ) => Promise<IpcResult<{ removed: number; freedBytes: number } | null>>;
      /** 清空 AI 分析缓存（描述与标签）；用户取消时 data 为 null */
      clearAiCache: () => Promise<IpcResult<{ removed: number; freedBytes: number } | null>>;
      /** 清理 Chromium 运行缓存（网页 / 脚本缓存）；用户取消时 data 为 null */
      clearRuntimeCache: () => Promise<IpcResult<{ cleared: boolean } | null>>;
      /** 同步菜单上下文（是否有选中 / 是否有照片）；撤销状态由主进程从操作日志推导 */
      updateMenuState: (state: {
        hasSelection: boolean;
        hasPhotos: boolean;
      }) => Promise<IpcResult<boolean>>;
      /** 批量计算内容指纹；未授权路径不出现在结果里 */
      computeFileIds: (paths: string[]) => Promise<IpcResult<Record<string, string>>>;
      /**
       * 批量全文 sha256（path → 哈希）。
       * 用于删除「完全重复」前的逐字节确认：内容指纹只覆盖头尾各 64KB。
       * 未授权 / 读不到的路径不出现在结果里，调用方必须按「未通过校验」处理。
       */
      verifyFileContent: (paths: string[]) => Promise<IpcResult<Record<string, string>>>;
      /** 配置导出 / 导入（导出不含 AI 密钥） */
      exportConfig: () => Promise<IpcResult<{ path: string } | null>>;
      importConfig: () => Promise<IpcResult<{ path: string; needReload: boolean } | null>>;
      /** 路径重连候选 */
      getRelinkCandidates: () => Promise<
        IpcResult<{
          sources: { path: string; kind: 'directory' | 'file'; available: boolean }[];
          orphanCount: number;
        }>
      >;
      relinkSource: (
        oldRoot: string,
        newRoot: string
      ) => Promise<
        IpcResult<{
          count: number;
          conflicts: number;
          unresolved: number;
        }>
      >;
      /** 操作日志与撤销 */
      getOperationLog: (query?: {
        offset?: number;
        limit?: number;
        type?: string;
      }) => Promise<IpcResult<{ entries: OperationEntry[]; total: number }>>;
      undoOperation: (id: string) => Promise<IpcResult<{ path: string }>>;
      /**
       * 撤销一批重命名：按 batchId 找到这次批量的全部 rename 记录并**逆序**改回。
       * 逐条返回结果 —— 部分失败时 restored / failed 同时非空，界面必须如实说明。
       */
      undoRenameBatch: (batchId: string) => Promise<
        IpcResult<{
          restored: Array<{ from: string; to: string }>;
          failed: Array<{ from?: string; to?: string; reason: string }>;
        }>
      >;
      /**
       * 撤销一批移动（2026-12 审查 2.6）：按 batchId 找到这次移动的全部记录并**逆序**移回。
       * 同一套口径：绝不覆盖原位置已有同名文件，原文件夹已不存在时明确失败。
       */
      undoMoveBatch: (batchId: string) => Promise<
        IpcResult<{
          restored: Array<{ from: string; to: string }>;
          failed: Array<{ from?: string; to?: string; reason: string }>;
        }>
      >;
      /** 按原目录增量备份 */
      startBackup: (targetDir: string) => Promise<IpcResult<BackupSummary>>;
      cancelBackup: () => Promise<IpcResult<boolean>>;
      /** 配置备份：列表（按时间倒序，最多保留 5 份） */
      listConfigBackups: () => Promise<IpcResult<ConfigBackupItem[]>>;
      /** 手动打一份配置快照 */
      createConfigBackup: () => Promise<IpcResult<ConfigBackupCreateResult>>;
      /** 用某一备份覆盖当前配置；恢复前会自动再备份当前状态。用户取消时 data 为 null */
      restoreConfigBackup: (id: string) => Promise<IpcResult<ConfigBackupRestoreResult | null>>;
      /** 导出脱敏诊断包；不含照片与密钥。用户取消时 data 为 null */
      exportDiagnostics: () => Promise<IpcResult<DiagnosticExportResult | null>>;
      onOpenDataAssets: (callback: () => void) => () => void;
      /** 应用菜单「编辑 → 撤销上次文件操作」（⌥⌘Z）；返回取消订阅函数 */
      onUndoLastOperation: (callback: () => void) => () => void;
      /** 应用菜单「编辑 → 撤销」（⌘Z）：由渲染层按焦点决定撤销文本还是撤销文件操作 */
      onUndoRequest: (callback: () => void) => () => void;
      onBackupProgress: (callback: (progress: BackupProgress) => void) => () => void;
      /** AI 图片分析（主进程代理 DeepSeek，API Key 不出主进程） */
      analyzeImage: (payload: {
        base64: string;
        mimeType: string;
      }) => Promise<IpcResult<{ description?: string; tags?: string[] } | null>>;
      /** 读取当前生效的 AI 配置；密钥只回 hasApiKey + 尾号掩码，不回明文 */
      getAiConfig: () => Promise<IpcResult<import('@/types').AiConfigSnapshot>>;
      /** 保存 AI 配置；apiKey 空串表示清除该覆盖项，不传该字段表示保持现有值 */
      setAiConfig: (
        patch: import('@/types').AiConfigPatch
      ) => Promise<IpcResult<{ keySource: import('@/types').AiKeySource }>>;
      /** 用草稿值测试连接（未保存也能先验证密钥 / 地址 / 模型） */
      testAiConfig: (
        draft?: import('@/types').AiConfigPatch
      ) => Promise<IpcResult<{ model: string }>>;
      /** 应用菜单「设置…」（⌘,）；返回取消订阅函数 */
      /** 应用菜单「设置…」：payload 决定落在哪一页签 */
      onOpenSettings: (callback: (tab?: SettingsTabPayload) => void) => () => void;
      /** 视图类菜单命令：只改渲染层状态，故共用一条事件 */
      onMenuCommand: (callback: (command: MenuCommand) => void) => () => void;
      /** 应用菜单「AI 分析设置…」；返回取消订阅函数 */
      onOpenAiSettings: (callback: () => void) => () => void;

      /** 检查 GitHub Releases 是否有新版本 */
      updateCheck: () => Promise<IpcResult<import('@/types').UpdateCheckResult>>;
      /** 当前版本 + 上次检查结果 + 下载状态（面板重开时恢复） */
      updateStatus: () => Promise<IpcResult<import('@/types').UpdateStatus>>;
      /** 开始后台下载更新包；进度通过 onUpdateDownloadProgress 推送 */
      updateDownload: () => Promise<IpcResult<{ started: boolean }>>;
      updateCancelDownload: () => Promise<IpcResult<{ cancelled: boolean }>>;
      /** 安装已校验的更新包：应用退出后由 helper 替换并重启（渲染层不传参） */
      updateInstall: () => Promise<IpcResult<import('@/types').UpdateInstallResult>>;
      /** 打开已下载的更新包（路径由主进程决定，渲染层不传参） */
      updateOpenDownload: () => Promise<IpcResult<{ opened: boolean }>>;
      updateRevealDownload: () => Promise<IpcResult<boolean>>;
      /** 用系统浏览器打开发布页（仅允许 GitHub 域名） */
      updateOpenRelease: () => Promise<IpcResult<boolean>>;
      /** 应用菜单「检查更新…」；返回取消订阅函数 */
      onOpenUpdatePanel: (callback: () => void) => () => void;
      /** 更新包下载进度；返回取消订阅函数 */
      onUpdateDownloadProgress: (
        callback: (progress: import('@/types').UpdateProgress) => void
      ) => () => void;

      /** 注册 ⌘O 菜单导入事件；返回取消订阅函数 */
      onImportPaths: (callback: (picked: PickedPaths) => void) => () => void;

      /** 人像识别：模型 / 扫描 / 索引状态（首次进入人像页时调用） */
      getFaceStatus: () => Promise<IpcResult<import('@/types').FaceStatus>>;
      /** 下载人脸模型（约 15MB，仅用户显式触发时联网）；进度走 onFaceModelProgress */
      downloadFaceModel: () => Promise<IpcResult<{ started: boolean; reason?: string }>>;
      cancelFaceModelDownload: () => Promise<IpcResult<{ cancelled: boolean }>>;
      /** 开始扫描；photos 必须来自当前图库（path + fileId），force 时忽略已扫描记录 */
      startFaceScan: (
        photos: { path: string; fileId: string }[],
        options?: { force?: boolean }
      ) => Promise<IpcResult<{ started: boolean; total: number }>>;
      cancelFaceScan: () => Promise<IpcResult<{ cancelled: boolean }>>;
      listFacePeople: () => Promise<IpcResult<import('@/types').FacePerson[]>>;
      getFacePersonPhotos: (
        personId: string
      ) => Promise<IpcResult<import('@/types').FacePersonPhotoRef[]>>;
      renameFacePerson: (
        personId: string,
        name: string
      ) => Promise<IpcResult<{ id: string; name: string }>>;
      mergeFacePeople: (
        targetId: string,
        sourceIds: string[]
      ) => Promise<IpcResult<{ moved: number; targetId: string }>>;
      /** 照片级纠正：targetId 为 null 表示从该人物移除，否则移动到目标人物 */
      reassignFacePhotos: (payload: {
        personId: string;
        targetId: string | null;
        fileIds: string[];
      }) => Promise<IpcResult<import('@/types').FaceReassignResult>>;
      /** 相似人物建议：按人物质心余弦相似度列出可能同一人的组合 */
      findSimilarFacePeople: () => Promise<IpcResult<import('@/types').FaceSimilarResult>>;
      /** 清空人脸索引与封面（不删原图） */
      clearFaceIndex: () => Promise<IpcResult<{ cleared: boolean }>>;
      onFaceModelProgress: (
        callback: (progress: import('@/types').FaceModelStatus) => void
      ) => () => void;
      onFaceModelError: (callback: (payload: { message: string }) => void) => () => void;
      onFaceScanProgress: (
        callback: (progress: import('@/types').FaceScanState) => void
      ) => () => void;
      onFaceScanDone: (callback: (summary: import('@/types').FaceScanDone) => void) => () => void;
      onFaceScanError: (callback: (payload: { message: string }) => void) => () => void;
      onFaceStatusChanged: (callback: () => void) => () => void;

      /** 注册内存压力广播（主进程看门狗发出）；返回取消订阅函数 */
      onMemoryPressure: (callback: (level: 'soft' | 'hard') => void) => () => void;
    };
  }
}

export {};
