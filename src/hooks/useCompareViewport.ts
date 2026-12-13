import { useCallback, useEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import {
  COMPARE_ZOOM_STEPS,
  clampFocusIndex,
  clampZoomIndex,
  stepFocusIndex,
  stepZoomIndex,
} from '@/lib/ui/compareViewport';

export interface CompareOffset {
  x: number;
  y: number;
}

export interface CompareDragHandlers {
  onPointerDown: (event: ReactPointerEvent) => void;
  onPointerMove: (event: ReactPointerEvent) => void;
  onPointerUp: () => void;
  onPointerCancel: () => void;
}

export interface UseCompareViewportParams {
  isOpen: boolean;
  /** 对比对象变了就复位：把上一组的缩放 / 平移带过去只会让人困惑 */
  resetKey: unknown;
  /** 并排的张数；焦点在 0..paneCount-1 之间循环 */
  paneCount: number;
  /** 空格 / 回车对「当前聚焦项」做什么；不传表示这组对比没有主动作 */
  onActivate?: (index: number) => void;
}

export interface UseCompareViewportResult {
  zoom: number;
  zoomIndex: number;
  offset: CompareOffset;
  focusIndex: number;
  canZoomIn: boolean;
  canZoomOut: boolean;
  setFocusIndex: (index: number) => void;
  zoomIn: () => void;
  zoomOut: () => void;
  resetZoom: () => void;
  dragHandlers: CompareDragHandlers;
  handleKeyDown: (event: ReactKeyboardEvent) => void;
}

/**
 * 并排对比的视图状态：同步缩放 / 平移 / 焦点。
 *
 * 平移**所有面板共用一份 offset** —— 分别平移就没法比较同一处细节，
 * 这是并排对比存在的意义。只有放大之后才允许拖动：1 倍时画面本就完整，
 * 拖动能做的只有把它挪出可视区。
 */
export function useCompareViewport({
  isOpen,
  resetKey,
  paneCount,
  onActivate,
}: UseCompareViewportParams): UseCompareViewportResult {
  const [zoomIndex, setZoomIndex] = useState(0);
  const [offset, setOffset] = useState<CompareOffset>({ x: 0, y: 0 });
  const [focusIndex, setFocusIndexState] = useState(0);
  const dragRef = useRef<{
    startX: number;
    startY: number;
    baseX: number;
    baseY: number;
  } | null>(null);

  const zoom = COMPARE_ZOOM_STEPS[zoomIndex];

  // 换一组 / 重新打开：缩放与平移属于上一组的状态，必须归零
  useEffect(() => {
    if (!isOpen) return;
    setZoomIndex(0);
    setOffset({ x: 0, y: 0 });
    setFocusIndexState(0);
  }, [isOpen, resetKey]);

  // 张数变化（例如组内查出更多照片）时，焦点不能停在越界的位置
  useEffect(() => {
    if (!isOpen) return;
    setFocusIndexState((prev) => clampFocusIndex(prev, paneCount));
  }, [isOpen, paneCount]);

  const changeZoom = useCallback((next: number) => {
    const clamped = clampZoomIndex(next);
    setZoomIndex(clamped);
    if (clamped === 0) setOffset({ x: 0, y: 0 });
  }, []);

  const setFocusIndex = useCallback(
    (index: number) => setFocusIndexState(clampFocusIndex(index, paneCount)),
    [paneCount]
  );

  const zoomIn = useCallback(
    () => changeZoom(stepZoomIndex(zoomIndex, 1)),
    [changeZoom, zoomIndex]
  );
  const zoomOut = useCallback(
    () => changeZoom(stepZoomIndex(zoomIndex, -1)),
    [changeZoom, zoomIndex]
  );
  const resetZoom = useCallback(() => changeZoom(0), [changeZoom]);

  const handleKeyDown = useCallback(
    (event: ReactKeyboardEvent) => {
      if (paneCount === 0) return;
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        event.preventDefault();
        const direction = event.key === 'ArrowRight' ? 1 : -1;
        setFocusIndexState((prev) => stepFocusIndex(prev, paneCount, direction));
        return;
      }
      if (event.key === ' ' || event.key === 'Enter') {
        if (!onActivate) return;
        event.preventDefault();
        onActivate(focusIndex);
        return;
      }
      if (event.key === '+' || event.key === '=') {
        event.preventDefault();
        zoomIn();
        return;
      }
      if (event.key === '-' || event.key === '_') {
        event.preventDefault();
        zoomOut();
        return;
      }
      if (event.key === '0') {
        event.preventDefault();
        resetZoom();
      }
    },
    [focusIndex, onActivate, paneCount, resetZoom, zoomIn, zoomOut]
  );

  const onPointerDown = useCallback(
    (event: ReactPointerEvent) => {
      if (zoom <= 1) return;
      dragRef.current = {
        startX: event.clientX,
        startY: event.clientY,
        baseX: offset.x,
        baseY: offset.y,
      };
      (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
    },
    [offset.x, offset.y, zoom]
  );

  const onPointerMove = useCallback((event: ReactPointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    setOffset({
      x: drag.baseX + (event.clientX - drag.startX),
      y: drag.baseY + (event.clientY - drag.startY),
    });
  }, []);

  const onPointerUp = useCallback(() => {
    dragRef.current = null;
  }, []);

  return {
    zoom,
    zoomIndex,
    offset,
    focusIndex,
    canZoomIn: zoomIndex < COMPARE_ZOOM_STEPS.length - 1,
    canZoomOut: zoomIndex > 0,
    setFocusIndex,
    zoomIn,
    zoomOut,
    resetZoom,
    dragHandlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp },
    handleKeyDown,
  };
}
