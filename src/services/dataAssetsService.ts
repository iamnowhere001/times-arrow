/**
 * 「数据与备份」面板的跨进程用例：操作日志、路径重连、配置导入导出、备份。
 *
 * 这一层只负责把主进程接口收拢到组件可见的用例面，返回形态与 IPC 契约完全一致；
 * 组件仍自己决定提示文案与忙碌状态。数据健康检查另有 lib/dataAssets/health.ts，
 * 它本就已是薄封装，保持原位避免同一域出现两套入口。
 */

/** 分页读取操作日志 */
export const getOperationLog = (query?: { offset?: number; limit?: number; type?: string }) =>
  window.electronAPI?.getOperationLog?.(query);

/** 读取路径重连候选（来源 + orphans 数量） */
export const getRelinkCandidates = () => window.electronAPI?.getRelinkCandidates?.();

/** 导出配置；导出内容不含 AI 密钥 */
export const exportConfig = () => window.electronAPI?.exportConfig?.();

/** 导入配置；needReload 为 true 时界面提示重启 */
export const importConfig = () => window.electronAPI?.importConfig?.();

/** 撤销单条文件操作 */
export const undoOperation = (id: string) => window.electronAPI?.undoOperation?.(id);

/** 把旧根目录的标注重连到新目录 */
export const relinkSource = (oldRoot: string, newRoot: string) =>
  window.electronAPI?.relinkSource?.(oldRoot, newRoot);

/** 按原目录增量备份 */
export const startBackup = (targetDir: string) => window.electronAPI?.startBackup?.(targetDir);

/** 取消进行中的备份 */
export const cancelBackup = () => window.electronAPI?.cancelBackup?.();

/** 订阅备份进度；返回取消订阅函数 */
export const onBackupProgress = (callback: (progress: BackupProgress) => void) =>
  window.electronAPI?.onBackupProgress?.(callback);

/** 配置备份列表：按时间倒序，最多保留 5 份 */
export const listConfigBackups = () => window.electronAPI?.listConfigBackups?.();

/** 手动打一份配置快照 */
export const createConfigBackup = () => window.electronAPI?.createConfigBackup?.();

/** 恢复前预览：快照与当前配置的规模差异（只读） */
export const previewConfigBackup = (id: string) => window.electronAPI?.previewConfigBackup?.(id);

/** 用某一备份覆盖当前配置；主进程会二次确认并在恢复前再备份当前状态 */
export const restoreConfigBackup = (id: string) => window.electronAPI?.restoreConfigBackup?.(id);

/** 导出脱敏诊断包；不含照片与密钥 */
export const exportDiagnostics = () => window.electronAPI?.exportDiagnostics?.();

/** 生成可复制的 issue 草稿（Markdown）；不含照片路径与密钥 */
export const diagnosticsIssueDraft = () => window.electronAPI?.diagnosticsIssueDraft?.();
