import React, { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { Photo, type DuplicateGroup, type DuplicateScope } from '@/types';
import { type DuplicateScanProgress } from '@/utils';
import type { ToastType } from '@/types/toast';
import DeleteConfirmModal from '@/components/modal/DeleteConfirmModal';
import { scanOverallPercentOf } from '@/lib/duplicate/scanProgress';
import {
  hashFileContentsViaIpc,
  planIdenticalDeletions,
  verifyIdenticalDeletions,
} from '@/lib/duplicate/contentVerify';
import { releasableSizeOf } from '@/lib/duplicate/ignoredGroups';
import type { DuplicateScanReport, IgnoredDuplicateGroup } from '@/lib/duplicate/ignoredGroups';
import DuplicateDetectorHeader from './DuplicateDetectorHeader';
import DuplicateContextBar from './DuplicateContextBar';
import DuplicateGroupRow from './DuplicateGroupRow';
import DuplicateScanProgressView from './DuplicateScanProgressView';
import DuplicateIntroState from './DuplicateIntroState';
import DuplicateCleanState from './DuplicateCleanState';
import DuplicateSettingsPanel from './DuplicateSettingsPanel';
import DuplicateCompareView from './DuplicateCompareView';
import DuplicateQueueDone from './DuplicateQueueDone';
import { WarningIcon } from './duplicateIcons';
import {
  DEFAULT_EXPANDED_GROUPS,
  computeGroupMeta,
  groupKeyOf,
  isGroupDecided,
  keepIdOf,
  recommendationCaveatOf,
  summarizeMarked,
} from './duplicateModel';

interface DuplicateDetectorProps {
  /** 返回图库（本页为整页视图，非弹窗） */
  onBack: () => void;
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
  /** 比对范围：全库跨目录 / 仅同目录 / 仅选中 */
  scope: DuplicateScope;
  onScopeChange: (scope: DuplicateScope) => void;
  /** 侧边栏是否展开：收起时顶栏左侧需为红绿灯按钮让位 */
  isLeftPaneOpen: boolean;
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

/**
 * 相似图片检测（整页视图）。
 *
 * 状态、展开 / 选中集合与删除确认都在这里；顶栏、情境条、分组行、
 * 检测进度、空状态、并排对比与右侧参数面板分别在同目录的独立文件里。
 */
const DuplicateDetector: React.FC<DuplicateDetectorProps> = ({
  onBack,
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
  scope,
  onScopeChange,
  isLeftPaneOpen,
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
  /** 展开的组（以组内最早照片 id 标识，见 groupKeyOf） */
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  /**
   * 已经「挂载过内容」的组。收起后仍保留挂载以复用缩略图，但**从未展开过的组不会渲染卡片**。
   * 这是本页最关键的内存优化：否则上百组 × 每组若干张会在打开页面瞬间全部挂载，
   * 每张卡片都会立刻请求一次磁盘缩略图，造成缩略图生成风暴与内存尖峰。
   */
  const [mountedGroups, setMountedGroups] = useState<Set<string>>(new Set());
  /** 被勾选「待删除」的照片 id，默认空，不做任何默认选择 */
  const [markedIds, setMarkedIds] = useState<Set<string>>(new Set());
  /**
   * 每组用户显式选定的保留项（组 key → 照片 id）。
   * 未显式选择时按检测管线给的推荐项（`isRecommended`）展示，因此默认就有一张「保留」。
   */
  const [keepIds, setKeepIds] = useState<Map<string, string>>(new Map());
  /** 正在并排对比的组 key */
  const [compareKey, setCompareKey] = useState<string | null>(null);
  /** 批量删除前的二次确认（复用主图库同一套确认框） */
  const [isDeleteConfirmOpen, setIsDeleteConfirmOpen] = useState(false);
  /**
   * 结果列表筛选：全部 / 只看还没做决定的组。
   * 「待处理」把一堆组收成一条能走完的队列，也让批量标记后的遗留项自己浮出来。
   */
  const [listFilter, setListFilter] = useState<'all' | 'pending'>('all');
  /** 一键标记后跳过的风险组：在列表上方留一条可操作的说明，不静默吞掉 */
  const [bulkSkip, setBulkSkip] = useState<{ groups: number; marked: number } | null>(null);
  /** 正在对「完全重复」组做全文校验：期间不接受新的删除点击 */
  const [isVerifying, setIsVerifying] = useState(false);

  const wasProcessingRef = useRef(isProcessing);

  // 仅在「新一轮检测开始 / 结束」时重置，避免删除几张后被折叠回顶部
  useEffect(() => {
    const wasProcessing = wasProcessingRef.current;
    if (isProcessing && !wasProcessing) {
      setMarkedIds(new Set());
      setKeepIds(new Map());
      setCompareKey(null);
      setExpandedGroups(new Set());
      setMountedGroups(new Set());
      setListFilter('all');
      setBulkSkip(null);
    } else if (!isProcessing && wasProcessing) {
      const expanded = new Set<string>();
      duplicateGroups.forEach((group, i) => {
        if (i < DEFAULT_EXPANDED_GROUPS) {
          const key = groupKeyOf(group);
          if (key) expanded.add(key);
        }
      });
      setExpandedGroups(expanded);
    }
    wasProcessingRef.current = isProcessing;
  }, [isProcessing, duplicateGroups]);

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

    // 保留选择指向的照片被删掉后必须一并清掉，否则组里没有任何一张显示「保留」，
    // 用户会以为这组没有推荐项
    setKeepIds((prev) => {
      if (prev.size === 0) return prev;
      const valid = new Set<string>();
      duplicateGroups.forEach((group) => group.photos.forEach((p) => valid.add(p.id)));
      let changed = false;
      const next = new Map<string, string>();
      prev.forEach((photoId, key) => {
        if (valid.has(photoId)) next.set(key, photoId);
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

  /** 照片 id → 所属组 key：单选改保留、删除保留项时都要反查 */
  const groupKeyByPhoto = useMemo(() => {
    const index = new Map<string, string>();
    duplicateGroups.forEach((group) => {
      const key = groupKeyOf(group);
      if (!key) return;
      group.photos.forEach((photo) => index.set(photo.id, key));
    });
    return index;
  }, [duplicateGroups]);

  const allPhotos = useMemo(
    () => duplicateGroups.flatMap((group) => group.photos),
    [duplicateGroups]
  );

  const groupMeta = useMemo(() => computeGroupMeta(duplicateGroups), [duplicateGroups]);

  /** 组 key → 在原始列表里的下标：筛选后仍要读到对应的 meta 与已标记数 */
  const groupIndexByKey = useMemo(() => {
    const index = new Map<string, number>();
    duplicateGroups.forEach((group, position) => {
      const key = groupKeyOf(group);
      if (key) index.set(key, position);
    });
    return index;
  }, [duplicateGroups]);

  const markedPhotos = useMemo(
    () => allPhotos.filter((p) => markedIds.has(p.id)),
    [allPhotos, markedIds]
  );

  /** 待删清单的汇总：张数 / 体积 / 整组清空 / 相似组，供情境条与确认框同源使用 */
  const markedSummary = useMemo(
    () => summarizeMarked(duplicateGroups, markedIds),
    [duplicateGroups, markedIds]
  );

  /**
   * 待删清单里有多少组属于「指纹一致」。
   * 这组删除前要读全文校验，确认框必须先说清楚 —— 否则用户会以为
   * 「内容指纹一致」等于「逐字节相同」。
   */
  const identicalMarkedGroups = useMemo(
    () =>
      duplicateGroups.filter(
        (group) => group.kind === 'identical' && group.photos.some((p) => markedIds.has(p.id))
      ).length,
    [duplicateGroups, markedIds]
  );

  /** 每组被选中的数量，用于组头统计与「整组删除」提示 */
  const groupMarkedCounts = useMemo(
    () =>
      duplicateGroups.map((group) =>
        group.photos.reduce((n, p) => n + (markedIds.has(p.id) ? 1 : 0), 0)
      ),
    [duplicateGroups, markedIds]
  );

  const stats = useMemo(() => {
    const totalDuplicateCount = duplicateGroups.reduce((sum, g) => sum + g.photos.length, 0);
    return {
      groupCount: duplicateGroups.length,
      totalDuplicateCount,
    };
  }, [duplicateGroups]);

  /**
   * 「拷贝」侧统计：每组除保留项外的照片数量与体积，
   * 用于回答「清干净能腾出多少空间」这个真正让人做决定的问题。
   */
  // 与右栏报告共用同一个纯函数：这里再算一遍就会出现「顶栏 14 组、报告 12 组」
  const { count: copyCount, bytes: copyBytes } = useMemo(
    () => releasableSizeOf(duplicateGroups),
    [duplicateGroups]
  );

  /** 已做决定的组：选过保留项，或至少标记了一张待删 */
  const decidedKeys = useMemo(() => {
    const keys = new Set<string>();
    duplicateGroups.forEach((group) => {
      const key = groupKeyOf(group);
      if (key && isGroupDecided(group, markedIds, keepIds.has(key))) keys.add(key);
    });
    return keys;
  }, [duplicateGroups, markedIds, keepIds]);

  const pendingGroups = useMemo(
    () => duplicateGroups.filter((group) => !decidedKeys.has(groupKeyOf(group))),
    [duplicateGroups, decidedKeys]
  );

  /**
   * 当前列表：筛选只影响展示，不影响「只留每组原图」的作用域。
   *
   * 正在展开的组即使已经标记了也留在列表里 —— 否则在「只看待处理」下点第一张卡片，
   * 整组就会立刻消失，用户连第二张都点不到。收起它（或切走筛选）才真正归档。
   */
  const visibleGroups = useMemo(() => {
    if (listFilter !== 'pending') return duplicateGroups;
    return duplicateGroups.filter((group) => {
      const key = groupKeyOf(group);
      return !decidedKeys.has(key) || (!!key && expandedGroups.has(key));
    });
  }, [listFilter, duplicateGroups, decidedKeys, expandedGroups]);

  const handleToggleGroup = useCallback((key: string) => {
    if (!key) return;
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

  /** 切到「只看待处理」时重置展开集：只留前 3 个待处理组，已处理的组一律收起 */
  const handleTogglePendingOnly = useCallback(() => {
    const next = listFilter === 'pending' ? 'all' : 'pending';
    setListFilter(next);
    if (next === 'pending') {
      // 不能把旧展开集并进来：批量标记后那些「已处理但还展开着」的组会继续占着筛选结果，
      // 队列视图就又变成一堆已完成的组。进入队列 = 从干净的待办开始。
      const firstKeys = pendingGroups.slice(0, 3).map(groupKeyOf).filter(Boolean);
      setExpandedGroups(new Set(firstKeys));
    }
  }, [listFilter, pendingGroups]);

  /** 单击标记：若把「保留项」标成待删，同时撤销那一组的保留选择，避免两条状态互相打架 */
  const handleTogglePhoto = useCallback(
    (photo: Photo) => {
      const groupKey = groupKeyByPhoto.get(photo.id);
      const turningOn = !markedIds.has(photo.id);
      if (turningOn && groupKey && keepIds.get(groupKey) === photo.id) {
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
    [groupKeyByPhoto, keepIds, markedIds]
  );

  const handleQuickLook = useCallback((photo: Photo) => onQuickLook(photo), [onQuickLook]);

  /** 整组全选 / 取消全选 */
  const handleGroupSelectAll = useCallback((photos: Photo[], mark: boolean) => {
    setMarkedIds((prev) => {
      const next = new Set(prev);
      photos.forEach((p) => (mark ? next.add(p.id) : next.delete(p.id)));
      return next;
    });
  }, []);

  const handleClearSelection = useCallback(() => {
    setMarkedIds(new Set());
    // 清空后「已标记 N 张」的说明就过期了，一并收掉
    setBulkSkip(null);
  }, []);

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
    [collapseGroup]
  );

  /** 单张：保留这一张，组内其余成员标记为待删除（的「保留这张」单选） */
  const handleKeepPhotoInGroup = useCallback(
    (group: DuplicateGroup, photo: Photo) => {
      const key = groupKeyOf(group);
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
    [collapseGroup]
  );

  /** 整组保留：清掉这一组的待删标记，保留选择回到推荐项 */
  const handleKeepGroup = useCallback((group: DuplicateGroup) => {
    const key = groupKeyOf(group);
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
  }, []);

  /**
   * 批量：每组保留建议的原图，其余拷贝标记为待删除。
   *
   * **跳过有风险的组**：推荐项按时间选出，但更早的那张可能是压缩版；
   * 这类组一旦自动标记，就会把真正的高分辨率原图删掉。跳过它们，
   * 在列表上方留一条「只看这几组」的说明，比事后在确认框里警告更有用。
   */
  const handleKeepAllOriginals = useCallback(() => {
    const next = new Set<string>();
    const nextKeep = new Map<string, string>();
    let skipped = 0;
    duplicateGroups.forEach((group) => {
      if (recommendationCaveatOf(group)) {
        skipped += 1;
        return;
      }
      const keepId = group.photos.find((p) => p.isRecommended)?.id ?? group.photos[0]?.id;
      if (!keepId) return;
      nextKeep.set(groupKeyOf(group), keepId);
      markCopiesOfGroup(group, keepId, next);
    });
    setKeepIds(nextKeep);
    setMarkedIds(next);
    setBulkSkip(skipped > 0 ? { groups: skipped, marked: next.size } : null);
  }, [duplicateGroups]);

  /**
   * 「移至回收站」先弹确认框再执行。
   *
   * 这一页的「只留每组原图」是一键勾选成百上千张的高危动作，而按钮就挨着它，
   * 主图库删除有二次确认、这里没有，风险不对等。
   */
  const handleConfirmDelete = useCallback(() => {
    if (markedPhotos.length === 0 || isVerifying) return;
    setIsDeleteConfirmOpen(true);
  }, [isVerifying, markedPhotos.length]);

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
    if (markedPhotos.length === 0) return;

    const deleting = new Set(markedPhotos.map((photo) => photo.id));
    const plan = planIdenticalDeletions(duplicateGroups, deleting, (group) =>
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
  }, [duplicateGroups, keepIds, markedIds, markedPhotos, onDeleteDuplicates, onNotify]);

  /** 重新分组那一条细进度用的总百分比；检测面板内部自行计算，不重复传 */
  const percent = scanOverallPercentOf(progress);

  const compareGroup = useMemo(
    () => (compareKey ? (duplicateGroups.find((g) => groupKeyOf(g) === compareKey) ?? null) : null),
    [compareKey, duplicateGroups]
  );

  const handleCompare = useCallback((group: DuplicateGroup) => {
    const key = groupKeyOf(group);
    if (key) setCompareKey(key);
  }, []);

  const handleKeepFromCompare = useCallback(
    (photo: Photo) => {
      if (!compareGroup) return;
      handleKeepPhotoInGroup(compareGroup, photo);
    },
    [compareGroup, handleKeepPhotoInGroup]
  );

  /**
   * 读屏播报：只在「阶段切换 / 结果落定」时换文案。
   * 百分比不进来 —— 每 100ms 播报一次数字比不播报更糟。
   */
  const hasScanRun = progress !== null;
  const scanPhase = progress?.phase;
  const announcement = useMemo(() => {
    if (isProcessing) {
      if (scanPhase === 'exact') return '正在按内容指纹找出完全重复的图片';
      return scanPhase === 'comparing' ? '第 2 步，正在比对分组' : '第 1 步，正在计算图片指纹';
    }
    if (isRepartitioning) return '正在按新参数重新分组';
    if (duplicateGroups.length > 0) return `检测完成，找到 ${duplicateGroups.length} 组重复照片`;
    if (hasScanRun) return '检测完成，未找到重复照片';
    return '';
  }, [isProcessing, isRepartitioning, scanPhase, duplicateGroups.length, hasScanRun]);

  const allExpanded =
    visibleGroups.length > 0 &&
    visibleGroups.every((group) => expandedGroups.has(groupKeyOf(group)));
  const inSelectionMode = markedPhotos.length > 0;
  /** 「待处理」筛选下已经没有组可处理：画一条终点线，而不是给一片空白 */
  const queueFinished =
    listFilter === 'pending' &&
    duplicateGroups.length > 0 &&
    pendingGroups.length === 0 &&
    // 正在展开的组即使已处理也还留在列表里（方便继续点第二张），
    // 收起它之后才进入终点页
    visibleGroups.length === 0;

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
        onBack={onBack}
        onRecheck={onRecheck}
        onStartCulling={onStartCulling}
        isLeftPaneOpen={isLeftPaneOpen}
        busy={isProcessing || isRepartitioning}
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
            onClearSelection={handleClearSelection}
            onConfirmDelete={handleConfirmDelete}
            onExpandAll={handleExpandAll}
            onKeepAllOriginals={handleKeepAllOriginals}
          />

          {/* 重新分组：结果列表原地保留，只在顶部叠一条细进度，方便连续微调阈值 */}
          {isRepartitioning && (
            <div className="mx-4 mb-1 h-0.5 shrink-0 rounded-full bg-[var(--bg-glass-hover)] overflow-hidden">
              <div
                className="h-full rounded-full bg-[var(--accent-blue)] transition-[width] duration-200 ease-out"
                style={{ width: `${Math.max(8, percent)}%` }}
              />
            </div>
          )}

          {/* 一键标记跳过的风险组：给出数量与出口，而不是静默留下几组没处理 */}
          {bulkSkip && !isProcessing && (
            <div className="mx-4 mb-2 shrink-0 rounded-xl border border-[rgba(var(--accent-orange-rgb),0.28)] bg-[rgba(var(--accent-orange-rgb),0.08)] px-3 py-2 flex items-start gap-2.5">
              <span className="mt-0.5 shrink-0 text-[var(--accent-orange)]">
                <WarningIcon size={13} />
              </span>
              <p className="flex-1 min-w-0 text-caption leading-relaxed text-[var(--text-secondary)]">
                {bulkSkip.marked > 0 ? `已标记 ${bulkSkip.marked} 张；` : ''}
                另有 {bulkSkip.groups} 组存在分辨率或体积更大的副本，未自动标记，留给你逐组确认。
              </p>
              <button
                onClick={() => {
                  setBulkSkip(null);
                  setListFilter('pending');
                  // 与「待处理」筛选同一条规则：进入队列时收起已处理的组
                  const firstKeys = pendingGroups.slice(0, 3).map(groupKeyOf).filter(Boolean);
                  setExpandedGroups(new Set(firstKeys));
                }}
                className="shrink-0 text-caption font-medium text-[var(--accent-orange)] hover:opacity-80 px-2 py-1 rounded-lg hover:bg-[rgba(var(--accent-orange-rgb),0.12)] whitespace-nowrap"
              >
                只看这 {bulkSkip.groups} 组
              </button>
              <button
                onClick={() => setBulkSkip(null)}
                aria-label="关闭提示"
                className="shrink-0 text-caption text-[var(--text-tertiary)] hover:text-[var(--text-primary)] px-1.5 py-1 rounded-lg hover:bg-[var(--bg-glass-hover)]"
              >
                ✕
              </button>
            </div>
          )}

          {/* 内容区 */}
          <div className="flex-1 overflow-y-auto custom-scrollbar">
            {isProcessing && <DuplicateScanProgressView progress={progress} onCancel={onCancel} />}

            {!isProcessing && duplicateGroups.length === 0 && progress === null && (
              <DuplicateIntroState
                onRecheck={onRecheck}
                lastScanDescription={lastScanDescription}
                onRestoreLastScan={onRestoreLastScan}
              />
            )}

            {!isProcessing && duplicateGroups.length === 0 && progress !== null && (
              <DuplicateCleanState onRecheck={onRecheck} ignoredCount={ignoredGroups.length} />
            )}

            {/* 「待处理」走完了：给一条终点线，而不是空白 */}
            {!isProcessing && queueFinished && (
              <DuplicateQueueDone
                totalGroups={duplicateGroups.length}
                markedCount={markedPhotos.length}
                markedBytes={markedSummary.bytes}
                ignoredCount={ignoredGroups.length}
                onShowAll={() => setListFilter('all')}
                onConfirmDelete={handleConfirmDelete}
              />
            )}

            {/* 分组结果 */}
            {!isProcessing && duplicateGroups.length > 0 && !queueFinished && (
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
            selectedCount={selectedCount}
            scanReport={scanReport}
            ignoredGroups={ignoredGroups}
            onRestoreIgnored={onRestoreIgnored}
            photos={photos}
          />
        )}
      </div>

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
        onKeep={handleKeepFromCompare}
        onClose={() => setCompareKey(null)}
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
