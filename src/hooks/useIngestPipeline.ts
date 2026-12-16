/**
 * 导入管线 Hook（从 App 抽出）。
 *
 * 负责「把文件登记进图库」的完整链路：
 *   - loading 浮层的状态与延迟显示（小文件夹扫描一瞬间完成，延迟 350ms 出现避免闪一下）；
 *   - 取消链路（主进程 scanId + 渲染层 AbortController 双通道，随时可中断）；
 *   - ingestFiles 统一入库管线（按路径去重、分批提交、进度回调、可取消）；
 *   - 元数据（尺寸 / EXIF / 拍摄时间）批量补齐（节流合并提交，避免大库反复重排）。
 *
 * 目录扫描、来源记录、恢复图库等「编排」逻辑不在这里，见 hooks/useLibraryImport。
 */

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from 'react';
import { logger } from '@/lib/logger';
import { assetKeyOf } from '@/lib/media/photoIdentity';
import { annotationPatch } from '@/lib/media/photoAnnotations';
import {
  EMPTY_INGEST_OUTCOME,
  mergeIngestOutcome,
  summarizeIngest,
  type IngestOutcome,
} from '@/lib/ui/ingestSummary';
import { AiCacheEntry, Photo } from '@/types';
import type { ToastAction, ToastType } from '@/types/toast';
import { finishActivity, reportActivity } from '@/lib/state/activity';
import { mapWithConcurrency, mediaKindOf, mediaMimeType, pmFileUrl } from '@/utils';

export interface UseIngestPipelineParams {
  setPhotos: Dispatch<SetStateAction<Photo[]>>;
  /** 拍摄时间修正：入库与元数据补齐时优先于 EXIF */
  dateOverridesRef: RefObject<Map<string, number>>;
  favoritesRef: RefObject<Set<string>>;
  tagsRef: RefObject<Map<string, string[]>>;
  aiCacheRef: RefObject<Map<string, AiCacheEntry>>;
  /** 已导入路径集合：入库去重的依据 */
  importedPathsRef: RefObject<Set<string>>;
  /** 提示出口：一次导入手势的汇总结果由这里发出（见 lib/ui/ingestSummary） */
  showToast: (message: string, type?: ToastType, action?: ToastAction) => void;
}

export interface IngestPipelineResult {
  loading: boolean;
  loadingProgress: number;
  loadingTotal: number;
  loadingCurrentFile: string;
  /** 遮罩承载的操作类型：只影响取消按钮与取消提示的文案（导入 / 恢复上次的图库） */
  loadingKind: 'import' | 'restore';
  /** 立即显示遮罩（拖拽降级路径直接置位，不走延迟） */
  setLoading: Dispatch<SetStateAction<boolean>>;
  setLoadingProgress: Dispatch<SetStateAction<number>>;
  setLoadingTotal: Dispatch<SetStateAction<number>>;
  setLoadingCurrentFile: Dispatch<SetStateAction<string>>;
  setLoadingKind: Dispatch<SetStateAction<'import' | 'restore'>>;
  /** 进行中的目录扫描 id（主进程侧取消用） */
  activeScanIdRef: RefObject<string | null>;
  /**
   * 登记一个并发扫描 id，返回释放函数。
   * 恢复图库会并发扫描多个来源，取消时必须把每一个都通知主进程停下。
   */
  trackScan: (scanId: string) => () => void;
  /** 用户是否请求取消：分批入库在各批边界据此停下 */
  cancelRequestedRef: RefObject<boolean>;
  /** 延迟显示 loading 遮罩（避免小文件夹「闪一下」） */
  showLoadingSoon: () => void;
  /** 取消尚未显示的 loading 定时器 */
  cancelShowLoading: () => void;
  clearLoading: () => void;
  /**
   * 一次拖放 / 一次导入可能同时走「文件」「文件夹」「仅预览」几条异步分支：
   * 计数归零才收起遮罩，也才把这次手势的结果汇总成**一条**提示。
   */
  beginDropWork: () => void;
  endDropWork: () => void;
  /**
   * 把某条分支的结果并进当前手势的累加器。
   *
   * 手势进行中只累加不发声；`endDropWork` 归零时统一压成一条
   * （规则见 lib/ui/ingestSummary）。没有手势在进行时立即出声 ——
   * 恢复图库这类不在手势里的链路仍能照常提示。
   */
  reportIngest: (partial: Partial<IngestOutcome>) => void;
  /** 中断进行中的「扫描 + 入库」：主进程停止扫描，渲染进程停止分批提交 */
  handleCancelLoading: () => void;
  /** 元数据（尺寸 / EXIF / 拍摄时间）批量补齐：主进程一次读取，渲染层按批合并成一次 setState */
  loadMetadata: (targets: Photo[]) => Promise<void>;
  /**
   * 缩略图加载后回报的实测宽高比（宽 / 高）。
   *
   * 入库时 `dimensions` 还没到，网格只能拿兜底比例铺；缩略图一加载就能读到真实形状，
   * 这是**不依赖 IPC 批处理进度**的校正通道 —— 用户滚到哪，哪一片就立刻收敛。
   * 写进 `Photo.gridAspect`（不是 `dimensions`）：缩略图是缩放过的，绝对值不可信。
   */
  noteMeasuredAspect: (id: string, aspect: number) => void;
  /**
   * 统一导入管线：只登记「磁盘路径 + pm:// 原图地址」，返回真正加入列表的条目数。
   *
   * `onIngested` 拿到的是**这一次真正入库的照片**（取消时是已处理的那部分）：
   * 「刚导入的这批」这个会话锚点靠它建立，不需要调用方去比对导入前后的数组。
   * 恢复图库不传它 —— 那是重启重扫，不是一次新的导入批次。
   *
   * `options.countAsImport` 默认 true：把「新增 / 已在列表」报进手势汇总。
   * 恢复图库与目录监听传 false —— 它们不是用户发起的一次导入，
   * 结果也不该以「已加入 N 项」的形式回执（ADR-026）；只有
   * 「算不出内容指纹」这类问题照报，因为文件确实被丢掉了。
   */
  ingestFiles: (
    infos: FileInfo[],
    onProgress?: (done: number, total: number) => void,
    onIngested?: (photos: Photo[]) => void,
    options?: { countAsImport?: boolean }
  ) => Promise<number>;
}

export function useIngestPipeline({
  setPhotos,
  dateOverridesRef,
  favoritesRef,
  tagsRef,
  aiCacheRef,
  importedPathsRef,
  showToast,
}: UseIngestPipelineParams): IngestPipelineResult {
  // Loading state for large file operations
  const [loading, setLoading] = useState(false);
  const [loadingProgress, setLoadingProgress] = useState(0);
  const [loadingTotal, setLoadingTotal] = useState(0);
  const [loadingCurrentFile, setLoadingCurrentFile] = useState('');
  /** 遮罩承载的操作类型：只影响取消按钮与取消提示的文案（导入 / 恢复上次的图库） */
  const [loadingKind, setLoadingKind] = useState<'import' | 'restore'>('import');

  // 导入取消：目录扫描（主进程 scanId）与分批入库（AbortController）都可中断
  const activeScanIdRef = useRef<string | null>(null);
  /** 并发扫描期间的多个 scanId（恢复图库并发扫描各来源时用）；单扫描场景只有一条 */
  const activeScanIdsRef = useRef<Set<string>>(new Set());
  const importAbortRef = useRef<AbortController | null>(null);
  const cancelRequestedRef = useRef(false);

  const clearLoading = useCallback(() => {
    setLoading(false);
    setLoadingProgress(0);
    setLoadingTotal(0);
    setLoadingCurrentFile('');
  }, []);

  // 小文件夹扫描通常一瞬间完成，延迟出现遮罩可避免「闪一下」的糟糕观感
  const loadingTimerRef = useRef<number | null>(null);
  const cancelShowLoading = useCallback(() => {
    if (loadingTimerRef.current !== null) {
      window.clearTimeout(loadingTimerRef.current);
      loadingTimerRef.current = null;
    }
  }, []);
  const showLoadingSoon = useCallback(() => {
    cancelShowLoading();
    loadingTimerRef.current = window.setTimeout(() => {
      loadingTimerRef.current = null;
      setLoading(true);
      setLoadingProgress(0);
      setLoadingTotal(0); // 0 表示「扫描阶段」，进度条展示为不确定态
      // 标题已经写明「正在扫描文件夹」，这里不再重复一句同样的状态
      setLoadingCurrentFile('');
    }, 350);
  }, [cancelShowLoading]);

  useEffect(() => () => cancelShowLoading(), [cancelShowLoading]);

  /**
   * 一次手势（拖放 / 对话框导入 / 点来源）可能同时走几条异步分支。
   * 用计数保证两件事都只在「全部结束」时发生：收起遮罩、汇总提示。
   * 先完成的分支若各自收尾，就会把还在跑的遮罩提前关掉、把同一次导入
   * 拆成好几条提示 —— 那正是提示框显得太多的来源。
   */
  const gestureDepthRef = useRef(0);
  const outcomeRef = useRef<IngestOutcome>(EMPTY_INGEST_OUTCOME);
  /** 最近一次汇总提示文案：完成时作为平台通知的正文（如「已加入 12 项」） */
  const lastIngestSummaryRef = useRef('');

  /** 把累加结果压成一条提示（或什么都不发）；无论发不发都清空累加器 */
  const flushIngestReport = useCallback(() => {
    const outcome = outcomeRef.current;
    outcomeRef.current = EMPTY_INGEST_OUTCOME;
    // 用户主动取消：遮罩收起就是反馈，这批的统计不再有意义
    if (cancelRequestedRef.current) return;
    const summary = summarizeIngest(outcome);
    lastIngestSummaryRef.current = summary?.message ?? '';
    if (summary) showToast(summary.message, summary.type);
  }, [showToast]);

  const reportIngest = useCallback(
    (partial: Partial<IngestOutcome>) => {
      outcomeRef.current = mergeIngestOutcome(outcomeRef.current, partial);
      // 没有手势在进行（如恢复图库）：立刻出声，不要攒着等一个永远不来的收尾
      if (gestureDepthRef.current === 0) flushIngestReport();
    },
    [flushIngestReport]
  );

  const beginDropWork = useCallback(() => {
    gestureDepthRef.current += 1;
    showLoadingSoon();
  }, [showLoadingSoon]);

  const endDropWork = useCallback(() => {
    gestureDepthRef.current = Math.max(0, gestureDepthRef.current - 1);
    if (gestureDepthRef.current > 0) return;
    cancelShowLoading();
    clearLoading();
    flushIngestReport();
  }, [cancelShowLoading, clearLoading, flushIngestReport]);

  /**
   * 登记并发扫描 id：恢复图库会同时扫描多个来源，取消时每个都要通知主进程。
   * 同时维护 activeScanIdRef（最近一个）兼容既有单扫描链路的判断。
   */
  const trackScan = useCallback(
    (scanId: string) => {
      activeScanIdsRef.current.add(scanId);
      activeScanIdRef.current = scanId;
      return () => {
        activeScanIdsRef.current.delete(scanId);
        if (activeScanIdRef.current === scanId) {
          const rest = [...activeScanIdsRef.current];
          activeScanIdRef.current = rest.length > 0 ? rest[rest.length - 1] : null;
        }
      };
    },
    [activeScanIdRef]
  );

  /** 中断进行中的「扫描 + 入库」：主进程停止扫描，渲染进程停止分批提交 */
  const handleCancelLoading = useCallback(() => {
    cancelRequestedRef.current = true;

    const scanIds = new Set(activeScanIdsRef.current);
    const scanId = activeScanIdRef.current;
    if (scanId) scanIds.add(scanId);
    activeScanIdsRef.current.clear();
    activeScanIdRef.current = null;
    if (window.electronAPI) {
      for (const id of scanIds) window.electronAPI.cancelScan(id);
    }

    importAbortRef.current?.abort();
    importAbortRef.current = null;

    cancelShowLoading();
    clearLoading();
    // 取消是用户自己点的，遮罩收起就是反馈，不再补一条「已取消添加」
  }, [cancelShowLoading, clearLoading]);

  /**
   * 把导入 / 恢复遮罩的进度同步到统一活动状态（顶栏指示器 + Dock 进度条 + 完成通知）。
   * detail 只用于本机弹层展示；主进程只收到任务名、0–1 进度与完成摘要。
   */
  const ingestActivityRef = useRef(false);
  useEffect(() => {
    if (loading) {
      ingestActivityRef.current = true;
      lastIngestSummaryRef.current = '';
      reportActivity({
        id: 'ingest',
        kind: 'ingest',
        label: loadingKind === 'restore' ? '恢复图库' : '导入照片',
        detail: loadingCurrentFile || undefined,
        progress: loadingTotal > 0 ? loadingProgress / loadingTotal : null,
        cancel: () => handleCancelLoading(),
      });
      return;
    }
    if (!ingestActivityRef.current) return;
    ingestActivityRef.current = false;
    if (cancelRequestedRef.current) {
      finishActivity('ingest', { state: 'cancelled' });
      return;
    }
    finishActivity('ingest', {
      state: 'done',
      summary:
        lastIngestSummaryRef.current || (loadingKind === 'restore' ? '图库恢复完成' : '导入完成'),
    });
  }, [
    loading,
    loadingKind,
    loadingCurrentFile,
    loadingProgress,
    loadingTotal,
    handleCancelLoading,
  ]);

  // 元数据（尺寸 / EXIF / 拍摄时间）批量补齐：
  // 主进程一次读取返回全部信息，渲染层按批合并成一次 setState
  const loadMetadata = useCallback(
    async (targets: Photo[]) => {
      if (!window.electronAPI || targets.length === 0) return;

      // 节流合并提交：每次 setPhotos 都会触发全量排序 + 分组，
      // 逐小批提交在大库下会产生上百次 O(n log n) 重排。
      const FLUSH_INTERVAL = 400;
      let pending = new Map<string, Partial<Photo>>();
      let scheduled = false;
      let lastFlush = 0;

      const flush = () => {
        scheduled = false;
        lastFlush = Date.now();
        if (pending.size === 0) return;

        const patch = pending;
        pending = new Map();
        setPhotos((prev) =>
          prev.map((p) => {
            const update = patch.get(p.id);
            return update ? { ...p, ...update } : p;
          })
        );
      };

      const scheduleFlush = () => {
        if (scheduled) return;
        scheduled = true;
        const wait = Math.max(0, FLUSH_INTERVAL - (Date.now() - lastFlush));
        window.setTimeout(flush, wait);
      };

      await mapWithConcurrency(targets, 8, async (photo) => {
        if (!photo.path) return;
        try {
          const metaRes = await window.electronAPI.getMetadata(photo.path);
          // 拿不到元数据（未授权 / 已删除 / 解码失败）只是少了几项信息，不打断整批导入
          if (!metaRes.ok) return;
          const meta = metaRes.data;
          if (!meta.dimensions && !meta.dateTaken && !meta.exif) return;

          const updates: Partial<Photo> = {};
          if (meta.dimensions) updates.dimensions = meta.dimensions;
          if (meta.exif) updates.exif = meta.exif;
          // 手动修正过的时间优先于 EXIF，避免被读盘结果覆盖
          const override = dateOverridesRef.current.get(assetKeyOf(photo));
          if (override !== undefined) {
            updates.dateTaken = override;
            updates.dateAdjusted = true;
          } else if (meta.dateTaken) {
            updates.dateTaken = meta.dateTaken;
          }

          pending.set(photo.id, updates);
          scheduleFlush();
        } catch {
          /* 单张失败不影响整体导入 */
        }
      });

      // 收尾：提交剩余更新
      flush();
    },
    [dateOverridesRef, setPhotos]
  );

  /**
   * 缩略图实测比例 → 合并提交。
   *
   * 一屏几十张卡片会几乎同时 load，逐张 setPhotos 等于把整库排序 + 分组跑几十遍；
   * 这里攒 250ms 一次提交，并且对「和已记录值几乎一样」（0.5% 以内）的条目直接跳过 ——
   * 否则虚拟化重挂载会让同一张反复触发，行高抖动看得见。
   */
  const measuredPendingRef = useRef<Map<string, number>>(new Map());
  const measuredTimerRef = useRef<number | null>(null);
  const noteMeasuredAspect = useCallback(
    (id: string, aspect: number) => {
      if (!Number.isFinite(aspect) || aspect <= 0) return;
      measuredPendingRef.current.set(id, aspect);
      if (measuredTimerRef.current !== null) return;
      measuredTimerRef.current = window.setTimeout(() => {
        measuredTimerRef.current = null;
        const patch = measuredPendingRef.current;
        measuredPendingRef.current = new Map();
        if (patch.size === 0) return;
        setPhotos((prev) => {
          let changed = false;
          const next = prev.map((photo) => {
            const value = patch.get(photo.id);
            if (value === undefined) return photo;
            const current = photo.gridAspect;
            if (current && Math.abs(current - value) / value < 0.005) return photo;
            changed = true;
            return { ...photo, gridAspect: value };
          });
          return changed ? next : prev;
        });
      }, 250);
    },
    [setPhotos]
  );

  useEffect(
    () => () => {
      if (measuredTimerRef.current !== null) window.clearTimeout(measuredTimerRef.current);
    },
    []
  );

  // 统一导入管线：
  // 只向主进程索取「磁盘缩略图 + pm:// 原图地址」，不再把整张图片以 base64 读进内存
  // 只登记「磁盘路径 + pm:// 原图地址」，缩略图改为卡片进入视口时按需生成。
  // 这样几万张也能秒级入库，且不会一次性占满 CPU / 磁盘缓存。
  const ingestFiles = useCallback(
    async (
      infos: FileInfo[],
      /** 每批提交后回调（已处理数 / 总数），供遮罩显示真实进度 */
      onProgress?: (done: number, total: number) => void,
      /** 本次真正入库的照片（含取消前已提交的部分），供会话锚点使用 */
      onIngested?: (photos: Photo[]) => void,
      options?: { countAsImport?: boolean }
    ): Promise<number> => {
      if (!infos || infos.length === 0) return 0;
      const countAsImport = options?.countAsImport !== false;

      // 按路径去重，重复打开同一目录时不再产生重复条目
      const fresh = infos.filter((info) => !importedPathsRef.current.has(info.path));
      if (fresh.length === 0) {
        // 一条都没进列表：这里必须留下「为什么」，否则用户会以为导入失败了
        if (countAsImport) reportIngest({ already: infos.length });
        return 0;
      }

      const session = Date.now();
      const controller = new AbortController();
      importAbortRef.current = controller;
      const isCancelled = () => controller.signal.aborted || cancelRequestedRef.current;

      const created: Photo[] = [];
      /** 没有拿到完整元数据的照片（退回 compute-file-ids 的那些）：入库后仍走后台补齐 */
      const metadataFallback: Photo[] = [];
      let missingIdentity = 0;

      /**
       * 按块「准备 → 入库」，而不是先把整库元数据准备完再提交。
       *
       * 两件事一起决定了这条链路的形状：准备（指纹 + 元数据）是一次读盘，
       * 块太大就要等整块读完才有第一批照片；每次 `setPhotos` 又会触发全量排序 / 分组，
       * 块太小则重排次数翻倍。1000 是两端的折中：万张图库的首屏出现时间
       * 不再取决于「整库都读完」。
       */
      const CHUNK_SIZE = 1000;
      const total = fresh.length;

      try {
        for (let offset = 0; offset < total; offset += CHUNK_SIZE) {
          if (isCancelled()) break;
          const chunk = fresh.slice(offset, offset + CHUNK_SIZE);

          // 1) 导入准备：一次读盘同时拿到内容指纹与元数据（尺寸 / EXIF / 拍摄时间）。
          //    头部够用的 JPEG / PNG 不会再被打开第二遍，也不必逐张往返 IPC。
          const prepared = new Map<string, IngestPrepEntry>();
          try {
            const res = await window.electronAPI?.prepareIngest?.(chunk.map((info) => info.path));
            if (res?.ok) {
              for (const [path, entry] of Object.entries(res.data ?? {})) {
                if (entry?.fileId) prepared.set(path, entry);
              }
            }
          } catch (error) {
            logger.warn('导入准备失败，退回逐张元数据链路:', error);
          }
          // 取消后不再提交任何条目：用户看到的数量必须是真实的那部分
          if (isCancelled()) break;

          // 2) 兜底：没有准备结果的文件（主进程旧版本 / 单项失败）仍按内容指纹单独补
          const unprepared = chunk.filter((info) => !prepared.has(info.path));
          if (unprepared.length > 0) {
            let fileIds: Record<string, string> = {};
            try {
              const res = await window.electronAPI?.computeFileIds?.(
                unprepared.map((info) => info.path)
              );
              if (res?.ok) fileIds = res.data ?? {};
            } catch (error) {
              logger.warn('内容指纹计算失败:', error);
            }
            for (const [path, fileId] of Object.entries(fileIds)) {
              prepared.set(path, { fileId });
            }
          }

          // 3) 建条目并提交这一块
          const batch: Photo[] = [];
          for (let i = 0; i < chunk.length; i += 1) {
            const info = chunk[i];
            const entry = prepared.get(info.path);
            /**
             * 没有内容指纹就不入库（AGENTS.md §4.3 / ADR-003）。
             *
             * 旧实现会退化成 `path:<绝对路径>` 冒充身份，后果是一条静默的降级链：
             * 同一张照片日后指纹算成功，fileId 从 `path:…` 变成 16 进制，之前按路径记下的
             * 收藏 / 标签全部失联，迁移器还会把它们当孤儿塞进 `orphans`。
             * 路径不是内容，绝不能进标注命名空间 —— 算不出身份就明确告诉用户，
             * 而不是先塞一个假身份进去。
             */
            const fileId = entry?.fileId;
            if (!fileId) {
              missingIdentity += 1;
              continue;
            }
            const photo: Omit<Photo, 'isFavorite'> = {
              id: `photo-${session}-${offset + i}`,
              fileId,
              name: info.name,
              url: pmFileUrl(info.path),
              path: info.path,
              size: info.size,
              type: mediaMimeType(info.name),
              kind: mediaKindOf(info.name),
              lastModified: info.mtime,
              dateCreated: info.created || undefined,
            };
            // 导入准备已经把尺寸 / EXIF / 拍摄时间带回来了，网格首屏不必再等一轮 IPC
            if (entry?.dimensions) photo.dimensions = entry.dimensions;
            if (entry?.dateTaken) photo.dateTaken = entry.dateTaken;
            if (entry?.exif) photo.exif = entry.exif;
            // 标注资产一律按内容指纹关联；文件挪过位置也能自动找回
            const merged: Photo = {
              ...photo,
              ...annotationPatch(photo, {
                favorites: favoritesRef.current,
                tags: tagsRef.current,
                dateOverrides: dateOverridesRef.current,
                aiCache: aiCacheRef.current,
              }),
            };
            batch.push(merged);
            if (!entry?.metadataComplete) metadataFallback.push(merged);
          }

          // 只有真正进入列表的路径才标记为已导入，取消后可以重新添加
          batch.forEach((photo) => importedPathsRef.current.add(photo.path as string));
          created.push(...batch);
          if (batch.length > 0) setPhotos((prev) => prev.concat(batch));
          onProgress?.(Math.min(offset + chunk.length, total), total);

          // 让出主线程：保证进度条与「取消」按钮始终可响应
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
      } finally {
        if (importAbortRef.current === controller) importAbortRef.current = null;
      }

      if (missingIdentity > 0) {
        logger.warn(`有 ${missingIdentity} 个文件未能建立内容指纹，本次未入库`);
      }

      // 入库结果只在这里上报：只有本函数知道「多少条真的进了列表、
      // 多少条因已在列表被去重、多少条没有身份」。调用方不必再自己减一遍 ——
      // 那种减法正是把 identityMissing 错算成「重复」的根源。
      reportIngest({
        ...(countAsImport ? { added: created.length, already: infos.length - fresh.length } : {}),
        identityMissing: missingIdentity,
      });

      // 元数据后台补齐：只处理「没拿到完整元数据」的那些照片（旧链路 / 单项失败）
      if (metadataFallback.length > 0) void loadMetadata(metadataFallback);

      // 取消发生在中途时也要报：这批已经进了列表，用户看到的数量必须是真实的那部分
      if (created.length > 0) onIngested?.(created);

      return created.length;
    },
    [
      aiCacheRef,
      dateOverridesRef,
      favoritesRef,
      importedPathsRef,
      loadMetadata,
      reportIngest,
      setPhotos,
      tagsRef,
    ]
  );

  return {
    loading,
    loadingProgress,
    loadingTotal,
    loadingCurrentFile,
    loadingKind,
    setLoading,
    setLoadingProgress,
    setLoadingTotal,
    setLoadingCurrentFile,
    setLoadingKind,
    activeScanIdRef,
    trackScan,
    cancelRequestedRef,
    showLoadingSoon,
    cancelShowLoading,
    clearLoading,
    beginDropWork,
    endDropWork,
    reportIngest,
    handleCancelLoading,
    loadMetadata,
    noteMeasuredAspect,
    ingestFiles,
  };
}
