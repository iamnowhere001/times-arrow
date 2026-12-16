import { useSyncExternalStore } from 'react';

/**
 * 当前窗口的 devicePixelRatio，并在它变化时触发重渲染。
 *
 * 为什么不能只在渲染时读一次 `window.devicePixelRatio`：把窗口从 MacBook 的
 * Retina 屏拖到 4K 外接屏（或改外接屏的缩放模式）时，DPR 会在 1 / 1.5 / 2
 * 之间切换；如果卡片没有随之重算缩略图档位，就会一直用按旧 DPR 选的那一档，
 * 换屏后要么发糊、要么白白多解一张大图。
 *
 * 共享一份订阅：matchMedia 只监听当前 DPR 的 `resolution` 查询，变化后重新挂到
 * 新 DPR 上；所有订阅者共用同一个快照，不会每张卡片各建一套监听。
 */
const listeners = new Set<() => void>();
let mediaQuery: MediaQueryList | null = null;

function notify(): void {
  for (const listener of listeners) listener();
}

function handleDprChange(): void {
  // 旧的 `(resolution: Xdppx)` 查询只在 DPR 变成 X 时匹配；变化后要按新值重挂
  if (mediaQuery) {
    mediaQuery.removeEventListener('change', handleDprChange);
    mediaQuery = null;
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    mediaQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    mediaQuery.addEventListener('change', handleDprChange);
  }
  notify();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!mediaQuery && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    mediaQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    mediaQuery.addEventListener('change', handleDprChange);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && mediaQuery) {
      mediaQuery.removeEventListener('change', handleDprChange);
      mediaQuery = null;
    }
  };
}

function getSnapshot(): number {
  if (typeof window === 'undefined') return 1;
  const dpr = window.devicePixelRatio || 1;
  return Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
}

export function useDevicePixelRatio(): number {
  return useSyncExternalStore(subscribe, getSnapshot, () => 1);
}
