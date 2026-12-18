import type { ExifData } from './index';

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
  type SettingsTabPayload =
    'general' | 'cache' | 'appearance' | 'shortcuts' | 'changelog' | 'about';

  /**
   * 菜单命令：从「文件 / 显示 / 帮助」进入、由渲染层执行的动作。
   * 它们共用一条 `menu-command` 事件，不各开一条通道；
   * 「移到废纸篓」「清空照片列表」也走这里，但确认与执行仍留在渲染层。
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
    | 'start-culling'
    /** 文件 → 清空照片列表：与右键菜单共用同一条确认链路 */
    | 'clear-list';

  /** 扫描 / stat 返回的单个文件信息 */
  interface FileInfo {
    name: string;
    path: string;
    size: number;
    mtime: number;
    created?: number;
  }

  /**
   * 导入准备的结果（`prepare-ingest`）。
   *
   * 一次读盘同时给出内容指纹与元数据，替代「先算指纹、再逐张索取元数据」两趟链路。
   * `metadataComplete` 为 true 表示主进程已经跑过完整元数据解析（含格式兜底），
   * 渲染层不必再为这张照片调用 `getMetadata`。
   */
  interface IngestPrepEntry {
    fileId: string;
    dimensions?: { width: number; height: number };
    dateTaken?: number;
    exif?: ExifData;
    metadataComplete?: boolean;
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
    /** 抽样核对内容指纹一致的文件数 */
    verified?: number;
    failed: number;
    cancelled: boolean;
  }

  /**
   * 配置备份条目。
   * `parseOk` 为 false 表示这份文件已经读不出来了 —— 界面必须显式标注，
   * 不能让用户对着一个坏备份点「恢复」。
   */
  interface ConfigBackupDiffItem {
    key: string;
    label: string;
    /** 恢复后会变成的数量（快照里的值） */
    snapshot: number;
    /** 当前配置里的数量 */
    current: number;
  }

  interface ConfigBackupPreview {
    id: string;
    at: number | null;
    reason: string;
    reasonLabel: string;
    appVersion: string | null;
    /** 快照里是否有可解析的 config.json */
    hasConfig: boolean;
    items: ConfigBackupDiffItem[];
    /** 只保留数量有变化的项 */
    changed: ConfigBackupDiffItem[];
  }

  interface HealthWarningAction {
    kind:
      | 'open-config'
      | 'open-relink'
      | 'clear-corrupt-thumbs'
      | 'clear-all-thumbs'
      | 'open-crash-log';
    label: string;
    autoFixable: boolean;
  }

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
   * 告诉用户 —— 否则他只会发现相簿/收藏消失，无从下手。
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
  /** 本地性能汇总中的一组统计值（毫秒 / 计数） */
  interface PerfStatsSummary {
    count: number;
    p50: number;
    p95: number;
    max: number;
  }

  /** 主进程本地性能快照：只有数字，没有任何路径或文件名 */
  interface PerfMainSnapshot {
    collectedAt: number;
    uptimeMs: number;
    phases: Record<string, PerfStatsSummary & { total: number }>;
    counters: Record<string, number>;
    bytes: { read: number; written: number; readMB: number; writtenMB: number };
    eventLoopDelayMs: PerfStatsSummary;
  }

  /** 长任务平台反馈上报（主进程只用于 Dock 进度条与本地通知，不含路径） */
  interface ActivityReportPayload {
    taskId: string;
    label: string;
    progress: number | null;
    state: 'running' | 'done' | 'cancelled' | 'failed';
    summary?: string;
  }

  interface PerfMetricsPayload {
    main: PerfMainSnapshot;
    collectedAt: string;
  }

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
    /** 与 warnings 同序的动作映射：每条问题都能直接对应到处理入口 */
    warningActions: HealthWarningAction[];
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
}

export {};
