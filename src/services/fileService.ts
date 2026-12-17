/**
 * 文件 / 目录相关的跨进程用例。
 *
 * 组件不直接碰 window.electronAPI：读写一律经主进程，返回统一的 IpcResult；
 * 「用户取消」仍是 ok:true + data:null。这里只做薄封装，不新增规则 ——
 * 路径授权、不覆盖冲突名与原子写盘仍由主进程唯一负责。
 */

/** 读取磁盘文件为 base64（HEIC 由主进程转 JPEG）；接口不可用时返回 undefined */
export const readFileAsBase64 = (path: string) => window.electronAPI?.readFile?.(path);

/** 写入文件；同名冲突由主进程追加序号，subDir 为保留目录结构的相对子目录，data.path 是最终落盘路径 */
export const writeFileUnique = (
  targetDir: string,
  fileName: string,
  base64: string,
  subDir?: string
) => window.electronAPI?.writeFileUnique?.(targetDir, fileName, base64, subDir);

/** 按字节复制文件（原格式导出）；同名冲突由主进程追加序号，data.path 是最终落盘路径 */
export const copyFileUnique = (
  sourcePath: string,
  targetDir: string,
  fileName: string,
  subDir?: string
) => window.electronAPI?.copyFileUnique?.(sourcePath, targetDir, fileName, subDir);

/** 选择目标目录；取消是 ok:true + data:null，接口不可用时返回 undefined */
export const chooseDirectory = (options?: { allowCreate?: boolean }) =>
  window.electronAPI?.chooseDirectory?.(options);

/** 复制纯文本到系统剪贴板；接口不可用时返回 undefined */
export const copyText = (text: string) => window.electronAPI?.copyText?.(text);

/** 在访达中定位文件；保持「发后不理」的原语义，失败由主进程记录 */
export const revealInFolder = (path: string): void => {
  const api = window.electronAPI;
  if (!api?.showInFolder) return;
  void api.showInFolder(path);
};

/**
 * 用系统默认应用打开文件（视频/音频播不了时的兜底出口）。
 *
 * 与 `revealInFolder` 同为「发后不理」：这里只负责把意图交给主进程，
 * 是否成功由主进程 `shell.openPath` 的返回值决定，界面不再多一层错误状态
 * —— 用户在预览里点这一下，期望的是「把它交给 QuickTime / IINA」，不是看另一个弹窗。
 */
export const openWithSystem = (path: string): void => {
  const api = window.electronAPI;
  if (!api?.openPath) return;
  void api.openPath(path);
};
