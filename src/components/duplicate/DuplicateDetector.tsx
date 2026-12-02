import React, { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { Photo, type DuplicateGroup, type DuplicateScope } from '@/types';
import { type DuplicateScanProgress } from '@/utils';
import DeleteConfirmModal from '@/components/modal/DeleteConfirmModal';
import { scanOverallPercentOf } from '@/lib/duplicate/scanProgress';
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
import {
  DEFAULT_EXPANDED_GROUPS,
  computeGroupMeta,
  groupKeyOf,
  summaryLineOf,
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
  /** 上次检测摘要与还原入口（F27）：跨重启显示「上次扫到哪」 */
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

  const markedPhotos = useMemo(
    () => allPhotos.filter((p) => markedIds.has(p.id)),
    [allPhotos, markedIds]
  );

  const markedSize = useMemo(
    () => markedPhotos.reduce((sum, p) => sum + (p.size || 0), 0),
    [markedPhotos]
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

  /**
   * 本组当前的保留项：用户显式选择 > 未标记的推荐项 > 未标记的第一张 > 推荐项。
   * 最后两级是为了「用户把推荐项也勾成待删」时不至于出现「保留」和「待删」同时标在同一张上。
   */
  const keepIdOf = useCallback(
    (group: DuplicateGroup): string => {
      const explicit = keepIds.get(groupKeyOf(group));
      if (explicit && group.photos.some((p) => p.id === explicit)) return explicit;
      const recommended = group.photos.find((p) => p.isRecommended);
      if (recommended && !markedIds.has(recommended.id)) return recommended.id;
      const unmarked = group.photos.find((p) => !markedIds.has(p.id));
      return unmarked?.id || recommended?.id || group.photos[0]?.id || '';
    },
    [keepIds, markedIds]
  );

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
      const keys = duplicateGroups.map(groupKeyOf).filter(Boolean);
      const allOpen = keys.length > 0 && keys.every((key) => prev.has(key));
      return allOpen ? new Set() : new Set(keys);
    });
  }, [duplicateGroups]);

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

  const handleClearSelection = useCallback(() => setMarkedIds(new Set()), []);

  /** 把「除指定保留项外的成员」加入待删除集合 */
  const markCopiesOfGroup = (group: DuplicateGroup, keepId: string, next: Set<string>) => {
    group.photos.forEach((p) => {
      if (p.id !== keepId) next.add(p.id);
    });
  };

  /** 单组：只保留最早的原始照片，其余拷贝标记为待删除 */
  const handleKeepOriginalInGroup = useCallback((group: DuplicateGroup) => {
    const keepId = group.photos.find((p) => p.isRecommended)?.id ?? group.photos[0]?.id ?? '';
    if (!keepId) return;
    setKeepIds((prev) => new Map(prev).set(groupKeyOf(group), keepId));
    setMarkedIds((prev) => {
      const next = new Set<string>(prev);
      markCopiesOfGroup(group, keepId, next);
      return next;
    });
  }, []);

  /** 单张：保留这一张，组内其余成员标记为待删除（F26 的「保留这张」单选） */
  const handleKeepPhotoInGroup = useCallback((group: DuplicateGroup, photo: Photo) => {
    setKeepIds((prev) => new Map(prev).set(groupKeyOf(group), photo.id));
    setMarkedIds((prev) => {
      const next = new Set<string>(prev);
      group.photos.forEach((p) => next.delete(p.id));
      markCopiesOfGroup(group, photo.id, next);
      return next;
    });
  }, []);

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

  /** 批量（非默认）：每组保留最初的原图，删除重复拷贝 */
  const handleKeepAllOriginals = useCallback(() => {
    const next = new Set<string>();
    const nextKeep = new Map<string, string>();
    duplicateGroups.forEach((group) => {
      const keepId = group.photos.find((p) => p.isRecommended)?.id ?? group.photos[0]?.id;
      if (!keepId) return;
      nextKeep.set(groupKeyOf(group), keepId);
      markCopiesOfGroup(group, keepId, next);
    });
    setKeepIds(nextKeep);
    setMarkedIds(next);
  }, [duplicateGroups]);

  /**
   * 「移至回收站」先弹确认框再执行。
   *
   * 这一页的「只留每组原图」是一键勾选成百上千张的高危动作，而按钮就挨着它，
   * 主图库删除有二次确认、这里没有，风险不对等。
   */
  const handleConfirmDelete = useCallback(() => {
    if (markedPhotos.length === 0) return;
    setIsDeleteConfirmOpen(true);
  }, [markedPhotos.length]);

  const handleDeleteConfirmed = useCallback(() => {
    setIsDeleteConfirmOpen(false);
    if (markedPhotos.length === 0) return;
    onDeleteDuplicates(markedPhotos);
  }, [markedPhotos, onDeleteDuplicates]);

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
    duplicateGroups.length > 0 &&
    duplicateGroups.every((group) => expandedGroups.has(groupKeyOf(group)));
  const inSelectionMode = markedPhotos.length > 0;

  const summaryLine = summaryLineOf({
    isRepartitioning,
    isProcessing,
    comparing: progress?.phase === 'comparing',
    scope,
    selectedCount,
    exactOnly,
  });

  return (
    <div className="flex-1 flex flex-col w-full min-h-0">
      <DuplicateDetectorHeader
        onBack={onBack}
        onRecheck={onRecheck}
        onStartCulling={onStartCulling}
        isLeftPaneOpen={isLeftPaneOpen}
        summaryLine={summaryLine}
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
            markedSize={markedSize}
            isProcessing={isProcessing}
            progressStarted={hasScanRun}
            groupCount={stats.groupCount}
            totalDuplicateCount={stats.totalDuplicateCount}
            copyCount={copyCount}
            copyBytes={copyBytes}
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
              <DuplicateCleanState onRecheck={onRecheck} />
            )}

            {/* 分组结果 */}
            {!isProcessing && duplicateGroups.length > 0 && (
              <div className="px-4 pb-4 space-y-3">
                {duplicateGroups.map((group, groupIndex) => {
                  const groupKey = groupKeyOf(group);
                  const isExpanded = !!groupKey && expandedGroups.has(groupKey);
                  // 只有展开过（或当前展开）的组才渲染卡片，避免打开页面就挂载全部缩略图
                  const shouldRenderCards =
                    isExpanded || (!!groupKey && mountedGroups.has(groupKey));

                  return (
                    <DuplicateGroupRow
                      key={groupKey || groupIndex}
                      group={group}
                      index={groupIndex}
                      totalGroups={duplicateGroups.length}
                      expanded={isExpanded}
                      renderCards={shouldRenderCards}
                      markedIds={markedIds}
                      markedCount={groupMarkedCounts[groupIndex] || 0}
                      keepId={keepIdOf(group)}
                      keepDecided={!!groupKey && keepIds.has(groupKey)}
                      meta={groupMeta[groupIndex]}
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
        keepId={compareGroup ? keepIdOf(compareGroup) : ''}
        onKeep={handleKeepFromCompare}
        onClose={() => setCompareKey(null)}
      />

      {/* 与主图库共用同一个确认框：一键清空成百上千张之前必须先停下来确认一次 */}
      <DeleteConfirmModal
        isOpen={isDeleteConfirmOpen}
        count={markedPhotos.length}
        isDiskOperation
        items={markedPhotos.map((photo) => ({ name: photo.name, size: photo.size || 0 }))}
        onClose={() => setIsDeleteConfirmOpen(false)}
        onConfirm={handleDeleteConfirmed}
      />
    </div>
  );
};

export default DuplicateDetector;
