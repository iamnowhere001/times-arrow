import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Photo } from '@/types';
import { compareByOriginalTime } from '@/utils';
import ImmersiveView from '@/components/common/ImmersiveView';
import { Stat } from '@/components/common/Stat';
import type { UpdatePillState } from '@/components/common/UpdatePill';
import {
  GeoCluster,
  MapCamera,
  MapViewport,
  buildGeoPoints,
  clampCamera,
  clusterGeoPoints,
  findClusterAt,
  fitCameraToPoints,
  formatLatLng,
  groupGeoLocations,
  interpolateCamera,
  projectLngLat,
  worldCamera,
  worldToScreen,
  zoomCameraAt,
} from '@/lib/geo/mapMath';
import { arePlacesLoaded, loadPlaces } from '@/lib/geo/places';
import { findNearestPlace, formatPlaceHint, placeLabel } from '@/lib/geo/placeIndex';
import {
  buildMapTimeBounds,
  clampMapTimeRange,
  filterPhotosByMapTime,
  formatMapTimeLabel,
  isFullMapTimeRange,
  type MapTimeRange,
} from '@/lib/geo/mapTimeRange';
import LocationMapHeader from './LocationMapHeader';
import MapZoomControls from './MapZoomControls';
import HoverCard from './HoverCard';
import SiteStrip from './SiteStrip';
import LocationMapEmpty from './LocationMapEmpty';
import PlaceListPanel, { type PlaceListItem } from './PlaceListPanel';
import { paintMap } from './mapCanvas';
import {
  type ActiveSite,
  CAMERA_ANIMATION_MS,
  CLUSTER_CELL_PX,
  HIT_RADIUS_PX,
  type HoverSite,
  KEY_PAN_STEP,
  PINCH_ZOOM_SENSITIVITY,
  SITE_FIT_MIN_SPAN,
  WHEEL_ZOOM_SENSITIVITY,
  ZOOM_BUTTON_FACTOR,
  ZOOM_STEP,
  readSavedCamera,
  writeSavedCamera,
} from './mapModel';

interface LocationMapProps {
  /** 全部照片（调用方已排除隐藏项）：有 GPS 的落成光点，其余计入「未记录地点」 */
  photos: Photo[];
  /** 打开 QuickLook：翻页范围限定为该地点的照片 */
  onQuickLook: (photo: Photo, scope: Photo[]) => void;
  /** 返回图库 */
  onBack: () => void;
  /** 侧栏收起时补位显示的更新胶囊 */
  updatePill?: UpdatePillState;
  /**
   * 是否浅色主题。
   *
   * 点阵底图与地名光晕由 canvas 绘制，读不到 CSS 变量，因此配色只能以布尔值
   * 传进来（`mapModel.ts` 的 `PALETTE.light` / `PALETTE.dark`）。此前这里写死
   * `false`，等于地图永远是暗底；整页浏览视图改回跟随主题后，浅色下画布与外壳
   * 必须取同一套值，否则深色点阵会落在相纸上。
   */
  isLight: boolean;
}

/** 以最近城市归并地点的最大距离（km）：超出后按 0.5° 网格兜底 */
const PLACE_GROUP_RADIUS_KM = 150;

/** 事件是否来自地图上的浮层（地点列表 / 照片条 / 缩放控件） */
const isMapOverlayTarget = (target: EventTarget | null): boolean =>
  target instanceof Element && target.closest('[data-map-overlay]') !== null;

/** 「这是哪儿」：地名表未就绪或过于偏远时退回经纬度，不留下空标题 */
const resolvePlaceHint = (longitude: number, latitude: number): string =>
  formatPlaceHint(findNearestPlace(latitude, longitude)) || formatLatLng(latitude, longitude);

/**
 * 按地点浏览（整页视图）。
 *
 * 轻量版地图：底图是内嵌数据逐格绘制的点阵世界（无网络、无地图 SDK），
 * 照片的 EXIF GPS 落成光点，并按屏幕距离聚合成「地点」。
 * 点击地点 → 单张直接进 QuickLook，多张则拉出该地点的照片条，且翻页范围限定在该地点内。
 *
 * 绘制在 `mapCanvas.ts`，常量与类型在 `mapModel.ts`；
 * 本文件只保留状态、指针 / 键盘交互与编排。
 */
const LocationMap: React.FC<LocationMapProps> = ({
  photos,
  onQuickLook,
  onBack,
  updatePill,
  isLight,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [viewport, setViewport] = useState<MapViewport>({ width: 0, height: 0 });
  const [camera, setCamera] = useState<MapCamera | null>(null);
  const [hover, setHover] = useState<HoverSite | null>(null);
  const [activeSite, setActiveSite] = useState<ActiveSite | null>(null);
  const [dragging, setDragging] = useState(false);
  const [hasInteracted, setHasInteracted] = useState(false);
  /** 地名表是否已就绪（按需加载的独立 chunk，见 lib/geo/places.ts） */
  const [placesReady, setPlacesReady] = useState(arePlacesLoaded);

  /**
   * 进入地图视图时才拉取地名表。
   *
   * 到位后必须把 `placesReady` 推到绘制 effect 的依赖里 —— 否则首帧画完就再也不会
   * 重绘，城市标注要等到用户碰一下地图才出现。加载失败时 `arePlacesLoaded()`
   * 仍为 false，这里不会死循环（`loadPlaces` 内部已消化错误并允许下次重试）。
   */
  useEffect(() => {
    if (placesReady) return;
    let alive = true;
    void loadPlaces().then(() => {
      if (alive) setPlacesReady(arePlacesLoaded());
    });
    return () => {
      alive = false;
    };
  }, [placesReady]);

  // 时间滑块：按拍摄时间收窄地图上的光点；默认全范围，不记录到偏好里
  const timeBounds = useMemo(() => buildMapTimeBounds(photos), [photos]);
  const [timeRange, setTimeRange] = useState<MapTimeRange | null>(null);
  const effectiveRange = useMemo(() => {
    if (!timeBounds || !timeRange) return null;
    if (isFullMapTimeRange(timeBounds, timeRange)) return null;
    return clampMapTimeRange(timeBounds, timeRange.start, timeRange.end);
  }, [timeBounds, timeRange]);
  const visiblePhotos = useMemo(
    () => filterPhotosByMapTime(photos, effectiveRange),
    [photos, effectiveRange]
  );
  const points = useMemo(() => buildGeoPoints(visiblePhotos), [visiblePhotos]);
  const missingCount = visiblePhotos.length - points.length;
  const showTimeSlider =
    Boolean(timeBounds && timeBounds.max > timeBounds.min) &&
    (points.length > 0 || effectiveRange !== null);

  // 地点分组：优先按最近城市（如「武汉 · 湖北」）归并，无地名时退回 0.5° 网格。
  // 与地点列表、标题里的地点数同源，避免同城照片被网格线拆成多个同名地点。
  const groups = useMemo(() => {
    if (!placesReady) return groupGeoLocations(points);
    return groupGeoLocations(points, (latitude, longitude) => {
      const nearest = findNearestPlace(latitude, longitude);
      if (!nearest || nearest.distanceKm > PLACE_GROUP_RADIUS_KM) return null;
      const place = nearest.place;
      return {
        key: `place:${place.name}|${place.sub}|${place.latitude}|${place.longitude}`,
        label: placeLabel(place),
      };
    });
  }, [points, placesReady]);
  const locationCount = groups.length;

  /** 地点列表条目：按照片数从多到少，封面优先取收藏项 */
  const siteItems = useMemo<PlaceListItem[]>(() => {
    const items = groups.map((group) => {
      const groupPhotos = group.points.map((point) => point.photo).sort(compareByOriginalTime);
      const label =
        group.label ??
        (formatPlaceHint(findNearestPlace(group.latitude, group.longitude)) ||
          formatLatLng(group.latitude, group.longitude, 1));
      return {
        key: group.key,
        label,
        longitude: group.longitude,
        latitude: group.latitude,
        photos: groupPhotos,
        points: group.points,
        cover: groupPhotos.find((photo) => photo.isFavorite) ?? groupPhotos[0] ?? null,
      };
    });
    items.sort(
      (a, b) => b.photos.length - a.photos.length || a.label.localeCompare(b.label, 'zh-Hans-CN')
    );
    return items;
  }, [groups]);

  /** 当前打开的地点对应列表里的哪一行（簇与城市分组可能是一对多，取重合最多的） */
  const activeGroupKey = useMemo(() => {
    if (!activeSite) return null;
    const activeIds = new Set(activeSite.photos.map((photo) => photo.id));
    let bestKey: string | null = null;
    let bestCount = 0;
    for (const item of siteItems) {
      let overlap = 0;
      for (const photo of item.photos) {
        if (activeIds.has(photo.id)) overlap += 1;
      }
      if (overlap > bestCount) {
        bestCount = overlap;
        bestKey = item.key;
      }
    }
    return bestKey;
  }, [activeSite, siteItems]);

  /* ------------------------------ 视口与相机 ------------------------------ */

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const width = el.clientWidth;
      const height = el.clientHeight;
      setViewport((prev) =>
        prev.width === width && prev.height === height ? prev : { width, height }
      );
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const cameraRef = useRef<MapCamera | null>(null);
  const viewportRef = useRef<MapViewport>(viewport);
  useEffect(() => {
    cameraRef.current = camera;
  }, [camera]);
  useEffect(() => {
    viewportRef.current = viewport;
  }, [viewport]);

  // 首次拿到视口尺寸时取景到全部点位；之后视口变化只夹取相机，不打断用户当前的视角
  useEffect(() => {
    if (viewport.width <= 0 || viewport.height <= 0) return;
    setCamera((prev) => {
      if (prev) return clampCamera(prev, viewport);
      const saved = readSavedCamera();
      const restored = saved ? clampCamera(saved, viewport) : null;
      return restored ?? fitCameraToPoints(points, viewport) ?? worldCamera(viewport);
    });
  }, [viewport, points]);

  // 离开地图时保存视野；下次进入（含从 QuickLook 返回）先回到这里，再按当前视口夹取
  useEffect(
    () => () => {
      if (cameraRef.current) writeSavedCamera(cameraRef.current);
    },
    []
  );

  /* ------------------------------ 相机动画 ------------------------------ */

  const animationRef = useRef<{ raf: number } | null>(null);

  const cancelCameraAnimation = useCallback(() => {
    if (!animationRef.current) return;
    cancelAnimationFrame(animationRef.current.raf);
    animationRef.current = null;
  }, []);

  useEffect(() => cancelCameraAnimation, [cancelCameraAnimation]);

  /** 平滑飞向目标相机：缩放按对数空间过渡，减少「瞬移」感；尊重减弱动效偏好 */
  const animateCameraTo = useCallback(
    (target: MapCamera, duration = CAMERA_ANIMATION_MS) => {
      cancelCameraAnimation();
      const from = cameraRef.current;
      if (!from) {
        cameraRef.current = target;
        setCamera(target);
        return;
      }
      const reducedMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (reducedMotion || duration <= 0) {
        cameraRef.current = target;
        setCamera(target);
        return;
      }
      const start = performance.now();
      const entry = { raf: 0 };
      animationRef.current = entry;
      const step = (now: number) => {
        if (animationRef.current !== entry) return;
        const progress = Math.min(1, (now - start) / duration);
        const eased = 1 - Math.pow(1 - progress, 3);
        const next =
          progress >= 1
            ? target
            : clampCamera(interpolateCamera(from, target, eased), viewportRef.current);
        cameraRef.current = next;
        setCamera(next);
        if (progress < 1) {
          entry.raf = requestAnimationFrame(step);
        } else {
          animationRef.current = null;
        }
      };
      entry.raf = requestAnimationFrame(step);
    },
    [cancelCameraAnimation]
  );

  const clusters = useMemo(() => {
    if (!camera || viewport.width <= 0 || viewport.height <= 0) return [];
    // 只聚合视口附近的点：深缩放时其余几万个点不必建桶与合并
    return clusterGeoPoints(points, camera, viewport, CLUSTER_CELL_PX, {
      cullMarginPx: 96,
    });
  }, [points, camera, viewport]);

  // 相机一变，旧的悬停位置已无意义
  useEffect(() => {
    setHover(null);
  }, [camera]);

  // 照片集合变化（删除 / 隐藏 / 重命名）后，选中地点里已消失的照片要跟着收敛
  useEffect(() => {
    setActiveSite((prev) => {
      if (!prev) return prev;
      const aliveIds = new Set(photos.map((photo) => photo.id));
      const alive = prev.photos.filter((p) => aliveIds.has(p.id));
      if (alive.length === prev.photos.length) return prev;
      if (alive.length === 0) return null;
      return { ...prev, photos: alive };
    });
  }, [photos]);

  /* ------------------------------ 指针交互 ------------------------------ */

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const didDragRef = useRef(false);
  const keyboardSiteKeyRef = useRef<string | null>(null);
  const latestPointerRef = useRef({ x: 0, y: 0 });
  const dragRafRef = useRef(0);

  const applyDrag = useCallback(() => {
    dragRafRef.current = 0;
    const drag = dragRef.current;
    if (!drag) return;
    const dx = latestPointerRef.current.x - drag.startX;
    const dy = latestPointerRef.current.y - drag.startY;
    setCamera((prev) =>
      prev
        ? clampCamera(
            {
              scale: prev.scale,
              centerX: drag.originX - dx / prev.scale,
              centerY: drag.originY - dy / prev.scale,
            },
            viewportRef.current
          )
        : prev
    );
  }, []);

  useEffect(
    () => () => {
      if (dragRafRef.current) cancelAnimationFrame(dragRafRef.current);
    },
    []
  );

  const localPoint = (e: { clientX: number; clientY: number }) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !camera) return;
    // 浮层里的拖拽（照片条横向滑动、列表滚动）不应被当成地图平移
    if (isMapOverlayTarget(e.target)) return;
    cancelCameraAnimation();
    // 点击地图即接管键盘焦点：方向键平移、Esc 分层关闭都依赖焦点在容器上
    e.currentTarget.focus({ preventScroll: true });
    const local = localPoint(e);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: local.x,
      startY: local.y,
      originX: camera.centerX,
      originY: camera.centerY,
      moved: false,
    };
    didDragRef.current = false;
    latestPointerRef.current = local;
    setHasInteracted(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const local = localPoint(e);
    latestPointerRef.current = local;

    const drag = dragRef.current;
    if (drag) {
      if (Math.abs(local.x - drag.startX) + Math.abs(local.y - drag.startY) > 3) {
        if (!drag.moved) {
          drag.moved = true;
          setDragging(true);
        }
      }
      if (drag.moved && !dragRafRef.current) {
        dragRafRef.current = requestAnimationFrame(applyDrag);
      }
      return;
    }

    if (isMapOverlayTarget(e.target)) {
      setHover((prev) => (prev === null ? prev : null));
      return;
    }

    const hit = findClusterAt(clusters, local.x, local.y, HIT_RADIUS_PX);
    setHover((prev) => {
      if (!hit) return prev === null ? prev : null;
      if (prev && prev.key === hit.key) return prev;
      return {
        key: hit.key,
        x: hit.x,
        y: hit.y,
        longitude: hit.longitude,
        latitude: hit.latitude,
        photos: hit.points.map((p) => p.photo),
        placeHint: resolvePlaceHint(hit.longitude, hit.latitude),
      };
    });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    didDragRef.current = Boolean(drag?.moved);
    dragRef.current = null;
    if (dragRafRef.current) {
      cancelAnimationFrame(dragRafRef.current);
      dragRafRef.current = 0;
    }
    if (drag?.moved) setDragging(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const openSite = useCallback(
    (sitePhotos: Photo[], longitude: number, latitude: number) => {
      setHover(null);
      // 与重复检测共用同一套「谁更原始」：同组共享 EXIF 时仍能排出一个稳定顺序
      const ordered = [...sitePhotos].sort(compareByOriginalTime);
      // 单张：点一下就直接看，不必先看照片条再点一次
      if (ordered.length === 1) {
        onQuickLook(ordered[0], ordered);
        return;
      }
      setActiveSite({
        longitude,
        latitude,
        photos: ordered,
        placeHint: resolvePlaceHint(longitude, latitude),
      });
    },
    [onQuickLook]
  );

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (didDragRef.current) {
      didDragRef.current = false;
      return;
    }
    if (isMapOverlayTarget(e.target)) return;
    // 双击的第二次 click 不再触发选择：那是一次缩放操作（detail > 1）
    if (e.detail > 1) return;
    const local = localPoint(e);
    const hit = findClusterAt(clusters, local.x, local.y, HIT_RADIUS_PX);
    if (!hit) {
      setActiveSite(null);
      return;
    }
    openSite(
      hit.points.map((p) => p.photo),
      hit.longitude,
      hit.latitude
    );
    keyboardSiteKeyRef.current = hit.key;
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (isMapOverlayTarget(e.target)) return;
    cancelCameraAnimation();
    setHasInteracted(true);
    const local = localPoint(e);
    setCamera((prev) => (prev ? zoomCameraAt(prev, viewport, local.x, local.y, ZOOM_STEP) : prev));
  };

  // 滚轮 / 触控板：鼠标滚轮缩放，捏合（ctrl + wheel）缩放，双指滚动平移。
  // 必须用非 passive 监听才能 preventDefault（否则整页跟着上下滚）。
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      // 浮层内部有自己的滚动（地点列表 / 照片条），不要把滚动抢成地图缩放
      if (isMapOverlayTarget(e.target)) return;
      e.preventDefault();
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      cancelCameraAnimation();
      setHasInteracted(true);

      if (e.ctrlKey || e.metaKey) {
        const factor = Math.exp(-e.deltaY * PINCH_ZOOM_SENSITIVITY);
        setCamera((prev) => (prev ? zoomCameraAt(prev, viewport, x, y, factor) : prev));
        return;
      }

      // 鼠标滚轮一格通常给 ±120 的整数 wheelDelta 或较大的单个 deltaY；
      // 触控板双指滚动是连续的小增量，交给平移
      const legacy = e as WheelEvent & { wheelDeltaY?: number };
      const isDiscreteWheel =
        e.deltaMode !== 0 ||
        (typeof legacy.wheelDeltaY === 'number' &&
          Math.abs(legacy.wheelDeltaY) >= 120 &&
          legacy.wheelDeltaY % 120 === 0 &&
          e.deltaX === 0) ||
        (Math.abs(e.deltaY) >= 50 && Number.isInteger(e.deltaY) && e.deltaX === 0);

      setCamera((prev) => {
        if (!prev) return prev;
        if (isDiscreteWheel) {
          const factor = Math.exp(-e.deltaY * WHEEL_ZOOM_SENSITIVITY);
          return zoomCameraAt(prev, viewport, x, y, factor);
        }
        // 双指滚动平移：内容跟手，滚动方向与相机移动方向相反
        return clampCamera(
          {
            scale: prev.scale,
            centerX: prev.centerX + e.deltaX / prev.scale,
            centerY: prev.centerY + e.deltaY / prev.scale,
          },
          viewport
        );
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [viewport, cancelCameraAnimation]);

  const handleZoomButton = useCallback(
    (factor: number) => {
      const current = cameraRef.current;
      if (!current || viewport.width <= 0) return;
      cancelCameraAnimation();
      setHasInteracted(true);
      const target = zoomCameraAt(
        current,
        viewport,
        viewport.width / 2,
        viewport.height / 2,
        factor
      );
      if (target === current) return;
      animateCameraTo(target);
    },
    [viewport, animateCameraTo, cancelCameraAnimation]
  );

  const handleResetView = useCallback(() => {
    cancelCameraAnimation();
    setHover(null);
    setHasInteracted(true);
    const target = fitCameraToPoints(points, viewport) ?? worldCamera(viewport);
    animateCameraTo(target);
  }, [points, viewport, animateCameraTo, cancelCameraAnimation]);

  const handleSelectSite = useCallback(
    (item: PlaceListItem) => {
      cancelCameraAnimation();
      setHover(null);
      setHasInteracted(true);
      keyboardSiteKeyRef.current = null;
      setActiveSite({
        longitude: item.longitude,
        latitude: item.latitude,
        photos: item.photos,
        placeHint: item.label || resolvePlaceHint(item.longitude, item.latitude),
      });
      // 飞到这一片：把该地点的全部原始点位收进视口，多簇也会自然分开
      const target = fitCameraToPoints(item.points, viewport, 96, SITE_FIT_MIN_SPAN);
      if (target) animateCameraTo(target);
    },
    [viewport, animateCameraTo, cancelCameraAnimation]
  );

  /** 键盘兜底：方向键平移、+/- 缩放、0 复位；PageUp/PageDown 选地点、Enter 看照片 */
  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    const target = e.target as HTMLElement | null;
    // 地点列表筛选框：方向键 / 回车都还给输入框，Esc 只退出输入焦点
    if (target?.closest('input, textarea, select, [contenteditable="true"]')) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        target.blur();
      }
      return;
    }

    const inOverlay = Boolean(target?.closest('[data-map-overlay]'));
    // Esc 分层：先关地点照片条，没有打开时交给全局快捷键返回图库
    if (e.key === 'Escape') {
      if (activeSite) {
        e.preventDefault();
        e.stopPropagation();
        setActiveSite(null);
      }
      return;
    }
    // 浮层里的按钮自己处理 Enter / 空格点击，地图不要再抢先选择地点
    if (inOverlay && (e.key === 'Enter' || e.key === ' ')) return;

    const selectCluster = (cluster: GeoCluster, center: boolean) => {
      e.preventDefault();
      keyboardSiteKeyRef.current = cluster.key;
      setHasInteracted(true);
      setHover(null);
      openSite(
        cluster.points.map((point) => point.photo),
        cluster.longitude,
        cluster.latitude
      );
      if (!center) return;
      const current = cameraRef.current;
      if (!current) return;
      const world = projectLngLat(cluster.longitude, cluster.latitude);
      const targetCamera = clampCamera(
        { scale: current.scale, centerX: world.x, centerY: world.y },
        viewport
      );
      animateCameraTo(targetCamera);
    };
    const pan = (dx: number, dy: number) => {
      e.preventDefault();
      cancelCameraAnimation();
      setHasInteracted(true);
      setCamera((prev) =>
        prev
          ? clampCamera(
              {
                scale: prev.scale,
                centerX: prev.centerX + dx / prev.scale,
                centerY: prev.centerY + dy / prev.scale,
              },
              viewport
            )
          : prev
      );
    };
    switch (e.key) {
      case 'ArrowLeft':
        pan(-KEY_PAN_STEP, 0);
        break;
      case 'ArrowRight':
        pan(KEY_PAN_STEP, 0);
        break;
      case 'ArrowUp':
        pan(0, -KEY_PAN_STEP);
        break;
      case 'ArrowDown':
        pan(0, KEY_PAN_STEP);
        break;
      case '+':
      case '=':
        e.preventDefault();
        handleZoomButton(ZOOM_STEP);
        break;
      case '-':
      case '_':
        e.preventDefault();
        handleZoomButton(1 / ZOOM_STEP);
        break;
      case '0':
        e.preventDefault();
        handleResetView();
        break;
      case 'PageDown':
      case 'PageUp':
        if (clusters.length === 0) return;
        {
          const current = clusters.findIndex(
            (cluster) => cluster.key === keyboardSiteKeyRef.current
          );
          const direction = e.key === 'PageDown' ? 1 : -1;
          const next =
            current < 0
              ? direction > 0
                ? 0
                : clusters.length - 1
              : (current + direction + clusters.length) % clusters.length;
          selectCluster(clusters[next], true);
        }
        break;
      case 'Home':
        if (clusters[0]) selectCluster(clusters[0], true);
        break;
      case 'End':
        if (clusters.length > 0) selectCluster(clusters[clusters.length - 1], true);
        break;
      case 'Enter':
        e.preventDefault();
        if (activeSite) onQuickLook(activeSite.photos[0], activeSite.photos);
        else if (clusters[0]) selectCluster(clusters[0], true);
        break;
      default:
        break;
    }
  };

  /* ------------------------------ 绘制 ------------------------------ */

  const activeScreen = useMemo(() => {
    if (!activeSite || !camera || viewport.width <= 0) return null;
    return worldToScreen(
      projectLngLat(activeSite.longitude, activeSite.latitude),
      camera,
      viewport
    );
  }, [activeSite, camera, viewport]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !camera || viewport.width <= 0 || viewport.height <= 0) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pixelWidth = Math.round(viewport.width * dpr);
    const pixelHeight = Math.round(viewport.height * dpr);
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, viewport.width, viewport.height);

    paintMap(ctx, {
      camera,
      viewport,
      clusters,
      hoverKey: hover?.key ?? null,
      activeScreen,
      isLight,
      dragging,
    });
    // placesReady 参与依赖：地名表是按需加载的，到位后要补一次重绘把城市标注画上
  }, [camera, viewport, clusters, hover?.key, activeScreen, isLight, dragging, placesReady]);

  /** 视野内的照片数：缩放到某个区域时，一个安静的「这里有多少」读数 */
  const inViewCount = useMemo(() => {
    if (!camera) return 0;
    let count = 0;
    for (const cluster of clusters) {
      if (
        cluster.x < -24 ||
        cluster.y < -24 ||
        cluster.x > viewport.width + 24 ||
        cluster.y > viewport.height + 24
      ) {
        continue;
      }
      count += cluster.points.length;
    }
    return count;
  }, [clusters, camera, viewport]);

  const isEmpty = points.length === 0;

  return (
    <ImmersiveView>
      <LocationMapHeader
        updatePill={updatePill}
        isEmpty={isEmpty}
        locationCount={locationCount}
        photoCount={points.length}
        missingCount={missingCount}
      />

      <div
        ref={containerRef}
        role="region"
        aria-label="照片地点地图"
        aria-describedby="map-keyboard-help"
        tabIndex={0}
        onKeyDown={handleKeyDown}
        className={`relative min-h-0 flex-1 overflow-hidden bg-[var(--bg-primary)] outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[rgba(var(--accent-blue-rgb),0.5)] ${
          hover ? 'cursor-pointer' : dragging ? 'cursor-grabbing' : 'cursor-grab'
        }`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={() => {
          if (!dragRef.current) setHover((prev) => (prev === null ? prev : null));
        }}
        onClick={handleClick}
        onDoubleClick={handleDoubleClick}
      >
        {/* 暗房灯：中心一层极淡的暖光，让空海面不是死黑（浅色下则是相纸上的一点暖调） */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            background: isLight
              ? 'radial-gradient(ellipse at 50% 42%, rgba(166, 99, 21, 0.07), transparent 62%)'
              : 'radial-gradient(ellipse at 50% 42%, rgba(232, 163, 61, 0.07), transparent 62%)',
          }}
        />

        <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" aria-hidden="true" />
        <p id="map-keyboard-help" className="sr-only">
          方向键平移，加减号缩放，零复位。PageUp 和 PageDown 切换地点，Enter 查看该地点照片，Home 和
          End 跳到首个或最后一个地点。Esc 先关闭地点照片条，再按一次返回图库。
        </p>
        <div aria-live="polite" className="sr-only">
          {activeSite
            ? `已选择 ${activeSite.placeHint}，共 ${activeSite.photos.length} 张照片`
            : ''}
        </div>

        {showTimeSlider && timeBounds && (
          <div
            data-map-overlay
            className="glass-surface glass-surface--strong app-no-drag absolute left-1/2 top-4 z-20 w-[300px] max-w-[calc(100%-2rem)] -translate-x-1/2 rounded-xl px-3 py-2"
          >
            <div className="flex items-center justify-between gap-2 text-micro text-[var(--text-secondary)]">
              <span className="tabular-nums">
                {formatMapTimeLabel(effectiveRange?.start ?? timeBounds.min)} —{' '}
                {formatMapTimeLabel(effectiveRange?.end ?? timeBounds.max)}
              </span>
              <span className="flex items-center gap-1.5 text-[var(--text-quaternary)] tabular-nums">
                {visiblePhotos.length} / {photos.length} 张
                {effectiveRange && (
                  <button
                    type="button"
                    onClick={() => setTimeRange(null)}
                    className="rounded px-1 text-[var(--accent-blue)] transition-colors hover:bg-[var(--bg-glass-hover)]"
                  >
                    全部
                  </button>
                )}
              </span>
            </div>
            <div className="mt-1.5 flex flex-col gap-1">
              <label className="flex items-center gap-2 text-micro text-[var(--text-quaternary)]">
                <span className="w-7 shrink-0">起</span>
                <input
                  type="range"
                  aria-label="起始时间"
                  min={timeBounds.min}
                  max={timeBounds.max}
                  step={86400000}
                  value={effectiveRange?.start ?? timeBounds.min}
                  onChange={(event) => {
                    const next = Number(event.target.value);
                    const end = effectiveRange?.end ?? timeBounds.max;
                    setTimeRange(clampMapTimeRange(timeBounds, next, end));
                  }}
                  className="w-full accent-[var(--accent-blue)]"
                />
              </label>
              <label className="flex items-center gap-2 text-micro text-[var(--text-quaternary)]">
                <span className="w-7 shrink-0">止</span>
                <input
                  type="range"
                  aria-label="结束时间"
                  min={timeBounds.min}
                  max={timeBounds.max}
                  step={86400000}
                  value={effectiveRange?.end ?? timeBounds.max}
                  onChange={(event) => {
                    const next = Number(event.target.value);
                    const start = effectiveRange?.start ?? timeBounds.min;
                    setTimeRange(clampMapTimeRange(timeBounds, start, next));
                  }}
                  className="w-full accent-[var(--accent-blue)]"
                />
              </label>
            </div>
          </div>
        )}

        {isEmpty ? (
          effectiveRange ? (
            <div className="absolute inset-0 flex items-center justify-center px-8">
              <div className="glass-surface glass-surface--strong max-w-sm rounded-2xl p-8 text-center">
                <h2 className="mb-2 font-display text-display font-medium tracking-[-0.02em] text-balance text-[var(--text-primary)]">
                  这段时间里没有带地点的照片
                </h2>
                <p className="mb-6 text-pretty text-body leading-relaxed text-[var(--text-secondary)]">
                  把上方时间范围放宽，或重置回全部照片。
                </p>
                <button
                  type="button"
                  onClick={() => setTimeRange(null)}
                  className="inline-flex h-9 items-center justify-center rounded-md border border-[var(--border-default)] px-4 text-body font-medium text-[var(--text-secondary)] transition-all duration-180 hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] active:scale-[0.98]"
                >
                  重置时间范围
                </button>
              </div>
            </div>
          ) : (
            <LocationMapEmpty photoCount={photos.length} onBack={onBack} />
          )
        ) : (
          <>
            <MapZoomControls
              onZoomIn={() => handleZoomButton(ZOOM_BUTTON_FACTOR)}
              onReset={handleResetView}
              onZoomOut={() => handleZoomButton(1 / ZOOM_BUTTON_FACTOR)}
            />

            {siteItems.length > 0 && (
              <PlaceListPanel
                items={siteItems}
                activeKey={activeGroupKey}
                bottomInset={activeSite ? 184 : 16}
                onSelect={handleSelectSite}
              />
            )}

            {/* 视野读数：只在「视野内不是全部」时出现（与全部相同就没有信息量） */}
            {!activeSite && inViewCount > 0 && inViewCount < points.length && (
              <div className="pointer-events-none absolute bottom-4 left-4 z-20">
                <span className="glass-surface glass-surface--strong inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-micro text-[var(--text-tertiary)]">
                  视野内
                  <Stat value={inViewCount} unit="张" emphasis="micro" />
                </span>
              </div>
            )}

            {/* 悬停预览：一眼看清这个地点拍到了什么 */}
            {hover && !activeSite && <HoverCard hover={hover} viewport={viewport} />}

            {/* 选中地点：底部拉出照片条 */}
            {activeSite && (
              <SiteStrip
                site={activeSite}
                onClose={() => setActiveSite(null)}
                onOpenPhoto={(photo) => onQuickLook(photo, activeSite.photos)}
              />
            )}

            {/* 手势提示：进入后第一次交互即退场，不做常驻噪音 */}
            {!hasInteracted && (
              <div className="pointer-events-none absolute bottom-4 right-4 z-20 hidden md:block">
                <span className="glass-surface glass-surface--strong inline-flex items-center gap-2 rounded-full px-3 py-1 text-micro text-[var(--text-quaternary)]">
                  双指平移 / 捏合缩放 · 拖拽平移 · 双击放大 · 点击光点看照片 · PageUp / PageDown
                  切换地点
                </span>
              </div>
            )}
          </>
        )}
      </div>
    </ImmersiveView>
  );
};

export default LocationMap;
