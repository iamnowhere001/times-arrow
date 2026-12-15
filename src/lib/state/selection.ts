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

import type { Photo } from '@/types';
import { createDomainStore } from './createStore';

export interface SelectionState {
  /** 当前选中的照片 id（`Photo.id`，会话内 id） */
  selectedIds: Set<string>;
}

/**
 * 照片列表的 id → 下标索引（纯函数）。
 *
 * 选中集按 id 记录，而「选中了哪几张」要按列表顺序取出、区间选择要把 id 换算回下标。
 * 旧实现每次选择变化都 `photos.filter(...)` 扫全表、每次 Shift 点击都重新 `map` + `indexOf`
 * —— 十万张的库里每次点击都是 O(N)。索引随列表引用变化建一次，点击只付 O(选中数) / O(1)。
 *
 * 与 `cameraKeyOf` / 搜索索引同口径：照片对象更新走整体替换，列表引用变了就重建索引。
 */
export function buildPhotoIndex(photos: readonly Photo[]): Map<string, number> {
  const index = new Map<string, number>();
  for (let position = 0; position < photos.length; position += 1) {
    index.set(photos[position].id, position);
  }
  return index;
}

/**
 * 按列表顺序取出选中项（等价于 `photos.filter((p) => selectedIds.has(p.id))`）。
 *
 * 只遍历选中集（通常 1 张或少量），不再为一次单击扫整个照片列表；
 * 排序保证结果顺序与照片列表一致，`selectedPhotos[0]` 的含义不变。
 */
export function collectSelectedPhotos(
  photos: readonly Photo[],
  indexById: ReadonlyMap<string, number>,
  selectedIds: ReadonlySet<string>
): Photo[] {
  if (selectedIds.size === 0) return [];
  const picked: Array<{ position: number; photo: Photo }> = [];
  for (const id of selectedIds) {
    const position = indexById.get(id);
    if (position === undefined) continue;
    picked.push({ position, photo: photos[position] });
  }
  picked.sort((left, right) => left.position - right.position);
  return picked.map((entry) => entry.photo);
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
