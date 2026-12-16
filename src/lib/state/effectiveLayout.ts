/**
 * 窗口布局的派生结果：在窄窗下让侧栏让位。
 *
 * ## 为什么需要派生，而不是把偏好改成「关」
 *
 * 偏好（`leftPaneOpen` / `detailsPaneOpen` / 宽度）回答的是「用户希望怎么摆」；
 * 派生回答的是「这个窗口装得下吗」。窄窗自动收起侧栏如果写回 `leftPaneOpen`，
 * 窗口一拉宽就再也回不来 —— 用户的偏好被一次窗口缩放悄悄改掉了。
 * 所以偏好只存用户意图，可见性由纯函数按当前窗口宽现算。
 *
 * ## 规则
 *
 * 侧栏是全部视图（图库与时光画廊 / 地图 / 人像 / 连拍 / 去重）的共用导航，
 * 可见性只看用户偏好与窗口宽；详情面板只在图库视图存在。
 * 图库视图里侧栏与详情面板同时占宽时，只有剩余给网格的空间仍 ≥
 * `MIN_GRID_WIDTH` 才同时显示；装不下时**侧栏让位**（详情是当前选中照片的
 * 直接上下文，且用户刚点开详情，临时收起它比收起导航更打断）。
 * 关掉详情或把窗口拉宽后，侧栏自动回来。
 * 整页视图没有详情面板占宽，窄窗下也不会因为 `detailsPaneOpen` 偏好而收起侧栏。
 *
 * 纯逻辑放在这里，组件只负责订阅宽度与调用动作；判定与写入的边界因此可测。
 */

import type { LayoutState } from './layout';

/** 网格区的最小可用宽度：再窄就只剩一两列，浏览与批量操作都失去意义 */
export const MIN_GRID_WIDTH = 520;

export interface EffectiveLayoutInput {
  viewportWidth: number;
  sidebarWidth: number;
  detailsPaneWidth: number;
  leftPaneOpen: boolean;
  detailsPaneOpen: boolean;
  /** 当前是否在图库视图：详情面板只在图库占宽；整页视图仍显示侧栏 */
  isLibraryView: boolean;
}

export interface EffectiveLayout {
  /** 侧栏此刻是否真的占据左侧空间 */
  sidebarVisible: boolean;
  /** 侧栏是否因为「窗口装不下」而被自动收起（偏好仍为开） */
  sidebarAutoHidden: boolean;
  /** 详情面板此刻是否处于展开态 */
  detailsVisible: boolean;
}

/** 窗口宽是否装得下「侧栏 + 详情 + 最小网格」 */
function fitsWithDetails(
  input: Pick<EffectiveLayoutInput, 'viewportWidth' | 'sidebarWidth' | 'detailsPaneWidth'>
): boolean {
  return input.viewportWidth >= input.sidebarWidth + input.detailsPaneWidth + MIN_GRID_WIDTH;
}

export function resolveEffectiveLayout(input: EffectiveLayoutInput): EffectiveLayout {
  const detailsVisible = input.isLibraryView && input.detailsPaneOpen;
  const sidebarWanted = input.leftPaneOpen;
  const sidebarAutoHidden = sidebarWanted && detailsVisible && !fitsWithDetails(input);
  return {
    sidebarVisible: sidebarWanted && !sidebarAutoHidden,
    sidebarAutoHidden,
    detailsVisible,
  };
}

export type LayoutPatch = Partial<Pick<LayoutState, 'leftPaneOpen' | 'detailsPaneOpen'>>;

export type SidebarToggleInput = Omit<EffectiveLayoutInput, 'isLibraryView'> & {
  /** 缺省按图库视图处理，保持既有调用与测试的语义 */
  isLibraryView?: boolean;
};

/**
 * 点击「显示 / 隐藏侧栏」时应写入的偏好补丁。
 *
 * 三条路径：
 * 1. 侧栏可见 → 关掉它（用户意图明确是「隐藏」）；
 * 2. 侧栏被窄窗自动收起 → 用户的意图是「我要看到侧栏」，所以把详情收起让出位置；
 * 3. 侧栏被用户关着 → 打开它；若此时窄窗 + 详情占宽，同样先收起详情，
 *    否则点完仍然看不见侧栏，按钮就像坏了。
 *
 * 整页视图没有详情面板占宽，打开 / 关闭侧栏不会改写 `detailsPaneOpen` 偏好。
 * 偏好 `leftPaneOpen` 始终保持「用户想让它开着」，所以窗口拉宽后会自动恢复。
 */
export function sidebarTogglePatch(input: SidebarToggleInput): LayoutPatch {
  const isLibraryView = input.isLibraryView ?? true;
  const effective = resolveEffectiveLayout({ ...input, isLibraryView });
  if (effective.sidebarVisible) return { leftPaneOpen: false };

  const needsDetailsToYield = effective.detailsVisible && !fitsWithDetails(input);
  return needsDetailsToYield
    ? { leftPaneOpen: true, detailsPaneOpen: false }
    : { leftPaneOpen: true };
}
