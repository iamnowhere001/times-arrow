/**
 * 批量标签编排（v0.7.0 第一批）。
 *
 * 关键取舍：**不复用 handleUpdatePhoto**。那个入口每张照片都会写一次 config，
 * 100 张就是 100 次 IPC；这里整批只更新一次内存、一次落盘，并在分片之间让出主线程，
 * 万级库也不会把界面卡住。
 *
 * 撤销用「本次变更的 before 快照」：精确还原到操作前，而不是粗暴地把标签从所有照片上删掉。
 * 快照只在会话内有效（Toast 生命周期），不跨重启 —— 与 v0.6.2 文件操作日志的口径分开。
 */

import {
  useCallback,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from 'react';
import type { Photo } from '@/types';
import type { ToastAction, ToastType } from '@/types/toast';
import { yieldToMain } from '@/lib/concurrency';
import { assetKeyOf } from '@/lib/media/photoIdentity';
import { commitTagChanges, revertTagChanges } from '@/lib/tags/applyTagChanges';
import {
  normalizeTag,
  planBatchTagChange,
  rankTags,
  type RankedTag,
  type TagChange,
  type TagOperation,
} from '@/lib/tags/tagOperations';

/** 每批改多少张：标签是纯内存操作，分片只是为了让出主线程与上报进度 */
const BATCH_SIZE = 50;

export interface UseBatchTagsParams {
  photos: Photo[];
  selectedIds: Set<string>;
  tagsRef: RefObject<Map<string, string[]>>;
  setPhotos: Dispatch<SetStateAction<Photo[]>>;
  showToast: (message: string, type?: ToastType, action?: ToastAction) => void;
}

export interface BatchTagsResult {
  applyTag: (op: TagOperation) => Promise<void>;
  /** 对指定照片集合打标签（如拖到侧栏标签行），不受当前选中集影响 */
  applyTagToPhotos: (targets: readonly Photo[], op: TagOperation) => Promise<void>;
  /** 中断仍在进行中的批量操作；已处理的条目保留，Toast 会说明处理了多少 */
  cancel: () => void;
  isApplying: boolean;
  progress: { done: number; total: number } | null;
  /** 全库标签按频次排序，供详情面板建议与侧栏列表共用 */
  rankedTags: RankedTag[];
}

export function useBatchTags({
  photos,
  selectedIds,
  tagsRef,
  setPhotos,
  showToast,
}: UseBatchTagsParams): BatchTagsResult {
  const [isApplying, setIsApplying] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const cancelRef = useRef(false);

  const rankedTags = useMemo(() => rankTags(photos), [photos]);

  /** 撤销：按 before 快照精确还原（内存 state、tagsRef 与磁盘一起回退） */
  const restore = useCallback(
    (changes: TagChange[]) => {
      revertTagChanges(setPhotos, tagsRef, changes);
    },
    [setPhotos, tagsRef]
  );

  const applyTo = useCallback(
    async (targets: readonly Photo[], op: TagOperation) => {
      const tag = normalizeTag(op.tag);
      if (!tag || isApplying) return;

      if (targets.length === 0) {
        showToast('请先在图库中选择照片', 'info');
        return;
      }
      const changes = planBatchTagChange(targets, op, assetKeyOf);
      if (changes.length === 0) {
        showToast(op.kind === 'add' ? '所选照片都已有这个标签' : '所选照片都没有这个标签', 'info');
        return;
      }

      cancelRef.current = false;
      setIsApplying(true);
      setProgress({ done: 0, total: changes.length });

      // 分片只为汇报进度、让出主线程；真正的写入在循环结束后一次完成，
      // 避免中途取消时留下「写了一半」的不可撤销状态。
      let done = 0;
      while (done < changes.length) {
        if (cancelRef.current) break;
        done = Math.min(done + BATCH_SIZE, changes.length);
        setProgress({ done, total: changes.length });
        // eslint-disable-next-line no-await-in-loop — 分片之间必须顺序让出主线程，并发 yield 只会把「让出」变成「抢占」
        await yieldToMain();
      }

      const wasCancelled = cancelRef.current;
      const applied = wasCancelled ? changes.slice(0, done) : changes;
      setIsApplying(false);
      setProgress(null);
      if (applied.length === 0) return;

      commitTagChanges(setPhotos, tagsRef, applied);

      const verb = op.kind === 'add' ? '添加' : '移除';
      showToast(
        wasCancelled
          ? `已为 ${applied.length} 张${verb}标签（已取消剩余项）`
          : `已为 ${applied.length} 张照片${verb}标签「${tag}」`,
        'success',
        { label: '撤销', undo: true, onClick: () => restore(applied) }
      );
    },
    [isApplying, restore, setPhotos, showToast, tagsRef]
  );

  const applyTag = useCallback(
    async (op: TagOperation) => {
      const selected = photos.filter((photo) => selectedIds.has(photo.id));
      if (selected.length === 0) {
        showToast('请先在图库中选择照片', 'info');
        return;
      }
      await applyTo(selected, op);
    },
    [applyTo, photos, selectedIds, showToast]
  );

  const applyTagToPhotos = useCallback(
    async (targets: readonly Photo[], op: TagOperation) => {
      await applyTo(targets, op);
    },
    [applyTo]
  );

  const cancel = useCallback(() => {
    cancelRef.current = true;
  }, []);

  return { applyTag, applyTagToPhotos, cancel, isApplying, progress, rankedTags };
}
