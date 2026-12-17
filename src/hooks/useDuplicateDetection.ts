/**
 * 重复检测 Hook（从 App 抽出）。
 *
 * 负责重复检测整页的全部领域状态与流程：参数（相似度 / 范围 / 只找完全重复）及其持久化、
 * 检测管线调用与进度、取消 / 退出、检测结果中手动删除后的收敛、上次结果快照的还原。
 *
 * v0.8.0 起有两点行为变化：
 *   1. **离开页面不再取消扫描**。万级库扫到一半只是想回图库看一眼，不该从零重来；
 *      扫描改在后台低优先级续跑，进度与结果通过 Toast 反馈，取消入口仍在。
 *   2. **结果落盘为快照**（只存内容指纹）。重启后首屏能说清「上次扫到哪」，
 *      并可一键接回结果继续处理。
 *
 * 与图库的交叉点（塌陷移除、选中集收敛、卡片动画计时器、主视图切换）
 * 全部通过参数注入，Hook 本身不直接持有这些状态。
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import {
  DuplicateScope,
  Photo,
  type DuplicateGroup,
  type DuplicateKeepRule,
  type IgnoredDuplicateGroup,
} from '@/types';
import {
  findDuplicatePhotos,
  refineGroup,
  isDuplicateScanAbort,
  isImagePhoto,
  type DuplicateSkipStats,
  type DuplicateScanProgress,
} from '@/utils';
import { DUPLICATE_SIMILARITY_DEFAULT, similarityToDistance } from '@/lib/duplicate/constants';
import { releaseMemory } from '@/lib/cache/cacheManager';
import { loadPersistedConfig, savePersistedConfig } from '@/lib/persistence/persistence';
import {
  buildScanReport,
  filterIgnoredGroups,
  groupIdentityKey,
  normalizeIgnoredGroups,
  recordIgnoredGroup,
  releasableSizeOf,
  removeIgnoredGroup,
  type DuplicateScanReport,
} from '@/lib/duplicate/ignoredGroups';
import {
  buildScanSnapshot,
  describeScanSnapshot,
  normalizeScanSnapshot,
  rehydrateScanSnapshot,
} from '@/lib/duplicate/snapshot';
import { clearDecisionSession } from '@/lib/duplicate/decisionSession';
import { logger } from '@/lib/logger';
import { movePhotosToTrash } from '@/lib/fs/fileOperations';
import { bridgeUnavailableText } from '@/lib/platform/runtime';
import { finishActivity, reportActivity } from '@/lib/state/activity';
import { scanOverallPercentOf } from '@/lib/duplicate/scanProgress';
import { DEFAULT_KEEP_RULE } from '@/lib/duplicate/keepRule';
import { predictDuplicateGroups } from '@/lib/duplicate/duplicateDetection';
import type { DuplicateThresholdPreview } from '@/lib/duplicate/prediction';
import { markTrashExplained, shouldExplainTrash } from '@/lib/fs/trashNotice';
import { ToastAction, type ToastType } from '@/types/toast';

export interface UseDuplicateDetectionParams {
  photos: Photo[];
  /** 主图库当前选中项：scope='selected' 时只检测这些照片 */
  selectedIds: Set<string>;
  showToast: (message: string, type?: ToastType, action?: ToastAction) => void;
  /** 配置是否已读取完成：完成前不写检测参数偏好 */
  isConfigLoaded: boolean;
  /** 重复检测页是否在前台（来自 mainView） */
  isDuplicateDetectorOpen: boolean;
  /** 切到重复检测整页 */
  onEnterDuplicates: () => void;
  /** 切回图库 */
  onExitDuplicates: () => void;
  /** 删除后的塌陷移除（与图库共用同一套计时器） */
  removeWithCollapse: (ids: Set<string>) => void;
  /** 从当前选中集中移除指定 id（保留其它选中项） */
  removeIdsFromSelection: (ids: Set<string>) => void;
  /** 延时到卡片塌陷动画结束后执行（复用 App 的 exitTimersRef，卸载时统一清理） */
  scheduleAfterExit: (callback: () => void) => void;
  /** 成功 Toast 的「撤销」按钮；批量场景由调用方传 label 说明只撤 1 项 */
  makeUndoAction: (label?: string) => ToastAction;
}

export interface DuplicateDetectionResult {
  duplicateGroups: DuplicateGroup[];
  isProcessingDuplicates: boolean;
  /** 仅按新参数重新分组中（指纹已缓存）：保留结果列表，只显示细进度 */
  isRepartitioningDuplicates: boolean;
  duplicateProgress: DuplicateScanProgress | null;
  duplicateSimilarity: number;
  setDuplicateSimilarity: Dispatch<SetStateAction<number>>;
  duplicateScope: DuplicateScope;
  setDuplicateScope: Dispatch<SetStateAction<DuplicateScope>>;
  /** 只找完全重复：不解码，只按内容指纹分组 */
  duplicateExactOnly: boolean;
  setDuplicateExactOnly: Dispatch<SetStateAction<boolean>>;
  /** 每组推荐保留哪一张：最早拍摄 / 文件最大 / 分辨率最高 */
  duplicateKeepRule: DuplicateKeepRule;
  setDuplicateKeepRule: Dispatch<SetStateAction<DuplicateKeepRule>>;
  /** 调阈值时的即时预测（复用指纹缓存、限时）；未拖动或超时为 null */
  duplicatePrediction: DuplicateThresholdPreview | null;
  /** 上次检测结果快照（含参数与组数），用于首屏摘要 */
  lastScanDescription: string | null;
  /** 把上次结果按内容指纹接回当前图库并进入页面 */
  handleRestoreLastScan: () => void;
  /**
   * 启动检测；支持传入阈值 / 范围覆盖（参数变化时自动重跑）。
   * mode='repartition' 表示已有结果、指纹可复用，保留结果列表做轻量重分组。
   */
  handleCheckDuplicates: (
    override?: { similarity?: number; scope?: DuplicateScope; exactOnly?: boolean },
    mode?: 'full' | 'repartition'
  ) => Promise<void>;
  handleCancelDuplicates: () => void;
  handleExitDuplicates: () => void;
  handleDeleteDuplicates: (photosToDelete: Photo[]) => Promise<void>;
  /** 图库侧删除后，同步收敛检测结果（供通用删除流程复用） */
  pruneDuplicateGroups: (ids: Set<string>) => void;
  /** 用户标记为「不是重复」的组（按内容指纹持久化） */
  ignoredGroups: IgnoredDuplicateGroup[];
  /** 忽略当前组；缺少稳定身份时给出明确说明而不是静默当成功 */
  handleIgnoreGroup: (group: Photo[]) => void;
  /** 取消忽略并自动重新分组，让这一组回到列表 */
  handleRestoreIgnoredGroup: (key: string) => void;
  /** 本次检测报告：扫描 / 成组 / 可释放 / 已删除 / 跳过，数字全部由同一份结果算出 */
  scanReport: DuplicateScanReport;
  /** 当前图库选中数量，供「只检测选中项」控件展示 */
  selectedCount: number;
}

const EMPTY_SKIP_STATS: DuplicateSkipStats = { prefiltered: 0, undecodable: 0, identical: 0 };

export function useDuplicateDetection(
  params: UseDuplicateDetectionParams
): DuplicateDetectionResult {
  const {
    photos,
    selectedIds,
    showToast,
    isConfigLoaded,
    isDuplicateDetectorOpen,
    onEnterDuplicates,
    onExitDuplicates,
    removeWithCollapse,
    removeIdsFromSelection,
    scheduleAfterExit,
    makeUndoAction,
  } = params;

  const [duplicateGroups, setDuplicateGroups] = useState<DuplicateGroup[]>([]);
  const [isProcessingDuplicates, setIsProcessingDuplicates] = useState(false);
  /**
   * 仅「按新参数重新分组」的轻量重算（指纹已缓存）。
   * 与首次全量扫描分开：此时不摘掉已有结果，只叠一条细进度，
   * 用户才能连续拖动阈值微调，而不是每动一下就整页闪回进度视图。
   */
  const [isRepartitioningDuplicates, setIsRepartitioningDuplicates] = useState(false);
  const [duplicateProgress, setDuplicateProgress] = useState<DuplicateScanProgress | null>(null);
  /** 供回调读取最新的分组结果（判断是否值得走「保留结果的重新分组」），避免把分组塞进依赖 */
  const duplicateGroupsRef = useRef<DuplicateGroup[]>([]);
  duplicateGroupsRef.current = duplicateGroups;
  // 可调检测参数：相似度阈值（百分比 80–100）、比对范围、只找完全重复
  const [duplicateSimilarity, setDuplicateSimilarity] = useState(DUPLICATE_SIMILARITY_DEFAULT);
  const [duplicateScope, setDuplicateScope] = useState<DuplicateScope>('all');
  const [duplicateExactOnly, setDuplicateExactOnly] = useState(false);
  const [duplicateKeepRule, setDuplicateKeepRule] = useState<DuplicateKeepRule>(DEFAULT_KEEP_RULE);
  const [duplicatePrediction, setDuplicatePrediction] = useState<DuplicateThresholdPreview | null>(
    null
  );
  /** 最近一次实际生效的检测参数：用于判断参数变化后是否需要自动重跑 */
  const lastDuplicateOptionsRef = useRef<{
    similarity: number;
    scope: DuplicateScope;
    exactOnly: boolean;
    keepRule: DuplicateKeepRule;
  } | null>(null);
  const duplicateRecheckTimerRef = useRef<number | null>(null);
  /** 进行中的重复检测：取消时 abort，检测管线会在下一个分片边界停下并释放 */
  const duplicateAbortRef = useRef<AbortController | null>(null);
  /** 活动指示器的取消入口在 handleCheckDuplicates 之后定义：用 ref 转发，避免循环依赖 */
  const cancelDuplicatesRef = useRef<() => void>(() => {});
  /** 检测页是否在前台：后台完成时用它决定「是否需要一条完成提示」 */
  const isOpenRef = useRef(isDuplicateDetectorOpen);
  isOpenRef.current = isDuplicateDetectorOpen;

  // 选中集用 ref 镜像：App 每次渲染可能给出新的 Set，直接放进检测回调的依赖
  // 会让回调频繁重建，进而抖动「参数变化自动重分组」的防抖 effect。
  const selectedIdsRef = useRef(selectedIds);
  selectedIdsRef.current = selectedIds;

  // 忽略集存 config 顶层字段、由本 hook 自己读写：duplicate 偏好每次调阈值都被整体替换，
  // 挤进去会被无声抹掉。
  const [ignoredGroups, setIgnoredGroups] = useState<IgnoredDuplicateGroup[]>([]);
  const ignoredGroupsRef = useRef<IgnoredDuplicateGroup[]>([]);
  ignoredGroupsRef.current = ignoredGroups;

  /** 上次检测快照：只在配置加载后读一次，供首屏摘要与「继续查看」 */
  const [lastScan, setLastScan] = useState<ReturnType<typeof normalizeScanSnapshot>>(null);
  const lastScanRef = useRef(lastScan);
  lastScanRef.current = lastScan;
  const lastScanDescription = useMemo(
    () => (lastScan ? describeScanSnapshot(lastScan) : null),
    [lastScan]
  );

  /** 本轮检测的固定数字；组数含被忽略的组，可见组数由当前列表实时决定 */
  const scanSummaryRef = useRef({ scanned: 0, groupsFound: 0, skipStats: EMPTY_SKIP_STATS });
  const [deletedStats, setDeletedStats] = useState({ count: 0, bytes: 0 });

  // 重复检测参数变更 → 延迟写盘（拖动阈值滑块时同样会连续触发）
  const duplicatePrefsTimerRef = useRef<number | null>(null);
  useEffect(() => {
    if (!isConfigLoaded) return;

    if (duplicatePrefsTimerRef.current !== null)
      window.clearTimeout(duplicatePrefsTimerRef.current);
    duplicatePrefsTimerRef.current = window.setTimeout(() => {
      duplicatePrefsTimerRef.current = null;
      void savePersistedConfig({
        duplicate: {
          similarity: duplicateSimilarity,
          scope: duplicateScope,
          exactOnly: duplicateExactOnly,
          keepRule: duplicateKeepRule,
        },
      });
    }, 600);

    return () => {
      if (duplicatePrefsTimerRef.current !== null) {
        window.clearTimeout(duplicatePrefsTimerRef.current);
        duplicatePrefsTimerRef.current = null;
      }
    };
  }, [isConfigLoaded, duplicateSimilarity, duplicateScope, duplicateExactOnly, duplicateKeepRule]);

  // 启动时读一次忽略集与上次快照。等 isConfigLoaded 是因为配置读取完成前可能拿到空对象，
  // 此时若发生写回，会用空集覆盖掉已存记录。
  useEffect(() => {
    if (!isConfigLoaded) return;
    let cancelled = false;
    void loadPersistedConfig().then((config) => {
      if (cancelled) return;
      const restored = normalizeIgnoredGroups(config.ignoredDuplicateGroups);
      ignoredGroupsRef.current = restored;
      setIgnoredGroups(restored);
      setLastScan(normalizeScanSnapshot(config.duplicateScan));
    });
    return () => {
      cancelled = true;
    };
  }, [isConfigLoaded]);

  /** 同步更新 state 与 ref：紧接着的重分组必须读到新忽略集，不能等下一次渲染 */
  const applyIgnoredGroups = useCallback((next: IgnoredDuplicateGroup[]) => {
    ignoredGroupsRef.current = next;
    setIgnoredGroups(next);
    // saveConfig 是顶层字段合并写，不会覆盖其它模块写入的偏好
    void savePersistedConfig({ ignoredDuplicateGroups: next });
  }, []);

  /** 报告只在这里算一次：组件不再各自统计，避免顶栏与报告数字对不上 */
  const scanReport = useMemo(
    () =>
      buildScanReport({
        scanned: scanSummaryRef.current.scanned,
        groupsFound: scanSummaryRef.current.groupsFound,
        ignoredGroups: ignoredGroups.length,
        groups: duplicateGroups,
        deletedCount: deletedStats.count,
        deletedBytes: deletedStats.bytes,
        skipped: scanSummaryRef.current.skipStats.prefiltered,
        undecodable: scanSummaryRef.current.skipStats.undecodable,
        identical: scanSummaryRef.current.skipStats.identical,
      }),
    [duplicateGroups, deletedStats, ignoredGroups]
  );

  /** 写一份结果快照：只存内容指纹，容量有上限，超出时界面会说明「不是全部」 */
  const persistSnapshot = useCallback(
    (
      groups: DuplicateGroup[],
      run: { similarity: number; scope: DuplicateScope; exactOnly: boolean },
      scanned: number
    ) => {
      const snapshot = buildScanSnapshot({
        groups,
        similarity: run.similarity,
        scope: run.scope,
        exactOnly: run.exactOnly,
        scanned,
      });
      lastScanRef.current = snapshot;
      setLastScan(snapshot);
      void savePersistedConfig({ duplicateScan: snapshot });
    },
    []
  );

  // 检测：支持传入阈值 / 范围覆盖（参数变化时自动重跑）
  const handleCheckDuplicates = useCallback(
    async (
      override?: {
        similarity?: number;
        scope?: DuplicateScope;
        exactOnly?: boolean;
        keepRule?: DuplicateKeepRule;
      },
      mode: 'full' | 'repartition' = 'full'
    ) => {
      const runSimilarity = override?.similarity ?? duplicateSimilarity;
      const runScope = override?.scope ?? duplicateScope;
      const runExactOnly = override?.exactOnly ?? duplicateExactOnly;
      const runKeepRule = override?.keepRule ?? duplicateKeepRule;

      // 「只检测选中项」与另外两种范围共用同一个控件：先收敛到选中集，再排除视频。
      // 不足 2 张时明确说明，不切页、也不把空结果说成「没有相似项」。
      const scopePhotos =
        runScope === 'selected' ? photos.filter((p) => selectedIdsRef.current.has(p.id)) : photos;
      // 视频逐帧比对既慢又无意义；音频没有可比对的画面，同样排除
      const imagePhotos = scopePhotos.filter((p) => isImagePhoto(p));
      if (imagePhotos.length < 2) {
        showToast(
          runScope === 'selected'
            ? '只检测选中项时，请先在图库中至少选中 2 张图片'
            : photos.length > 0
              ? '相似检测至少需要 2 张图片'
              : '没有照片可检查相似项',
          'info'
        );
        return;
      }

      // 上一轮还在跑就先取消：两轮重叠会同时占用 CPU 与内存，是列表卡顿的主要来源
      duplicateAbortRef.current?.abort();
      const controller = new AbortController();
      duplicateAbortRef.current = controller;

      // 检测是整页流程：先把主内容区切到重复检测页，再开始扫描
      onEnterDuplicates();

      // 已有结果 + 明确要求重分组 → 走轻量路径：保留列表，只叠一条细进度。
      // 没有结果可保留时（首次扫描 / 上次无结果）仍按全量处理。
      const isRepartition = mode === 'repartition' && duplicateGroupsRef.current.length > 0;
      // 新一轮全量检测 = 新的一批结果：上一轮留在页面外的标记 / 保留选择不再成立
      if (!isRepartition) clearDecisionSession();
      setIsProcessingDuplicates(!isRepartition);
      setIsRepartitioningDuplicates(isRepartition);
      if (!isRepartition) setDuplicateGroups([]);
      setDuplicateProgress({
        processed: 0,
        total: imagePhotos.length,
        candidates: 0,
        cached: 0,
        skipped: 0,
        elapsedMs: 0,
        phase: 'exact',
      });

      const activityLabel = isRepartition ? '重新分组重复照片' : '检测重复照片';
      reportActivity({
        id: 'duplicates',
        kind: 'duplicates',
        label: activityLabel,
        progress: 0,
        cancel: () => cancelDuplicatesRef.current(),
      });

      /** 本轮找到的可见组数：收尾提示要读它，不能读尚未提交的 state ref */
      let foundGroups = 0;
      let failed = false;
      try {
        /** 收尾时要读的跳过统计：只有最后一帧进度里带着完整分布。
         *  用对象持有而不是裸变量 —— 闭包里赋值的变量在 TS 的控制流分析里永远是初始值 */
        const latestProgress: { current: DuplicateScanProgress | null } = { current: null };
        // 复用同一套检测管线；哈希有跨调用缓存，调参后重跑主要是重新分组
        const detectedDuplicates = await findDuplicatePhotos(
          imagePhotos,
          // 界面用相似度百分比，检测管线仍以汉明距离（bit）为准
          {
            threshold: similarityToDistance(runSimilarity),
            sameFolderOnly: runScope === 'sameFolder',
            exactOnly: runExactOnly,
            keepRule: runKeepRule,
            signal: controller.signal,
            onPartialGroups: isRepartition
              ? undefined
              : (partialGroups) => {
                  if (controller.signal.aborted) return;
                  const { visible: partialVisible } = filterIgnoredGroups(
                    partialGroups,
                    ignoredGroupsRef.current
                  );
                  setDuplicateGroups(partialVisible);
                },
          },
          (progress) => {
            latestProgress.current = progress;
            setDuplicateProgress(progress);
            reportActivity({
              id: 'duplicates',
              kind: 'duplicates',
              label: activityLabel,
              detail: `${progress.processed}/${progress.total}`,
              progress: scanOverallPercentOf(progress) / 100,
              cancel: () => cancelDuplicatesRef.current(),
            });
          }
        );
        const { visible } = filterIgnoredGroups(detectedDuplicates, ignoredGroupsRef.current);
        const skipStats = { ...(latestProgress.current?.skipStats ?? EMPTY_SKIP_STATS) };
        scanSummaryRef.current = {
          scanned: imagePhotos.length,
          groupsFound: detectedDuplicates.length,
          skipStats,
        };
        foundGroups = visible.length;
        setDuplicateGroups(visible);
        persistSnapshot(
          visible,
          { similarity: runSimilarity, scope: runScope, exactOnly: runExactOnly },
          imagePhotos.length
        );

        // 结果就在眼前：分组列表、空状态与摘要都写在这一页上，不再另发一条「找到 N 组」。
        // 真正需要提示的是「用户已经离开这一页」的情况，见下方 finally 的后台提示。
      } catch (error) {
        // 取消是用户主动行为而非故障：静默收尾，不弹错误
        if (isDuplicateScanAbort(error)) {
          // 重新分组被新一轮取代时不能清空：旧结果还要继续撑着界面
          if (!isRepartition) {
            setDuplicateGroups([]);
            scanSummaryRef.current = {
              scanned: 0,
              groupsFound: 0,
              skipStats: EMPTY_SKIP_STATS,
            };
          }
          return;
        }
        failed = true;
        logger.error('Error detecting duplicates:', error);
        showToast('检测重复照片失败', 'error');
      } finally {
        // 无论成功 / 取消 / 失败，本轮使用的参数都要记下来。
        // 否则取消后「参数与上次不同」的条件一直成立，自动重跑 effect 会把用户的取消吞掉，
        // 表现为：点了取消，进度条消失几百毫秒后又自己跑起来。
        lastDuplicateOptionsRef.current = {
          similarity: runSimilarity,
          scope: runScope,
          exactOnly: runExactOnly,
          keepRule: runKeepRule,
        };
        // 被新一轮接管时不要收尾：那一轮的进度条刚立起来，标成 done 会让它看起来瞬间完成
        const supersededByNewRun =
          duplicateAbortRef.current !== null && duplicateAbortRef.current !== controller;
        if (!supersededByNewRun) {
          setDuplicateProgress((prev) =>
            prev ? { ...prev, processed: prev.total, etaMs: undefined, phase: 'done' } : prev
          );
        }
        if (duplicateAbortRef.current === controller) duplicateAbortRef.current = null;
        const wasSuperseded = supersededByNewRun;
        /**
         * 被新一轮接管时**不能**复位这两个标志。
         *
         * 旧轮在 abort 之后才走到 finally，而新一轮已经把标志置 true 了；
         * 这里无条件复位会把新一轮的「处理中」状态抹掉 —— 取消入口消失、
         * 自动重分组 effect 以为上一轮结束了，于是再排第三轮，形成 abort 连环。
         * 谁置的 true 谁负责清：新一轮自己的 finally 会清。
         */
        if (!wasSuperseded) {
          setIsProcessingDuplicates(false);
          setIsRepartitioningDuplicates(false);
          if (controller.signal.aborted) {
            finishActivity('duplicates', { state: 'cancelled' });
          } else if (failed) {
            finishActivity('duplicates', { state: 'failed', label: activityLabel });
          } else {
            finishActivity('duplicates', {
              state: 'done',
              label: activityLabel,
              summary:
                foundGroups > 0
                  ? `重复检测完成：发现 ${foundGroups} 组`
                  : '重复检测完成：未发现重复',
            });
          }
        }
        // 检测结束（或取消）后回收易失缓存，把峰值内存还回去
        releaseMemory('soft', 'duplicate-scan-done');

        // 后台跑完、用户已经离开这一页：给一条能回去看的提示，而不是让结果静默躺在那里
        if (!wasSuperseded && !isOpenRef.current && controller.signal.aborted === false) {
          if (foundGroups > 0) {
            showToast(
              `后台检测完成：${foundGroups} 组${runExactOnly ? '完全重复的照片' : '相似照片'}`,
              'info',
              {
                label: '查看',
                onClick: onEnterDuplicates,
              }
            );
          }
        }
      }
    },
    [
      photos,
      duplicateSimilarity,
      duplicateScope,
      duplicateExactOnly,
      duplicateKeepRule,
      showToast,
      onEnterDuplicates,
      persistSnapshot,
    ]
  );

  /** 取消进行中的重复检测 */
  const handleCancelDuplicates = useCallback(() => {
    if (!duplicateAbortRef.current) return;
    duplicateAbortRef.current.abort();
    duplicateAbortRef.current = null;
    // 把进度收回「尚未检测」：组件用 progress !== null 判断「跑过一轮」，
    // 留着它会把用户主动取消显示成「未检测到相似图片」—— 那是另一回事。
    setDuplicateProgress(null);
    // 用户自己点的取消，进度条消失就是反馈，不必再弹一条「已取消」
  }, []);
  cancelDuplicatesRef.current = handleCancelDuplicates;

  /**
   * 离开重复检测页：**不取消扫描**（v0.8.0）。
   * 扫描在后台低优先级续跑，完成后由 handleCheckDuplicates 的收尾逻辑给提示；
   * 用户随时可以从图库再次进入这一页看进度，或点 Toast 上的「取消」。
   */
  const handleExitDuplicates = useCallback(() => {
    if (duplicateAbortRef.current) {
      showToast('检测在后台继续，完成后会提示', 'info', {
        label: '取消检测',
        onClick: handleCancelDuplicates,
      });
    }
    onExitDuplicates();
  }, [handleCancelDuplicates, onExitDuplicates, showToast]);

  // 卸载（应用退出）时中断仍在跑的检测，防止任务残留在后台
  useEffect(() => () => duplicateAbortRef.current?.abort(), []);

  // 阈值 / 范围 / 模式调整后自动重新分组（防抖 300ms，避免拖动滑块时反复触发）。
  // 走 repartition 模式：指纹已有缓存，只按新参数重新分组，结果列表不闪走。
  // 已有一次重分组在跑时不叠加，等它结束后依赖变化会再排一次。
  useEffect(() => {
    if (!isDuplicateDetectorOpen || isProcessingDuplicates || isRepartitioningDuplicates) return;
    const last = lastDuplicateOptionsRef.current;
    if (!last) return; // 尚未检测过：等用户主动触发
    if (
      last.similarity === duplicateSimilarity &&
      last.scope === duplicateScope &&
      last.exactOnly === duplicateExactOnly &&
      last.keepRule === duplicateKeepRule
    ) {
      return;
    }

    if (duplicateRecheckTimerRef.current !== null) {
      window.clearTimeout(duplicateRecheckTimerRef.current);
    }
    duplicateRecheckTimerRef.current = window.setTimeout(() => {
      duplicateRecheckTimerRef.current = null;
      handleCheckDuplicates(
        {
          similarity: duplicateSimilarity,
          scope: duplicateScope,
          exactOnly: duplicateExactOnly,
          keepRule: duplicateKeepRule,
        },
        'repartition'
      );
    }, 300);

    return () => {
      if (duplicateRecheckTimerRef.current !== null) {
        window.clearTimeout(duplicateRecheckTimerRef.current);
        duplicateRecheckTimerRef.current = null;
      }
    };
  }, [
    duplicateSimilarity,
    duplicateScope,
    duplicateExactOnly,
    duplicateKeepRule,
    isDuplicateDetectorOpen,
    isProcessingDuplicates,
    isRepartitioningDuplicates,
    handleCheckDuplicates,
  ]);

  /**
   * 调阈值 / 范围 / 保留规则时的即时预测：只用已缓存的指纹在预算内重算，
   * 显示「与当前结果相比多几组、可清理多几张」。正式重分组仍在 300ms 后接管；
   * 预测超时返回 null，界面退回「松手后更新」，不会拖慢滑块。
   */
  useEffect(() => {
    if (
      !isDuplicateDetectorOpen ||
      isProcessingDuplicates ||
      isRepartitioningDuplicates ||
      duplicateExactOnly
    ) {
      setDuplicatePrediction(null);
      return;
    }
    const last = lastDuplicateOptionsRef.current;
    if (!last) return;
    if (
      last.similarity === duplicateSimilarity &&
      last.scope === duplicateScope &&
      last.exactOnly === duplicateExactOnly &&
      last.keepRule === duplicateKeepRule
    ) {
      setDuplicatePrediction(null);
      return;
    }

    const timer = window.setTimeout(() => {
      const scopePhotos =
        duplicateScope === 'selected'
          ? photos.filter((photo) => selectedIdsRef.current.has(photo.id))
          : photos;
      const imagePhotos = scopePhotos.filter((photo) => isImagePhoto(photo));
      if (imagePhotos.length < 2) {
        setDuplicatePrediction(null);
        return;
      }
      const prediction = predictDuplicateGroups(imagePhotos, {
        threshold: similarityToDistance(duplicateSimilarity),
        sameFolderOnly: duplicateScope === 'sameFolder',
        exactOnly: duplicateExactOnly,
        keepRule: duplicateKeepRule,
        budgetMs: 120,
        ignoredGroups: ignoredGroupsRef.current,
      });
      if (!prediction) {
        setDuplicatePrediction(null);
        return;
      }
      const current = releasableSizeOf(duplicateGroupsRef.current);
      setDuplicatePrediction({
        similarity: duplicateSimilarity,
        keepRule: duplicateKeepRule,
        groupCount: prediction.groupCount,
        deltaGroups: prediction.groupCount - duplicateGroupsRef.current.length,
        releasableCount: prediction.releasableCount,
        deltaReleasable: prediction.releasableCount - current.count,
        partial: prediction.partial,
      });
    }, 60);

    return () => window.clearTimeout(timer);
  }, [
    duplicateSimilarity,
    duplicateScope,
    duplicateExactOnly,
    duplicateKeepRule,
    isDuplicateDetectorOpen,
    isProcessingDuplicates,
    isRepartitioningDuplicates,
    photos,
  ]);

  /** 按删除结果收敛检测分组：去掉已删条目、丢弃不足 2 张的组、重算最低相似度与推荐项 */
  const pruneDuplicateGroups = useCallback(
    (ids: Set<string>) => {
      setDuplicateGroups((prev) =>
        prev
          .map((group) => ({ group, photos: group.photos.filter((p) => !ids.has(p.id)) }))
          .filter(({ photos }) => photos.length > 1)
          .map(({ group, photos }) =>
            refineGroup(photos, group.kind, group.minSimilarity, duplicateKeepRule)
          )
      );
    },
    [duplicateKeepRule]
  );

  /** 标记「这组不是重复」：按内容指纹持久化、从当前列表移除，Toast 给现场撤销出口 */
  const handleIgnoreGroup = useCallback(
    (group: Photo[]) => {
      const key = groupIdentityKey(group);
      const next = recordIgnoredGroup(ignoredGroupsRef.current, group);
      if (!key) {
        // 拖放降级且未算出指纹的照片无法跨重启识别：宁可明说，也不假装已经记住
        showToast('这组缺少内容指纹，无法跨重启记住；请改用「保留最早」处理', 'warning');
        return;
      }
      if (!next) {
        // 这一组已经记在「不是重复」里了：分组消失本身就是结果，不再补一条提示
        return;
      }
      applyIgnoredGroups(next);
      setDuplicateGroups((prev) => prev.filter((item) => groupIdentityKey(item.photos) !== key));
      showToast('已标记为不是重复，下次检测不再显示', 'info', {
        label: '撤销',
        undo: true,
        onClick: () => {
          applyIgnoredGroups(removeIgnoredGroup(ignoredGroupsRef.current, key));
          void handleCheckDuplicates(undefined, 'repartition');
        },
      });
    },
    [applyIgnoredGroups, handleCheckDuplicates, showToast]
  );

  /** 取消忽略后自动重新分组：用户点「恢复」就是想再看这组，不该再点一次检测 */
  const handleRestoreIgnoredGroup = useCallback(
    (key: string) => {
      const current = ignoredGroupsRef.current;
      const restored = removeIgnoredGroup(current, key);
      if (restored.length === current.length) return;
      applyIgnoredGroups(restored);
      void handleCheckDuplicates(undefined, 'repartition');
    },
    [applyIgnoredGroups, handleCheckDuplicates]
  );

  /**
   * 把上次结果接回当前图库。
   * 参数必须一并恢复 —— 否则界面写着「≥ 80%」而结果其实是按 95% 算出来的，
   * 那正是 v0.8.0 要消灭的那类自相矛盾。
   */
  const handleRestoreLastScan = useCallback(() => {
    const snapshot = lastScanRef.current;
    if (!snapshot) return;
    const { groups, recovered, missing } = rehydrateScanSnapshot(snapshot, photos);
    if (recovered === 0) {
      showToast(
        missing > 0 ? '上次结果里的照片已不在图库，请重新检测' : '上次没有找到重复，可重新检测',
        'info'
      );
      return;
    }
    setDuplicateSimilarity(snapshot.similarity);
    setDuplicateScope(snapshot.scope);
    setDuplicateExactOnly(snapshot.exactOnly);
    lastDuplicateOptionsRef.current = {
      similarity: snapshot.similarity,
      scope: snapshot.scope,
      exactOnly: snapshot.exactOnly,
      keepRule: duplicateKeepRule,
    };
    scanSummaryRef.current = {
      scanned: snapshot.scanned,
      groupsFound: recovered + missing,
      skipStats: EMPTY_SKIP_STATS,
    };
    clearDecisionSession();
    setDuplicateGroups(
      groups.map((group) =>
        refineGroup(group.photos, group.kind, group.minSimilarity, duplicateKeepRule)
      )
    );
    setDuplicateProgress({
      processed: snapshot.scanned,
      total: snapshot.scanned,
      candidates: snapshot.scanned,
      cached: 0,
      skipped: 0,
      elapsedMs: 0,
      phase: 'done',
    });
    onEnterDuplicates();
    // 接回成功不提示：那一页已经列出结果。只有「少了几组」需要解释，
    // 否则用户会以为是这次的检测漏了照片。
    if (missing > 0) {
      showToast(`已接回 ${recovered} 组，另有 ${missing} 组的照片已不在图库`, 'info');
    }
  }, [photos, onEnterDuplicates, showToast, duplicateKeepRule]);

  // 删除用户在重复检测面板中手动勾选的照片；
  // 删除后同步收敛检测结果，并重算每组的「推荐保留」项，弹窗保持打开以便继续处理
  const handleDeleteDuplicates = async (photosToDelete: Photo[]) => {
    if (photosToDelete.length === 0) return;

    if (!window.electronAPI) {
      showToast(bridgeUnavailableText('删除'), 'error');
      return;
    }

    const { deletedIds, failedPhotos, errors } = await movePhotosToTrash(photosToDelete);

    if (deletedIds.size > 0) {
      const freedBytes = photosToDelete
        .filter((photo) => deletedIds.has(photo.id))
        .reduce((sum, photo) => sum + (photo.size || 0), 0);
      setDeletedStats((prev) => ({
        count: prev.count + deletedIds.size,
        bytes: prev.bytes + freedBytes,
      }));
      removeWithCollapse(deletedIds);
      removeIdsFromSelection(deletedIds);
      // 分组与图库同步延后收敛，避免「列表先空一格、分组后跳一下」的错位
      scheduleAfterExit(() => {
        setDuplicateGroups((prev) =>
          prev
            .map((group) => ({
              group,
              photos: group.photos.filter((p) => !deletedIds.has(p.id)),
            }))
            .filter(({ photos }) => photos.length > 1)
            .map(({ group, photos }) =>
              refineGroup(photos, group.kind, group.minSimilarity, duplicateKeepRule)
            )
        );
      });
    }

    if (failedPhotos.length === 0) {
      // 与图库删除共用同一条「首次删除」信任说明（见 lib/fs/trashNotice）
      const explain = shouldExplainTrash();
      if (explain) markTrashExplained();
      const message = `已将 ${deletedIds.size} 张照片移至废纸篓`;
      showToast(
        explain ? `${message}，可在「编辑 → 撤销」找回` : message,
        'success',
        makeUndoAction(deletedIds.size > 1 ? '撤销 1 项' : '撤销')
      );
      return;
    }

    errors.forEach((error) => logger.error('删除重复照片失败：', error));
    const detail = errors[0] + (errors.length > 1 ? ` 等 ${errors.length} 项` : '');
    const retryAction = {
      label: '重试',
      onClick: () => {
        void handleDeleteDuplicates(failedPhotos);
      },
    };

    if (deletedIds.size > 0) {
      showToast(
        `已删除 ${deletedIds.size} 张，${failedPhotos.length} 张失败：${detail}`,
        'warning',
        retryAction
      );
    } else {
      showToast(`删除失败：${detail}`, 'error', retryAction);
    }
  };

  return {
    duplicateGroups,
    isProcessingDuplicates,
    isRepartitioningDuplicates,
    duplicateProgress,
    duplicateSimilarity,
    setDuplicateSimilarity,
    duplicateScope,
    setDuplicateScope,
    duplicateExactOnly,
    setDuplicateExactOnly,
    duplicateKeepRule,
    setDuplicateKeepRule,
    duplicatePrediction,
    lastScanDescription,
    handleRestoreLastScan,
    handleCheckDuplicates,
    handleCancelDuplicates,
    handleExitDuplicates,
    handleDeleteDuplicates,
    pruneDuplicateGroups,
    ignoredGroups,
    handleIgnoreGroup,
    handleRestoreIgnoredGroup,
    scanReport,
    selectedCount: selectedIds.size,
  };
}
