/**
 * 相簿弹窗域：新建手动相簿、把照片加入相簿、手动 / 智能相簿共用的删除确认框，
 * 以及把选中项拖到侧栏相簿行上的落点处理。
 *
 * 为什么从 App 组合根里移出来：这些状态与动作只服务相簿弹窗之间的衔接
 * （「从加入相簿里新建」→ 建完自动加入；「删除前先确认」），不参与图库派生数据，
 * 却让 App 里多出十几个 setter / useCallback。写入本身仍走 useSmartAlbums /
 * useManualAlbums 提供的动作，这里只负责弹窗态与调用顺序。
 */

import { useCallback, useRef, useState } from 'react';
import type { ManualAlbum, Photo, SmartAlbum } from '@/types';
import type { ToastType } from '@/types/toast';
import type { AppModals } from './useAppModals';

/** 删除确认框的目标：手动与智能相簿共用同一个确认框，文案各自准确 */
export type AlbumPendingDelete =
  | { kind: 'manual'; id: string; name: string; count: number }
  | { kind: 'smart'; id: string; name: string };

export interface UseAlbumDialogsParams {
  modals: Pick<AppModals, 'saveAlbum' | 'albumName' | 'addToAlbum'>;
  manualAlbums: ManualAlbum[];
  manualAlbumCounts: Record<string, number>;
  smartAlbums: SmartAlbum[];
  /** 智能相簿：保存新相簿（重名 / 无效返回 false，弹窗保持打开） */
  handleSaveAlbum: (name: string) => boolean;
  /** 手动相簿：新建空相簿（重名 / 空名返回 null） */
  createManualAlbum: (name: string) => ManualAlbum | null;
  addToAlbum: (albumId: string, photos: readonly Photo[]) => number;
  deleteManualAlbum: (id: string) => void;
  handleDeleteAlbum: (id: string) => void;
  /** 最新照片列表（拖放落点用路径回连条目，避免闭包过期） */
  photosRef: { current: Photo[] };
  showToast: (message: string, type?: ToastType) => void;
}

export interface AlbumDialogsResult {
  /** 保存智能相簿：关闭弹层后交给 useSmartAlbums 的 handleSaveAlbum */
  handleSaveAlbumAndClose: (name: string) => void;
  /** 打开「新建相簿」命名弹窗 */
  openAlbumNameCreate: () => void;
  /** 从「加入相簿」弹窗转到新建：建完自动把刚才选的照片放进去 */
  openAlbumNameCreateForAdd: () => void;
  /** 提交新相簿名；返回 false 让弹窗保持打开（重名 / 空名） */
  handleCreateManualAlbum: (name: string) => boolean;
  openAddToAlbum: (targets: Photo[]) => void;
  albumPendingDelete: AlbumPendingDelete | null;
  handleDeleteManualAlbum: (id: string) => void;
  handleRequestDeleteSmartAlbum: (id: string) => void;
  handleConfirmDeleteAlbum: () => void;
  cancelDeleteAlbum: () => void;
  handleDropPhotosToAlbum: (filePaths: string[], albumId: string) => void;
  addToAlbumPhotos: Photo[];
}

export function useAlbumDialogs({
  modals,
  manualAlbums,
  manualAlbumCounts,
  smartAlbums,
  handleSaveAlbum,
  createManualAlbum,
  addToAlbum,
  deleteManualAlbum,
  handleDeleteAlbum,
  photosRef,
  showToast,
}: UseAlbumDialogsParams): AlbumDialogsResult {
  const { saveAlbum, albumName, addToAlbum: addToAlbumModal } = modals;

  const handleSaveAlbumAndClose = useCallback(
    (name: string) => {
      // 重名 / 无效时 hook 返回 false，弹窗保持打开让用户改名字
      if (!handleSaveAlbum(name)) return;
      saveAlbum.close();
    },
    [handleSaveAlbum, saveAlbum]
  );

  /**
   * 「从加入相簿弹窗里新建」的一次性意图。
   *
   * 不记这一位的话，用户在「加入相簿」里点「新建相簿」、建完还得再走一遍加入流程 ——
   * 他刚才已经选过照片了，这个中间步骤是凭空多出来的。
   */
  const [pendingCreateForAdd, setPendingCreateForAdd] = useState(false);

  /**
   * 待加入相簿的照片快照。
   * 在打开弹窗的那一刻取，而不是渲染时重算 —— 弹窗打开期间右键菜单已关闭，
   * 现场的选中集可能已经变了，重算会悄悄换掉用户确认过的目标。
   * 同步留一份 ref：新建相簿成功后要立刻用，而那时闭包里的 state 可能还没更新。
   */
  const [addToAlbumPhotos, setAddToAlbumPhotos] = useState<Photo[]>([]);
  const addToAlbumPhotosRef = useRef<Photo[]>([]);

  const openAlbumNameCreate = useCallback(() => {
    setPendingCreateForAdd(false);
    albumName.open();
  }, [albumName]);

  const openAlbumNameCreateForAdd = useCallback(() => {
    setPendingCreateForAdd(true);
    albumName.open();
  }, [albumName]);

  const handleCreateManualAlbum = useCallback(
    (name: string): boolean => {
      const album = createManualAlbum(name);
      if (!album) return false;
      if (pendingCreateForAdd) {
        setPendingCreateForAdd(false);
        addToAlbum(album.id, addToAlbumPhotosRef.current);
      }
      return true;
    },
    [addToAlbum, createManualAlbum, pendingCreateForAdd]
  );

  const openAddToAlbum = useCallback(
    (targets: Photo[]) => {
      if (targets.length === 0) {
        showToast('请先选择要加入相簿的照片', 'info');
        return;
      }
      addToAlbumPhotosRef.current = targets;
      setAddToAlbumPhotos(targets);
      addToAlbumModal.open();
    },
    [addToAlbumModal, showToast]
  );

  const [albumPendingDelete, setAlbumPendingDelete] = useState<AlbumPendingDelete | null>(null);

  const handleDeleteManualAlbum = useCallback(
    (id: string) => {
      const album = manualAlbums.find((item) => item.id === id);
      if (!album) return;
      setAlbumPendingDelete({
        kind: 'manual',
        id,
        name: album.name,
        count: manualAlbumCounts[id] ?? 0,
      });
    },
    [manualAlbumCounts, manualAlbums]
  );

  /**
   * 智能相簿删除也走确认。
   * 删除会改写筛选上下文，且没有撤销 —— 与手动相簿的「先确认再删」保持一致。
   */
  const handleRequestDeleteSmartAlbum = useCallback(
    (id: string) => {
      const album = smartAlbums.find((item) => item.id === id);
      if (!album) return;
      setAlbumPendingDelete({ kind: 'smart', id, name: album.name });
    },
    [smartAlbums]
  );

  const handleConfirmDeleteAlbum = useCallback(() => {
    if (!albumPendingDelete) return;
    if (albumPendingDelete.kind === 'manual') deleteManualAlbum(albumPendingDelete.id);
    else handleDeleteAlbum(albumPendingDelete.id);
    setAlbumPendingDelete(null);
  }, [albumPendingDelete, deleteManualAlbum, handleDeleteAlbum]);

  const cancelDeleteAlbum = useCallback(() => setAlbumPendingDelete(null), []);

  /**
   * 相簿行的落点：把拖过来的照片加入该手动相簿。
   * 与侧栏树落点同一份路径 → 条目回连；标注仍按内容指纹记录，入簿只写成员表。
   */
  const handleDropPhotosToAlbum = useCallback(
    (filePaths: string[], albumId: string) => {
      const byPath = new Map(photosRef.current.map((p) => [p.path, p]));
      const targets = filePaths
        .map((path) => byPath.get(path))
        .filter((p): p is Photo => Boolean(p));
      if (targets.length === 0) {
        showToast('拖过来的项目不在当前列表中，无法加入相簿', 'info');
        return;
      }
      addToAlbum(albumId, targets);
    },
    [addToAlbum, photosRef, showToast]
  );

  return {
    handleSaveAlbumAndClose,
    openAlbumNameCreate,
    openAlbumNameCreateForAdd,
    handleCreateManualAlbum,
    openAddToAlbum,
    albumPendingDelete,
    handleDeleteManualAlbum,
    handleRequestDeleteSmartAlbum,
    handleConfirmDeleteAlbum,
    cancelDeleteAlbum,
    handleDropPhotosToAlbum,
    addToAlbumPhotos,
  };
}
