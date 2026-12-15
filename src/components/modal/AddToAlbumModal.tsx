import React, { useMemo } from 'react';
import ModalShell from '@/components/common/ModalShell';
import type { ManualAlbum, Photo } from '@/types';
import { planAddToAlbum } from '@/lib/album/manualAlbums';

interface AddToAlbumModalProps {
  isOpen: boolean;
  /** 本次要加入的照片（选中集；右键单张时为那一条） */
  photos: Photo[];
  albums: ManualAlbum[];
  /** 每本相簿在当前图库里的可见张数（成员可能不在库中，两个数字不同） */
  counts: Record<string, number>;
  onClose: () => void;
  /** 加入指定相簿；已全部在相簿里时由 hook 提示，这里不重复 */
  onAdd: (albumId: string) => void;
  /** 相簿还不存在时，先新建再回来加 */
  onCreate: () => void;
}

/**
 * 「加入相簿」选择器。
 *
 * 每行直接标出「本次会新增几张」：不做这一步，用户在已经装过的相簿上
 * 反复点击也只能得到一句「已经在里面了」，得自己猜哪本才是空的。
 */
const AddToAlbumModal: React.FC<AddToAlbumModalProps> = ({
  isOpen,
  photos,
  albums,
  counts,
  onClose,
  onAdd,
  onCreate,
}) => {
  /** 每本相簿本次实际会新增几张；0 表示全部已在内 */
  const pending = useMemo(() => {
    const map = new Map<string, number>();
    for (const album of albums) {
      map.set(album.id, planAddToAlbum(album, photos)?.changedCount ?? 0);
    }
    return map;
  }, [albums, photos]);

  if (!isOpen) return null;

  const total = photos.length;

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      zIndex={70}
      ariaLabel="加入相簿"
      panelClassName="bg-[var(--bg-elevated)] backdrop-blur-xl rounded-2xl shadow-2xl w-[440px] max-w-[90vw] max-h-[80vh] overflow-hidden border border-[var(--border-default)] animate-scaleIn flex flex-col"
    >
      <div className="px-6 py-5 border-b border-[var(--border-subtle)]">
        <h3 className="text-lg font-semibold text-[var(--text-primary)]">把 {total} 项加入相簿</h3>
        <p className="text-body-lg text-[var(--text-tertiary)] mt-1">
          相簿是虚拟集合，照片不会被移动；加入后可随时移出。
        </p>
      </div>

      <div className="flex-1 overflow-y-auto p-3">
        {albums.length === 0 ? (
          <div className="px-3 py-8 text-center">
            <p className="text-body-lg text-[var(--text-secondary)]">还没有手动相簿</p>
            <p className="mt-1 text-caption text-[var(--text-quaternary)]">
              先建一本，再把这些照片放进去。
            </p>
          </div>
        ) : (
          <ul className="space-y-0.5">
            {albums.map((album) => {
              const added = pending.get(album.id) ?? 0;
              const allInside = added === 0;
              return (
                <li key={album.id}>
                  <button
                    type="button"
                    onClick={() => {
                      onAdd(album.id);
                      onClose();
                    }}
                    disabled={allInside}
                    title={
                      allInside ? '所选照片都已在本书中' : `新增 ${added} 张到「${album.name}」`
                    }
                    className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors duration-150 ${
                      allInside
                        ? 'cursor-default opacity-50'
                        : 'hover:bg-[var(--bg-glass-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgba(var(--accent-blue-rgb),0.45)]'
                    }`}
                  >
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--bg-input)] text-[var(--text-tertiary)]">
                      <svg
                        className="h-4 w-4"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <rect x="3" y="5" width="18" height="14" rx="2.5" />
                        <path d="M3 9h18" />
                      </svg>
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-body-lg font-medium text-[var(--text-primary)]">
                        {album.name}
                      </span>
                      <span className="block text-micro text-[var(--text-quaternary)]">
                        {counts[album.id] ?? 0} 张在库中
                      </span>
                    </span>
                    <span
                      className={`shrink-0 font-numeric text-caption tabular-nums ${
                        allInside ? 'text-[var(--text-quaternary)]' : 'text-[var(--accent-blue)]'
                      }`}
                    >
                      {allInside ? '已在内' : `+${added}`}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="border-t border-[var(--border-subtle)] px-6 py-4 flex items-center justify-between">
        <button
          type="button"
          onClick={() => {
            onClose();
            onCreate();
          }}
          className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-caption font-medium text-[var(--accent-blue)] transition-colors duration-150 hover:bg-[rgba(var(--accent-blue-rgb),0.14)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgba(var(--accent-blue-rgb),0.45)]"
        >
          <svg
            className="h-3.5 w-3.5"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            strokeWidth="2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M12 5v14M5 12h14" />
          </svg>
          新建相簿
        </button>
        <button
          type="button"
          onClick={onClose}
          className="px-4 py-1.5 text-caption font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-glass-hover)] rounded-lg transition-colors"
        >
          取消
        </button>
      </div>
    </ModalShell>
  );
};

export default AddToAlbumModal;
