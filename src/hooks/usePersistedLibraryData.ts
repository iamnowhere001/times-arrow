/**
 * 按内容指纹持久化的图库数据 Hook（从 App 抽出）。
 *
 * 收藏 / 标签 / 拍摄时间修正 / AI 结果 / 视频元数据一律以
 * `assetKeyOf(photo)`（内容指纹 fileId）为键，唯一入口见 photoIdentity.ts。
 * 路径不再承载身份：重命名、移动、删除后重新导入都不需要任何迁移逻辑，
 * 标注会随内容自动回到同一张照片上 —— 这正是 v2 数据结构要根治的问题。
 *
 * 唯一仍按路径工作的是 importedPathsRef：它是**会话内去重集合**、不落盘，
 * 所以文件改名 / 移动时仍要跟着改（rekeyImportedPaths）。
 */

import { useCallback, useRef, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { AiCacheEntry, Photo } from '@/types';
import { savePersistedConfig } from '@/lib/persistence/persistence';
import { saveAiCache } from '@/lib/persistence/aiCache';
import { assetKeyOf } from '@/lib/media/photoIdentity';

export interface UsePersistedLibraryDataParams {
  setPhotos: Dispatch<SetStateAction<Photo[]>>;
  /** 照片列表镜像：读取最新条目，避免把 photos 塞进每个 useCallback 的依赖 */
  photosRef: RefObject<Photo[]>;
}

export interface PersistedLibraryDataResult {
  /** 收藏项的内容指纹集合 */
  favoritesRef: RefObject<Set<string>>;
  /** 用户标签：内容指纹 → 标签数组 */
  tagsRef: RefObject<Map<string, string[]>>;
  /** 拍摄时间修正：内容指纹 → 毫秒时间戳 */
  dateOverridesRef: RefObject<Map<string, number>>;
  /** AI 分析结果缓存（内容指纹 → 描述 / 标签），持久化在独立的 ai-cache.json */
  aiCacheRef: RefObject<Map<string, AiCacheEntry>>;
  /** 会话级按路径去重集合（不落盘） */
  importedPathsRef: RefObject<Set<string>>;
  /** 只摘 importedPaths 登记：文件消失后的重新导入需要这条路径空出来 */
  forgetImportedPaths: (paths: Iterable<string>) => void;
  /** 改名 / 移动后同步会话去重集合；持久化标注按内容指纹自动跟随，无需迁移 */
  rekeyImportedPaths: (from: string, to: string) => void;
  /** 批量设置收藏并落盘 */
  setFavorite: (ids: string[], value: boolean) => void;
  toggleFavorite: (id: string) => void;
  /** 更新照片信息（标签 / AI 结果变更时同步落盘） */
  handleUpdatePhoto: (id: string, data: Partial<Photo>) => void;
  /**
   * 应用拍摄时间修正：按内容指纹写入 override 并落盘（不改动原文件）。
   * 返回生效 / 跳过的数量，供调用方决定提示文案 —— ref 的写与落盘的先后
   * 是这里的职责，调用方不需要知道 override 存在哪里。
   */
  applyDateAdjustments: (
    adjustments: Array<{ photo: Photo; timestamp: number }>
  ) => Promise<{ applied: number; skipped: number }>;
}

export function usePersistedLibraryData({
  setPhotos,
  photosRef,
}: UsePersistedLibraryDataParams): PersistedLibraryDataResult {
  // ---- 持久化数据（以内容指纹为键）----
  const favoritesRef = useRef<Set<string>>(new Set());
  const tagsRef = useRef<Map<string, string[]>>(new Map());
  const dateOverridesRef = useRef<Map<string, number>>(new Map());
  const aiCacheRef = useRef<Map<string, AiCacheEntry>>(new Map());
  const importedPathsRef = useRef<Set<string>>(new Set());

  const forgetImportedPaths = useCallback((paths: Iterable<string>) => {
    for (const p of paths) importedPathsRef.current.delete(p);
  }, []);

  /** 会话去重集合跟随路径变化；标注资产不用动 */
  const rekeyImportedPaths = useCallback((from: string, to: string) => {
    if (!from || !to || from === to) return;
    if (importedPathsRef.current.delete(from)) importedPathsRef.current.add(to);
  }, []);

  const setFavorite = useCallback(
    (ids: string[], value: boolean) => {
      if (ids.length === 0) return;
      const idSet = new Set(ids);
      for (const photo of photosRef.current) {
        if (!idSet.has(photo.id)) continue;
        const key = assetKeyOf(photo);
        if (value) favoritesRef.current.add(key);
        else favoritesRef.current.delete(key);
      }
      setPhotos((prev) => prev.map((p) => (idSet.has(p.id) ? { ...p, isFavorite: value } : p)));
      void savePersistedConfig({ favorites: [...favoritesRef.current] });
    },
    [photosRef, setPhotos]
  );

  const toggleFavorite = useCallback(
    (id: string) => {
      const photo = photosRef.current.find((p) => p.id === id);
      if (!photo) return;
      setFavorite([id], !photo.isFavorite);
    },
    [photosRef, setFavorite]
  );

  const handleUpdatePhoto = useCallback(
    (id: string, data: Partial<Photo>) => {
      setPhotos((prev) => prev.map((p) => (p.id === id ? { ...p, ...data } : p)));

      const target = photosRef.current.find((p) => p.id === id);
      if (!target) return;
      const key = assetKeyOf(target);

      if (data.tags !== undefined) {
        if (data.tags.length > 0) tagsRef.current.set(key, data.tags);
        else tagsRef.current.delete(key);
        void savePersistedConfig({ tags: Object.fromEntries(tagsRef.current) });
      }

      // AI 结果存独立的 ai-cache.json：重算代价高但可丢，单独限量
      if (data.aiDescription !== undefined || data.aiTags !== undefined) {
        aiCacheRef.current.set(key, {
          description: data.aiDescription ?? target.aiDescription,
          tags: data.aiTags ?? target.aiTags,
        });
        void saveAiCache(aiCacheRef.current);
      }
    },
    [photosRef, setPhotos]
  );

  /** 拍摄时间修正：写 override → 同步列表 → 落盘；无磁盘路径的条目跳过并计数 */
  const applyDateAdjustments = useCallback(
    async (adjustments: Array<{ photo: Photo; timestamp: number }>) => {
      const byId = new Map<string, number>();
      let applied = 0;
      let skipped = 0;

      for (const { photo, timestamp } of adjustments) {
        if (!photo.fileId && !photo.path) {
          skipped += 1;
          continue;
        }
        dateOverridesRef.current.set(assetKeyOf(photo), timestamp);
        byId.set(photo.id, timestamp);
        applied += 1;
      }

      if (applied > 0) {
        setPhotos((prev) =>
          prev.map((p) => {
            const ts = byId.get(p.id);
            return ts === undefined ? p : { ...p, dateTaken: ts, dateAdjusted: true };
          })
        );
        await savePersistedConfig({ dateOverrides: Object.fromEntries(dateOverridesRef.current) });
      }

      return { applied, skipped };
    },
    [setPhotos]
  );

  return {
    favoritesRef,
    tagsRef,
    dateOverridesRef,
    aiCacheRef,
    importedPathsRef,
    forgetImportedPaths,
    rekeyImportedPaths,
    setFavorite,
    toggleFavorite,
    handleUpdatePhoto,
    applyDateAdjustments,
  };
}
