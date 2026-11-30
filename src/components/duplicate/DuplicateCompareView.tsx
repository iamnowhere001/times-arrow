import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import type { DuplicateGroup, Photo } from '@/types';
import { formatBytes } from '@/utils';
import { useThumbnailSrc } from '@/hooks/useThumbnailSrc';
import ModalShell from '@/components/common/ModalShell';
import { formatDateTime } from './duplicateModel';

interface DuplicateCompareViewProps {
  isOpen: boolean;
  group: DuplicateGroup | null;
  /** 本组当前保留项 */
  keepId: string;
  onKeep: (photo: Photo) => void;
  onClose: () => void;
}

/** 并排最多几张：2–4 张开在一屏里仍能看清细节；再多就该回列表分批处理 */
const MAX_PANES = 4;
const ZOOM_STEPS = [1, 1.5, 2, 3];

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
 */
export default function DuplicateCompareView({
  isOpen,
  group,
  keepId,
  onKeep,
  onClose,
}: DuplicateCompareViewProps) {
  // 记住切片结果：每次渲染新建数组会让键盘回调与复位 effect 每帧重建
  const photos = useMemo(() => (group ? group.photos.slice(0, MAX_PANES) : []), [group]);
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
    const at = (group?.photos ?? []).slice(0, MAX_PANES).findIndex((photo) => photo.id === keepId);
    setFocusIndex(at >= 0 ? at : 0);
  }, [isOpen, group, keepId]);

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
            </h2>
            <p className="text-xs text-[var(--text-tertiary)] truncate">
              {truncated
                ? `只并排显示前 ${MAX_PANES} 张（保留项在前）`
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

        {/* 元数据差异表：把「为什么留这张」摊开，而不是让用户自己猜 */}
        <div className="shrink-0 border-t border-[var(--border-subtle)] overflow-x-auto custom-scrollbar">
          <table className="w-full text-xs">
            <tbody>
              {(
                [
                  ['尺寸', 'dims'],
                  ['体积', 'size'],
                  ['格式', 'format'],
                  ['拍摄', 'taken'],
                  ['创建', 'created'],
                  ['相机', 'camera'],
                  ['路径', 'path'],
                ] as const
              ).map(([label, key]) => (
                <tr key={key} className="border-b border-[var(--border-subtle)] last:border-0">
                  <th
                    scope="row"
                    className="text-left font-normal text-[var(--text-quaternary)] px-4 py-1.5 whitespace-nowrap w-16"
                  >
                    {label}
                  </th>
                  {photos.map((photo) => {
                    const row = rowOf(photo);
                    return (
                      <td
                        key={photo.id}
                        className="px-3 py-1.5 text-[var(--text-secondary)] tabular-nums truncate max-w-[260px]"
                        title={row[key]}
                      >
                        {row[key]}
                      </td>
                    );
                  })}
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
