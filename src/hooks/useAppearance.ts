/**
 * 订阅「降低透明度」状态。
 *
 * 用 `useSyncExternalStore` 而不是 `useState` + effect：玻璃是纯 CSS 的事，
 * 组件只需要在快照变化时重渲染一次。返回的 snapshot 引用稳定（见 appearance.ts）。
 */

import { useSyncExternalStore } from 'react';
import {
  getAppearanceSnapshot,
  subscribeAppearance,
  type AppearanceState,
} from '@/lib/ui/appearance';

export function useAppearance(): AppearanceState {
  return useSyncExternalStore(subscribeAppearance, getAppearanceSnapshot, getAppearanceSnapshot);
}
