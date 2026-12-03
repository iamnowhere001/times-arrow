/**
 * 把「标签变更集」落到内存与持久化引用上的唯一入口。
 *
 * 批量添加 / 移除（useBatchTags）与标签管理（useTagAdmin）用的是同一种
 * `TagChange`（含 before / after），落盘目标也一样：photos state + tagsRef + 配置文件。
 * 以前这段逻辑只写在 useBatchTags 里，标签管理再抄一遍就有两份可能不同步的实现；
 * 抽出来后，「怎么写」「怎么撤」都只有一处。
 */

import type { Dispatch, RefObject, SetStateAction } from 'react';
import type { Photo } from '@/types';
import { savePersistedConfig } from '@/lib/persistence/persistence';
import type { TagChange } from './tagOperations';

/** 只取本次涉及的 id → tags，避免整库 map 时读写同一份闭包 */
export const tagMapOf = (changes: readonly TagChange[]): Map<string, string[]> =>
  new Map(changes.map((change) => [change.id, change.after]));

/** 更新 photos state：未涉及的条目保持原引用（虚拟列表依赖引用相等跳过重渲染） */
export const applyChangesToPhotos = (
  photos: readonly Photo[],
  changes: readonly TagChange[]
): Photo[] => {
  if (changes.length === 0) return photos as Photo[];
  const byId = tagMapOf(changes);
  return photos.map((photo) => {
    const next = byId.get(photo.id);
    return next ? { ...photo, tags: [...next] } : photo;
  });
};

/** 更新按内容指纹索引的标签表；空数组表示这张照片没有标签了，直接删键 */
export const applyChangesToRef = (
  tagsRef: RefObject<Map<string, string[]>>,
  changes: readonly TagChange[]
): void => {
  for (const change of changes) {
    if (change.after.length > 0) tagsRef.current.set(change.key, [...change.after]);
    else tagsRef.current.delete(change.key);
  }
};

/**
 * 一次落盘 + 一次内存更新。
 * 调用方先算好 changes，这里只负责「写对地方」；失败提示由 useAppConfig 的统一出口负责。
 */
export const commitTagChanges = (
  setPhotos: Dispatch<SetStateAction<Photo[]>>,
  tagsRef: RefObject<Map<string, string[]>>,
  changes: readonly TagChange[]
): void => {
  if (changes.length === 0) return;
  const byId = tagMapOf(changes);
  setPhotos((prev) =>
    prev.map((photo) => {
      const next = byId.get(photo.id);
      return next ? { ...photo, tags: [...next] } : photo;
    })
  );
  applyChangesToRef(tagsRef, changes);
  void savePersistedConfig({ tags: Object.fromEntries(tagsRef.current) });
};

/** 撤销：按 before 精确回滚（内存 + 引用 + 磁盘） */
export const revertTagChanges = (
  setPhotos: Dispatch<SetStateAction<Photo[]>>,
  tagsRef: RefObject<Map<string, string[]>>,
  changes: readonly TagChange[]
): void => {
  const reverted: TagChange[] = changes.map((change) => ({
    id: change.id,
    key: change.key,
    before: change.after,
    after: change.before,
  }));
  commitTagChanges(setPhotos, tagsRef, reverted);
};
