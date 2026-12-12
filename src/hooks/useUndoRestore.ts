/**
 * 撤销后的列表同步（从 App 抽出）。
 *
 * 文件操作的撤销有两类入口，但磁盘只有一个：主进程改完文件后，界面必须跟着改，
 * 否则就会出现「照片已经改回原名，网格还显示新名字」。
 *
 * 两类情形分开处理：
 *   1. **条目还在列表里**（改名 / 库内移动）：把路径、文件名与 `pm://` 地址换回原位，
 *      与批量撤销共用 `applyPathRestores`；
 *   2. **条目当时被摘掉了**（删除 / 移到库外）：主进程只回报路径，拿不回照片元数据，
 *      所以在这里按路径保存一份会话登记（`rememberRemoved`），撤销时把原对象放回去。
 *      跨会话撤销时登记已不存在，明确提示「重新扫描来源后回到列表」，不假装已恢复。
 */

import { useCallback, useRef, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { Photo } from '@/types';
import type { ToastType, ToastAction } from '@/types/toast';
import { applyPathRestores, type UndoRestoreInfo } from '@/lib/fs/undoSync';

export interface UseUndoRestoreParams {
  setPhotos: Dispatch<SetStateAction<Photo[]>>;
  /** 列表镜像：判断撤销后条目是否已经在列表里 */
  photosRef: RefObject<Photo[]>;
  /** 会话级已导入路径集合：删除撤销后要把路径放回去，否则再次导入会产生重复条目 */
  importedPathsRef: RefObject<Set<string>>;
  rekeyImportedPaths: (from: string, to: string) => void;
  /** 与卡片塌陷动画对齐：移除计时器还没跑完时先别加回，否则会被它删掉 */
  scheduleAfterExit: (callback: () => void) => void;
  showToast: (message: string, type?: ToastType, action?: ToastAction) => void;
}

export interface UndoRestoreResult {
  /** 文件操作把条目摘出列表时登记，撤销时用它把同一条目放回来 */
  rememberRemoved: (photos: Photo[]) => void;
  /** 撤销成功后把列表同步回磁盘的真实状态 */
  applyUndoRestore: (info: UndoRestoreInfo) => void;
}

export function useUndoRestore({
  setPhotos,
  photosRef,
  importedPathsRef,
  rekeyImportedPaths,
  scheduleAfterExit,
  showToast,
}: UseUndoRestoreParams): UndoRestoreResult {
  /** 被摘出列表的条目（删除 / 移到库外），按原路径登记 */
  const removedRef = useRef(new Map<string, Photo>());

  const rememberRemoved = useCallback((photos: Photo[]) => {
    for (const photo of photos) {
      if (photo.path) removedRef.current.set(photo.path, photo);
    }
  }, []);

  const applyUndoRestore = useCallback(
    (info: UndoRestoreInfo) => {
      const from = info.from ?? info.path;
      if (!from) return;
      const to = info.to;

      // 1) 条目还在列表里：路径 / 名称 / pm:// 地址一起换回原位
      if (to) {
        setPhotos((prev) => applyPathRestores(prev, [{ from, to }]));
        rekeyImportedPaths(to, from);
      }

      // 2) 条目当时被摘掉了：把登记的原对象放回列表
      const original = removedRef.current.get(from);
      if (!original) {
        const present = photosRef.current.some((photo) => photo.path === from);
        // 改名撤销时条目可能只是被筛选隐藏了，那不是「找不回」，不该提示
        if (!present && (info.type === 'delete' || info.type === 'move')) {
          showToast('文件已取回原位置；重新扫描来源后它会回到列表', 'info');
        }
        return;
      }

      removedRef.current.delete(from);
      importedPathsRef.current?.add(from);
      scheduleAfterExit(() => {
        setPhotos((prev) => {
          // 同一路径 / 同一条目已经在列表里时不重复添加（例如撤销后重新导入过）
          if (prev.some((photo) => photo.id === original.id || photo.path === from)) return prev;
          return [...prev, { ...original, thumbnail: undefined }];
        });
      });
    },
    [importedPathsRef, photosRef, rekeyImportedPaths, scheduleAfterExit, setPhotos, showToast]
  );

  return { rememberRemoved, applyUndoRestore };
}
