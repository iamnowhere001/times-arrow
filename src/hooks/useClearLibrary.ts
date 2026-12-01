/**
 * 清空照片列表 Hook（从 App 抽出）。
 *
 * 「清空列表」是跨域复位：照片、选择集、预览、右键菜单、筛选、搜索、来源记录、
 * 路径去重集合、三层缓存、内存与目录监听都要回到初始状态，唯独磁盘文件不动。
 * 这份清单散在组合根里时，加一个缓存就很容易漏掉一条（表现为切库后内存只增不减）；
 * 集中一处后「清空到底意味着什么」有唯一定义。
 *
 * 入口保持「请求 → 确认 → 执行」三段式：侧栏底部与右键菜单共用同一条确认路径。
 */

import type { Dispatch, RefObject, SetStateAction } from 'react';
import { useCallback } from 'react';
import type { LibrarySource, Photo, PhotoFilters } from '@/types';
import type { ToastAction, ToastType } from '@/types/toast';
import type { ModalHandle } from '@/hooks/useAppModals';
import { createEmptyFilters } from '@/lib/filter/filters';
import { savePersistedConfig } from '@/lib/persistence/persistence';
import { releaseMemory } from '@/lib/cache/cacheManager';
import { clearDragThumbnailCache } from '@/lib/cache/dragThumbnail';
import { clearThumbnailCache } from '@/lib/cache/thumbCache';
import { releaseHeicDisplayCache } from '@/lib/heic/heicDisplay';
import { clearImageHashCache } from '@/utils';

export interface UseClearLibraryParams {
  photos: Photo[];
  setPhotos: Dispatch<SetStateAction<Photo[]>>;
  setSelectedIds: Dispatch<SetStateAction<Set<string>>>;
  setQuickLookPhoto: (photo: Photo | null) => void;
  setContextMenu: Dispatch<SetStateAction<{ x: number; y: number; photo?: Photo } | null>>;
  setFilters: Dispatch<SetStateAction<PhotoFilters>>;
  setSearchQuery: Dispatch<SetStateAction<string>>;
  /** 会话级按路径去重集合（不落盘），清空即释放 */
  importedPathsRef: RefObject<Set<string>>;
  /** 常驻来源：清空列表的语义是「重新开始」，来源必须一并清掉 */
  sourcesRef: RefObject<LibrarySource[]>;
  setSources: Dispatch<SetStateAction<LibrarySource[]>>;
  setUnavailableSourcePaths: Dispatch<SetStateAction<Set<string>>>;
  cancelRequestedRef: RefObject<boolean>;
  /** 列表已清空后停掉目录监听，避免外部变动事件打到空列表上 */
  unwatchCurrentDir: () => void;
  showToast: (message: string, type?: ToastType, action?: ToastAction) => void;
  /** 二次确认弹层（开关本身由 useAppModals 拥有） */
  clearListModal: ModalHandle;
}

export interface ClearLibraryResult {
  /** 打开确认框：侧栏底部与右键菜单共用 */
  handleRequestClearList: () => void;
  /** 确认后执行复位 */
  handleConfirmClearList: () => void;
  /** 直接执行（不经确认）：供 ErrorBoundary 兜底的「清空照片列表」按钮使用 */
  handleClearList: () => void;
}

export function useClearLibrary({
  photos,
  setPhotos,
  setSelectedIds,
  setQuickLookPhoto,
  setContextMenu,
  setFilters,
  setSearchQuery,
  importedPathsRef,
  sourcesRef,
  setSources,
  setUnavailableSourcePaths,
  cancelRequestedRef,
  unwatchCurrentDir,
  showToast,
  clearListModal,
}: UseClearLibraryParams): ClearLibraryResult {
  // 清空照片列表：只清空列表与派生缓存，磁盘文件不动
  const handleClearList = useCallback(() => {
    // 释放降级路径（拖放无磁盘路径）创建的 ObjectURL，避免 blob 常驻内存
    photos.forEach((photo) => {
      if (photo.url && photo.url.startsWith('blob:')) {
        URL.revokeObjectURL(photo.url);
      }
    });

    setPhotos([]);
    setSelectedIds(new Set());
    setQuickLookPhoto(null);
    setContextMenu(null);
    setFilters(createEmptyFilters());
    setSearchQuery('');
    importedPathsRef.current.clear();
    // N8：来源记录一并清空 —— 清空列表的语义是「重新开始」，
    // 留下来源会让下次启动又把刚清掉的库恢复回来
    sourcesRef.current = [];
    setSources([]);
    setUnavailableSourcePaths(new Set());
    void savePersistedConfig({ sources: [] });
    clearDragThumbnailCache();
    clearThumbnailCache();
    // HEIC 硬解出来的 blob: 地址也属于「列表的派生缓存」，一并撤销
    releaseHeicDisplayCache();
    // 列表清空后指纹也失去意义，一并释放（否则切库后缓存只增不减）
    clearImageHashCache();
    cancelRequestedRef.current = false;
    releaseMemory('soft', 'clear-list');
    // 列表已清空：停掉目录监听，避免外部变动事件打到空列表上产生噪音提示
    unwatchCurrentDir();
    showToast('已清空照片列表', 'info');
    // oxlint-disable-next-line react-hooks/exhaustive-deps — 其余调用均为稳定 setter / ref，读取 .current 不构成 stale 风险
  }, [photos, showToast, unwatchCurrentDir]);

  // 入口只负责「请求」，确认与执行分开走
  const handleRequestClearList = clearListModal.open;
  const handleConfirmClearList = useCallback(() => {
    clearListModal.close();
    handleClearList();
  }, [clearListModal, handleClearList]);

  return { handleRequestClearList, handleConfirmClearList, handleClearList };
}
