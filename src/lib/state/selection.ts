/**
 * 选择集（当前选中的照片 id）。
 *
 * ## 为什么是领域 store
 *
 * 「选中了谁」被至少四处读取：网格高亮、情境条计数、详情面板、批量文件操作。
 * 它此前由 `useSelection` 的 `useState` 持有，再逐层往下传；一旦某个更深层的
 * 组件需要读它，就得多穿两三层 props。放进模块级 store 后，任何组件都可以
 * 直接订阅，不必先经过 App。
 *
 * 区间选择的锚点 / 游标没有放进来：它们是「下一次 Shift 从哪里开始」的交互游标，
 * 只被当前视图的点击与键盘导航使用，属于 `useSelection` 的内部实现，不是共享状态。
 *
 * ## 为什么这里不按内容指纹
 *
 * 选择集是会话内的视图状态（与 `LibraryLocation` 同口径），不落盘、不跨重启；
 * 一旦照片被删除或筛选掉，选择会由 `useSelection` 自动收敛。
 */

import { createDomainStore } from './createStore';

export interface SelectionState {
  /** 当前选中的照片 id（`Photo.id`，会话内 id） */
  selectedIds: Set<string>;
}

/** 与 React 的 `Dispatch<SetStateAction<Set<string>>>` 结构一致，便于调用点原样传入 */
export type SelectionUpdater = Set<string> | ((previous: Set<string>) => Set<string>);

export const selectionStore = createDomainStore<SelectionState>({
  selectedIds: new Set(),
});

/**
 * 整体替换选择集。
 *
 * 函数形式拿到上一份集合：全选 / 反选 / 收敛都基于它。
 * 返回同一个引用视为「没有变化」，不通知订阅者 —— 与 `setState` 的快照稳定规则一致。
 */
export function setSelectedIds(action: SelectionUpdater): void {
  const previous = selectionStore.getSnapshot().selectedIds;
  const next = typeof action === 'function' ? action(previous) : action;
  if (next === previous) return;
  selectionStore.setState({ selectedIds: next });
}

/** 清空选择（清空列表 / 删除后复位用） */
export function clearSelectedIds(): void {
  setSelectedIds(new Set());
}
