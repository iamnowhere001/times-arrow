import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Photo } from '@/types';
import { useThumbnailSrc } from '@/hooks/useThumbnailSrc';
import { useBurstGroups } from '@/hooks/useBurstGroups';
import { cameraKeyOf } from '@/lib/filter/filters';
import { photoTakenTime } from '@/lib/media/photoTime';
import {
  formatBurstOffset,
  formatBurstTime,
  pickBurstBest,
  type BurstGroup,
} from '@/lib/culling/burst';
import type { QualityScore } from '@/lib/culling/quality';
import { ChevronLeftIcon, RefreshIcon } from '@/components/icons';
import BurstCompareView from './BurstCompareView';

/**
 * 连拍挑选（整页视图）。
 *
 * 回答一件事：**这一串连拍里该留哪张**。
 * 分组与推荐完全基于已有数据（拍摄时间 / 相机 / dHash / 320px 缩略图），
 * 不上传、不建新索引；删除仍走图库的废纸篓链路（由 App 注入确认流程）。
 *
 * 性能与体验取舍（v0.8.0）：
 * - 卡片与组行都做 memo：评分批量到达时只重渲染分数真的变了的组；
 * - 组行启用 `content-visibility: auto`，展开到上百组时跳过视口外布局 / 绘制；
 * - 滚动接近底部自动加载下一页，同时保留「显示更多」按钮给键盘与读屏用户；
 * - 评分中显示进度条与「画质评分中…」，评分完成后推荐项自动校正。
 */

export interface BurstViewProps {
  /** 当前图库（已剔除实况配对视频）；本页不按筛选收窄 */
  photos: Photo[];
  onBack: () => void;
  onQuickLook: (photo: Photo) => void;
  /** 把「建议删除」的照片交给图库的删除确认（同一套废纸篓 / 撤销链路） */
  onRequestDelete: (photos: Photo[]) => void;
  isLeftPaneOpen: boolean;
}

const percent = (value: number): number => Math.max(0, Math.min(100, Math.round(value * 100)));

interface BurstPhotoCardProps {
  photo: Photo;
  isBest: boolean;
  offsetMs: number;
  score?: QualityScore;
  /** 后台评分仍在进行：未出分的卡片显示「画质评分中…」而不是「未评分」 */
  scoringPending: boolean;
  onQuickLook: (photo: Photo) => void;
}

const BurstPhotoCard = React.memo<BurstPhotoCardProps>(
  ({ photo, isBest, offsetMs, score, scoringPending, onQuickLook }) => {
    const src = useThumbnailSrc(photo, 320);
    const qualityText = score
      ? `画质 ${percent(score.score)}`
      : scoringPending
        ? '画质评分中…'
        : '画质未评分';
    const offsetText = formatBurstOffset(offsetMs);

    return (
      <button
        type="button"
        onClick={() => onQuickLook(photo)}
        title={`${photo.name}\n${qualityText}（组内相对排序，不是绝对评分）`}
        aria-label={`${photo.name}，${offsetText}${isBest ? '，建议保留' : ''}，${qualityText}`}
        className={`relative w-[132px] shrink-0 overflow-hidden rounded-xl border text-left transition-all ${
          isBest
            ? 'border-[rgba(var(--accent-blue-rgb),0.55)] bg-[rgba(var(--accent-blue-rgb),0.08)]'
            : 'border-[var(--border-subtle)] bg-[var(--bg-input)] hover:border-[var(--border-hover)]'
        }`}
      >
        <div className="relative h-[92px] w-full bg-[var(--bg-glass)]">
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
            {offsetText}
          </span>
          {isBest && (
            <span className="absolute right-1.5 top-1.5 rounded-md bg-[rgba(var(--accent-blue-rgb),0.9)] px-1.5 py-0.5 text-micro font-semibold text-[var(--accent-contrast)]">
              建议保留
            </span>
          )}
        </div>
        <div className="space-y-0.5 px-2 py-1.5">
          <p className="truncate text-body text-[var(--text-secondary)]">{photo.name}</p>
          <p className="text-micro text-[var(--text-quaternary)]">
            {qualityText}
            {score && score.sharpness < 0.25 ? ' · 偏糊' : ''}
            {score && score.exposure < 0.5 ? ' · 曝光不足' : ''}
          </p>
        </div>
      </button>
    );
  }
);
BurstPhotoCard.displayName = 'BurstPhotoCard';

interface BurstGroupRowProps {
  group: BurstGroup;
  scores: ReadonlyMap<string, QualityScore>;
  scoringPending: boolean;
  onQuickLook: (photo: Photo) => void;
  onRequestDelete: (photos: Photo[]) => void;
  onCompare: (group: BurstGroup) => void;
}

const BurstGroupRow = React.memo<BurstGroupRowProps>(
  ({ group, scores, scoringPending, onQuickLook, onRequestDelete, onCompare }) => {
    const best = useMemo(() => pickBurstBest(group.photos, scores), [group.photos, scores]);
    if (!best) return null;

    const others = group.photos.filter((photo) => photo.id !== best.id);
    const camera = cameraKeyOf(best) ?? '未知相机';
    const groupStart = group.startTime;
    const hasUnscored = scoringPending && group.photos.some((photo) => !scores.get(photo.id));

    return (
      <section className="burst-group-row rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-body font-medium text-[var(--text-primary)]">
              {group.photos.length} 张连拍 · {camera}
              {hasUnscored && (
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
              title={`把除「${best.name}」外的 ${others.length} 张交给删除确认`}
              className="shrink-0 rounded-xl border border-[rgba(var(--accent-orange-rgb),0.32)] bg-[rgba(var(--accent-orange-rgb),0.08)] px-3 py-1.5 text-body font-medium text-[var(--text-primary)] transition-colors hover:bg-[rgba(var(--accent-orange-rgb),0.16)] disabled:opacity-40"
            >
              保留最佳，标记其余 {others.length} 张
            </button>
          </div>
        </div>
        <div className="flex gap-2 overflow-x-auto pb-1">
          {group.photos.map((photo) => {
            const photoScore = scores.get(photo.id);
            return (
              <BurstPhotoCard
                key={photo.id}
                photo={photo}
                isBest={photo.id === best.id}
                offsetMs={Math.max(0, (photoTakenTime(photo) ?? groupStart) - groupStart)}
                score={photoScore}
                scoringPending={scoringPending && !photoScore}
                onQuickLook={onQuickLook}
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
      prev.onQuickLook !== next.onQuickLook ||
      prev.onRequestDelete !== next.onRequestDelete ||
      prev.onCompare !== next.onCompare
    ) {
      return false;
    }
    if (prev.scoringPending !== next.scoringPending) {
      // 只有还存在未出分的照片时才需要因「评分中 → 完成」重渲染
      if (prev.group.photos.some((photo) => !next.scores.get(photo.id))) return false;
    }
    for (const photo of prev.group.photos) {
      if (prev.scores.get(photo.id) !== next.scores.get(photo.id)) return false;
    }
    return true;
  }
);
BurstGroupRow.displayName = 'BurstGroupRow';

/** 首屏渲染的组数：每张卡片都会请求缩略图，一次铺开几百组会造成缩略图风暴 */
const GROUP_PAGE_SIZE = 60;

const BurstView: React.FC<BurstViewProps> = ({
  photos,
  onBack,
  onQuickLook,
  onRequestDelete,
  isLeftPaneOpen,
}) => {
  const {
    groups,
    isGrouping,
    groupingProgress,
    error,
    isScoring,
    scored,
    scoreTotal,
    scores,
    rescan,
  } = useBurstGroups(photos, true);
  /** 只渲染前若干组，避免一次挂载上千张卡片；滚到底部自动展开下一页 */
  const [groupLimit, setGroupLimit] = useState(GROUP_PAGE_SIZE);
  /** 正在并排对比的组 id；null 表示关着 */
  const [compareGroupId, setCompareGroupId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);

  const compareGroup = useMemo(
    () => (compareGroupId ? (groups.find((group) => group.id === compareGroupId) ?? null) : null),
    [compareGroupId, groups]
  );
  const compareBest = useMemo(
    () => (compareGroup ? pickBurstBest(compareGroup.photos, scores) : null),
    [compareGroup, scores]
  );

  const totalPhotos = useMemo(
    () => groups.reduce((sum, group) => sum + group.photos.length, 0),
    [groups]
  );
  const bulkTargets = useMemo(
    () =>
      groups.flatMap((group) => {
        const best = pickBurstBest(group.photos, scores);
        return best ? group.photos.filter((photo) => photo.id !== best.id) : [];
      }),
    [groups, scores]
  );

  const handleCompare = useCallback((group: BurstGroup) => setCompareGroupId(group.id), []);
  const handleCloseCompare = useCallback(() => setCompareGroupId(null), []);

  // 滚动到接近底部时自动展开下一批组：比必须点「显示更多」更顺，同时按钮仍保留给键盘用户
  useEffect(() => {
    if (groups.length <= groupLimit) return;
    const sentinel = sentinelRef.current;
    const root = scrollRef.current;
    if (!sentinel || !root || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        setGroupLimit((value) => Math.min(groups.length, value + GROUP_PAGE_SIZE));
      },
      { root, rootMargin: '480px 0px' }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [groups.length, groupLimit]);

  const statusText = isGrouping
    ? groupingProgress
      ? `正在识别连拍 ${groupingProgress.done} / ${groupingProgress.total}`
      : '正在识别连拍…'
    : isScoring
      ? `画质评分 ${scored} / ${scoreTotal}`
      : groups.length > 0
        ? `${groups.length} 组 · ${totalPhotos} 张`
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
      <div
        className={`app-drag relative z-20 shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] shadow-[var(--shadow-toolbar)] ${isLeftPaneOpen ? 'px-4' : 'pl-[var(--sidebar-safe-left)] pr-4'}`}
      >
        <div className="app-no-drag flex h-[52px] items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={onBack}
              title="返回图库（Esc）"
              aria-label="返回图库"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[var(--text-secondary)] transition-all duration-200 hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] active:scale-[0.98]"
            >
              <ChevronLeftIcon size={16} strokeWidth={2.2} />
            </button>
            <div className="min-w-0">
              <h1 className="truncate text-heading font-semibold leading-tight tracking-[-0.02em] text-[var(--text-primary)]">
                连拍挑选
              </h1>
              <p className="truncate text-micro text-[var(--text-quaternary)]">
                按拍摄间隔与画面相似度分组，组内比较清晰度与曝光
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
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
              className="flex h-9 items-center gap-1.5 rounded-xl border border-[var(--border-default)] bg-[var(--bg-glass)] px-3.5 text-body font-medium text-[var(--text-secondary)] transition-all duration-200 hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-40 active:scale-[0.98]"
            >
              <RefreshIcon />
              重新识别
            </button>
            {groups.length > 0 && (
              <button
                type="button"
                disabled={bulkTargets.length === 0}
                onClick={() => onRequestDelete(bulkTargets)}
                title={`保留每组建议项，把其余 ${bulkTargets.length} 张交给删除确认`}
                className="flex h-9 items-center gap-1.5 rounded-xl border border-[rgba(var(--accent-orange-rgb),0.32)] bg-[rgba(var(--accent-orange-rgb),0.1)] px-3.5 text-body font-medium text-[var(--text-primary)] transition-all duration-200 hover:bg-[rgba(var(--accent-orange-rgb),0.16)] disabled:cursor-not-allowed disabled:opacity-40 active:scale-[0.98]"
              >
                保留每组最佳
              </button>
            )}
          </div>
        </div>
        {showProgressBar && (
          <div
            className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 overflow-hidden"
            aria-hidden="true"
          >
            <div
              className="h-full bg-[var(--accent-blue)] transition-[width] duration-200 ease-out"
              style={{ width: `${Math.max(2, progressPercent)}%` }}
            />
          </div>
        )}
      </div>

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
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
          <div className="flex h-full flex-col items-center justify-center gap-3">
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
        ) : (
          <div className="space-y-3">
            <p className="text-micro leading-relaxed text-[var(--text-quaternary)]">
              推荐项是组内的相对排序，不是绝对评分：清晰度与曝光越接近的一组，排序越可靠。
              评分完成前会先按文件体积给一个暂定推荐，算完自动校正。删除仍会进废纸篓， 可在「编辑 →
              撤销」找回。
            </p>
            {groups.slice(0, groupLimit).map((group) => (
              <BurstGroupRow
                key={group.id}
                group={group}
                scores={scores}
                scoringPending={isScoring}
                onQuickLook={onQuickLook}
                onRequestDelete={onRequestDelete}
                onCompare={handleCompare}
              />
            ))}
            {groups.length > groupLimit && (
              <div ref={sentinelRef} className="flex flex-col items-center gap-1 py-2">
                <button
                  type="button"
                  onClick={() => setGroupLimit((value) => value + GROUP_PAGE_SIZE)}
                  className="rounded-xl border border-[var(--border-default)] px-4 py-2 text-body font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)]"
                >
                  显示更多（剩余 {groups.length - groupLimit} 组）
                </button>
                <span className="text-micro text-[var(--text-quaternary)]">
                  继续向下滚动会自动加载
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      <BurstCompareView
        isOpen={compareGroup !== null}
        group={compareGroup}
        bestId={compareBest?.id ?? null}
        scores={scores}
        onClose={handleCloseCompare}
      />
    </div>
  );
};

export default BurstView;
