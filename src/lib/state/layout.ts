/**
 * 窗口布局（左栏 / 详情面板的开合与宽度）。
 *
 * ## 为什么从 App 搬出来
 *
 * 这四项状态只回答「界面怎么摆」，与照片、筛选、文件操作没有任何关系，
 * 却要穿过 App 传给 Toolbar / Sidebar / DetailsPane 三个组件。放进领域 store 后：
 *
 * - 三个组件各自订阅，App 不必再转发这六个 props；
 * - 宽度 / 开合的写入点收敛成一组 `layoutActions`，不再有三套 setState；
 * - App 仍读一份快照：详情面板的占位宽度与偏好落盘都要用到。
 *
 * 与 `lib/ui/appearance.ts` 同一套模式：模块级快照 + `useSyncExternalStore`，
 * 不新增 Context，也不引入第三方状态库。
 *
 * 落盘仍由 `hooks/useAppConfig` 负责（写进 `preferences`），这里只持有运行时快照：
 * 读取时它会用 `layoutActions` 回填，变化时它会从快照取值写入。
 */

import { createDomainStore } from './createStore';

export interface LayoutState {
  /** 左栏宽度（220–300，右缘可拖拽） */
  sidebarWidth: number;
  /** 详情面板宽度（320–480，左缘可拖拽） */
  detailsPaneWidth: number;
  /** 左栏是否展开（用户意图；窄窗下实际可见性由 effectiveLayout 派生） */
  leftPaneOpen: boolean;
  /** 详情面板是否展开 */
  detailsPaneOpen: boolean;
  /** 当前窗口内容宽度（运行时快照，不落盘；由 useLayoutViewportSync 同步） */
  viewportWidth: number;
}

/** 默认宽度与 `useSidebarResize` / `DetailsPane` 的 Home / 双击复位值保持一致 */
export const DEFAULT_SIDEBAR_WIDTH = 244;
export const DEFAULT_DETAILS_PANE_WIDTH = 380;

export const layoutStore = createDomainStore<LayoutState>({
  sidebarWidth: DEFAULT_SIDEBAR_WIDTH,
  detailsPaneWidth: DEFAULT_DETAILS_PANE_WIDTH,
  leftPaneOpen: true,
  detailsPaneOpen: true,
  viewportWidth: typeof window === 'undefined' ? 1440 : window.innerWidth,
});

/**
 * 写入点。范围由调用方约束（拖拽与键盘各自夹取上下限，见 useSidebarChrome / DetailsPane），
 * 这里只负责落值与通知，不再重复一套边界判断。
 */
export const layoutActions = {
  setSidebarWidth(width: number): void {
    layoutStore.setState({ sidebarWidth: width });
  },
  setDetailsPaneWidth(width: number): void {
    layoutStore.setState({ detailsPaneWidth: width });
  },
  setLeftPaneOpen(open: boolean): void {
    layoutStore.setState({ leftPaneOpen: open });
  },
  setDetailsPaneOpen(open: boolean): void {
    layoutStore.setState({ detailsPaneOpen: open });
  },
  /** 窗口宽度变化：只更新运行时快照，不落盘、不碰用户的开合偏好 */
  setViewportWidth(width: number): void {
    layoutStore.setState({ viewportWidth: width });
  },
  /**
   * 应用菜单的「显示 / 隐藏详情面板」按当前值取反，不依赖调用点手里是否拿到了最新快照。
   * 侧栏没有对应的裸取反动作：窄窗下必须先收起详情让位，统一走 `useEffectiveLayout().toggleSidebar`。
   */
  toggleDetailsPane(): void {
    layoutStore.setState((previous) => ({ detailsPaneOpen: !previous.detailsPaneOpen }));
  },
};
