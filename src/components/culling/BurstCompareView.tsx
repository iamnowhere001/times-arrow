import { useEffect, useMemo, useRef } from 'react';
import type { BurstGroup } from '@/lib/culling/burst';
import { formatBurstOffset, formatBurstTime, selectComparePhotos } from '@/lib/culling/burst';
import { formatZoomPercent } from '@/lib/ui/compareViewport';
import { photoTakenTime } from '@/lib/media/photoTime';
import { useCompareViewport } from '@/hooks/useCompareViewport';
import type { QualityScore } from '@/lib/culling/quality';
import ComparePane from '@/components/common/ComparePane';
import ModalShell from '@/components/common/ModalShell';

export interface BurstCompareViewProps {
  isOpen: boolean;
  group: BurstGroup | null;
  /** 组内建议保留项的 id：并排时一定在画面里 */
  bestId: string | null;
  scores: ReadonlyMap<string, QualityScore>;
  onClose: () => void;
}

/** 一屏最多并排几张：再多每张都看不清，应该回组里分批看 */
const MAX_PANES = 4;

const percent = (value: number): number => Math.max(0, Math.min(100, Math.round(value * 100)));

/**
 * 连拍组内并排对比。
 *
 * 回答一个组内最佳回答不了的问题：**这两张到底差在哪**——
 * 同步缩放 / 平移把同一处细节摆在一起，键盘 `←/→` 切换焦点、`+/-` 缩放、`0` 复位。
 * 这里只做「看」：删除仍在组卡片上走回收站链路，对比面板不引入第二套判断动作。
 */
const BurstCompareView: React.FC<BurstCompareViewProps> = ({
  isOpen,
  group,
  bestId,
  scores,
  onClose,
}) => {
  const photos = useMemo(
    () => (group ? selectComparePhotos(group.photos, bestId, MAX_PANES) : []),
    [group, bestId]
  );
  const panelRef = useRef<HTMLDivElement>(null);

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
  } = useCompareViewport({ isOpen, resetKey: group, paneCount: photos.length });

  // 打开时把焦点交给面板：方向键与缩放键要立刻可用
  useEffect(() => {
    if (!isOpen) return;
    panelRef.current?.focus();
  }, [isOpen, group]);

  const groupStart = group ? (photoTakenTime(group.photos[0]) ?? 0) : 0;
  const focused = photos[focusIndex];
  const truncated = (group?.photos.length ?? 0) > MAX_PANES;

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      zIndex={70}
      ariaLabel="并排对比连拍照片"
      panelClassName="glass-surface glass-surface--strong rounded-2xl w-[min(1180px,95vw)] h-[min(760px,92vh)] animate-scaleIn flex flex-col overflow-hidden"
    >
      <div ref={panelRef} tabIndex={-1} onKeyDown={handleKeyDown} className="flex flex-col h-full">
        <header className="flex items-center justify-between gap-3 px-4 h-[52px] border-b border-[var(--border-subtle)] shrink-0">
          <div className="min-w-0">
            <h2 className="text-body-lg font-semibold text-[var(--text-primary)] truncate">
              并排对比 · {photos.length} 张
              {group && (
                <span className="ml-2 text-caption font-normal tabular-nums text-[var(--text-tertiary)]">
                  {formatBurstTime(group.startTime)} – {formatBurstTime(group.endTime)}
                </span>
              )}
            </h2>
            <p className="text-caption text-[var(--text-tertiary)] truncate">
              {truncated
                ? `只并排显示 ${MAX_PANES} 张（建议保留项一定在内）· 放大后拖动可同步平移`
                : '←/→ 切换焦点 · +/- 缩放 · 0 适应窗口 · Esc 关闭'}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={resetZoom}
              className="px-2.5 py-1.5 text-caption rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-glass-hover)] transition-colors"
            >
              适应窗口
            </button>
            <button
              onClick={zoomOut}
              disabled={!canZoomOut}
              className="w-7 h-7 rounded-lg text-body-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-glass-hover)] disabled:opacity-40 transition-colors"
              aria-label="缩小"
            >
              −
            </button>
            <span className="text-caption tabular-nums text-[var(--text-tertiary)] w-10 text-center">
              {formatZoomPercent(zoom)}
            </span>
            <button
              onClick={zoomIn}
              disabled={!canZoomIn}
              className="w-7 h-7 rounded-lg text-body-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-glass-hover)] disabled:opacity-40 transition-colors"
              aria-label="放大"
            >
              +
            </button>
            <button
              onClick={onClose}
              className="ml-1 px-2.5 py-1.5 text-caption rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-glass-hover)] transition-colors"
            >
              关闭
            </button>
          </div>
        </header>

        <div className="flex min-h-0 flex-1">
          {photos.map((photo, index) => {
            const score = scores.get(photo.id);
            const isBest = photo.id === bestId;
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
                  <div className="shrink-0 px-3 py-2 border-t border-[var(--border-subtle)] flex items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <p
                        className="text-caption font-medium text-[var(--text-primary)] truncate"
                        title={photo.name}
                      >
                        {photo.name}
                      </p>
                      <p className="text-caption text-[var(--text-tertiary)] truncate">
                        {formatBurstOffset(
                          Math.max(0, (photoTakenTime(photo) ?? groupStart) - groupStart)
                        )}
                        {score ? ` · 画质 ${percent(score.score)}` : ' · 画质未评分'}
                        {photo.size ? ` · ${Math.round((photo.size || 0) / 1024)} KB` : ''}
                      </p>
                    </div>
                  </div>
                }
                badge={
                  isBest ? (
                    <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full text-caption font-semibold bg-[rgba(var(--accent-blue-rgb),0.9)] text-[var(--accent-contrast)]">
                      建议保留
                    </span>
                  ) : undefined
                }
              />
            );
          })}
        </div>

        {/* 读屏播报：焦点切换时说清「这是哪张、是不是建议保留」 */}
        <div className="sr-only" role="status" aria-live="polite">
          {focused ? `当前焦点：${focused.name}${focused.id === bestId ? '，建议保留' : ''}` : ''}
        </div>
      </div>
    </ModalShell>
  );
};

export default BurstCompareView;
