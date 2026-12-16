/**
 * QuickLook 图片的缩放 / 旋转 / 平移。
 *
 * 这段「手感」逻辑与外壳（顶栏 / 翻页 / 幻灯片）无关，单独成 hook：
 * - 滚轮锚点缩放：光标下的画面内容保持不动；
 * - 位移约束：画面边缘不越过视口，避免把照片拖出屏幕；
 * - 双击在 1x / 2x 之间切换（Photos.app 习惯）。
 *
 * 视图状态按 photoId 归属：翻页后的第一帧渲染直接读回 1x，不经过 effect 重置。
 * 这一点是 QuickLook 两段式取图的前提 —— 上一张放大在 2x 时翻到下一张，
 * 第一帧不能把「2x」当成新照片的缩放去触发原图解码。
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, RefObject } from 'react';

/** 缩放范围：1 = 适应窗口 */
const MIN_SCALE = 0.25;
const MAX_SCALE = 8;
/** 滚轮 / 触控板捏合的缩放灵敏度 */
const WHEEL_ZOOM_SENSITIVITY = 0.0016;

const clampScale = (value: number): number => Math.min(MAX_SCALE, Math.max(MIN_SCALE, value));

export interface PhotoPanPosition {
  x: number;
  y: number;
}

export interface UsePhotoZoomParams {
  /** 当前照片 id：切图时把缩放 / 旋转 / 位移归零 */
  photoId: string;
  /** 视频由播放器自己接管画面：不挂滚轮缩放、不约束位移 */
  isVideo: boolean;
}

export interface UsePhotoZoomResult {
  /** 媒体舞台外层：缩放锚点与可平移边界都按它算 */
  containerRef: RefObject<HTMLDivElement | null>;
  /** 被变换的那一层：读它的尺寸做边界约束，翻页快照也读它的 transform */
  mediaRef: RefObject<HTMLDivElement | null>;
  scale: number;
  rotation: number;
  position: PhotoPanPosition;
  isDragging: boolean;
  /** 以某个屏幕点为中心缩放：该点下方的画面内容保持不动 */
  zoomTo: (next: number, clientX?: number, clientY?: number) => void;
  /** 相对当前比例增减 */
  handleZoom: (delta: number) => void;
  /** 双击在 1x 与 2x 之间切换 */
  handleToggleZoom: () => void;
  handleRotate: (deg: number) => void;
  /** 只重置缩放 / 旋转 / 位移（视频的播放进度由播放器自己重置） */
  resetView: () => void;
  /** 读媒体层此刻的 transform：翻页快照要连读当时的缩放 / 平移 */
  readTransform: () => string;
  handleMouseDown: (e: ReactMouseEvent) => void;
  handleMouseMove: (e: ReactMouseEvent) => void;
  handleMouseUp: () => void;
}

interface ZoomView {
  photoId: string;
  scale: number;
  rotation: number;
  position: PhotoPanPosition;
}

const viewFor = (photoId: string): ZoomView => ({
  photoId,
  scale: 1,
  rotation: 0,
  position: { x: 0, y: 0 },
});

export function usePhotoZoom({ photoId, isVideo }: UsePhotoZoomParams): UsePhotoZoomResult {
  const [view, setView] = useState<ZoomView>(() => viewFor(photoId));
  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 });

  // 渲染期直接按 photoId 归属：翻页首帧立即回到 1x / 0°，不等 effect
  const active = view.photoId === photoId ? view : viewFor(photoId);
  const { scale, rotation, position } = active;

  const containerRef = useRef<HTMLDivElement>(null);
  const mediaRef = useRef<HTMLDivElement>(null);

  /** 写入当前照片的视图：上一张遗留的状态一律丢弃（按 photoId 归属） */
  const updateView = useCallback(
    (updater: (base: ZoomView) => ZoomView) => {
      setView((previous) => updater(previous.photoId === photoId ? previous : viewFor(photoId)));
    },
    [photoId]
  );

  useEffect(() => {
    setIsDragging(false);
  }, [photoId]);

  /**
   * 把位移约束在「画面边缘不越过视口」的范围内，避免把照片拖出屏幕再也找不回来。
   * 读取当前 DOM 尺寸（含 transform），传入确定的 scale / rotation 以避开闭包陈旧值。
   */
  const clampPositionFor = useCallback(
    (pos: PhotoPanPosition, s: number, rot: number): PhotoPanPosition => {
      const container = containerRef.current;
      const media = mediaRef.current;
      if (!container || !media) return pos;

      const cRect = container.getBoundingClientRect();
      const mRect = media.getBoundingClientRect();
      const current = s || 1;
      let baseW = mRect.width / current;
      let baseH = mRect.height / current;
      // 旋转 90° / 270° 时长宽互换
      if (Math.abs(Math.round(rot / 90)) % 2 === 1) {
        const swap = baseW;
        baseW = baseH;
        baseH = swap;
      }

      const maxX = Math.max(0, (baseW * s - cRect.width) / 2);
      const maxY = Math.max(0, (baseH * s - cRect.height) / 2);
      return {
        x: Math.min(maxX, Math.max(-maxX, pos.x)),
        y: Math.min(maxY, Math.max(-maxY, pos.y)),
      };
    },
    []
  );

  /**
   * 以某个屏幕点为中心缩放：该点下方的画面内容保持不动。
   * 这是图片查看器最关键的「手感」—— 只做中心缩放时，放大人脸需要反复来回拖。
   */
  const zoomTo = useCallback(
    (next: number, clientX?: number, clientY?: number) => {
      const target = clampScale(next);
      const container = containerRef.current;
      if (!container || target <= 1 || scale <= 0) {
        updateView((base) => ({
          ...base,
          scale: target,
          position: target <= 1 ? { x: 0, y: 0 } : base.position,
        }));
        return;
      }

      const rect = container.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const px = clientX ?? cx;
      const py = clientY ?? cy;
      // 光标下的内容在「未缩放坐标系」中的位置
      const ux = (px - cx - position.x) / scale;
      const uy = (py - cy - position.y) / scale;

      updateView((base) => ({
        ...base,
        scale: target,
        position: {
          x: px - cx - ux * target,
          y: py - cy - uy * target,
        },
      }));
    },
    [position.x, position.y, scale, updateView]
  );

  const handleZoom = useCallback((delta: number) => zoomTo(scale + delta), [scale, zoomTo]);

  /** 双击在 1x 与 2x 之间切换（Photos.app 习惯） */
  const handleToggleZoom = useCallback(() => {
    updateView((base) =>
      base.scale > 1 ? { ...base, scale: 1, position: { x: 0, y: 0 } } : { ...base, scale: 2 }
    );
  }, [updateView]);

  // 缩放 / 旋转后重新约束位置（位移未变化时不替换快照，避免无意义重渲染）
  useEffect(() => {
    if (isVideo) return;
    updateView((base) => {
      const clamped = clampPositionFor(base.position, base.scale, base.rotation);
      if (clamped.x === base.position.x && clamped.y === base.position.y) return base;
      return { ...base, position: clamped };
    });
  }, [scale, rotation, isVideo, updateView, clampPositionFor]);

  // 滚轮 / 触控板捏合缩放：必须用非 passive 监听才能 preventDefault（否则会触发整页缩放）
  useEffect(() => {
    const el = containerRef.current;
    if (!el || isVideo) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * WHEEL_ZOOM_SENSITIVITY);
      zoomTo(scale * factor, e.clientX, e.clientY);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [isVideo, scale, zoomTo]);

  const handleRotate = useCallback(
    (deg: number) => {
      updateView((base) => ({ ...base, rotation: base.rotation + deg }));
    },
    [updateView]
  );

  const resetView = useCallback(() => {
    updateView((base) => ({ ...base, scale: 1, rotation: 0, position: { x: 0, y: 0 } }));
  }, [updateView]);

  const readTransform = useCallback(() => mediaRef.current?.style.transform ?? '', []);

  const handleMouseDown = (e: ReactMouseEvent) => {
    if (scale > 1) {
      setIsDragging(true);
      setDragStart({ x: e.clientX - position.x, y: e.clientY - position.y });
      e.preventDefault();
    }
  };

  const handleMouseMove = (e: ReactMouseEvent) => {
    if (!isDragging) return;
    updateView((base) => ({
      ...base,
      position: clampPositionFor(
        { x: e.clientX - dragStart.x, y: e.clientY - dragStart.y },
        base.scale,
        base.rotation
      ),
    }));
  };

  const handleMouseUp = () => setIsDragging(false);

  return {
    containerRef,
    mediaRef,
    scale,
    rotation,
    position,
    isDragging,
    zoomTo,
    handleZoom,
    handleToggleZoom,
    handleRotate,
    resetView,
    readTransform,
    handleMouseDown,
    handleMouseMove,
    handleMouseUp,
  };
}
