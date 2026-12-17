/**
 * 挑片会话（从 App 抽出）。
 *
 * 一轮挑片的状态全部是会话内的：是否在挑片、哪些标了待删、看过哪些、删了几张、
 * 结束时给用户的总结数据。它们只在 QuickLook 与总结弹窗之间流动，不需要跨树共享，
 * 所以做成 Hook 而不是领域 store —— store 是给「多处读取」的状态用的。
 *
 * 删除不是这里实现的：标记完仍然交给 `useFileOperations` 的废纸篓链路，
 * 失败项保留标记，保证「可取消、可恢复」。
 */

import { useCallback, useEffect, useState } from 'react';
import { Photo } from '@/types';
import {
  buildCullingGroups,
  buildCullingSummary,
  markForDelete,
  markManyForDelete,
  pickNextAfterRemoval,
  unmarkForDelete,
  type CullingSummary,
} from '@/lib/culling/culling';

/** 挑片总结的展示数据：纯统计 + 两个动作需要的上下文 */
export interface CullingSummaryData extends CullingSummary {
  /** 退出时仍标记待删的照片，供「删除 N 张」使用 */
  pendingPhotos: Photo[];
  /** 最后看的那张，供「继续挑片」从下一张开始 */
  lastPhotoId: string | null;
}

export interface UseCullingSessionParams {
  photos: Photo[];
  /** 当前视图展示的照片：挑片范围与「继续挑片」的起点都按它算 */
  visiblePhotos: Photo[];
  selectedIds: Set<string>;
  quickLookPhoto: Photo | null;
  quickLookIndex: number;
  quickLookList: Photo[];
  setQuickLookPhoto: (photo: Photo | null) => void;
  handleQuickLookNext: () => void;
  /** 废纸篓删除唯一入口（来自 useFileOperations） */
  handleDeleteTargets: (targets: Photo[]) => Promise<{
    deletedIds: Set<string>;
    failedPhotos: Photo[];
  }>;
  cullingSummaryModal: { open: () => void; close: () => void };
  isDuplicateDetectorOpen: boolean;
  onExitDuplicates: () => void;
  /** 总结里的「去清理重复照片」入口 */
  onCheckDuplicates: () => void;
}

export interface CullingSessionResult {
  isCulling: boolean;
  cullingMarkedIds: Set<string>;
  cullingSummaryData: CullingSummaryData | null;
  /** 本轮挑片开始时间（节奏与剩余时间估算的基准） */
  cullingStartedAt: number;
  handleStartCulling: () => void;
  /** 关闭全屏预览：挑片中先收尾总结，否则只关预览 */
  handleCloseQuickLook: () => void;
  handleCullingMark: () => void;
  /** Shift+X：标记当前到所在日期 / 连拍组末尾 */
  handleCullingMarkRange: () => void;
  handleCullingUnmark: () => void;
  /** 待删篮里点某张：撤销那一张的标记 */
  handleCullingUnmarkId: (id: string) => void;
  handleCullingCommit: () => void;
  closeCullingSummary: () => void;
  handleSummaryContinue: () => void;
  handleSummaryDeleteMarks: () => void;
  /** 重复检测页的「去挑片」：先退出整页视图，等图库接手后再进入 */
  handleDuplicatesToCulling: () => void;
  handleSummaryCleanDuplicates: () => void;
}

export function useCullingSession({
  photos,
  visiblePhotos,
  selectedIds,
  quickLookPhoto,
  quickLookIndex,
  quickLookList,
  setQuickLookPhoto,
  handleQuickLookNext,
  handleDeleteTargets,
  cullingSummaryModal,
  isDuplicateDetectorOpen,
  onExitDuplicates,
  onCheckDuplicates,
}: UseCullingSessionParams): CullingSessionResult {
  // 挑片模式：标记只存会话内；删除仍走 useFileOperations 的废纸篓链路
  const [isCulling, setIsCulling] = useState(false);
  const [cullingMarkedIds, setCullingMarkedIds] = useState<Set<string>>(new Set());
  const [cullingSeenIds, setCullingSeenIds] = useState<Set<string>>(new Set());
  const [cullingDeletedCount, setCullingDeletedCount] = useState(0);
  const [cullingTotal, setCullingTotal] = useState(0);
  const [cullingStartedAt, setCullingStartedAt] = useState(0);
  const [cullingSummaryData, setCullingSummaryData] = useState<CullingSummaryData | null>(null);
  const [pendingCullingAfterDuplicates, setPendingCullingAfterDuplicates] = useState(false);

  // 记录本轮真正看过的照片：总结里的「已看」按去重后的实际浏览算，
  // 不用索引位置估算（跳着看 / 回看都不该重复计数）。
  useEffect(() => {
    if (!isCulling || !quickLookPhoto) return;
    setCullingSeenIds((prev) => {
      if (prev.has(quickLookPhoto.id)) return prev;
      const next = new Set(prev);
      next.add(quickLookPhoto.id);
      return next;
    });
  }, [isCulling, quickLookPhoto]);

  /** 进入挑片：只重置会话状态，从指定照片开始 */
  const startCullingAt = useCallback(
    (start: Photo) => {
      setCullingMarkedIds(new Set());
      setCullingSeenIds(new Set());
      setCullingDeletedCount(0);
      setCullingTotal(visiblePhotos.length);
      setCullingStartedAt(Date.now());
      setIsCulling(true);
      setQuickLookPhoto(start);
    },
    [setQuickLookPhoto, visiblePhotos.length]
  );

  /**
   * 进入挑片：过当前视图；有选中时直接从所选第一张开始。
   * 不固定翻页快照，收藏与删除都按最新的 photos 状态反映。
   */
  const handleStartCulling = useCallback(() => {
    const selected =
      selectedIds.size > 0 ? photos.filter((photo) => selectedIds.has(photo.id)) : [];
    const start =
      selected.length > 0 && visiblePhotos.some((photo) => photo.id === selected[0].id)
        ? selected[0]
        : visiblePhotos[0];
    if (!start) return;
    startCullingAt(start);
  }, [photos, selectedIds, startCullingAt, visiblePhotos]);

  /** 关闭总结：数据清掉，避免下次打开时闪一帧旧数字 */
  const closeCullingSummary = useCallback(() => {
    cullingSummaryModal.close();
    setCullingSummaryData(null);
  }, [cullingSummaryModal]);

  /**
   * 结束一轮挑片：先记录结果，再复位会话状态。
   *
   * 有「待删」时把标记照片一起带进总结 —— 直接退出会丢失标记，
   * 总结里必须给用户一个明确的处置入口（删除 / 放弃 / 返回挑片）。
   */
  const finishCulling = useCallback(
    (options?: {
      deletedIds?: ReadonlySet<string>;
      pendingPhotos?: Photo[];
      lastPhotoId?: string | null;
    }) => {
      const pendingPhotos = options?.pendingPhotos ?? [];
      const summary = buildCullingSummary({
        seenIds: cullingSeenIds,
        photos,
        deletedIds: options?.deletedIds,
        deletedBefore: cullingDeletedCount,
        pendingMarks: pendingPhotos.length,
        total: cullingTotal,
      });
      // 一张都没看就退出（例如误触 C 后马上 Esc）不出总结，避免空弹窗
      if (summary.seen > 0) {
        setCullingSummaryData({
          ...summary,
          pendingPhotos,
          lastPhotoId: options?.lastPhotoId ?? quickLookPhoto?.id ?? null,
        });
        cullingSummaryModal.open();
      }
      setIsCulling(false);
      setCullingMarkedIds(new Set());
      setCullingSeenIds(new Set());
      setCullingDeletedCount(0);
      setCullingTotal(0);
      setCullingStartedAt(0);
      setQuickLookPhoto(null);
    },
    [
      cullingDeletedCount,
      cullingSeenIds,
      cullingSummaryModal,
      cullingTotal,
      photos,
      quickLookPhoto,
      setQuickLookPhoto,
    ]
  );

  const handleCloseQuickLook = useCallback(() => {
    if (isCulling) {
      const pendingPhotos = quickLookList.filter((photo) => cullingMarkedIds.has(photo.id));
      finishCulling({ pendingPhotos, lastPhotoId: quickLookPhoto?.id ?? null });
      return;
    }
    setQuickLookPhoto(null);
  }, [
    cullingMarkedIds,
    finishCulling,
    isCulling,
    quickLookList,
    quickLookPhoto,
    setQuickLookPhoto,
  ]);

  /** X：标记当前并前进（到末尾就停在最后一张） */
  const handleCullingMark = useCallback(() => {
    if (!quickLookPhoto) return;
    setCullingMarkedIds((prev) => markForDelete(prev, quickLookPhoto.id));
    if (quickLookIndex >= 0 && quickLookIndex < quickLookList.length - 1) handleQuickLookNext();
  }, [handleQuickLookNext, quickLookIndex, quickLookList.length, quickLookPhoto]);

  /** Shift+X：标记当前到所在组（当天或一段连拍）的末尾，然后跳到下一组 */
  const handleCullingMarkRange = useCallback(() => {
    if (!quickLookPhoto) return;
    const index = quickLookList.findIndex((photo) => photo.id === quickLookPhoto.id);
    if (index < 0) return;
    const group = buildCullingGroups(quickLookList).find(
      (range) => index >= range.start && index <= range.end
    );
    const end = group ? group.end : index;
    const ids = quickLookList.slice(index, end + 1).map((photo) => photo.id);
    setCullingMarkedIds((prev) => markManyForDelete(prev, ids));
    const next = end + 1 < quickLookList.length ? quickLookList[end + 1] : null;
    if (next) setQuickLookPhoto(next);
  }, [quickLookList, quickLookPhoto, setQuickLookPhoto]);

  /** Z：撤销当前这张的待删标记 */
  const handleCullingUnmark = useCallback(() => {
    if (!quickLookPhoto) return;
    setCullingMarkedIds((prev) => unmarkForDelete(prev, quickLookPhoto.id));
  }, [quickLookPhoto]);

  /** 待删篮里点某一张：只撤销那一张的标记 */
  const handleCullingUnmarkId = useCallback((id: string) => {
    setCullingMarkedIds((prev) => unmarkForDelete(prev, id));
  }, []);

  /** ⌘⌫：一次删除全部标记；失败项保留标记，全部删完则进入总结 */
  const handleCullingCommit = useCallback(async () => {
    if (!quickLookPhoto || cullingMarkedIds.size === 0) return;
    const targets = quickLookList.filter((photo) => cullingMarkedIds.has(photo.id));
    if (targets.length === 0) return;
    const result = await handleDeleteTargets(targets);
    const remaining = result.failedPhotos.filter((photo) => cullingMarkedIds.has(photo.id));
    setCullingMarkedIds(new Set(remaining.map((photo) => photo.id)));
    const nextId = pickNextAfterRemoval(
      quickLookList.map((photo) => photo.id),
      quickLookPhoto.id,
      result.deletedIds
    );
    const next = nextId ? (quickLookList.find((photo) => photo.id === nextId) ?? null) : null;
    if (next) {
      setCullingDeletedCount((prev) => prev + result.deletedIds.size);
      setQuickLookPhoto(next);
    } else {
      finishCulling({
        deletedIds: result.deletedIds,
        pendingPhotos: remaining,
        lastPhotoId: quickLookPhoto.id,
      });
    }
  }, [
    cullingMarkedIds,
    finishCulling,
    handleDeleteTargets,
    quickLookList,
    quickLookPhoto,
    setQuickLookPhoto,
  ]);

  /** 总结 → 继续挑片：从最后看的那张的下一张开始，看完一轮回到开头 */
  const handleSummaryContinue = useCallback(() => {
    const lastId = cullingSummaryData?.lastPhotoId ?? null;
    const index = lastId ? visiblePhotos.findIndex((photo) => photo.id === lastId) : -1;
    const next = index >= 0 ? (visiblePhotos[index + 1] ?? visiblePhotos[0]) : visiblePhotos[0];
    closeCullingSummary();
    if (next) startCullingAt(next);
  }, [closeCullingSummary, cullingSummaryData, startCullingAt, visiblePhotos]);

  /** 总结 → 删除剩余标记：仍走废纸篓链路，Toast 与撤销由 handleDeleteTargets 统一给出 */
  const handleSummaryDeleteMarks = useCallback(async () => {
    const targets = cullingSummaryData?.pendingPhotos ?? [];
    closeCullingSummary();
    if (targets.length === 0) return;
    await handleDeleteTargets(targets);
  }, [closeCullingSummary, cullingSummaryData, handleDeleteTargets]);

  /**
   * 从「重复照片」的「去挑片」回来：先退出整页视图，等图库重新接手后再进入挑片，
   * 否则 QuickLook 的翻页范围仍会按重复分组计算。
   */
  useEffect(() => {
    if (!pendingCullingAfterDuplicates || isDuplicateDetectorOpen) return;
    setPendingCullingAfterDuplicates(false);
    handleStartCulling();
  }, [handleStartCulling, isDuplicateDetectorOpen, pendingCullingAfterDuplicates]);

  const handleDuplicatesToCulling = useCallback(() => {
    setPendingCullingAfterDuplicates(true);
    onExitDuplicates();
  }, [onExitDuplicates]);

  /** 总结 → 去清理重复照片：挑片与去重是整理链路的相邻两步 */
  const handleSummaryCleanDuplicates = useCallback(() => {
    closeCullingSummary();
    onCheckDuplicates();
  }, [closeCullingSummary, onCheckDuplicates]);

  return {
    isCulling,
    cullingMarkedIds,
    cullingSummaryData,
    cullingStartedAt,
    handleStartCulling,
    handleCloseQuickLook,
    handleCullingMark,
    handleCullingMarkRange,
    handleCullingUnmark,
    handleCullingUnmarkId,
    handleCullingCommit,
    closeCullingSummary,
    handleSummaryContinue,
    handleSummaryDeleteMarks,
    handleDuplicatesToCulling,
    handleSummaryCleanDuplicates,
  };
}
