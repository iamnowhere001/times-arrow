/**
 * 订阅窗口布局（左栏 / 详情面板的开合与宽度）。
 *
 * 写入用 `layoutActions`（见 `lib/state/layout`），Hook 只读。
 */

import { useDomainStore } from '@/hooks/useDomainStore';
import { layoutStore, type LayoutState } from '@/lib/state/layout';

export function useLayout(): LayoutState {
  return useDomainStore(layoutStore);
}
