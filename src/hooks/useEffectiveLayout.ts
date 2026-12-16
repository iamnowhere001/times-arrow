/**
 * 订阅窗口布局，并给出「当前窗口实际装得下什么」的派生结果。
 *
 * 与 `useLayout()` 的区别：
 * - `useLayout()` 返回用户偏好与宽度（持久化用）；
 * - `useEffectiveLayout()` 在此之上按窗口宽度派生侧栏是否可见，
 *   并提供语义正确的 `toggleSidebar()`（窄窗下会先收起详情让位）。
 *
 * 规则本体在 `lib/state/effectiveLayout.ts` 的纯函数里，这里只做订阅与写入。
 */

import { useCallback, useMemo } from 'react';
import { useLayout } from '@/hooks/useLayout';
import { layoutActions } from '@/lib/state/layout';
import { resolveEffectiveLayout, sidebarTogglePatch } from '@/lib/state/effectiveLayout';

export function useEffectiveLayout(isLibraryView = true) {
  const layout = useLayout();

  const effective = useMemo(
    () =>
      resolveEffectiveLayout({
        viewportWidth: layout.viewportWidth,
        sidebarWidth: layout.sidebarWidth,
        detailsPaneWidth: layout.detailsPaneWidth,
        leftPaneOpen: layout.leftPaneOpen,
        detailsPaneOpen: layout.detailsPaneOpen,
        isLibraryView,
      }),
    [
      isLibraryView,
      layout.detailsPaneOpen,
      layout.detailsPaneWidth,
      layout.leftPaneOpen,
      layout.sidebarWidth,
      layout.viewportWidth,
    ]
  );

  const toggleSidebar = useCallback(() => {
    const patch = sidebarTogglePatch({
      viewportWidth: layout.viewportWidth,
      sidebarWidth: layout.sidebarWidth,
      detailsPaneWidth: layout.detailsPaneWidth,
      leftPaneOpen: layout.leftPaneOpen,
      detailsPaneOpen: layout.detailsPaneOpen,
      isLibraryView,
    });
    if (patch.leftPaneOpen !== undefined) layoutActions.setLeftPaneOpen(patch.leftPaneOpen);
    if (patch.detailsPaneOpen !== undefined) {
      layoutActions.setDetailsPaneOpen(patch.detailsPaneOpen);
    }
  }, [
    isLibraryView,
    layout.detailsPaneOpen,
    layout.detailsPaneWidth,
    layout.leftPaneOpen,
    layout.sidebarWidth,
    layout.viewportWidth,
  ]);

  return { ...effective, toggleSidebar };
}
