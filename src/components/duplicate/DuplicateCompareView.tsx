import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import type { DuplicateGroup, Photo } from '@/types';
import { formatBytes } from '@/utils';
import { useThumbnailSrc } from '@/hooks/useThumbnailSrc';
import ModalShell from '@/components/common/ModalShell';
import { formatDateTime, recommendationCaveatOf, recommendationReasonOf } from './duplicateModel';
import { CheckIcon, WarningIcon } from './duplicateIcons';

interface DuplicateCompareViewProps {
  isOpen: boolean;
  group: DuplicateGroup | null;
  /** 本组当前保留项 */
  keepId: string;
  /** 保留项是否来自用户显式选择（否则可能是推荐项被标记后的临时保留项） */
  keepDecided: boolean;
  onKeep: (photo: Photo) => void;
  onClose: () => void;
}

/** 并排最多几张：2–4 张开在一屏里仍能看清细节；再多就该回列表分批处理 */
const MAX_PANES = 4;
const ZOOM_STEPS = [1, 1.5, 2, 3];

/** 元数据对比表：顺序与判断「谁更原始」的字段顺序一致 */
const META_ROWS = [
  ['尺寸', 'dims'],
  ['体积', 'size'],
  ['格式', 'format'],
  ['拍摄', 'taken'],
  ['创建', 'created'],
  ['相机', 'camera'],
  ['路径', 'path'],
] as const;

const rowOf = (photo: Photo) => ({
  dims: photo.dimensions ? `${photo.dimensions.width} × ${photo.dimensions.height}` : '未知',
  size: formatBytes(photo.size || 0),
  format: (photo.name.split('.').pop() || '').toUpperCase() || '未知',
  taken: formatDateTime(photo.dateTaken),
  created: formatDateTime(photo.dateCreated),
  camera: photo.exif?.model || photo.exif?.make || '—',
  path: photo.path || '（未落盘）',
});

/**
 * 并排对比（F25）：把「凭什么这一组在一起、为什么留这张」摆到用户眼前。
 *
 * 三件事必须同时做到，否则用户仍不敢按删除：
 *   1. **同步缩放 / 平移** —— 分别缩放就没法比较细节；
 *   2. **元数据差异** —— 尺寸 / 体积 / 时间 / 相机 / 路径一行行对齐；
 *   3. **键盘可用** —— `←/→` 换焦点、`Space` 标记保留、`Esc` 关闭，读屏能播报当前保留项。
 *
 * v0.8.x 追加「推荐依据」一条：不只列数据，直接说清建议保留哪张、凭什么是它；
 * 当更早的那张分辨率 / 体积更低时，在这里明确提示「先确认再删」。
 */
export default function DuplicateCompareView({
  isOpen,
  group,
  keepId,
  keepDecided,
  onKeep,
  onClose,
}: DuplicateCompareViewProps) {
  /**
   * 切片结果：保留项一定在画面里。
   * 不按保留项重排 —— 每次按空格换保留就重排面板，会让人失去空间记忆；
   * 只在保留项落在前 4 张之外时，把它补到最后一格。
   */
  const photos = useMemo(() => {
    if (!group) return [];
    const list = group.photos;
    if (list.length <= MAX_PANES) return list;
    const keepIndex = list.findIndex((photo) => photo.id === keepId);
    if (keepIndex >= 0 && keepIndex < MAX_PANES) return list.slice(0, MAX_PANES);
    return [...list.slice(0, MAX_PANES - 1), list[keepIndex >= 0 ? keepIndex : 0]];
  }, [group, keepId]);

  const original = useMemo(
    () => (group ? (group.photos.find((photo) => photo.isRecommended) ?? group.photos[0]) : null),
    [group]
  );
  const reason = useMemo(() => (group ? recommendationReasonOf(group) : null), [group]);
  const caveat = useMemo(() => (group ? recommendationCaveatOf(group) : null), [group]);
  const kept = photos.find((photo) => photo.id === keepId) ?? null;
  const keptIsOriginal = Boolean(original && kept && original.id === kept.id);
  /** 用户显式改选了另一张（既不是推荐项，也不是被标记后的临时保留项） */
  const keptIsExplicit = Boolean(kept && !keptIsOriginal && keepDecided);

  const [zoomIndex, setZoomIndex] = useState(0);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [focusIndex, setFocusIndex] = useState(0);
  const dragRef = useRef<{ startX: number; startY: number; baseX: number; baseY: number } | null>(
    null
  );
  const panelRef = useRef<HTMLDivElement>(null);

  // 打开新的一组时复位缩放：它属于「上一组」的状态，带过来只会让人困惑
  useEffect(() => {
    if (!isOpen) return;
    setZoomIndex(0);
    setOffset({ x: 0, y: 0 });
    panelRef.current?.focus();
  }, [isOpen, group]);

  // 焦点跟随保留项：按空格改保留后，键盘焦点应该停在刚确认的那张上
  useEffect(() => {
    if (!isOpen) return;
    const at = photos.findIndex((photo) => photo.id === keepId);
    setFocusIndex(at >= 0 ? at : 0);
  }, [isOpen, group, keepId, photos]);

  const zoom = ZOOM_STEPS[zoomIndex];

  const handleKeyDown = useCallback(
    (event: KeyboardEvent) => {
      if (photos.length === 0) return;
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        event.preventDefault();
        const delta = event.key === 'ArrowRight' ? 1 : -1;
        setFocusIndex((prev) => (prev + delta + photos.length) % photos.length);
        return;
      }
      if (event.key === ' ' || event.key === 'Enter') {
        event.preventDefault();
        onKeep(photos[focusIndex]);
      }
    },
    [focusIndex, photos, onKeep]
  );

  const startDrag = (event: PointerEvent) => {
    if (zoom <= 1) return;
    dragRef.current = {
      startX: event.clientX,
      startY: event.clientY,
      baseX: offset.x,
      baseY: offset.y,
    };
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  };

  const moveDrag = (event: PointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    setOffset({
      x: drag.baseX + (event.clientX - drag.startX),
      y: drag.baseY + (event.clientY - drag.startY),
    });
  };

  const endDrag = () => {
    dragRef.current = null;
  };

  const changeZoom = (next: number) => {
    setZoomIndex(Math.max(0, Math.min(ZOOM_STEPS.length - 1, next)));
    if (next === 0) setOffset({ x: 0, y: 0 });
  };

  const focused = photos[focusIndex];
  const truncated = (group?.photos.length ?? 0) > MAX_PANES;

  /** 每行值先算一次：同时给「是否有差异」与单元格渲染用，避免 7 × N 次重复计算 */
  const tableRows = useMemo(() => {
    const values = photos.map(rowOf);
    return META_ROWS.map(([label, key]) => {
      const cells = values.map((row) => row[key]);
      return { key, label, cells, differs: new Set(cells).size > 1 };
    });
  }, [photos]);

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      zIndex={70}
      ariaLabel="并排对比重复照片"
      panelClassName="bg-[var(--bg-modal)] backdrop-blur-xl rounded-2xl shadow-2xl w-[min(1180px,95vw)] h-[min(780px,92vh)] border border-[var(--border-subtle)] animate-scaleIn flex flex-col overflow-hidden"
    >
      <div ref={panelRef} tabIndex={-1} onKeyDown={handleKeyDown} className="flex flex-col h-full">
        <header className="flex items-center justify-between gap-3 px-4 h-[52px] border-b border-[var(--border-subtle)] shrink-0">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-[var(--text-primary)] truncate">
              并排对比 · {group?.photos.length ?? 0} 张
              {group?.kind === 'similar' && (
                <span className="ml-2 text-xs font-normal text-[var(--accent-cyan)] tabular-nums">
                  组内最低 {group.minSimilarity}%
                </span>
              )}
              {group?.kind === 'identical' && (
                <span className="ml-2 text-xs font-normal text-[var(--accent-green)]">
                  内容指纹一致
                </span>
              )}
              {group?.kind === 'exact' && (
                <span className="ml-2 text-xs font-normal text-[var(--accent-green)]">
                  感知哈希一致
                </span>
              )}
            </h2>
            <p className="text-xs text-[var(--text-tertiary)] truncate">
              {truncated
                ? `只并排显示前 ${MAX_PANES} 张（当前保留项一定在内）`
                : '←/→ 切换焦点 · 空格键把当前这张设为保留 · Esc 关闭'}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={() => changeZoom(0)}
              className="px-2.5 py-1.5 text-xs rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-glass-hover)] transition-colors"
            >
              适应窗口
            </button>
            <button
              onClick={() => changeZoom(zoomIndex - 1)}
              disabled={zoomIndex === 0}
              className="w-7 h-7 rounded-lg text-sm text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-glass-hover)] disabled:opacity-40 transition-colors"
              aria-label="缩小"
            >
              −
            </button>
            <span className="text-xs tabular-nums text-[var(--text-tertiary)] w-10 text-center">
              {Math.round(zoom * 100)}%
            </span>
            <button
              onClick={() => changeZoom(zoomIndex + 1)}
              disabled={zoomIndex === ZOOM_STEPS.length - 1}
              className="w-7 h-7 rounded-lg text-sm text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-glass-hover)] disabled:opacity-40 transition-colors"
              aria-label="放大"
            >
              +
            </button>
            <button
              onClick={onClose}
              className="ml-1 px-2.5 py-1.5 text-xs rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-glass-hover)] transition-colors"
            >
              关闭
            </button>
          </div>
        </header>

        {/* 推荐依据：把「为什么留这张」写成一句结论，而不是让用户自己从表格里推 */}
        {original && (
          <div
            className={`shrink-0 px-4 py-2.5 border-b border-[var(--border-subtle)] flex items-start gap-2.5 ${
              caveat && keptIsOriginal
                ? 'bg-[rgba(var(--accent-orange-rgb),0.07)]'
                : 'bg-[rgba(var(--accent-green-rgb),0.05)]'
            }`}
          >
            <span
              className={`mt-0.5 shrink-0 ${
                caveat && keptIsOriginal
                  ? 'text-[var(--accent-orange)]'
                  : 'text-[var(--accent-green)]'
              }`}
            >
              {caveat && keptIsOriginal ? <WarningIcon size={14} /> : <CheckIcon size={14} />}
            </span>
            <div className="min-w-0">
              {!kept ? (
                <>
                  <p className="text-xs font-medium text-[var(--accent-orange)]">这组没有保留项</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                    每一张都在待删列表中，删除后这组一张不剩。按空格键把当前这张设为保留。
                  </p>
                </>
              ) : keptIsOriginal ? (
                <>
                  <p className="text-xs font-medium text-[var(--text-primary)] truncate">
                    建议保留 <span title={original.name}>{original.name}</span>
                    {reason ? ` · ${reason.label}` : ''}
                  </p>
                  <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                    {caveat
                      ? `${caveat.detail}；删除前建议确认。`
                      : (reason?.detail ?? '按原始时间排序取第一张。')}
                  </p>
                </>
              ) : keptIsExplicit ? (
                <>
                  <p className="text-xs font-medium text-[var(--text-primary)] truncate">
                    当前保留 <span title={kept.name}>{kept.name}</span> · 你的选择
                  </p>
                  <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                    建议项是 {original.name}
                    {reason ? `（${reason.label}，${reason.detail}）` : ''}。
                  </p>
                </>
              ) : (
                <>
                  {/* 推荐项被标记后，组内临时以第一张未标记的照片为保留项 */}
                  <p className="text-xs font-medium text-[var(--text-primary)] truncate">
                    当前保留 <span title={kept.name}>{kept.name}</span> · 推荐项已标记
                  </p>
                  <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                    建议项 {original.name} 已标记为待删；这张是组内第一张未标记的照片。
                  </p>
                </>
              )}
            </div>
          </div>
        )}

        <div className="flex-1 min-h-0 flex">
          {photos.map((photo, index) => (
            <ComparePane
              key={photo.id}
              photo={photo}
              keep={photo.id === keepId}
              focused={index === focusIndex}
              zoom={zoom}
              offset={offset}
              onFocus={() => setFocusIndex(index)}
              onKeep={() => onKeep(photo)}
              onPointerDown={startDrag}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
            />
          ))}
        </div>

        {/* 元数据差异表：把「为什么留这张」摊开，而不是让用户自己猜。
            有差异的行提亮并加一个圆点 —— 大多数行其实完全相同，先让不同的那几行跳出来。 */}
        <div className="shrink-0 border-t border-[var(--border-subtle)] overflow-x-auto custom-scrollbar">
          <table className="w-full text-xs">
            <tbody>
              {tableRows.map((row) => (
                <tr key={row.key} className="border-b border-[var(--border-subtle)] last:border-0">
                  <th
                    scope="row"
                    className={`text-left font-normal px-4 py-1.5 whitespace-nowrap w-16 ${
                      row.differs ? 'text-[var(--text-secondary)]' : 'text-[var(--text-quaternary)]'
                    }`}
                  >
                    {row.differs && (
                      <span
                        className="inline-block w-1 h-1 rounded-full bg-[var(--accent-orange)] mr-1.5 align-middle"
                        aria-hidden="true"
                      />
                    )}
                    {row.label}
                  </th>
                  {row.cells.map((value, index) => (
                    <td
                      key={photos[index].id}
                      className={`px-3 py-1.5 tabular-nums truncate max-w-[260px] ${
                        row.differs ? 'text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'
                      }`}
                      title={value}
                    >
                      {value}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* 读屏播报：只在焦点变化时播报一句，不跟缩放抖 */}
        <div className="sr-only" role="status" aria-live="polite">
          {focused
            ? `当前焦点：${focused.name}${focused.id === keepId ? '，正在保留' : '，待删除'}`
            : ''}
        </div>
      </div>
    </ModalShell>
  );
}

function ComparePane({
  photo,
  keep,
  focused,
  zoom,
  offset,
  onFocus,
  onKeep,
  onPointerDown,
  onPointerMove,
  onPointerUp,
}: {
  photo: Photo;
  keep: boolean;
  focused: boolean;
  zoom: number;
  offset: { x: number; y: number };
  onFocus: () => void;
  onKeep: () => void;
  onPointerDown: (event: PointerEvent) => void;
  onPointerMove: (event: PointerEvent) => void;
  onPointerUp: () => void;
}) {
  const src = useThumbnailSrc(photo, 1600);
  return (
    <div
      className={`relative flex-1 min-w-0 border-r border-[var(--border-subtle)] last:border-r-0 flex flex-col ${
        focused ? 'bg-[var(--bg-glass-hover)]' : ''
      }`}
      onMouseDown={onFocus}
    >
      <div
        className="flex-1 min-h-0 overflow-hidden flex items-center justify-center cursor-grab active:cursor-grabbing"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        {src ? (
          <img
            src={src}
            alt={photo.name}
            draggable={false}
            className="max-w-full max-h-full object-contain select-none transition-transform duration-150"
            style={{
              transform: `translate(${offset.x}px, ${offset.y}px) scale(${zoom})`,
            }}
          />
        ) : (
          <span className="text-xs text-[var(--text-quaternary)]">无法预览</span>
        )}
      </div>

      <div className="shrink-0 px-3 py-2 border-t border-[var(--border-subtle)] flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium text-[var(--text-primary)] truncate" title={photo.name}>
            {photo.name}
          </p>
          <p className="text-xs text-[var(--text-tertiary)] truncate">
            {photo.dimensions
              ? `${photo.dimensions.width} × ${photo.dimensions.height}`
              : '尺寸未知'}{' '}
            · {formatBytes(photo.size || 0)}
          </p>
        </div>
        <button
          onClick={onKeep}
          aria-pressed={keep}
          className={`shrink-0 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
            keep
              ? 'bg-[var(--accent-green)] text-[var(--accent-contrast)]'
              : 'text-[var(--text-secondary)] border border-[var(--border-default)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-glass-hover)]'
          }`}
        >
          {keep ? '保留中' : '保留这张'}
        </button>
      </div>

      {keep && (
        <span className="absolute top-2 left-2 text-xs font-medium px-2 py-0.5 rounded-full bg-[var(--accent-green)] text-[var(--accent-contrast)]">
          保留
        </span>
      )}
    </div>
  );
}
