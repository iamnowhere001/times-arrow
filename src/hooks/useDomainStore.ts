/**
 * 订阅一个领域 store 的当前快照。
 *
 * 只做 `useSyncExternalStore` 的三参数封装：第三个参数（服务端快照）在
 * Electron 里没有 SSR，复用同一个读取函数即可，避免每处调用都写一遍。
 */

import { useSyncExternalStore } from 'react';
import type { DomainStore } from '@/lib/state/createStore';

export function useDomainStore<T extends object>(store: DomainStore<T>): T {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}
