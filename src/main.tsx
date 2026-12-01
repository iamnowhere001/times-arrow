import React from 'react';
import ReactDOM from 'react-dom/client';
import App from '@/App';
import ErrorBoundary from '@/components/common/ErrorBoundary';
import { isElectronRuntime } from '@/lib/platform/runtime';

// 窗口材质是 Electron 专属能力：给根节点打标记，
// 让 styles.css 只在桌面壳里把页面背景让给 BrowserWindow 的 vibrancy。
if (isElectronRuntime()) {
  document.documentElement.dataset.electron = 'true';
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
