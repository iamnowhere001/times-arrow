import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Photo } from '@/types';
import type { BurstGroup } from '@/lib/culling/burst';
import {
  buildComparePages,
  comparePageOfBest,
  formatBurstOffset,
  formatBurstTime,
} from '@/lib/culling/burst';
import { qualityIssues, type QualityScore } from '@/lib/culling/quality';
import { formatBytes } from '@/lib/format/format';
import { formatZoomPercent } from '@/lib/ui/compareViewport';
import { photoTakenTime } from '@/lib/media/photoTime';
import { useCompareViewport } from '@/hooks/useCompareViewport';
import ComparePane from '@/components/common/ComparePane';
import ModalShell from '@/components/common/ModalShell';

export interface BurstCompareViewProps {
  isOpen: boolean;
  group: BurstGroup | null;
  /** 组内当前保留项的 id：并排时一定在画面里 */
  bestId: string | null;
  /** 用户手动指定的保留项；null 表示跟随系统推荐 */
  preferredId: string | null;
  scores: ReadonlyMap<string, QualityScore>;
  scoringPending: boolean;
  failedIds: ReadonlySet<string>;
  /** 设为保留项；传 null 取消手动指定 */
  onChooseBest: (photoId: string | null) => void;
  onClose: () => void;
}

/** 一屏最多并排几张：再多每张都看不清，因此按页浏览其余照片 */
const MAX_PANES = 4;
/** 稳定的空页引用：避免 useCallback 依赖每次都变 */
const EMPTY_PHOTOS: Photo[] = [];

const percent = (value: number): number => Math.max(0, Math.min(100, Math.round(value * 100)));

/**
 * 连拍组内并排对比。
 *
 * 回答一个组内最佳回答不了的问题：**这两张到底差在哪**——
 * 同步缩放 / 平移把同一处细节摆在一起，键盘 `←/→` 切换焦点、`Enter` 设为首选、
 * `+/-` 缩放、`0` 复位。组内超过 4 张时按页浏览，不再丢掉中间的照片。
 * 删除仍在组卡片上走废纸篓链路，对比面板只负责「看」与「选谁留下」。
 */
const BurstCompareView: React.FC<BurstCompareViewProps> = ({
  isOpen,
  group,
  bestId,
  preferredId,
  scores,
  scoringPending,
  failedIds,
  onChooseBest,
  onClose,
}) => {
  const pages = useMemo(() => (group ? buildComparePages(group.photos, MAX_PANES) : []), [group]);
  const pageCount = pages.length;
  const groupId = group?.id ?? null;
  /** 记录用户在本次打开中翻到的页：groupId 变化（换组 / 重新打开）回到推荐项所在页 */
  const [pageSession, setPageSession] = useState<{ key: string | null; page: number }>({
    key: null,
    page: 0,
  });
  useEffect(() => {
    if (!isOpen) setPageSession({ key: null, page: 0 });
  }, [isOpen]);
  const defaultPage = group ? comparePageOfBest(group.photos, bestId, MAX_PANES) : 0;
  const chosenPage =
    groupId !== null && pageSession.key === groupId ? pageSession.page : defaultPage;
  const pageIndex = Math.min(chosenPage, Math.max(0, pageCount - 1));
  const setPage = useCallback(
    (next: number) => setPageSession({ key: groupId, page: next }),
    [groupId]
  );
  const photos = pages[pageIndex] ?? EMPTY_PHOTOS;
  const panelRef = useRef<HTMLDivElement>(null);

  const activatePhoto = useCallback(
    (index: number) => {
      const photo = photos[index];
      if (!photo) return;
      if (photo.id === preferredId) {
        onChooseBest(null);
        return;
      }
      // 自动推荐项已经是被保留的那张，按 Enter 不产生无意义的状态变化
      if (photo.id === bestId) return;
      onChooseBest(photo.id);
    },
    [photos, preferredId, bestId, onChooseBest]
  );

  const {
    zoom,
    offset,
    focusIndex,
    canZoomIn,
    canZoomOut,
    setFocusIndex,
    zoomIn,
    zoomOut,
    resetZoom,
    dragHandlers,
    handleKeyDown,
  } = useCompareViewport({
    isOpen,
    resetKey: `${group?.id ?? ''}:${pageIndex}`,
    paneCount: photos.length,
    onActivate: activatePhoto,
  });

  // 打开时把焦点交给面板：方向键与缩放键要立刻可用
  useEffect(() => {
    if (!isOpen) return;
    panelRef.current?.focus();
  }, [isOpen, group]);

  const groupStart = group ? (photoTakenTime(group.photos[0]) ?? 0) : 0;
  const focused = photos[focusIndex];
  const pageStart = pageIndex * MAX_PANES;

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      zIndex={70}
      ariaLabel="并排对比连拍照片"
      panelClassName="glass-surface glass-surface--strong rounded-2xl w-[min(1180px,95vw)] h-[min(760px,92vh)] animate-scaleIn flex flex-col overflow-hidden"
    >
      <div ref={panelRef} tabIndex={-1} onKeyDown={handleKeyDown} className="flex h-full flex-col">
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-4 h-[52px]">
          <div className="min-w-0">
            <h2 className="truncate text-body-lg font-semibold text-[var(--text-primary)]">
              并排对比 · 本页 {photos.length} 张
              {group && (
                <span className="ml-2 text-caption font-normal tabular-nums text-[var(--text-tertiary)]">
                  {formatBurstTime(group.startTime)} – {formatBurstTime(group.endTime)}
                </span>
              )}
            </h2>
            <p className="truncate text-caption text-[var(--text-tertiary)]">
              {pageCount > 1
                ? `第 ${pageStart + 1}–${pageStart + photos.length} 张 / 共 ${group?.photos.length ?? 0} 张 · `
                : ''}
              ←/→ 切换焦点 · Enter 设为首选 · +/- 缩放 · 0 适应窗口 · Esc 关闭
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {pageCount > 1 && (
              <div className="mr-1 flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setPage(pageIndex - 1)}
                  disabled={pageIndex === 0}
                  title="查看前面几张"
                  className="rounded-lg px-2 py-1.5 text-caption text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
                >
                  上一页
                </button>
                <span className="w-10 text-center text-caption tabular-nums text-[var(--text-tertiary)]">
                  {pageIndex + 1} / {pageCount}
                </span>
                <button
                  type="button"
                  onClick={() => setPage(pageIndex + 1)}
                  disabled={pageIndex >= pageCount - 1}
                  title="查看后面几张"
                  className="rounded-lg px-2 py-1.5 text-caption text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
                >
                  下一页
                </button>
              </div>
            )}
            <button
              onClick={resetZoom}
              className="rounded-lg px-2.5 py-1.5 text-caption text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)]"
            >
              适应窗口
            </button>
            <button
              onClick={zoomOut}
              disabled={!canZoomOut}
              className="h-7 w-7 rounded-lg text-body-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
              aria-label="缩小"
            >
              −
            </button>
            <span className="w-10 text-center text-caption tabular-nums text-[var(--text-tertiary)]">
              {formatZoomPercent(zoom)}
            </span>
            <button
              onClick={zoomIn}
              disabled={!canZoomIn}
              className="h-7 w-7 rounded-lg text-body-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
              aria-label="放大"
            >
              +
            </button>
            <button
              onClick={onClose}
              className="ml-1 rounded-lg px-2.5 py-1.5 text-caption text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)]"
            >
              关闭
            </button>
          </div>
        </header>

        <div className="flex min-h-0 flex-1">
          {photos.map((photo, index) => {
            const score = scores.get(photo.id);
            const isBest = photo.id === bestId;
            const isManualBest = isBest && preferredId === photo.id;
            const failed = !score && failedIds.has(photo.id);
            const issues = score ? qualityIssues(score) : [];
            const scoreLine = score
              ? `清晰 ${percent(score.sharpness)} · 曝光 ${percent(score.exposure)} · 综合 ${percent(score.score)}`
              : failed
                ? '无法评分'
                : scoringPending
                  ? '画质评分中…'
                  : '待评分';
            const position = pageStart + index + 1;
            return (
              <ComparePane
                key={photo.id}
                photo={photo}
                focused={index === focusIndex}
                zoom={zoom}
                offset={offset}
                dragHandlers={dragHandlers}
                onFocus={() => setFocusIndex(index)}
                footer={
                  <div className="flex shrink-0 items-center gap-2 border-t border-[var(--border-subtle)] px-3 py-2">
                    <div className="min-w-0 flex-1">
                      <p
                        className="truncate text-caption font-medium text-[var(--text-primary)]"
                        title={photo.name}
                      >
                        {photo.name}
                      </p>
                      <p className="truncate text-caption text-[var(--text-tertiary)]">
                        第 {position} 张 ·{' '}
                        {formatBurstOffset(
                          Math.max(0, (photoTakenTime(photo) ?? groupStart) - groupStart)
                        )}
                        {photo.size ? ` · ${formatBytes(photo.size)}` : ''}
                      </p>
                      <p
                        className={`truncate text-micro ${
                          failed ? 'text-[var(--accent-orange)]' : 'text-[var(--text-tertiary)]'
                        }`}
                        title={scoreLine}
                      >
                        {scoreLine}
                        {issues.length > 0 ? ` · ${issues.join(' / ')}` : ''}
                      </p>
                    </div>
                    {isBest && !isManualBest ? (
                      <span
                        className="shrink-0 rounded-lg border border-[rgba(var(--accent-blue-rgb),0.28)] bg-[rgba(var(--accent-blue-rgb),0.1)] px-2 py-1 text-micro font-medium text-[var(--accent-blue)]"
                        title="系统推荐保留项；可按 Enter 或点其他照片的「保留这张」改选"
                      >
                        建议保留
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          onChooseBest(isManualBest ? null : photo.id);
                        }}
                        title={
                          isManualBest
                            ? '取消手动指定，回到系统推荐'
                            : `把「${photo.name}」设为这组保留项`
                        }
                        className={`shrink-0 rounded-lg border px-2 py-1 text-micro font-medium transition-colors ${
                          isManualBest
                            ? 'border-[var(--border-default)] bg-[var(--bg-glass)] text-[var(--text-secondary)] hover:bg-[var(--bg-glass-hover)]'
                            : 'border-[var(--border-default)] bg-[var(--bg-glass)] text-[var(--text-secondary)] hover:border-[rgba(var(--accent-green-rgb),0.45)] hover:bg-[rgba(var(--accent-green-rgb),0.12)] hover:text-[var(--accent-green)]'
                        }`}
                      >
                        {isManualBest ? '取消指定' : '保留这张'}
                      </button>
                    )}
                  </div>
                }
                badge={
                  isBest ? (
                    <span
                      className={`absolute left-2 top-2 rounded-full px-2 py-0.5 text-caption font-semibold text-[var(--accent-contrast)] ${
                        isManualBest
                          ? 'bg-[var(--accent-green)]'
                          : 'bg-[rgba(var(--accent-blue-rgb),0.9)]'
                      }`}
                    >
                      {isManualBest ? '已选保留' : '建议保留'}
                    </span>
                  ) : undefined
                }
              />
            );
          })}
        </div>

        {/* 读屏播报：焦点切换时说清「这是哪张、是不是建议保留」 */}
        <div className="sr-only" role="status" aria-live="polite">
          {focused ? `当前焦点：${focused.name}${focused.id === bestId ? '，已选保留' : ''}` : ''}
        </div>
      </div>
    </ModalShell>
  );
};

export default BurstCompareView;
