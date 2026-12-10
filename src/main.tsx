import React from 'react';
import ReactDOM from 'react-dom/client';
import App from '@/App';
import ErrorBoundary from '@/components/common/ErrorBoundary';
import { isElectronRuntime } from '@/lib/platform/runtime';
import { initAppearanceBridge } from '@/lib/ui/appearance';
import { enableThumbPerf, thumbPerfReport, resetThumbPerf } from '@/lib/cache/thumbPerf';
import { thumbnailQueueStats, thumbnailInflightCount } from '@/lib/cache/thumbCache';

// 窗口材质是 Electron 专属能力：给根节点打标记，
// 让 styles.css 只在桌面壳里把页面背景让给 BrowserWindow 的 vibrancy。
if (isElectronRuntime()) {
  document.documentElement.dataset.electron = 'true';
}

// 系统「降低透明度」：Chromium 没有 prefers-reduced-transparency，
// 只能由主进程转述。接上之后 CSS 用 html[data-reduce-transparency] 一条选择器降级。
// 不 await：首帧不等 IPC，拿到值后由 store 自己把属性补上。
void initAppearanceBridge();

/**
 * 性能读数（仅开发态、且显式带 `?perf=1`）：
 * 控制台里 `__pmPerf.thumbs()` 看缩略图 p50 / p95，`__pmPerf.queue()` 看队列深度。
 * 打包产物里这段代码不会开启任何东西 —— 不接遥测，也不做常驻埋点。
 */
// 只在本地 dev server（127.0.0.1 / localhost）且显式带 ?perf=1 时开启；
// 打包产物走 file://，hostname 为空，这里的条件天然不成立。
const isLocalDevHost =
  window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost';
if (isLocalDevHost && new URLSearchParams(window.location.search).get('perf') === '1') {
  enableThumbPerf();
  (window as unknown as { __pmPerf: unknown }).__pmPerf = {
    thumbs: thumbPerfReport,
    reset: resetThumbPerf,
    queue: thumbnailQueueStats,
    inflight: thumbnailInflightCount,
  };
  console.info('[perf] 缩略图采样已开启：__pmPerf.thumbs() / __pmPerf.queue()');
}

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Could not find root element to mount to');
}

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
