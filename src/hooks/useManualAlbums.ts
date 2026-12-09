/**
 * 手动相簿的状态与写入（F1）。
 *
 * 纯逻辑在 lib/album/manualAlbums（可测），这里只负责三件事：
 * 维护 state、落盘、把结果说给用户听（含撤销）。
 *
 * 落盘口径与智能相簿一致：`manualAlbums` 是 config 的顶层字段，
 * 一次操作一次写盘，不逐张写 —— 100 张加入相簿只产生一次 IPC。
 */

import { useCallback, useMemo, type Dispatch, type SetStateAction } from 'react';
import type { ManualAlbum, Photo, SmartAlbum } from '@/types';
import type { ToastAction, ToastType } from '@/types/toast';
import { savePersistedConfig } from '@/lib/persistence/persistence';
import {
  addKeysToAlbum,
  isAlbumNameConflict,
  memberKeyOf,
  moveManualAlbum,
  planAddToAlbum,
  planRemoveFromAlbum,
  removeKeysFromAlbum,
  renameManualAlbum,
  revertMembership,
} from '@/lib/album/manualAlbums';

export interface UseManualAlbumsParams {
  /** 当前图库（用于算每本相簿的命中数、以及把照片加入相簿） */
  photos: Photo[];
  albums: ManualAlbum[];
  setAlbums: Dispatch<SetStateAction<ManualAlbum[]>>;
  /** 智能相簿：与手动相簿共用一个名字空间，保存 / 改名时一起查重 */
  smartAlbums: SmartAlbum[];
  showToast: (message: string, type?: ToastType, action?: ToastAction) => void;
}

export interface ManualAlbumsResult {
  albums: ManualAlbum[];
  setAlbums: Dispatch<SetStateAction<ManualAlbum[]>>;
  /** 每本相簿在当前图库里实际能看到多少张（成员可能不在库中） */
  counts: Record<string, number>;
  /** 新建空相簿；重名或空名返回 null */
  createAlbum: (name: string) => ManualAlbum | null;
  /** 重命名；重名 / 空名 / 找不到返回 false */
  renameAlbum: (id: string, name: string) => boolean;
  /** 删除（调用方负责二次确认）；可撤销 */
  deleteAlbum: (id: string) => void;
  /** 在侧栏里上移 / 下移 */
  moveAlbum: (id: string, offset: -1 | 1) => void;
  /** 把照片加入相簿；返回实际新增张数 */
  addToAlbum: (albumId: string, photos: readonly Photo[]) => number;
  /** 从相簿移出；返回实际移出张数 */
  removeFromAlbum: (albumId: string, photos: readonly Photo[]) => number;
}

const persist = (albums: ManualAlbum[]) => {
  void savePersistedConfig({ manualAlbums: albums });
};

export function useManualAlbums({
  photos,
  albums,
  setAlbums,
  smartAlbums,
  showToast,
}: UseManualAlbumsParams): ManualAlbumsResult {
  /**
   * 每本相簿的命中数：一次遍历图库建「内容指纹 → 份数」，再按成员累加。
   * 不逐本 filter：几十本相簿 × 几万张照片会变成几次全库扫描。
   */
  const counts = useMemo(() => {
    const present = new Map<string, number>();
    for (const photo of photos) {
      const key = memberKeyOf(photo);
      present.set(key, (present.get(key) ?? 0) + 1);
    }
    const result: Record<string, number> = {};
    for (const album of albums) {
      let total = 0;
      for (const key of album.itemKeys) total += present.get(key) ?? 0;
      result[album.id] = total;
    }
    return result;
  }, [albums, photos]);

  const createAlbum = useCallback(
    (name: string): ManualAlbum | null => {
      const trimmed = name.trim();
      if (!trimmed) return null;
      if (isAlbumNameConflict(albums, smartAlbums, trimmed)) {
        showToast(`已有同名相簿「${trimmed}」，换一个名字吧`, 'warning');
        return null;
      }
      const album: ManualAlbum = {
        id: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: trimmed,
        itemKeys: [],
        createdAt: Date.now(),
      };
      const next = [...albums, album];
      setAlbums(next);
      persist(next);
      // 侧栏立刻多出一本相簿，不再另发一条「已新建」—— 看得见的结果不必再说一遍
      return album;
    },
    [albums, setAlbums, showToast, smartAlbums]
  );

  const renameAlbum = useCallback(
    (id: string, name: string): boolean => {
      const trimmed = name.trim();
      const current = albums.find((album) => album.id === id);
      if (!trimmed || !current) return false;
      if (current.name === trimmed) return true;
      if (isAlbumNameConflict(albums, smartAlbums, trimmed, id)) {
        showToast(`已有同名相簿「${trimmed}」，换一个名字吧`, 'warning');
        return false;
      }
      const next = albums.map((album) =>
        album.id === id ? renameManualAlbum(album, trimmed) : album
      );
      setAlbums(next);
      persist(next);
      return true;
    },
    [albums, setAlbums, showToast, smartAlbums]
  );

  const deleteAlbum = useCallback(
    (id: string) => {
      const removed = albums.find((album) => album.id === id);
      if (!removed) return;
      const next = albums.filter((album) => album.id !== id);
      setAlbums(next);
      persist(next);
      const count = removed.itemKeys.length;
      showToast(
        count > 0
          ? `已删除相簿「${removed.name}」（${count} 项，照片本身不受影响）`
          : `已删除相簿「${removed.name}」`,
        'info',
        {
          label: '撤销',
          undo: true,
          // 撤销回到原来的位置：先定位它原来在第几位，再插回去
          onClick: () => {
            const index = albums.findIndex((album) => album.id === id);
            const restored = [...next];
            restored.splice(index < 0 ? restored.length : index, 0, removed);
            setAlbums(restored);
            persist(restored);
          },
        }
      );
    },
    [albums, setAlbums, showToast]
  );

  const moveAlbum = useCallback(
    (id: string, offset: -1 | 1) => {
      const next = moveManualAlbum(albums, id, offset);
      setAlbums(next);
      persist(next);
    },
    [albums, setAlbums]
  );

  const addToAlbum = useCallback(
    (albumId: string, targets: readonly Photo[]): number => {
      const album = albums.find((item) => item.id === albumId);
      if (!album || targets.length === 0) return 0;
      const change = planAddToAlbum(album, targets);
      if (!change) {
        showToast(`这些照片已经在「${album.name}」里了`, 'info');
        return 0;
      }
      const next = albums.map((item) =>
        item.id === albumId ? addKeysToAlbum(item, targets.map(memberKeyOf)) : item
      );
      setAlbums(next);
      persist(next);
      showToast(`已把 ${change.changedCount} 张照片加入「${album.name}」`, 'success', {
        label: '撤销',
        undo: true,
        onClick: () => {
          const reverted = revertMembership(next, change);
          setAlbums(reverted);
          persist(reverted);
        },
      });
      return change.changedCount;
    },
    [albums, setAlbums, showToast]
  );

  const removeFromAlbum = useCallback(
    (albumId: string, targets: readonly Photo[]): number => {
      const album = albums.find((item) => item.id === albumId);
      if (!album || targets.length === 0) return 0;
      const change = planRemoveFromAlbum(album, targets);
      if (!change) return 0;
      const next = albums.map((item) =>
        item.id === albumId ? removeKeysFromAlbum(item, targets.map(memberKeyOf)) : item
      );
      setAlbums(next);
      persist(next);
      showToast(
        `已从「${album.name}」移出 ${change.changedCount} 张（照片仍在图库中）`,
        'success',
        {
          label: '撤销',
          undo: true,
          onClick: () => {
            const reverted = revertMembership(next, change);
            setAlbums(reverted);
            persist(reverted);
          },
        }
      );
      return change.changedCount;
    },
    [albums, setAlbums, showToast]
  );

  return {
    albums,
    setAlbums,
    counts,
    createAlbum,
    renameAlbum,
    deleteAlbum,
    moveAlbum,
    addToAlbum,
    removeFromAlbum,
  };
}
