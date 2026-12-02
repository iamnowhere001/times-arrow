/**
 * QuickLook 图片的缩放 / 旋转 / 平移。
 *
 * 这段「手感」逻辑与外壳（顶栏 / 翻页 / 幻灯片）无关，单独成 hook：
 * - 滚轮锚点缩放：光标下的画面内容保持不动；
 * - 位移约束：画面边缘不越过视口，避免把照片拖出屏幕；
 * - 双击在 1x / 2x 之间切换（Photos.app 习惯）。
 *
 * 容器与媒体层的 ref 也在这里产生，保证 `clampPosition` 读到的永远是同一对节点。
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

export function usePhotoZoom({ photoId, isVideo }: UsePhotoZoomParams): UsePhotoZoomResult {
  const [scale, setScale] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [position, setPosition] = useState<PhotoPanPosition>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 });

  const containerRef = useRef<HTMLDivElement>(null);
  const mediaRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setScale(1);
    setRotation(0);
    setPosition({ x: 0, y: 0 });
  }, [photoId]);

  /**
   * 以某个屏幕点为中心缩放：该点下方的画面内容保持不动。
   * 这是图片查看器最关键的「手感」——只做中心缩放时，放大人脸需要反复来回拖。
   */
  const zoomTo = useCallback(
    (next: number, clientX?: number, clientY?: number) => {
      const target = clampScale(next);
      const container = containerRef.current;
      if (!container || target <= 1 || scale <= 0) {
        setScale(target);
        if (target <= 1) setPosition({ x: 0, y: 0 });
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

      setScale(target);
      setPosition({
        x: px - cx - ux * target,
        y: py - cy - uy * target,
      });
    },
    [position.x, position.y, scale]
  );

  const handleZoom = useCallback((delta: number) => zoomTo(scale + delta), [scale, zoomTo]);

  /** 双击在 1x 与 2x 之间切换（Photos.app 习惯） */
  const handleToggleZoom = useCallback(() => {
    if (scale > 1) {
      setScale(1);
      setPosition({ x: 0, y: 0 });
    } else {
      setScale(2);
    }
  }, [scale]);

  /** 把位移约束在「画面边缘不越过视口」的范围内，避免把照片拖出屏幕再也找不回来 */
  const clampPosition = useCallback(
    (pos: PhotoPanPosition, s: number, rot: number) => {
      const container = containerRef.current;
      const media = mediaRef.current;
      if (!container || !media) return pos;

      const cRect = container.getBoundingClientRect();
      const mRect = media.getBoundingClientRect();
      const current = scale || 1;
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
    [scale]
  );

  // 缩放 / 旋转后重新约束位置
  useEffect(() => {
    if (isVideo) return;
    setPosition((prev) => clampPosition(prev, scale, rotation));
  }, [scale, rotation, isVideo, clampPosition]);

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

  const handleRotate = useCallback((deg: number) => {
    setRotation((prev) => prev + deg);
  }, []);

  const resetView = useCallback(() => {
    setScale(1);
    setRotation(0);
    setPosition({ x: 0, y: 0 });
  }, []);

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
    setPosition(
      clampPosition({ x: e.clientX - dragStart.x, y: e.clientY - dragStart.y }, scale, rotation)
    );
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
