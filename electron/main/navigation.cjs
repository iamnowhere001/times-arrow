'use strict';

/**
 * 渲染层导航守卫。
 *
 * ## 为什么需要它（而 CSP 不够）
 *
 * `authorization.cjs` 的白名单防的是「内容级攻击」—— 被当作图片加载的 SVG 之类
 * 无法调用 IPC 的东西。这个威胁模型成立的前提是：**渲染层永远只加载我们自己的文档**。
 *
 * 但 CSP 管不住顶层导航：`default-src 'none'` 不会阻止 `location.href = 'https://…'`，
 * 也不会阻止 `<a target="_blank">`。而 Electron 的 `window.open` 默认会新建一个
 * BrowserWindow，**继承同一份 webPreferences（含 preload）** —— 远程页面因此拿到
 * 完整的 `window.electronAPI`。一次导航 = 把整个 preload 暴露面交给外部页面。
 *
 * 所以这里必须显式拒绝两件事：
 *   1. 主窗口导航到应用自身之外的任何地址；
 *   2. `window.open` / `target="_blank"` 新建窗口。
 *
 * ## 为什么是「纯函数 + 安装器」两段
 *
 * 判据（`isAllowedAppUrl`）要能被单测直接喂 URL 断言，不依赖 Electron 对象；
 * 安装器只负责接线。这样「什么算自家地址」这个知识只有一处，且可测。
 */

/**
 * 目标地址是否属于应用自身。
 *
 * - 生产：`file://` 且路径与构建产物入口完全一致（query / hash 不参与比较）。
 * - 开发：与 `ELECTRON_START_URL` 同源（Vite 的 HMR 会改 path，但 origin 不变）。
 *
 * 其余一律拒绝，包括 `data:` / `blob:` / `javascript:` / 远程 http(s)。
 */
function isAllowedAppUrl(targetUrl, appUrl) {
  if (typeof targetUrl !== 'string' || typeof appUrl !== 'string') return false;

  let target;
  let base;
  try {
    target = new URL(targetUrl);
    base = new URL(appUrl);
  } catch {
    return false;
  }

  if (base.protocol === 'file:') {
    return target.protocol === 'file:' && target.pathname === base.pathname;
  }

  // `origin` 对 file: / data: 是字符串 'null'，不能用来判同源
  if (!base.origin || base.origin === 'null') return false;
  return target.origin === base.origin;
}

/**
 * 给一个 webContents 装上导航守卫。
 *
 * @param {object} deps
 * @param {object} deps.webContents Electron 的 webContents
 * @param {string} deps.appUrl 应用入口地址（生产是 file://…/dist/index.html）
 * @param {object} [deps.logger]
 * @param {(url: string) => void} [deps.onBlocked] 被拦下时的回调（测试与埋点用）
 */
function installNavigationGuards({ webContents, appUrl, logger, onBlocked }) {
  if (!webContents || typeof appUrl !== 'string' || !appUrl) {
    throw new Error('installNavigationGuards 缺少 webContents 或 appUrl');
  }

  const block = (url, kind) => {
    logger?.warn?.(`[navigation] blocked ${kind}: ${url}`);
    onBlocked?.(url);
  };

  // 新窗口一律拒绝。应用内没有合法的多窗口场景；将来若需要外链，
  // 走 shell.openExternal + 域名白名单（updater.cjs 已有现成写法），不要放开这里。
  webContents.setWindowOpenHandler?.(({ url }) => {
    block(url, 'window.open');
    return { action: 'deny' };
  });

  webContents.on?.('will-navigate', (event, urlOrDetails) => {
    // Electron 25+ 部分版本把第二个参数换成 details 对象，两种形状都兼容
    const url = typeof urlOrDetails === 'string' ? urlOrDetails : urlOrDetails?.url;
    if (isAllowedAppUrl(url, appUrl)) return;
    event.preventDefault();
    block(url, 'navigation');
  });
}

module.exports = { isAllowedAppUrl, installNavigationGuards };
