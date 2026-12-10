/**
 * 外观事实桥：把「CSS 查不到的系统外观状态」交给渲染层。
 *
 * ## 为什么只有 reduceTransparency
 *
 * 深浅色**不需要**这条通道：`nativeTheme.themeSource` 已经把用户选择同步给 Chromium，
 * 渲染层的 `prefers-color-scheme` 会跟着变（见 store.cjs 的 applyNativeTheme）。
 * 再推一份 shouldUseDarkColors 就是第二个真相源，迟早和 CSS 漂移。
 *
 * 但「降低透明度」没有对应的 CSS 能力：`prefers-reduced-transparency` 至今
 * 未在 Chromium 实现（MDN：Limited availability，非 Baseline）。所以这条事实
 * 只能由主进程从 `nativeTheme.prefersReducedTransparency` 读出来推给渲染层。
 *
 * ## 降级语义
 *
 * 传的是**系统**偏好，不含用户在本应用里的手动覆盖。两边的合并（系统开 → 一律降级）
 * 放在渲染层做，主进程不持有应用偏好 —— 它只负责回答「系统现在怎么想」。
 */

/**
 * @param {object} deps
 * @param {(channel: string, handler: (event: unknown, ...args: unknown[]) => Promise<unknown>) => void} deps.handle
 * @param {(data: unknown) => unknown} deps.ok
 * @param {import('electron').NativeTheme | undefined} deps.nativeTheme 测试桩里可能不存在
 * @param {{ send: (channel: string, payload: unknown) => void }} deps.win
 */
function createAppearanceBridge({ handle, ok, nativeTheme, win }) {
  /** 当前系统外观事实；字段只增不改，渲染层按需取用 */
  const read = () => ({
    reduceTransparency: Boolean(nativeTheme?.prefersReducedTransparency),
  });

  handle('appearance-get', async () => ok(read()));

  /**
   * 系统偏好变化时主动推送。
   *
   * `updated` 覆盖主题切换与大部分辅助功能变化；个别 macOS 版本对
   * 「降低透明度」的切换可能不触发它 —— 那种情况下值仍然是「启动时正确」，
   * 且应用内的手动开关不依赖这条推送，所以不做轮询兜底。
   */
  const onUpdated = () => {
    win.send('appearance-changed', read());
  };
  nativeTheme?.on?.('updated', onUpdated);

  return {
    read,
    dispose: () => nativeTheme?.removeListener?.('updated', onUpdated),
  };
}

module.exports = { createAppearanceBridge };
