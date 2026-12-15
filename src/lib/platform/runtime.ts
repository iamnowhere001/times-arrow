/**
 * 运行环境判断。
 *
 * 组件里只需要知道「是否是 Electron 渲染进程」来做窗口装饰等纯 UI 判断，
 * 不应该直接读 `window.electronAPI`（分层守卫要求 components 直连为 0）。
 */

/** 是否运行在 Electron 渲染进程；不触发任何 IPC */
export function isElectronRuntime(): boolean {
  return typeof window !== 'undefined' && Boolean(window.electronAPI);
}

/**
 * 渲染层拿不到 `window.electronAPI`（或某个通道缺失）时的统一说法。
 *
 * 只有 preload 没加载成功才会走到这里（打包损坏、升级残留）：用户重试多少次都没用，
 * 所以要说清「连接断了」和「下一步是重开一次」。此前这类提示写的是「电子 API 不可用」
 * 或「当前环境不支持」——前者是 Electron 的直译，后者会让人以为应用被阉割了。
 */
export const bridgeUnavailableText = (action: string): string =>
  `应用内部连接已断开，${action}未执行；请退出应用后重新打开再试`;
