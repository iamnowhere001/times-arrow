/**
 * 把窗口内容宽度同步进布局 store。
 *
 * 只在 App 里调用一次；`resize` 事件按帧合并，避免拖拽窗口时每一帧都通知
 * Toolbar / Sidebar / 详情面板重渲染。宽度是运行时快照，不写进偏好。
 */

import { useEffect } from 'react';
import { layoutActions } from '@/lib/state/layout';

export function useLayoutViewportSync(): void {
  useEffect(() => {
    let frame = 0;
    const sync = () => {
      frame = 0;
      layoutActions.setViewportWidth(window.innerWidth);
    };
    const onResize = () => {
      if (frame !== 0) return;
      frame = window.requestAnimationFrame(sync);
    };

    sync();
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      if (frame !== 0) window.cancelAnimationFrame(frame);
    };
  }, []);
}
