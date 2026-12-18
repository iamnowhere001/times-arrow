import React, { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import {
  Photo,
  type DuplicateGroup,
  type DuplicateKeepRule,
  type DuplicateScope,
  type DuplicateSortMode,
} from '@/types';
import { type DuplicateScanProgress } from '@/utils';
import type { ToastType } from '@/types/toast';
import type { UpdatePillState } from '@/components/common/UpdatePill';
import DeleteConfirmModal from '@/components/modal/DeleteConfirmModal';
import { DUPLICATE_SIMILARITY_MIN } from '@/lib/duplicate/constants';
import { scanOverallPercentOf } from '@/lib/duplicate/scanProgress';
import { keepRuleLabelOf } from '@/lib/duplicate/keepRule';
import type { DuplicateThresholdPreview } from '@/lib/duplicate/prediction';
import {
  MARKED_LIST_FILE_NAME,
  buildMarkedListCsv,
  buildMarkedListText,
  encodeTextToBase64,
} from '@/lib/duplicate/markedList';
import { chooseDirectory, copyText, writeFileUnique } from '@/services/fileService';
import {
  hashFileContentsViaIpc,
  planIdenticalDeletions,
  verifyIdenticalDeletions,
} from '@/lib/duplicate/contentVerify';
import { releasableSizeOf } from '@/lib/duplicate/ignoredGroups';
import type { DuplicateScanReport, IgnoredDuplicateGroup } from '@/lib/duplicate/ignoredGroups';
import {
  clearDecisionSession,
  loadDecisionSession,
  normalizeDuplicateListFilter,
  sanitizeDecisionSession,
  saveDecisionSession,
  type DuplicateListFilter,
} from '@/lib/duplicate/decisionSession';
import DuplicateDetectorHeader from './DuplicateDetectorHeader';
import DuplicateContextBar from './DuplicateContextBar';
import DuplicateFilterBar from './DuplicateFilterBar';
import DuplicateGroupRow from './DuplicateGroupRow';
import DuplicateScanProgressView from './DuplicateScanProgressView';
import DuplicateStreamingBar from './DuplicateStreamingBar';
import DuplicateIntroState from './DuplicateIntroState';
import DuplicateCleanState from './DuplicateCleanState';
import DuplicateSettingsPanel from './DuplicateSettingsPanel';
import DuplicateSettingsDrawer from './DuplicateSettingsDrawer';
import DuplicateCompareView from './DuplicateCompareView';
import DuplicateQueueDone from './DuplicateQueueDone';
import { WarningIcon } from './duplicateIcons';
import {
  DEFAULT_EXPANDED_GROUPS,
  computeGroupMeta,
  filterDuplicateGroups,
  groupKeyOf,
  isGroupDecided,
  keepIdOf,
  matchesDuplicateSearch,
  planKeepAllOriginals,
  sortDuplicateGroups,
  summarizeMarked,
} from './duplicateModel';

interface DuplicateDetectorProps {
  /** 整理链路的下一站：退出本页并开始挑片 */
  onStartCulling: () => void;
  duplicateGroups: DuplicateGroup[];
  onDeleteDuplicates: (photosToDelete: Photo[]) => void;
  isProcessing: boolean;
  /** 仅按新参数重新分组中（已有结果保留，只叠一条细进度） */
  isRepartitioning: boolean;
  /** 检测进度（阶段 / 已用时 / 预计剩余），未开始时为 null */
  progress: DuplicateScanProgress | null;
  onQuickLook: (photo: Photo) => void;
  onRecheck: () => void;
  /** 取消进行中的检测：大库跑到一半时中断，立刻释放 CPU 与内存 */
  onCancel: () => void;
  /** 相似度阈值（百分比，80–100）：越高越严格 */
  similarity: number;
  onSimilarityChange: (value: number) => void;
  /** 只找完全重复：不解码，只比对内容指纹 */
  exactOnly: boolean;
  onExactOnlyChange: (value: boolean) => void;
  /** 每组推荐保留哪一张 */
  keepRule: DuplicateKeepRule;
  onKeepRuleChange: (rule: DuplicateKeepRule) => void;
  /** 调阈值时的即时预测（复用指纹缓存、限时） */
  similarityPreview: DuplicateThresholdPreview | null;
  /** 比对范围：全库跨目录 / 仅同目录 / 仅选中 */
  scope: DuplicateScope;
  onScopeChange: (scope: DuplicateScope) => void;
  /** 侧栏收起时补位显示的更新胶囊 */
  updatePill?: UpdatePillState;
  /** 当前图库选中数量：范围切到「仅选中」时把作用域写在界面上 */
  selectedCount: number;
  /** 标记「这组不是重复」 */
  onIgnoreGroup: (group: Photo[]) => void;
  /** 已忽略的组与恢复入口 */
  ignoredGroups: IgnoredDuplicateGroup[];
  onRestoreIgnored: (key: string) => void;
  /** 本次检测报告：数字由 hook 统一算出，组件不另起一套统计 */
  scanReport: DuplicateScanReport;
  /** 图库照片：仅供右栏「已忽略」列表按 fileId 找回封面，不参与检测 */
  photos: Photo[];
  /** 提示出口（校验未通过、无法读取等）：由 App 注入，组件不直接依赖 Toast 队列 */
  onNotify: (message: string, type?: ToastType) => void;
  /** 上次检测摘要与还原入口：跨重启显示「上次扫到哪」 */
  lastScanDescription: string | null;
  onRestoreLastScan: () => void;
}

/** 新结果 / 首次进入时的默认展开集：前 DEFAULT_EXPANDED_GROUPS 组（按当前排序） */
const defaultExpandedKeys = (groups: readonly DuplicateGroup[]): Set<string> => {
  const keys = new Set<string>();
  groups.slice(0, DEFAULT_EXPANDED_GROUPS).forEach((group) => {
    const key = groupKeyOf(group);
    if (key) keys.add(key);
  });
  return keys;
};

/**
 * 相似图片检测（整页视图）。
 *
 * 状态、展开 / 选中集合与删除确认都在这里；顶栏、情境条、分组行、
 * 检测进度、空状态、并排对比与右侧参数面板分别在同目录的独立文件里。
 */
const DuplicateDetector: React.FC<DuplicateDetectorProps> = ({
  onStartCulling,
  duplicateGroups,
  onDeleteDuplicates,
  isProcessing,
  isRepartitioning,
  progress,
  onQuickLook,
  onRecheck,
  onCancel,
  similarity,
  onSimilarityChange,
  exactOnly,
  onExactOnlyChange,
  keepRule,
  onKeepRuleChange,
  similarityPreview,
  scope,
  onScopeChange,
  updatePill,
  selectedCount,
  onIgnoreGroup,
  ignoredGroups,
  onRestoreIgnored,
  scanReport,
  photos,
  onNotify,
  lastScanDescription,
  onRestoreLastScan,
}) => {
  /**
   * 会话内决策恢复：离开本页（去挑片 / 回图库）再回来时，把上一轮还在进行的
   * 标记、保留、展开、筛选与排序接回来；只接仍然存在于当前分组里的部分。
   */
  const [restoredSession] = useState(() => {
    const saved = loadDecisionSession();
    return saved ? sanitizeDecisionSession(saved, duplicateGroups) : null;
  });
  /** 被勾选「待删除」的照片 id，默认空，不做任何默认选择 */
  const [markedIds, setMarkedIds] = useState<Set<string>>(() =>
    restoredSession ? restoredSession.markedIds : new Set()
  );
  /**
   * 每组用户显式选定的保留项（组 key → 照片 id）。
   * 未显式选择时按检测管线给的推荐项（`isRecommended`）展示，因此默认就有一张「保留」。
   */
  const [keepIds, setKeepIds] = useState<Map<string, string>>(() =>
    restoredSession ? restoredSession.keepIds : new Map()
  );
  /**
   * 结果列表筛选：全部 / 待处理 / 指纹一致 / 画面相似 / 有更大副本。
   * 「待处理」把一堆组收成一条能走完的队列，也让批量标记后的遗留项自己浮出来；
   * 其余维度帮助在成百上千张重复照片里先处理最安全或最需要确认的部分。
   */
  const [listFilter, setListFilter] = useState<DuplicateListFilter>(() =>
    restoredSession ? normalizeDuplicateListFilter(restoredSession.listFilter) : 'all'
  );
  /** 文件名 / 文件夹搜索词：与筛选叠加，只缩小展示范围，不改变批量作用域 */
  const [searchQuery, setSearchQuery] = useState<string>(() => restoredSession?.searchQuery ?? '');
  /** 结果排序：只改展示顺序，不改变分组与批量作用域 */
  const [sortMode, setSortMode] = useState<DuplicateSortMode>(
    () => restoredSession?.sortMode ?? 'default'
  );
  /**
   * 展开的组（以组内最早照片 id 标识，见 groupKeyOf）。
   * 有会话时按会话恢复（包含用户主动「收起全部」后的空集）；没有会话时默认展开前 50 组。
   */
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(() => {
    if (restoredSession) return restoredSession.expandedGroups;
    if (isProcessing) return new Set();
    return defaultExpandedKeys(sortDuplicateGroups(duplicateGroups, sortMode));
  });
  /**
   * 已经「挂载过内容」的组。收起后仍保留挂载以复用缩略图，但**从未展开过的组不会渲染卡片**。
   * 这是本页最关键的内存优化：否则上百组 × 每组若干张会在打开页面瞬间全部挂载，
   * 每张卡片都会立刻请求一次磁盘缩略图，造成缩略图生成风暴与内存尖峰。
   */
  const [mountedGroups, setMountedGroups] = useState<Set<string>>(() => new Set(expandedGroups));
  /** 正在并排对比的组 key */
  const [compareKey, setCompareKey] = useState<string | null>(null);
  /** 批量删除前的二次确认（复用主图库同一套确认框） */
  const [isDeleteConfirmOpen, setIsDeleteConfirmOpen] = useState(false);
  /** 一键标记后跳过的风险组：在列表上方留一条可操作的说明，不静默吞掉 */
  const [bulkSkip, setBulkSkip] = useState<{
    groups: number;
    marked: number;
    respected?: number;
  } | null>(null);
  /** 正在对「完全重复」组做全文校验：期间不接受新的删除点击 */
  const [isVerifying, setIsVerifying] = useState(false);
  /** 较窄窗口下的参数 / 报告抽屉（xl 以下右栏隐藏时的唯一入口） */
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  /** 键盘导航当前所在的组：J/K 或方向键移动，Enter 展开 */
  const [activeKey, setActiveKey] = useState<string | null>(null);

  /** 事件处理里要读最新的标记 / 保留状态，同时避免回调依赖它们而破坏卡片 memo */
  const markedIdsRef = useRef(markedIds);
  markedIdsRef.current = markedIds;
  const keepIdsRef = useRef(keepIds);
  keepIdsRef.current = keepIds;

  /** 本地决策撤销栈：只撤销标记 / 保留动作，不撤销已落盘的文件删除 */
  interface DecisionSnapshot {
    markedIds: Set<string>;
    keepIds: Map<string, string>;
  }
  const historyRef = useRef<DecisionSnapshot[]>([]);
  const [undoCount, setUndoCount] = useState(0);
  const pushHistory = useCallback(() => {
    historyRef.current.push({
      markedIds: new Set(markedIdsRef.current),
      keepIds: new Map(keepIdsRef.current),
    });
    if (historyRef.current.length > 30) historyRef.current.shift();
    setUndoCount(historyRef.current.length);
  }, []);
  const resetHistory = useCallback(() => {
    historyRef.current = [];
    setUndoCount(0);
  }, []);
  const handleUndo = useCallback(() => {
    const prev = historyRef.current.pop();
    if (!prev) return;
    setMarkedIds(prev.markedIds);
    setKeepIds(prev.keepIds);
    setBulkSkip(null);
    setUndoCount(historyRef.current.length);
  }, []);

  const wasProcessingRef = useRef(isProcessing);
  /** 是否已经为当前这批结果做过「默认展开 / 恢复会话」的初始化 */
  const didInitExpansionRef = useRef(
    Boolean(restoredSession) || (!isProcessing && duplicateGroups.length > 0)
  );

  // 会话快照：卸载时存回内存仓库，回来后接着做。扫描中 / 无结果不保存半成品。
  const sessionRef = useRef({
    markedIds,
    keepIds,
    expandedGroups,
    listFilter,
    searchQuery,
    sortMode,
  });
  sessionRef.current = { markedIds, keepIds, expandedGroups, listFilter, searchQuery, sortMode };
  const isProcessingRef = useRef(isProcessing);
  isProcessingRef.current = isProcessing;
  const hasGroupsRef = useRef(duplicateGroups.length > 0);
  hasGroupsRef.current = duplicateGroups.length > 0;
  useEffect(
    () => () => {
      if (isProcessingRef.current || !hasGroupsRef.current) {
        clearDecisionSession();
        return;
      }
      saveDecisionSession(sessionRef.current);
    },
    []
  );

  // 新一轮检测开始：清空上一轮的决策与展开态，并清掉仓库里可能残留的会话
  useEffect(() => {
    const wasProcessing = wasProcessingRef.current;
    if (isProcessing && !wasProcessing) {
      clearDecisionSession();
      resetHistory();
      setMarkedIds(new Set());
      setKeepIds(new Map());
      setCompareKey(null);
      setExpandedGroups(new Set());
      setMountedGroups(new Set());
      setListFilter('all');
      setSearchQuery('');
      setBulkSkip(null);
      setActiveKey(null);
      setIsSettingsOpen(false);
      didInitExpansionRef.current = false;
    }
    wasProcessingRef.current = isProcessing;
  }, [isProcessing, resetHistory]);

  // 分组变化（例如删除后）时，清掉已不存在的选中 id 与保留选择
  useEffect(() => {
    setMarkedIds((prev) => {
      if (prev.size === 0) return prev;
      const valid = new Set<string>();
      duplicateGroups.forEach((group) => group.photos.forEach((p) => valid.add(p.id)));
      let changed = false;
      const next = new Set<string>();
      prev.forEach((id) => {
        if (valid.has(id)) next.add(id);
        else changed = true;
      });
      return changed ? next : prev;
    });

    // 保留选择指向的照片被删掉 / 分组变了之后必须一并清掉，否则组里没有任何一张显示「保留」，
    // 用户会以为这组没有推荐项；同时要求保留项仍属于它记录的那一组
    setKeepIds((prev) => {
      if (prev.size === 0) return prev;
      const photosByGroupKey = new Map<string, Set<string>>();
      duplicateGroups.forEach((group) => {
        const key = groupKeyOf(group);
        if (key) photosByGroupKey.set(key, new Set(group.photos.map((p) => p.id)));
      });
      let changed = false;
      const next = new Map<string, string>();
      prev.forEach((photoId, key) => {
        if (photosByGroupKey.get(key)?.has(photoId)) next.set(key, photoId);
        else changed = true;
      });
      return changed ? next : prev;
    });
  }, [duplicateGroups]);

  // 同理：删除整组后，把不再存在的展开 key 清掉，避免集合无限累积
  useEffect(() => {
    setExpandedGroups((prev) => {
      if (prev.size === 0) return prev;
      const valid = new Set(duplicateGroups.map(groupKeyOf).filter(Boolean));
      let changed = false;
      const next = new Set<string>();
      prev.forEach((key) => {
        if (valid.has(key)) next.add(key);
        else changed = true;
      });
      return changed ? next : prev;
    });
  }, [duplicateGroups]);

  /**
   * 同步「已挂载组」：展开的组一律挂载；已删除的组从集合里剔除。
   * 注意不在收起时立刻卸载 —— 收起过渡依赖内容仍然存在（grid-rows 0fr→1fr），
   * 且重新展开时可以直接复用已解码的缩略图。
   */
  useEffect(() => {
    setMountedGroups((prev) => {
      const valid = new Set<string>();
      duplicateGroups.forEach((group) => {
        const key = groupKeyOf(group);
        if (key) valid.add(key);
      });

      let changed = false;
      const next = new Set<string>();
      prev.forEach((key) => {
        if (valid.has(key)) next.add(key);
        else changed = true;
      });
      expandedGroups.forEach((key) => {
        if (key && valid.has(key) && !next.has(key)) {
          next.add(key);
          changed = true;
        }
      });
      return changed ? next : prev;
    });
  }, [expandedGroups, duplicateGroups]);

  /** 按当前排序重排后的分组：页面其余统计、展开、列表与对比都基于它 */
  const orderedGroups = useMemo(
    () => sortDuplicateGroups(duplicateGroups, sortMode),
    [duplicateGroups, sortMode]
  );

  /**
   * 默认展开 / 会话恢复的收口：结果从无到有（后台扫描完成回页、接回上次结果）时，
   * 首次展开前 DEFAULT_EXPANDED_GROUPS 组。用户在会话里主动「收起全部」不会被覆盖 ——
   * `didInitExpansionRef` 在初始化后即为 true，只有新一轮检测开始才复位。
   */
  useEffect(() => {
    if (orderedGroups.length === 0 || didInitExpansionRef.current) return;
    didInitExpansionRef.current = true;
    setExpandedGroups(defaultExpandedKeys(orderedGroups));
  }, [orderedGroups]);

  /** 照片 id → 所属组 key：单选改保留、删除保留项时都要反查 */
  const groupKeyByPhoto = useMemo(() => {
    const index = new Map<string, string>();
    orderedGroups.forEach((group) => {
      const key = groupKeyOf(group);
      if (!key) return;
      group.photos.forEach((photo) => index.set(photo.id, key));
    });
    return index;
  }, [orderedGroups]);

  const allPhotos = useMemo(() => orderedGroups.flatMap((group) => group.photos), [orderedGroups]);

  const groupMeta = useMemo(
    () => computeGroupMeta(orderedGroups, keepRule),
    [orderedGroups, keepRule]
  );

  /** 组 key → 在有序列表里的下标：筛选后仍要读到对应的 meta 与已标记数 */
  const groupIndexByKey = useMemo(() => {
    const index = new Map<string, number>();
    orderedGroups.forEach((group, position) => {
      const key = groupKeyOf(group);
      if (key) index.set(key, position);
    });
    return index;
  }, [orderedGroups]);

  const markedPhotos = useMemo(
    () => allPhotos.filter((p) => markedIds.has(p.id)),
    [allPhotos, markedIds]
  );

  /** 待删清单的汇总：张数 / 体积 / 整组清空 / 相似组，供情境条与确认框同源使用 */
  const markedSummary = useMemo(
    () => summarizeMarked(orderedGroups, markedIds),
    [orderedGroups, markedIds]
  );

  /**
   * 待删清单里有多少组属于「指纹一致」。
   * 这组删除前要读全文校验，确认框必须先说清楚 —— 否则用户会以为
   * 「内容指纹一致」等于「逐字节相同」。
   */
  const identicalMarkedGroups = useMemo(
    () =>
      orderedGroups.filter(
        (group) => group.kind === 'identical' && group.photos.some((p) => markedIds.has(p.id))
      ).length,
    [orderedGroups, markedIds]
  );

  /** 每组被选中的数量，用于组头统计与「整组删除」提示 */
  const groupMarkedCounts = useMemo(
    () =>
      orderedGroups.map((group) =>
        group.photos.reduce((n, p) => n + (markedIds.has(p.id) ? 1 : 0), 0)
      ),
    [orderedGroups, markedIds]
  );

  const stats = useMemo(() => {
    const totalDuplicateCount = orderedGroups.reduce((sum, g) => sum + g.photos.length, 0);
    return {
      groupCount: orderedGroups.length,
      totalDuplicateCount,
    };
  }, [orderedGroups]);

  /**
   * 「拷贝」侧统计：每组除保留项外的照片数量与体积，
   * 用于回答「清干净能腾出多少空间」这个真正让人做决定的问题。
   */
  // 与右栏报告共用同一个纯函数：这里再算一遍就会出现「顶栏 14 组、报告 12 组」
  const { count: copyCount, bytes: copyBytes } = useMemo(
    () => releasableSizeOf(orderedGroups),
    [orderedGroups]
  );

  /** 已做决定的组：选过保留项，或至少标记了一张待删 */
  const decidedKeys = useMemo(() => {
    const keys = new Set<string>();
    orderedGroups.forEach((group) => {
      const key = groupKeyOf(group);
      if (key && isGroupDecided(group, markedIds, keepIds.has(key))) keys.add(key);
    });
    return keys;
  }, [orderedGroups, markedIds, keepIds]);

  const pendingGroups = useMemo(
    () => orderedGroups.filter((group) => !decidedKeys.has(groupKeyOf(group))),
    [orderedGroups, decidedKeys]
  );

  /** 存在更大副本的风险组 key：用于「有更大副本」筛选与批量跳过说明 */
  const caveatKeys = useMemo(() => {
    const keys = new Set<string>();
    orderedGroups.forEach((group, position) => {
      if (!groupMeta[position]?.caveat) return;
      const key = groupKeyOf(group);
      if (key) keys.add(key);
    });
    return keys;
  }, [orderedGroups, groupMeta]);

  /**
   * 当前列表：筛选只影响展示，不影响「只留每组原图」的作用域。
   *
   * 「待处理」下正在展开的组即使已经标记了也留在列表里 —— 否则点第一张卡片，
   * 整组就会立刻消失，用户连第二张都点不到。收起它（或切走筛选）才真正归档。
   * 搜索词再在筛选结果上叠加一层文件名 / 文件夹匹配。
   */
  const visibleGroups = useMemo(() => {
    const byFilter = filterDuplicateGroups(orderedGroups, {
      listFilter,
      decidedKeys,
      expandedKeys: expandedGroups,
      caveatKeys,
    });
    const query = searchQuery.trim();
    if (!query) return byFilter;
    return byFilter.filter((group) => matchesDuplicateSearch(group, query));
  }, [listFilter, orderedGroups, decidedKeys, expandedGroups, caveatKeys, searchQuery]);

  /** 筛选按钮上的计数：始终按全部结果统计，搜索与筛选本身不改变分母 */
  const filterCounts = useMemo(() => {
    let identical = 0;
    let similar = 0;
    for (const group of orderedGroups) {
      if (group.kind === 'identical') identical += 1;
      else similar += 1;
    }
    return {
      all: orderedGroups.length,
      pending: pendingGroups.length,
      identical,
      similar,
      risky: caveatKeys.size,
    };
  }, [orderedGroups, pendingGroups.length, caveatKeys]);

  /** 当前键盘 / 高亮所在的组被筛掉或删掉后清掉，避免指向不存在的组 */
  useEffect(() => {
    if (!activeKey) return;
    if (!visibleGroups.some((group) => groupKeyOf(group) === activeKey)) setActiveKey(null);
  }, [activeKey, visibleGroups]);

  const handleToggleGroup = useCallback((key: string) => {
    if (!key) return;
    setActiveKey(key);
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const handleExpandAll = useCallback(() => {
    setExpandedGroups((prev) => {
      const keys = visibleGroups.map(groupKeyOf).filter(Boolean);
      const allOpen = keys.length > 0 && keys.every((key) => prev.has(key));
      return allOpen ? new Set() : new Set(keys);
    });
  }, [visibleGroups]);

  /** 切到「待处理」时重置展开集：只留前 3 个待处理组，已处理的组一律收起 */
  const applyListFilter = useCallback(
    (next: DuplicateListFilter) => {
      setListFilter(next);
      if (next === 'pending') {
        // 不能把旧展开集并进来：批量标记后那些「已处理但还展开着」的组会继续占着筛选结果，
        // 队列视图就又变成一堆已完成的组。进入队列 = 从干净的待办开始。
        const firstKeys = pendingGroups.slice(0, 3).map(groupKeyOf).filter(Boolean);
        setExpandedGroups(new Set(firstKeys));
        setActiveKey(firstKeys[0] ?? null);
      }
    },
    [pendingGroups]
  );

  const handleTogglePendingOnly = useCallback(() => {
    applyListFilter(listFilter === 'pending' ? 'all' : 'pending');
  }, [applyListFilter, listFilter]);

  const handleClearFilters = useCallback(() => {
    setListFilter('all');
    setSearchQuery('');
  }, []);

  /**
   * 单击标记：若把「保留项」标成待删，同时撤销那一组的保留选择，避免两条状态互相打架。
   * 依赖只留稳定的索引与 pushHistory —— 否则每次点选都会重建回调，卡片 memo 全部失效。
   */
  const handleTogglePhoto = useCallback(
    (photo: Photo) => {
      const groupKey = groupKeyByPhoto.get(photo.id);
      const turningOn = !markedIdsRef.current.has(photo.id);
      pushHistory();
      if (turningOn && groupKey && keepIdsRef.current.get(groupKey) === photo.id) {
        setKeepIds((prev) => {
          const next = new Map(prev);
          next.delete(groupKey);
          return next;
        });
      }
      setMarkedIds((prev) => {
        const next = new Set(prev);
        if (next.has(photo.id)) next.delete(photo.id);
        else next.add(photo.id);
        return next;
      });
    },
    [groupKeyByPhoto, pushHistory]
  );

  const handleQuickLook = useCallback((photo: Photo) => onQuickLook(photo), [onQuickLook]);

  /** 整组全选 / 取消全选 */
  const handleGroupSelectAll = useCallback(
    (photos: Photo[], mark: boolean) => {
      const changed = photos.some((p) => markedIdsRef.current.has(p.id) !== mark);
      if (!changed) return;
      pushHistory();
      setMarkedIds((prev) => {
        const next = new Set(prev);
        photos.forEach((p) => (mark ? next.add(p.id) : next.delete(p.id)));
        return next;
      });
    },
    [pushHistory]
  );

  const handleClearSelection = useCallback(() => {
    if (markedIdsRef.current.size > 0) pushHistory();
    setMarkedIds(new Set());
    // 清空后「已标记 N 张」的说明就过期了，一并收掉
    setBulkSkip(null);
  }, [pushHistory]);

  /** 把「除指定保留项外的成员」加入待删除集合 */
  const markCopiesOfGroup = (group: DuplicateGroup, keepId: string, next: Set<string>) => {
    group.photos.forEach((p) => {
      if (p.id !== keepId) next.add(p.id);
    });
  };

  /** 收起指定组：单组「留这张」是明确的完成动作，收起它才能顺畅走到下一组 */
  const collapseGroup = useCallback((key: string) => {
    if (!key) return;
    setExpandedGroups((prev) => {
      if (!prev.has(key)) return prev;
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
  }, []);

  /** 单组：只保留最早的原始照片，其余拷贝标记为待删除 */
  const handleKeepOriginalInGroup = useCallback(
    (group: DuplicateGroup) => {
      const key = groupKeyOf(group);
      const keepId = group.photos.find((p) => p.isRecommended)?.id ?? group.photos[0]?.id ?? '';
      if (!keepId) return;
      pushHistory();
      setKeepIds((prev) => new Map(prev).set(key, keepId));
      setMarkedIds((prev) => {
        const next = new Set<string>(prev);
        // 先清掉本组原有标记：整组待删时点「留这张」必须把保留项救回来
        group.photos.forEach((p) => next.delete(p.id));
        markCopiesOfGroup(group, keepId, next);
        return next;
      });
      collapseGroup(key);
    },
    [collapseGroup, pushHistory]
  );

  /** 单张：保留这一张，组内其余成员标记为待删除（的「保留这张」单选） */
  const handleKeepPhotoInGroup = useCallback(
    (group: DuplicateGroup, photo: Photo) => {
      const key = groupKeyOf(group);
      pushHistory();
      setKeepIds((prev) => new Map(prev).set(key, photo.id));
      setMarkedIds((prev) => {
        const next = new Set<string>(prev);
        group.photos.forEach((p) => next.delete(p.id));
        markCopiesOfGroup(group, photo.id, next);
        return next;
      });
      // 从卡片或并排对比确认保留，也是完成动作：收起这一组，回到队列
      collapseGroup(key);
    },
    [collapseGroup, pushHistory]
  );

  /** 整组保留：清掉这一组的待删标记，保留选择回到推荐项 */
  const handleKeepGroup = useCallback(
    (group: DuplicateGroup) => {
      const key = groupKeyOf(group);
      const hasDecision =
        keepIdsRef.current.has(key) || group.photos.some((p) => markedIdsRef.current.has(p.id));
      if (!hasDecision) return;
      pushHistory();
      setKeepIds((prev) => {
        if (!prev.has(key)) return prev;
        const next = new Map(prev);
        next.delete(key);
        return next;
      });
      setMarkedIds((prev) => {
        const next = new Set(prev);
        group.photos.forEach((p) => next.delete(p.id));
        return next;
      });
    },
    [pushHistory]
  );

  /**
   * 批量：每组保留建议的原图，其余拷贝标记为待删除。
   *
   * 口径全部收在 `planKeepAllOriginals` 里：**跳过有风险的组**（更早的那张可能是压缩版），
   * **沿用用户已显式选定的保留项**（不覆盖手动决定），并保留被跳过组的原有标记。
   * 在列表上方留一条可操作的说明，比事后在确认框里警告更有用。
   */
  const handleKeepAllOriginals = useCallback(() => {
    const plan = planKeepAllOriginals(orderedGroups, markedIdsRef.current, keepIdsRef.current);
    pushHistory();
    setKeepIds(plan.keepIds);
    setMarkedIds(plan.markedIds);
    setBulkSkip(
      plan.skippedGroups > 0 || plan.respectedGroups > 0
        ? {
            groups: plan.skippedGroups,
            marked: plan.markedIds.size,
            respected: plan.respectedGroups,
          }
        : null
    );
  }, [orderedGroups, pushHistory]);

  /**
   * 「移至废纸篓」先弹确认框再执行。
   *
   * 这一页的「只留每组原图」是一键勾选成百上千张的高危动作，而按钮就挨着它，
   * 主图库删除有二次确认、这里没有，风险不对等。
   */
  const handleConfirmDelete = useCallback(() => {
    if (markedPhotos.length === 0 || isVerifying || isProcessing) return;
    setIsDeleteConfirmOpen(true);
  }, [isProcessing, isVerifying, markedPhotos.length]);

  /** 待删清单 → 复制到剪贴板：每行一条完整路径（无磁盘路径时退回文件名） */
  const handleCopyMarked = useCallback(async () => {
    if (markedPhotos.length === 0) return;
    const text = buildMarkedListText(markedPhotos);
    try {
      const result = await copyText(text);
      if (result) {
        if (!result.ok) throw new Error(result.error);
      } else {
        await navigator.clipboard.writeText(text);
      }
      onNotify(`已复制 ${markedPhotos.length} 条待删清单`, 'success');
    } catch {
      onNotify('复制待删清单失败', 'error');
    }
  }, [markedPhotos, onNotify]);

  /** 待删清单 → 导出 CSV：目录由用户通过系统选择框授权，同名由主进程追加序号 */
  const handleExportMarked = useCallback(async () => {
    if (markedPhotos.length === 0) return;
    const chosen = await chooseDirectory({ allowCreate: true });
    if (!chosen) {
      onNotify('当前环境无法选择导出目录', 'error');
      return;
    }
    if (!chosen.ok) {
      onNotify(`导出失败：${chosen.error}`, 'error');
      return;
    }
    if (!chosen.data) return;
    const csv = `\uFEFF${buildMarkedListCsv(markedPhotos)}`;
    const written = await writeFileUnique(
      chosen.data,
      MARKED_LIST_FILE_NAME,
      encodeTextToBase64(csv)
    );
    if (!written) {
      onNotify('导出失败：应用内部连接已断开', 'error');
      return;
    }
    if (!written.ok) {
      onNotify(`导出失败：${written.error}`, 'error');
      return;
    }
    onNotify(`已导出 ${markedPhotos.length} 条待删清单到 ${written.data.path}`, 'success');
  }, [markedPhotos, onNotify]);

  /**
   * 确认删除：先为「完全重复」组做全文校验，再真正落盘。
   *
   * 为什么不能直接删：`fileId` 只覆盖 `size + 头尾各 64KB`，中间像素不参与哈希，
   * 同相机同参数、恰好体积相同的连拍图会落到同一个指纹上，而界面写的是
   * 「内容指纹一致 · 同一份文件」。删除不可逆，所以这里多付一次顺序读盘的代价，
   * 只放行逐字节相同的那几张；其余照片**撤销待删标记**并明确告知，
   * 而不是静默少删几张（用户会以为自己清干净了）。
   */
  const handleDeleteConfirmed = useCallback(async () => {
    setIsDeleteConfirmOpen(false);
    setBulkSkip(null);
    resetHistory();
    if (markedPhotos.length === 0) return;

    const deleting = new Set(markedPhotos.map((photo) => photo.id));
    const plan = planIdenticalDeletions(orderedGroups, deleting, (group) =>
      keepIdOf(group, markedIds, keepIds.get(groupKeyOf(group)))
    );

    // 没有「完全重复」组：与以前完全一致，不额外读盘
    if (plan.groups.length === 0) {
      onDeleteDuplicates(markedPhotos);
      return;
    }

    const verifyCount = plan.groups.reduce((sum, item) => sum + item.members.length, 0);
    setIsVerifying(true);
    onNotify(`正在核对 ${verifyCount} 张照片的完整内容，确认无误后再删除…`, 'info');
    try {
      const result = await verifyIdenticalDeletions(plan.groups, hashFileContentsViaIpc);

      const blocked = [...result.mismatched, ...result.unverified];
      if (blocked.length > 0) {
        const blockedIds = new Set(blocked.map((photo) => photo.id));
        setMarkedIds((prev) => {
          const next = new Set(prev);
          blockedIds.forEach((id) => next.delete(id));
          return next;
        });
        // 两类拦截说的是同一件事「这批没删成」，合并成一条：
        // 分成两条会在同一秒里叠两张几乎一样的警告。
        const notes: string[] = [];
        if (result.mismatched.length > 0) {
          notes.push(`${result.mismatched.length} 张虽然内容指纹相同，但完整内容并不一致`);
        }
        if (result.unverified.length > 0) {
          notes.push(`${result.unverified.length} 张无法读取完整内容（可能已被移动或没有权限）`);
        }
        onNotify(`${notes.join('；')}，已取消删除并保留`, 'warning');
      }

      const toDelete = [...plan.others, ...result.verified];
      if (toDelete.length > 0) onDeleteDuplicates(toDelete);
    } finally {
      setIsVerifying(false);
    }
  }, [orderedGroups, keepIds, markedIds, markedPhotos, onDeleteDuplicates, onNotify, resetHistory]);

  /** 重新分组那一条细进度用的总百分比；检测面板内部自行计算，不重复传 */
  const percent = scanOverallPercentOf(progress);

  const compareGroup = useMemo(
    () => (compareKey ? (orderedGroups.find((g) => groupKeyOf(g) === compareKey) ?? null) : null),
    [compareKey, orderedGroups]
  );

  /** 对比中的组在有序列表里的位置：用来提供「上一组 / 下一组」连续核实 */
  const compareIndex = compareGroup
    ? orderedGroups.findIndex((group) => groupKeyOf(group) === groupKeyOf(compareGroup))
    : -1;
  const hasPrevCompare = compareIndex > 0;
  const hasNextCompare = compareIndex >= 0 && compareIndex < orderedGroups.length - 1;

  const handleCompare = useCallback((group: DuplicateGroup) => {
    const key = groupKeyOf(group);
    if (key) {
      setCompareKey(key);
      setActiveKey(key);
    }
  }, []);

  const handleCompareStep = useCallback(
    (delta: 1 | -1) => {
      if (!compareKey) return;
      const index = orderedGroups.findIndex((group) => groupKeyOf(group) === compareKey);
      if (index < 0) return;
      const target = orderedGroups[index + delta];
      const key = target ? groupKeyOf(target) : '';
      if (!key) return;
      setCompareKey(key);
      setActiveKey(key);
    },
    [compareKey, orderedGroups]
  );

  const handleKeepFromCompare = useCallback(
    (photo: Photo) => {
      if (!compareGroup) return;
      handleKeepPhotoInGroup(compareGroup, photo);
    },
    [compareGroup, handleKeepPhotoInGroup]
  );

  /** 对比后发现这组并不是重复：直接忽略并关闭对比（忽略本身可在 Toast 里撤销） */
  const handleIgnoreFromCompare = useCallback(() => {
    if (!compareGroup) return;
    onIgnoreGroup(compareGroup.photos);
    setCompareKey(null);
  }, [compareGroup, onIgnoreGroup]);

  /** 列表滚动容器：键盘移动当前组时把它滚进视口 */
  const listContainerRef = useRef<HTMLDivElement>(null);

  /** 键盘过组：J/↓ 下一组、K/↑ 上一组；第一下从首 / 尾开始 */
  const moveActive = useCallback(
    (delta: 1 | -1) => {
      const keys = visibleGroups.map(groupKeyOf).filter(Boolean);
      if (keys.length === 0) return;
      setActiveKey((prev) => {
        const index = prev ? keys.indexOf(prev) : -1;
        if (index < 0) return delta > 0 ? keys[0] : keys[keys.length - 1];
        const nextIndex = Math.min(keys.length - 1, Math.max(0, index + delta));
        return keys[nextIndex];
      });
    },
    [visibleGroups]
  );

  useEffect(() => {
    if (!activeKey) return;
    const container = listContainerRef.current;
    if (!container) return;
    const escaped =
      typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape(activeKey)
        : activeKey.replace(/"/g, '\\"');
    const row = container.querySelector<HTMLElement>(`[data-group-key="${escaped}"]`);
    row?.scrollIntoView({ block: 'nearest' });
  }, [activeKey]);

  /**
   * 重复检测页的键盘闭环（全局快捷键在整页视图里已让行，这里只处理列表）：
   *   J/↓、K/↑ 移动当前组；Enter 展开 / 收起；L 保留建议原图并跳到下一组；C 并排对比。
   * 焦点在输入框、按钮或任何弹层里时让行给控件本身 —— 不能抢走 Enter / 空格的原生语义。
   */
  useEffect(() => {
    if (compareKey || isDeleteConfirmOpen || isProcessing || isVerifying || isSettingsOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      const editable =
        !!target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (editable || target?.closest('[role="dialog"]')) return;

      const key = event.key;
      if (key === 'j' || key === 'J' || key === 'ArrowDown') {
        event.preventDefault();
        moveActive(1);
        return;
      }
      if (key === 'k' || key === 'K' || key === 'ArrowUp') {
        event.preventDefault();
        moveActive(-1);
        return;
      }
      if (!activeKey) return;
      if (key === 'Enter') {
        // 焦点在按钮 / 卡片上时，回车属于该控件本身（展开 / 勾选）
        if (target?.closest('button, a, [role="checkbox"], [role="slider"]')) return;
        event.preventDefault();
        handleToggleGroup(activeKey);
        return;
      }
      const group = visibleGroups.find((item) => groupKeyOf(item) === activeKey);
      if (!group) return;
      if (key === 'l' || key === 'L') {
        event.preventDefault();
        const keys = visibleGroups.map(groupKeyOf).filter(Boolean);
        const index = keys.indexOf(activeKey);
        const nextKey = keys[index + 1] ?? keys[index - 1] ?? null;
        handleKeepOriginalInGroup(group);
        setActiveKey(nextKey);
        return;
      }
      if (key === 'c' || key === 'C') {
        event.preventDefault();
        handleCompare(group);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeKey,
    compareKey,
    handleCompare,
    handleKeepOriginalInGroup,
    handleToggleGroup,
    isDeleteConfirmOpen,
    isProcessing,
    isSettingsOpen,
    isVerifying,
    moveActive,
    visibleGroups,
  ]);

  /** 空状态的可执行建议：直接把「放宽 / 换范围 / 取消只看完全重复」做成按钮 */
  const cleanSuggestions = useMemo(() => {
    const items: { label: string; onClick: () => void }[] = [];
    if (exactOnly)
      items.push({ label: '同时查找相似照片', onClick: () => onExactOnlyChange(false) });
    if (scope !== 'all')
      items.push({ label: '改为全库跨目录', onClick: () => onScopeChange('all') });
    if (!exactOnly && similarity > DUPLICATE_SIMILARITY_MIN) {
      items.push({
        label: `放宽阈值到 ${DUPLICATE_SIMILARITY_MIN}% 再找一次`,
        onClick: () => onSimilarityChange(DUPLICATE_SIMILARITY_MIN),
      });
    }
    return items;
  }, [exactOnly, onExactOnlyChange, onScopeChange, onSimilarityChange, scope, similarity]);

  /**
   * 读屏播报：只在「阶段切换 / 结果落定」时换文案。
   * 百分比不进来 —— 每 100ms 播报一次数字比不播报更糟。
   */
  const hasScanRun = progress !== null;
  const scanPhase = progress?.phase;
  const announcement = useMemo(() => {
    if (isProcessing) {
      if (scanPhase === 'exact') return '正在找出完全重复的照片';
      return scanPhase === 'comparing' ? '第 2 步，正在比对分组' : '第 1 步，正在读取照片内容';
    }
    if (isRepartitioning) return '正在按新参数重新分组';
    if (duplicateGroups.length > 0) return `检测完成，找到 ${duplicateGroups.length} 组重复照片`;
    if (hasScanRun) return '检测完成，未找到重复照片';
    return '';
  }, [isProcessing, isRepartitioning, scanPhase, duplicateGroups.length, hasScanRun]);

  const allExpanded =
    visibleGroups.length > 0 &&
    visibleGroups.every((group) => expandedGroups.has(groupKeyOf(group)));
  /** 边扫边出组：已出组的阶段把整页进度换成顶部细进度条，列表照常可展开与标记 */
  const streamingWithGroups = isProcessing && orderedGroups.length > 0;
  const inSelectionMode = markedPhotos.length > 0;
  const hasActiveSearch = searchQuery.trim().length > 0;
  /** 「待处理」筛选下已经没有组可处理：画一条终点线，而不是给一片空白 */
  const queueFinished =
    listFilter === 'pending' &&
    !hasActiveSearch &&
    orderedGroups.length > 0 &&
    pendingGroups.length === 0 &&
    // 正在展开的组即使已处理也还留在列表里（方便继续点第二张），
    // 收起它之后才进入终点页
    visibleGroups.length === 0;
  /** 有结果但当前搜索 / 筛选下没有命中：给可清除的说明，而不是空白 */
  const noFilterMatches =
    !isProcessing && orderedGroups.length > 0 && visibleGroups.length === 0 && !queueFinished;

  /** 一键标记的说明文案：跳过风险组与沿用显式保留项都要说清楚，不静默吞掉 */
  const bulkSkipText = bulkSkip
    ? `${[
        bulkSkip.marked > 0 ? `已标记 ${bulkSkip.marked} 张` : '',
        bulkSkip.groups > 0
          ? `另有 ${bulkSkip.groups} 组存在分辨率或体积更大的副本，未自动标记，留给你逐组确认`
          : '',
        (bulkSkip.respected ?? 0) > 0
          ? `${bulkSkip.groups > 0 ? '其中' : ''}${bulkSkip.respected} 组沿用你已选定的保留项`
          : '',
      ]
        .filter(Boolean)
        .join('；')}。`
    : '';

  /** 删除确认框里的风险说明：整组清空 + 相似组，比单纯的张数更该被看见 */
  const deleteWarning = useMemo(() => {
    if (
      markedSummary.fullyMarkedGroups === 0 &&
      markedSummary.similarGroups === 0 &&
      identicalMarkedGroups === 0
    ) {
      return null;
    }
    return (
      <>
        {markedSummary.fullyMarkedGroups > 0 && (
          <p>
            有 {markedSummary.fullyMarkedGroups} 组的所有照片都在待删列表中，删除后这{' '}
            {markedSummary.fullyMarkedGroups} 组将一张不剩。
          </p>
        )}
        {markedSummary.similarGroups > 0 && (
          <p>
            其中 {markedSummary.similarGroups} 组是「相似」而非完全相同
            {markedSummary.lowestSimilarity !== null
              ? `（最低 ${markedSummary.lowestSimilarity}%）`
              : ''}
            ，建议先并排对比。
          </p>
        )}
        {identicalMarkedGroups > 0 && (
          <p>
            其中 {identicalMarkedGroups} 组是「指纹一致」：删除前会逐字节核对完整内容，
            内容并不一致的照片会被自动保留。
          </p>
        )}
      </>
    );
  }, [identicalMarkedGroups, markedSummary]);

  return (
    <div data-testid="duplicates-view" className="flex-1 flex flex-col w-full min-h-0">
      <DuplicateDetectorHeader
        onRecheck={onRecheck}
        onStartCulling={onStartCulling}
        updatePill={updatePill}
        busy={isProcessing || isRepartitioning}
        onOpenSettings={() => setIsSettingsOpen(true)}
      />

      {/* 读屏播报区：阶段切换与结果落定时才换文案，不跟着百分比抖动 */}
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>

      <div className="flex-1 flex min-h-0">
        {/* 中栏：情境条 + 分组列表 */}
        <div className="flex-1 flex flex-col min-w-0">
          <DuplicateContextBar
            inSelectionMode={inSelectionMode}
            markedCount={markedPhotos.length}
            markedSize={markedSummary.bytes}
            fullyMarkedGroups={markedSummary.fullyMarkedGroups}
            isProcessing={isProcessing}
            progressStarted={hasScanRun}
            groupCount={stats.groupCount}
            totalDuplicateCount={stats.totalDuplicateCount}
            copyCount={copyCount}
            copyBytes={copyBytes}
            decidedCount={decidedKeys.size}
            pendingCount={pendingGroups.length}
            pendingOnly={listFilter === 'pending'}
            onTogglePendingOnly={handleTogglePendingOnly}
            allExpanded={allExpanded}
            canUndo={undoCount > 0}
            onUndo={handleUndo}
            onClearSelection={handleClearSelection}
            onCopyMarked={() => {
              void handleCopyMarked();
            }}
            onExportMarked={() => {
              void handleExportMarked();
            }}
            onConfirmDelete={handleConfirmDelete}
            onExpandAll={handleExpandAll}
            onKeepAllOriginals={handleKeepAllOriginals}
            keepRuleLabel={keepRuleLabelOf(keepRule)}
          />

          {/* 重新分组：结果列表原地保留，只在顶部叠一条细进度，方便连续微调阈值 */}
          {isRepartitioning && (
            <div className="mx-4 mb-1 h-0.5 shrink-0 rounded-full bg-[var(--bg-glass-hover)] overflow-hidden">
              <div
                className="h-full rounded-full bg-[var(--accent-blue)] transition-[width] duration-180 ease-out"
                style={{ width: `${Math.max(8, percent)}%` }}
              />
            </div>
          )}

          {/* 一键标记的说明：给出数量与出口，而不是静默跳过或静默改掉手动选择 */}
          {bulkSkip && !isProcessing && (
            <div className="mx-4 mb-2 shrink-0 rounded-xl border border-[rgba(var(--accent-orange-rgb),0.28)] bg-[rgba(var(--accent-orange-rgb),0.08)] px-3 py-2 flex items-start gap-2.5">
              <span className="mt-0.5 shrink-0 text-[var(--accent-orange)]">
                <WarningIcon size={13} />
              </span>
              <p className="flex-1 min-w-0 text-caption leading-relaxed text-[var(--text-secondary)]">
                {bulkSkipText}
              </p>
              {bulkSkip.groups > 0 && (
                <button
                  onClick={() => {
                    setBulkSkip(null);
                    applyListFilter('risky');
                  }}
                  className="shrink-0 text-caption font-medium text-[var(--accent-orange)] hover:opacity-80 px-2 py-1 rounded-lg hover:bg-[rgba(var(--accent-orange-rgb),0.12)] whitespace-nowrap"
                >
                  只看这 {bulkSkip.groups} 组
                </button>
              )}
              <button
                onClick={() => setBulkSkip(null)}
                aria-label="关闭提示"
                className="shrink-0 text-caption text-[var(--text-tertiary)] hover:text-[var(--text-primary)] px-1.5 py-1 rounded-lg hover:bg-[var(--bg-glass-hover)]"
              >
                ✕
              </button>
            </div>
          )}

          {/* 搜索与筛选：100 / 1000 张重复照片时先缩小范围，再逐组处理。
              只影响展示列表，不改变批量动作的作用域。 */}
          {orderedGroups.length > 0 && !isProcessing && (
            <DuplicateFilterBar
              searchQuery={searchQuery}
              onSearchQueryChange={setSearchQuery}
              listFilter={listFilter}
              onListFilterChange={applyListFilter}
              counts={filterCounts}
              shownCount={visibleGroups.length}
              totalGroups={orderedGroups.length}
              onClearFilters={handleClearFilters}
            />
          )}

          {/* 内容区 */}
          <div ref={listContainerRef} className="flex-1 overflow-y-auto custom-scrollbar">
            {streamingWithGroups && (
              <DuplicateStreamingBar
                progress={progress}
                groupCount={orderedGroups.length}
                onCancel={onCancel}
              />
            )}
            {isProcessing && !streamingWithGroups && (
              <DuplicateScanProgressView progress={progress} onCancel={onCancel} />
            )}

            {!isProcessing && duplicateGroups.length === 0 && progress === null && (
              <DuplicateIntroState
                onRecheck={onRecheck}
                lastScanDescription={lastScanDescription}
                onRestoreLastScan={onRestoreLastScan}
              />
            )}

            {!isProcessing && duplicateGroups.length === 0 && progress !== null && (
              <DuplicateCleanState
                onRecheck={onRecheck}
                ignoredCount={ignoredGroups.length}
                suggestions={cleanSuggestions}
              />
            )}

            {/* 「待处理」走完了：给一条终点线，而不是空白 */}
            {!isProcessing && queueFinished && (
              <DuplicateQueueDone
                totalGroups={orderedGroups.length}
                markedCount={markedPhotos.length}
                markedBytes={markedSummary.bytes}
                ignoredCount={ignoredGroups.length}
                onShowAll={() => setListFilter('all')}
                onConfirmDelete={handleConfirmDelete}
              />
            )}

            {/* 有结果但搜索 / 筛选下没有命中：给一个明确出口 */}
            {noFilterMatches && (
              <div className="flex flex-col items-center justify-center gap-3 px-6 py-20 text-center">
                <p className="text-subhead font-medium text-[var(--text-primary)]">
                  没有符合当前条件的重复组
                </p>
                <p className="text-caption text-[var(--text-tertiary)]">
                  {hasActiveSearch
                    ? `没有文件名或文件夹包含「${searchQuery.trim()}」的组`
                    : '换一个筛选条件，或清除筛选查看全部结果'}
                </p>
                <button
                  type="button"
                  onClick={handleClearFilters}
                  className="rounded-lg border border-[var(--border-default)] px-3 py-1.5 text-caption font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)]"
                >
                  清除搜索与筛选
                </button>
              </div>
            )}

            {/* 分组结果：完整检测或边扫边出组都可展开与标记 */}
            {(isProcessing || !queueFinished) && orderedGroups.length > 0 && (
              <div className="px-4 pb-4 space-y-3">
                {visibleGroups.map((group, groupIndex) => {
                  const groupKey = groupKeyOf(group);
                  const sourceIndex = groupKey ? (groupIndexByKey.get(groupKey) ?? -1) : -1;
                  const isExpanded = !!groupKey && expandedGroups.has(groupKey);
                  // 只有展开过（或当前展开）的组才渲染卡片，避免打开页面就挂载全部缩略图
                  const shouldRenderCards =
                    isExpanded || (!!groupKey && mountedGroups.has(groupKey));

                  return (
                    <DuplicateGroupRow
                      key={groupKey || groupIndex}
                      group={group}
                      index={groupIndex}
                      totalGroups={visibleGroups.length}
                      expanded={isExpanded}
                      active={!!groupKey && groupKey === activeKey}
                      renderCards={shouldRenderCards}
                      markedIds={markedIds}
                      markedCount={sourceIndex >= 0 ? groupMarkedCounts[sourceIndex] || 0 : 0}
                      decided={!!groupKey && decidedKeys.has(groupKey)}
                      keepId={keepIdOf(
                        group,
                        markedIds,
                        groupKey ? keepIds.get(groupKey) : undefined
                      )}
                      keepDecided={!!groupKey && keepIds.has(groupKey)}
                      meta={sourceIndex >= 0 ? groupMeta[sourceIndex] : undefined}
                      onToggleGroup={handleToggleGroup}
                      onKeepOriginal={handleKeepOriginalInGroup}
                      onKeepGroup={handleKeepGroup}
                      onKeepPhoto={handleKeepPhotoInGroup}
                      onCompare={handleCompare}
                      onSelectAll={handleGroupSelectAll}
                      onIgnore={onIgnoreGroup}
                      onTogglePhoto={handleTogglePhoto}
                      onQuickLook={handleQuickLook}
                    />
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* 右侧检测面板：与图库的详情面板同位，承载参数与概况 */}
        {!isProcessing && (
          <DuplicateSettingsPanel
            similarity={similarity}
            onSimilarityChange={onSimilarityChange}
            scope={scope}
            onScopeChange={onScopeChange}
            exactOnly={exactOnly}
            onExactOnlyChange={onExactOnlyChange}
            keepRule={keepRule}
            onKeepRuleChange={onKeepRuleChange}
            similarityPreview={similarityPreview}
            selectedCount={selectedCount}
            scanReport={scanReport}
            ignoredGroups={ignoredGroups}
            onRestoreIgnored={onRestoreIgnored}
            photos={photos}
            groups={duplicateGroups}
            sortMode={sortMode}
            onSortModeChange={setSortMode}
          />
        )}
      </div>

      {/* 较窄窗口（xl 以下）右栏隐藏：参数、排序、报告与已忽略统一收进这个抽屉 */}
      <DuplicateSettingsDrawer
        isOpen={isSettingsOpen && !isProcessing}
        onClose={() => setIsSettingsOpen(false)}
        similarity={similarity}
        onSimilarityChange={onSimilarityChange}
        scope={scope}
        onScopeChange={onScopeChange}
        exactOnly={exactOnly}
        onExactOnlyChange={onExactOnlyChange}
        keepRule={keepRule}
        onKeepRuleChange={onKeepRuleChange}
        similarityPreview={similarityPreview}
        selectedCount={selectedCount}
        scanReport={scanReport}
        ignoredGroups={ignoredGroups}
        onRestoreIgnored={onRestoreIgnored}
        photos={photos}
        groups={duplicateGroups}
        sortMode={sortMode}
        onSortModeChange={setSortMode}
      />

      {/* 并排对比：把「凭什么留这张」摆到眼前，再决定删不删 */}
      <DuplicateCompareView
        isOpen={compareGroup !== null}
        group={compareGroup}
        keepId={
          compareGroup
            ? keepIdOf(compareGroup, markedIds, keepIds.get(groupKeyOf(compareGroup)))
            : ''
        }
        keepDecided={compareGroup ? keepIds.has(groupKeyOf(compareGroup)) : false}
        keepRule={keepRule}
        onKeep={handleKeepFromCompare}
        onClose={() => setCompareKey(null)}
        onPrevGroup={hasPrevCompare ? () => handleCompareStep(-1) : undefined}
        onNextGroup={hasNextCompare ? () => handleCompareStep(1) : undefined}
        onIgnore={handleIgnoreFromCompare}
      />

      {/* 与主图库共用同一个确认框：一键清空成百上千张之前必须先停下来确认一次 */}
      <DeleteConfirmModal
        isOpen={isDeleteConfirmOpen}
        count={markedPhotos.length}
        isDiskOperation
        itemLabel="张照片"
        warning={deleteWarning}
        items={markedPhotos.map((photo) => ({ name: photo.name, size: photo.size || 0 }))}
        onClose={() => setIsDeleteConfirmOpen(false)}
        onConfirm={handleDeleteConfirmed}
      />
    </div>
  );
};

export default DuplicateDetector;
