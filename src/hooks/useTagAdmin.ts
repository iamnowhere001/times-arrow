/**
 * 标签管理（F34）：重命名 / 合并 / 删除。
 *
 * 与批量标签的关系：批量标签是「给选中的照片加/减一个标签」，
 * 这里是「改掉全库里的一个标签名」。两者共用 `TagChange` 与落盘入口
 * （lib/tags/applyTagChanges），撤销也都是按 before 快照精确回滚。
 *
 * 不做分片：一次全库遍历 + 一次 setPhotos，万级库是毫秒级；
 * 分片会让「撤销」面对一个写了一半的中间态，得不偿失。
 */

import { useCallback, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { Photo } from '@/types';
import type { ToastAction, ToastType } from '@/types/toast';
import { assetKeyOf } from '@/lib/media/photoIdentity';
import { commitTagChanges, revertTagChanges } from '@/lib/tags/applyTagChanges';
import { planTagTransform, type TagAdminRequest } from '@/lib/tags/tagAdmin';
import { normalizeTag } from '@/lib/tags/tagOperations';

export interface UseTagAdminParams {
  photos: Photo[];
  tagsRef: RefObject<Map<string, string[]>>;
  setPhotos: Dispatch<SetStateAction<Photo[]>>;
  showToast: (message: string, type?: ToastType, action?: ToastAction) => void;
}

export interface TagAdminResult {
  /** 执行一次标签变换；返回真正受影响的照片数（0 表示什么都没发生） */
  applyTagAdmin: (request: TagAdminRequest) => number;
}

export function useTagAdmin({
  photos,
  tagsRef,
  setPhotos,
  showToast,
}: UseTagAdminParams): TagAdminResult {
  const applyTagAdmin = useCallback(
    (request: TagAdminRequest): number => {
      const changes = planTagTransform(photos, request, assetKeyOf);
      if (changes.length === 0) {
        showToast('没有照片使用这个标签，无需处理', 'info');
        return 0;
      }

      commitTagChanges(setPhotos, tagsRef, changes);

      const count = changes.length;
      const sources = request.sources.map(normalizeTag).filter(Boolean);
      const target = request.target ? normalizeTag(request.target) : null;

      let message: string;
      if (request.kind === 'delete' || !target) {
        message = `已从 ${count} 张照片移除标签「${sources[0]}」`;
      } else if (sources.length > 1) {
        message = `已把 ${sources.length} 个标签合并为「${target}」，影响 ${count} 张照片`;
      } else {
        message = `已把 ${count} 张照片的标签「${sources[0]}」改为「${target}」`;
      }

      showToast(message, 'success', {
        label: '撤销',
        undo: true,
        onClick: () => revertTagChanges(setPhotos, tagsRef, changes),
      });
      return count;
    },
    [photos, setPhotos, showToast, tagsRef]
  );

  return { applyTagAdmin };
}
