/**
 * 桌面窗口细节（纯渲染层，不新增 IPC）。
 *
 * 两件事：
 * 1. 窗口失焦时给 <html> 挂 `window-inactive`：红绿灯由 macOS 自动降灰，
 *    自制的侧栏光晕 / 环境光再柔和退让一档，避免失焦后仍像「网页在抢焦点」。
 * 2. 滚动期间给滚动容器挂 `is-scrolling`：滚动条默认透明，
 *    只有悬停或滚动时才显现，接近 macOS 的 overlay scrollbar。
 *
 * 滚动监听用捕获阶段 + passive 语义（只读不拦截），
 * 计时器按容器分别保存，避免侧栏与网格同时滚动时互相清掉状态。
 */

import { useEffect } from 'react';

/** 滚动停止后滚动条继续停留的时间：够看清位置，又不至于常驻 */
const SCROLL_IDLE_MS = 900;

export function useWindowChrome(): void {
  useEffect(() => {
    const root = document.documentElement;

    const syncWindowActive = () => {
      root.classList.toggle('window-inactive', !document.hasFocus());
    };

    syncWindowActive();
    window.addEventListener('focus', syncWindowActive);
    window.addEventListener('blur', syncWindowActive);

    const scrollTimers = new Map<HTMLElement, number>();

    const onScroll = (event: Event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;

      target.classList.add('is-scrolling');
      const existing = scrollTimers.get(target);
      if (existing !== undefined) window.clearTimeout(existing);

      scrollTimers.set(
        target,
        window.setTimeout(() => {
          target.classList.remove('is-scrolling');
          scrollTimers.delete(target);
        }, SCROLL_IDLE_MS)
      );
    };

    document.addEventListener('scroll', onScroll, true);

    return () => {
      window.removeEventListener('focus', syncWindowActive);
      window.removeEventListener('blur', syncWindowActive);
      document.removeEventListener('scroll', onScroll, true);
      scrollTimers.forEach((timer, element) => {
        window.clearTimeout(timer);
        element.classList.remove('is-scrolling');
      });
      scrollTimers.clear();
      root.classList.remove('window-inactive');
    };
  }, []);
}
