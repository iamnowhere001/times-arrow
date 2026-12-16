import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Photo } from '@/types';
import { useThumbnailSrc } from '@/hooks/useThumbnailSrc';
import { useBurstGroups, useBurstScores } from '@/hooks/useBurstGroups';
import { cameraKeyOf } from '@/lib/filter/filters';
import { photoTakenTime } from '@/lib/media/photoTime';
import {
  filterBurstGroups,
  formatBurstOffset,
  formatBurstTime,
  resolveBurstBest,
  sortBurstGroups,
  type BurstGroup,
  type BurstSortMode,
} from '@/lib/culling/burst';
import { qualityIssues, type QualityScore } from '@/lib/culling/quality';
import { RefreshIcon } from '@/components/icons';
import type { UpdatePillState } from '@/components/common/UpdatePill';
import ViewHeader from '@/components/layout/ViewHeader';
import BurstCompareView from './BurstCompareView';

/**
 * 连拍挑选（整页视图）。
 *
 * 回答一件事：**这一串连拍里该留哪张**。
 * 分组与推荐完全基于已有数据（拍摄时间 / 相机 / dHash / 320px 缩略图），
 * 不上传、不建新索引；删除仍走图库的废纸篓链路（由 App 注入确认流程）。
 *
 * 性能与体验取舍：
 * - 卡片与组行都做 memo：评分批量到达时只重渲染分数真的变了的组；
 * - 组行启用 `content-visibility: auto`，展开到上百组时跳过视口外布局 / 绘制；
 * - 滚动接近底部自动加载下一页，同时保留「显示更多」按钮给键盘与读屏用户；
 * - 画质评分只覆盖当前已渲染的组，滚动加载后再继续下一批，不把整库一次性排队；
 * - 支持手动指定每组保留项、单张移除、按张数筛选与排序，批量操作尊重手动选择。
 */

export interface BurstViewProps {
  /** 当前图库（已剔除实况配对视频）；本页不按筛选收窄 */
  photos: Photo[];
  onQuickLook: (photo: Photo) => void;
  /** 把「建议删除」的照片交给图库的删除确认（同一套废纸篓 / 撤销链路） */
  onRequestDelete: (photos: Photo[]) => void;
  /** 侧栏收起时补位显示的更新胶囊 */
  updatePill?: UpdatePillState;
}

const percent = (value: number): number => Math.max(0, Math.min(100, Math.round(value * 100)));

const SIZE_FILTERS = [
  { value: 0, label: '全部' },
  { value: 3, label: '3 张以上' },
  { value: 5, label: '5 张以上' },
] as const;

const SORT_OPTIONS: { value: BurstSortMode; label: string }[] = [
  { value: 'newest', label: '最新优先' },
  { value: 'oldest', label: '最早优先' },
  { value: 'largest', label: '张数最多' },
];

interface BurstPhotoCardProps {
  photo: Photo;
  /** 组内序号（1-based），同秒钟连拍也能一眼分清第几张 */
  position: number;
  isBest: boolean;
  /** 当前保留项来自用户手动指定，而不是系统推荐 */
  isManualBest: boolean;
  offsetMs: number;
  score?: QualityScore;
  /** 后台评分仍在进行：未出分的卡片显示「画质评分中…」而不是「待评分」 */
  scoringPending: boolean;
  /** 这张照片已经尝试过且解码失败（不再重试直到用户点重试） */
  scoreFailed: boolean;
  onQuickLook: (photo: Photo) => void;
  onChooseBest: (photoId: string | null) => void;
  onRequestDelete: (photos: Photo[]) => void;
}

const BurstPhotoCard = React.memo<BurstPhotoCardProps>(
  ({
    photo,
    position,
    isBest,
    isManualBest,
    offsetMs,
    score,
    scoringPending,
    scoreFailed,
    onQuickLook,
    onChooseBest,
    onRequestDelete,
  }) => {
    const src = useThumbnailSrc(photo, 320);
    const qualityText = score
      ? `画质 ${percent(score.score)}`
      : scoreFailed
        ? '无法评分'
        : scoringPending
          ? '画质评分中…'
          : '待评分';
    const issues = score ? qualityIssues(score) : [];
    const qualityLine = issues.length > 0 ? `${qualityText} · ${issues.join(' / ')}` : qualityText;
    const offsetText = formatBurstOffset(offsetMs);
    const title = `${photo.name}\n第 ${position} 张 · ${offsetText}\n${qualityLine}${
      score ? '（组内相对排序，不是绝对评分）' : ''
    }`;

    const cardClass = isBest
      ? isManualBest
        ? 'border-[rgba(var(--accent-green-rgb),0.55)] bg-[rgba(var(--accent-green-rgb),0.08)]'
        : 'border-[rgba(var(--accent-blue-rgb),0.55)] bg-[rgba(var(--accent-blue-rgb),0.08)]'
      : 'border-[var(--border-subtle)] bg-[var(--bg-input)] hover:border-[var(--border-hover)]';

    return (
      <div
        className={`group/card w-[156px] shrink-0 overflow-hidden rounded-xl border text-left transition-all ${cardClass}`}
      >
        <button
          type="button"
          onClick={() => onQuickLook(photo)}
          title={title}
          aria-label={`${photo.name}，第 ${position} 张，${offsetText}，${
            isBest ? (isManualBest ? '已选保留' : '建议保留') : '未保留'
          }，${qualityLine}`}
          className="block w-full text-left outline-hidden"
        >
          <div className="relative h-[104px] w-full bg-[var(--bg-glass)]">
            {src ? (
              <img
                src={src}
                alt={photo.name}
                loading="lazy"
                decoding="async"
                className="h-full w-full object-cover"
                draggable={false}
              />
            ) : (
              <div className="h-full w-full animate-pulse bg-[var(--bg-glass-hover)]" />
            )}
            <span className="absolute left-1.5 top-1.5 rounded-md bg-[rgba(0,0,0,0.55)] px-1.5 py-0.5 text-micro font-medium tabular-nums text-white">
              #{position} · {offsetText}
            </span>
            {isBest && (
              <span
                className={`absolute right-1.5 top-1.5 rounded-md px-1.5 py-0.5 text-micro font-semibold text-[var(--accent-contrast)] ${
                  isManualBest
                    ? 'bg-[var(--accent-green)]'
                    : 'bg-[rgba(var(--accent-blue-rgb),0.9)]'
                }`}
              >
                {isManualBest ? '已选保留' : '建议保留'}
              </span>
            )}
          </div>
          <div className="space-y-0.5 px-2 pb-1 pt-1.5">
            <p className="truncate text-body text-[var(--text-secondary)]">{photo.name}</p>
            <p
              className={`truncate text-micro ${
                scoreFailed ? 'text-[var(--accent-orange)]' : 'text-[var(--text-quaternary)]'
              }`}
              title={scoreFailed ? '缩略图读取失败，可在顶部重试评分' : qualityLine}
            >
              {qualityLine}
            </p>
          </div>
        </button>
        <div className="flex items-center gap-1 px-2 pb-2">
          {isBest && !isManualBest ? (
            <span
              className="flex-1 rounded-lg border border-[rgba(var(--accent-blue-rgb),0.28)] bg-[rgba(var(--accent-blue-rgb),0.1)] px-1.5 py-1 text-center text-micro font-medium text-[var(--accent-blue)]"
              title="系统按画质与文件信息推荐的保留项；可点其他照片的「保留这张」改选"
            >
              推荐保留
            </span>
          ) : (
            <button
              type="button"
              onClick={() => onChooseBest(isBest ? null : photo.id)}
              title={isBest ? '取消手动指定，回到系统推荐' : `把「${photo.name}」设为这组保留项`}
              className="min-w-0 flex-1 truncate rounded-lg border border-[var(--border-default)] bg-[var(--bg-glass)] px-1.5 py-1 text-center text-micro font-medium text-[var(--text-secondary)] transition-colors hover:border-[rgba(var(--accent-green-rgb),0.45)] hover:bg-[rgba(var(--accent-green-rgb),0.12)] hover:text-[var(--accent-green)]"
            >
              {isBest ? '取消指定' : '保留这张'}
            </button>
          )}
          <button
            type="button"
            onClick={() => onRequestDelete([photo])}
            title={`把「${photo.name}」交给删除确认（进废纸篓，可撤销）`}
            className="shrink-0 rounded-lg px-1.5 py-1 text-micro font-medium text-[var(--text-quaternary)] transition-colors hover:bg-[rgba(var(--accent-pink-rgb),0.12)] hover:text-[var(--accent-pink)]"
          >
            删除
          </button>
        </div>
      </div>
    );
  }
);
BurstPhotoCard.displayName = 'BurstPhotoCard';

interface BurstGroupRowProps {
  group: BurstGroup;
  scores: ReadonlyMap<string, QualityScore>;
  failedIds: ReadonlySet<string>;
  scoringPending: boolean;
  preferredId: string | null;
  onQuickLook: (photo: Photo) => void;
  onRequestDelete: (photos: Photo[]) => void;
  onCompare: (group: BurstGroup) => void;
  onChooseBest: (groupId: string, photoId: string | null) => void;
}

const BurstGroupRow = React.memo<BurstGroupRowProps>(
  ({
    group,
    scores,
    failedIds,
    scoringPending,
    preferredId,
    onQuickLook,
    onRequestDelete,
    onCompare,
    onChooseBest,
  }) => {
    const handleChoose = useCallback(
      (photoId: string | null) => onChooseBest(group.id, photoId),
      [group.id, onChooseBest]
    );
    const best = resolveBurstBest(group.photos, scores, preferredId);
    if (!best) return null;

    const manualPreferred = Boolean(preferredId && group.photos.some((p) => p.id === preferredId));
    const others = group.photos.filter((photo) => photo.id !== best.id);
    const camera = cameraKeyOf(best) ?? '未知相机';
    const groupStart = group.startTime;
    const hasUnscored = group.photos.some(
      (photo) => !scores.get(photo.id) && !failedIds.has(photo.id)
    );

    return (
      <section className="burst-group-row rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-body font-medium text-[var(--text-primary)]">
              {group.photos.length} 张连拍 · {camera}
              {manualPreferred && (
                <span className="ml-2 text-micro font-normal text-[var(--accent-green)]">
                  已手动指定保留
                </span>
              )}
              {scoringPending && hasUnscored && (
                <span className="ml-2 text-micro font-normal text-[var(--text-quaternary)]">
                  评分中…
                </span>
              )}
            </p>
            <p className="mt-0.5 text-micro text-[var(--text-quaternary)]">
              {formatBurstTime(group.startTime)} – {formatBurstTime(group.endTime)}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => onCompare(group)}
              title="并排对比这一组，同步缩放查看细节"
              className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-glass)] px-3 py-1.5 text-body font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)]"
            >
              并排对比
            </button>
            <button
              type="button"
              disabled={others.length === 0}
              onClick={() => onRequestDelete(others)}
              title={`保留「${best.name}」，把其余 ${others.length} 张交给删除确认`}
              className="shrink-0 rounded-xl border border-[rgba(var(--accent-orange-rgb),0.32)] bg-[rgba(var(--accent-orange-rgb),0.08)] px-3 py-1.5 text-body font-medium text-[var(--text-primary)] transition-colors hover:bg-[rgba(var(--accent-orange-rgb),0.16)] disabled:opacity-40"
            >
              保留{manualPreferred ? '所选' : '最佳'}，标记其余 {others.length} 张
            </button>
          </div>
        </div>
        <div className="flex gap-2 overflow-x-auto pb-1">
          {group.photos.map((photo, index) => {
            const photoScore = scores.get(photo.id);
            const failed = !photoScore && failedIds.has(photo.id);
            return (
              <BurstPhotoCard
                key={photo.id}
                photo={photo}
                position={index + 1}
                isBest={photo.id === best.id}
                isManualBest={manualPreferred && photo.id === best.id}
                offsetMs={Math.max(0, (photoTakenTime(photo) ?? groupStart) - groupStart)}
                score={photoScore}
                scoringPending={scoringPending && !photoScore && !failed}
                scoreFailed={failed}
                onQuickLook={onQuickLook}
                onChooseBest={handleChoose}
                onRequestDelete={onRequestDelete}
              />
            );
          })}
        </div>
      </section>
    );
  },
  (prev, next) => {
    if (
      prev.group !== next.group ||
      prev.preferredId !== next.preferredId ||
      prev.onQuickLook !== next.onQuickLook ||
      prev.onRequestDelete !== next.onRequestDelete ||
      prev.onCompare !== next.onCompare ||
      prev.onChooseBest !== next.onChooseBest
    ) {
      return false;
    }
    if (
      prev.scoringPending !== next.scoringPending &&
      next.group.photos.some((photo) => !next.scores.get(photo.id) && !next.failedIds.has(photo.id))
    ) {
      return false;
    }
    for (const photo of prev.group.photos) {
      if (prev.scores.get(photo.id) !== next.scores.get(photo.id)) return false;
      if (prev.failedIds.has(photo.id) !== next.failedIds.has(photo.id)) return false;
    }
    return true;
  }
);
BurstGroupRow.displayName = 'BurstGroupRow';

/** 首屏渲染的组数：每张卡片都会请求缩略图，一次铺开几百组会造成缩略图风暴 */
const GROUP_PAGE_SIZE = 60;

const BurstView: React.FC<BurstViewProps> = ({
  photos,
  onQuickLook,
  onRequestDelete,
  updatePill,
}) => {
  const { groups, isGrouping, groupingProgress, error, rescan } = useBurstGroups(photos, true);
  /** 只渲染前若干组，避免一次挂载上千张卡片；滚到底部自动展开下一页 */
  const [groupLimit, setGroupLimit] = useState(GROUP_PAGE_SIZE);
  const [sortMode, setSortMode] = useState<BurstSortMode>('newest');
  const [minPhotos, setMinPhotos] = useState(0);
  /** 用户手动指定的每组保留项：组 id → 照片 id（仅会话内，不写盘） */
  const [preferredByGroup, setPreferredByGroup] = useState<Record<string, string>>({});
  /** 正在并排对比的组 id；null 表示关着 */
  const [compareGroupId, setCompareGroupId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);

  const orderedGroups = useMemo(() => sortBurstGroups(groups, sortMode), [groups, sortMode]);
  const filteredGroups = useMemo(
    () => filterBurstGroups(orderedGroups, minPhotos),
    [orderedGroups, minPhotos]
  );
  const visibleGroups = useMemo(
    () => filteredGroups.slice(0, groupLimit),
    [filteredGroups, groupLimit]
  );
  /** 只给当前已渲染的组打分：大库进入页面时不会一次把几千张塞进缩略图队列 */
  const visiblePhotos = useMemo(() => {
    const list: Photo[] = [];
    for (const group of visibleGroups) list.push(...group.photos);
    return list;
  }, [visibleGroups]);
  const { scores, isScoring, scored, scoreTotal, failedIds, retryFailed } = useBurstScores(
    visiblePhotos,
    true
  );

  const totalPhotos = useMemo(
    () => groups.reduce((sum, group) => sum + group.photos.length, 0),
    [groups]
  );
  const filteredPhotoCount = useMemo(
    () => filteredGroups.reduce((sum, group) => sum + group.photos.length, 0),
    [filteredGroups]
  );
  const bulkTargets = useMemo(
    () =>
      groups.flatMap((group) => {
        const best = resolveBurstBest(group.photos, scores, preferredByGroup[group.id]);
        return best ? group.photos.filter((photo) => photo.id !== best.id) : [];
      }),
    [groups, scores, preferredByGroup]
  );

  const compareGroup = useMemo(
    () => (compareGroupId ? (groups.find((group) => group.id === compareGroupId) ?? null) : null),
    [compareGroupId, groups]
  );
  const comparePreferredId = compareGroup ? (preferredByGroup[compareGroup.id] ?? null) : null;
  const compareBest = useMemo(
    () => (compareGroup ? resolveBurstBest(compareGroup.photos, scores, comparePreferredId) : null),
    [compareGroup, scores, comparePreferredId]
  );

  const handleCompare = useCallback((group: BurstGroup) => setCompareGroupId(group.id), []);
  const handleCloseCompare = useCallback(() => setCompareGroupId(null), []);
  const handleChooseBest = useCallback((groupId: string, photoId: string | null) => {
    setPreferredByGroup((prev) => {
      if (photoId === null) {
        if (!(groupId in prev)) return prev;
        const next = { ...prev };
        delete next[groupId];
        return next;
      }
      if (prev[groupId] === photoId) return prev;
      return { ...prev, [groupId]: photoId };
    });
  }, []);
  const handleCompareChoose = useCallback(
    (photoId: string | null) => {
      if (!compareGroupId) return;
      handleChooseBest(compareGroupId, photoId);
    },
    [compareGroupId, handleChooseBest]
  );

  // 切换排序 / 筛选回到第一页，避免停留在旧列表的第 N 页位置
  useEffect(() => {
    setGroupLimit(GROUP_PAGE_SIZE);
  }, [sortMode, minPhotos]);

  // 滚动到接近底部时自动展开下一批组：比必须点「显示更多」更顺，同时按钮仍保留给键盘用户
  useEffect(() => {
    if (filteredGroups.length <= groupLimit) return;
    const sentinel = sentinelRef.current;
    const root = scrollRef.current;
    if (!sentinel || !root || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        setGroupLimit((value) => Math.min(filteredGroups.length, value + GROUP_PAGE_SIZE));
      },
      { root, rootMargin: '480px 0px' }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [filteredGroups.length, groupLimit]);

  const statusText = isGrouping
    ? groupingProgress
      ? `正在识别连拍 ${groupingProgress.done} / ${groupingProgress.total}`
      : '正在识别连拍…'
    : isScoring
      ? `画质评分 ${scored} / ${scoreTotal}`
      : groups.length > 0
        ? minPhotos > 0
          ? `${filteredGroups.length} / ${groups.length} 组 · ${filteredPhotoCount} 张`
          : `${groups.length} 组 · ${totalPhotos} 张`
        : '';
  const progressPercent = isScoring
    ? scoreTotal > 0
      ? percent(scored / scoreTotal)
      : 0
    : isGrouping && groupingProgress && groupingProgress.total > 0
      ? percent(groupingProgress.done / groupingProgress.total)
      : 0;
  const showProgressBar = (isGrouping && groupingProgress !== null) || isScoring;

  return (
    <div className="immersive-surface flex min-h-0 w-full flex-1 flex-col bg-[var(--bg-primary)]">
      <ViewHeader
        updatePill={updatePill}
        progress={showProgressBar ? Math.max(2, progressPercent) : undefined}
      >
        <div className="min-w-0">
          <h1 className="truncate text-heading font-semibold leading-tight tracking-[-0.02em] text-[var(--text-primary)]">
            连拍挑选
          </h1>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <span
            className="hidden text-micro tabular-nums text-[var(--text-tertiary)] sm:inline"
            role="status"
            aria-live="polite"
          >
            {statusText}
          </span>
          <button
            type="button"
            onClick={rescan}
            disabled={isGrouping}
            className="flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-glass)] px-3 text-body font-medium text-[var(--text-secondary)] transition-all duration-200 hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-40 active:scale-[0.98]"
          >
            <RefreshIcon size={14} />
            重新识别
          </button>
          {groups.length > 0 && (
            <button
              type="button"
              disabled={bulkTargets.length === 0}
              onClick={() => onRequestDelete(bulkTargets)}
              title={`保留每组首选（含手动指定），把其余 ${bulkTargets.length} 张交给删除确认`}
              className="flex h-8 items-center gap-1.5 rounded-lg border border-[rgba(var(--accent-orange-rgb),0.32)] bg-[rgba(var(--accent-orange-rgb),0.1)] px-3 text-body font-medium text-[var(--text-primary)] transition-all duration-200 hover:bg-[rgba(var(--accent-orange-rgb),0.16)] disabled:cursor-not-allowed disabled:opacity-40 active:scale-[0.98]"
            >
              保留每组最佳
              <span className="tabular-nums opacity-75">{bulkTargets.length}</span>
            </button>
          )}
        </div>
      </ViewHeader>

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
        {groups.length > 0 && (
          <div className="sticky top-0 z-10 flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-[var(--border-subtle)] bg-[var(--bg-primary)] px-4 py-2">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-caption">
              <span className="font-medium tabular-nums text-[var(--text-primary)]">
                {minPhotos > 0
                  ? `${filteredGroups.length} / ${groups.length} 组`
                  : `${groups.length} 组 · ${totalPhotos} 张`}
              </span>
              {minPhotos > 0 && (
                <span className="tabular-nums text-[var(--text-tertiary)]">
                  · {filteredPhotoCount} 张
                </span>
              )}
              {bulkTargets.length > 0 && (
                <span className="tabular-nums text-[var(--text-tertiary)]">
                  · 可精简{' '}
                  <span className="font-medium text-[var(--text-secondary)]">
                    {bulkTargets.length}
                  </span>{' '}
                  张
                </span>
              )}
              {isScoring && (
                <span className="tabular-nums text-[var(--accent-blue)]">
                  · 评分中 {scored} / {scoreTotal}
                </span>
              )}
              {!isScoring && failedIds.size > 0 && (
                <button
                  type="button"
                  onClick={retryFailed}
                  title="这些照片的缩略图读取失败，点了会重新尝试评分"
                  className="text-[var(--accent-orange)] underline-offset-2 hover:underline"
                >
                  · 有 {failedIds.size} 张无法评分，重试
                </button>
              )}
            </div>
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label="按连拍张数筛选"
                className="flex items-center gap-0.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-glass)] p-0.5"
              >
                {SIZE_FILTERS.map((option) => {
                  const active = minPhotos === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setMinPhotos(option.value)}
                      className={`rounded-md px-2 py-1 text-caption transition-colors ${
                        active
                          ? 'bg-[rgba(var(--accent-blue-rgb),0.16)] font-medium text-[var(--accent-blue)]'
                          : 'text-[var(--text-tertiary)] hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>
              <label className="flex items-center gap-1.5 text-caption text-[var(--text-tertiary)]">
                <span className="sr-only">排序方式</span>
                <select
                  value={sortMode}
                  onChange={(event) => setSortMode(event.target.value as BurstSortMode)}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-caption text-[var(--text-primary)]"
                >
                  {SORT_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>
        )}

        <div className="px-4 py-4">
          {error && groups.length > 0 && (
            <div
              role="alert"
              className="mb-3 flex items-center justify-between gap-3 rounded-xl border border-[rgba(var(--accent-orange-rgb),0.32)] bg-[rgba(var(--accent-orange-rgb),0.08)] px-3 py-2 text-body text-[var(--text-primary)]"
            >
              <span>{error}</span>
              <button
                type="button"
                onClick={rescan}
                className="shrink-0 rounded-lg border border-[var(--border-default)] bg-[var(--bg-glass)] px-2.5 py-1 text-caption font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-glass-hover)]"
              >
                重试
              </button>
            </div>
          )}
          {isGrouping && groups.length === 0 ? (
            <div className="flex min-h-[320px] flex-col items-center justify-center gap-3">
              <div
                role="status"
                aria-label="正在识别连拍"
                className="h-8 w-8 animate-spin rounded-full border-2 border-[var(--border-default)] border-t-[var(--accent-blue)]"
              />
              <p className="text-caption tabular-nums text-[var(--text-tertiary)]">
                {groupingProgress
                  ? `正在识别连拍 ${groupingProgress.done} / ${groupingProgress.total}`
                  : '正在识别连拍…'}
              </p>
            </div>
          ) : error && groups.length === 0 ? (
            <div className="mx-auto mt-16 max-w-md text-center" role="alert">
              <p className="text-body font-medium text-[var(--text-primary)]">{error}</p>
              <button
                type="button"
                onClick={rescan}
                className="mt-4 rounded-xl border border-[var(--border-default)] bg-[var(--bg-glass)] px-4 py-2 text-body font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)]"
              >
                重新识别
              </button>
            </div>
          ) : groups.length === 0 ? (
            <div className="mx-auto mt-16 max-w-md text-center">
              <p className="text-body font-medium text-[var(--text-primary)]">没有发现连拍</p>
              <p className="mt-2 text-body leading-relaxed text-[var(--text-tertiary)]">
                连拍识别需要照片带拍摄时间与相机信息，并且相邻两张的画面足够接近。
                截图、扫描件与手动导入的图片通常不参与分组。
              </p>
            </div>
          ) : filteredGroups.length === 0 ? (
            <div className="mx-auto mt-16 max-w-md text-center">
              <p className="text-body font-medium text-[var(--text-primary)]">没有符合条件的连拍</p>
              <p className="mt-2 text-body leading-relaxed text-[var(--text-tertiary)]">
                当前只显示至少 {minPhotos} 张一组的连拍。
              </p>
              <button
                type="button"
                onClick={() => setMinPhotos(0)}
                className="mt-4 rounded-xl border border-[var(--border-default)] bg-[var(--bg-glass)] px-4 py-2 text-body font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)]"
              >
                显示全部
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-micro leading-relaxed text-[var(--text-quaternary)]">
                推荐是组内的相对排序，不是绝对评分：清晰度与曝光越接近的一组，排序越可靠。
                可点「保留这张」改指定，批量操作会尊重手动选择；评分完成前先按文件体积暂定推荐，
                算完自动校正。删除仍会进废纸篓，可在「编辑 → 撤销」找回。
              </p>
              {visibleGroups.map((group) => (
                <BurstGroupRow
                  key={group.id}
                  group={group}
                  scores={scores}
                  failedIds={failedIds}
                  scoringPending={isScoring}
                  preferredId={preferredByGroup[group.id] ?? null}
                  onQuickLook={onQuickLook}
                  onRequestDelete={onRequestDelete}
                  onCompare={handleCompare}
                  onChooseBest={handleChooseBest}
                />
              ))}
              {filteredGroups.length > groupLimit && (
                <div ref={sentinelRef} className="flex flex-col items-center gap-1 py-2">
                  <button
                    type="button"
                    onClick={() => setGroupLimit((value) => value + GROUP_PAGE_SIZE)}
                    className="rounded-xl border border-[var(--border-default)] px-4 py-2 text-body font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)]"
                  >
                    显示更多（剩余 {filteredGroups.length - groupLimit} 组）
                  </button>
                  <span className="text-micro text-[var(--text-quaternary)]">
                    继续向下滚动会自动加载
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <BurstCompareView
        isOpen={compareGroup !== null}
        group={compareGroup}
        bestId={compareBest?.id ?? null}
        preferredId={comparePreferredId}
        scores={scores}
        scoringPending={isScoring}
        failedIds={failedIds}
        onChooseBest={handleCompareChoose}
        onClose={handleCloseCompare}
      />
    </div>
  );
};

export default BurstView;
