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
  countGeoLocations,
  findClusterAt,
  fitCameraToPoints,
  projectLngLat,
  worldCamera,
  worldToScreen,
  zoomCameraAt,
} from '@/lib/geo/mapMath';
import { arePlacesLoaded, loadPlaces } from '@/lib/geo/places';
import { findNearestPlace, formatPlaceHint } from '@/lib/geo/placeIndex';
import LocationMapHeader from './LocationMapHeader';
import MapZoomControls from './MapZoomControls';
import HoverCard from './HoverCard';
import SiteStrip from './SiteStrip';
import LocationMapEmpty from './LocationMapEmpty';
import { paintMap } from './mapCanvas';
import {
  type ActiveSite,
  CLUSTER_CELL_PX,
  HIT_RADIUS_PX,
  type HoverSite,
  KEY_PAN_STEP,
  WHEEL_ZOOM_SENSITIVITY,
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
  /** 地点照片条两端是否还有内容：决定边缘渐隐是否显示 */
  const [stripEdge, setStripEdge] = useState({ left: false, right: false });
  const stripScrollRef = useRef<HTMLDivElement | null>(null);
  const measureStripEdge = useCallback(() => {
    const el = stripScrollRef.current;
    if (!el) return;
    setStripEdge((prev) => {
      const next = {
        left: el.scrollLeft > 4,
        right: el.scrollLeft + el.clientWidth < el.scrollWidth - 4,
      };
      return prev.left === next.left && prev.right === next.right ? prev : next;
    });
  }, []);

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

  const points = useMemo(() => buildGeoPoints(photos), [photos]);
  const locationCount = useMemo(() => countGeoLocations(points), [points]);
  const missingCount = photos.length - points.length;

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
  const cameraRef = useRef(camera);
  useEffect(() => {
    cameraRef.current = camera;
  }, [camera]);
  useEffect(
    () => () => {
      if (cameraRef.current) writeSavedCamera(cameraRef.current);
    },
    []
  );

  const clusters = useMemo(() => {
    if (!camera || viewport.width <= 0 || viewport.height <= 0) return [];
    return clusterGeoPoints(points, camera, viewport, CLUSTER_CELL_PX);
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

  // 照片条出现 / 照片集合变化 / 窗口尺寸变化后，重新测两端可滚动状态
  useEffect(() => {
    if (!activeSite) return;
    const raf = requestAnimationFrame(measureStripEdge);
    const ro = new ResizeObserver(measureStripEdge);
    if (stripScrollRef.current) ro.observe(stripScrollRef.current);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [activeSite, photos.length, measureStripEdge]);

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
            viewport
          )
        : prev
    );
  }, [viewport]);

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
        placeHint: formatPlaceHint(findNearestPlace(hit.latitude, hit.longitude)),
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
        placeHint: formatPlaceHint(findNearestPlace(latitude, longitude)),
      });
    },
    [onQuickLook]
  );

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (didDragRef.current) {
      didDragRef.current = false;
      return;
    }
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
    const local = localPoint(e);
    setCamera((prev) => (prev ? zoomCameraAt(prev, viewport, local.x, local.y, ZOOM_STEP) : prev));
  };

  // 滚轮缩放：必须用非 passive 监听才能 preventDefault（否则整页跟着上下滚）
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const local = localPoint(e);
      const factor = Math.exp(-e.deltaY * WHEEL_ZOOM_SENSITIVITY);
      setHasInteracted(true);
      setCamera((prev) => (prev ? zoomCameraAt(prev, viewport, local.x, local.y, factor) : prev));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [viewport]);

  const handleZoomButton = useCallback(
    (factor: number) => {
      setCamera((prev) =>
        prev ? zoomCameraAt(prev, viewport, viewport.width / 2, viewport.height / 2, factor) : prev
      );
    },
    [viewport]
  );

  const handleResetView = useCallback(() => {
    setCamera(fitCameraToPoints(points, viewport) ?? worldCamera(viewport));
    setHover(null);
    setHasInteracted(true);
  }, [points, viewport]);

  /** 键盘兜底：方向键平移、+/- 缩放、0 复位；PageUp/PageDown 选地点、Enter 看照片 */
  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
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
      const world = projectLngLat(cluster.longitude, cluster.latitude);
      setCamera((prev) =>
        prev ? clampCamera({ ...prev, centerX: world.x, centerY: world.y }, viewport) : prev
      );
    };
    const pan = (dx: number, dy: number) => {
      e.preventDefault();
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
        onBack={onBack}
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
          End 跳到首个或最后一个地点。
        </p>
        <div aria-live="polite" className="sr-only">
          {activeSite
            ? `已选择 ${activeSite.placeHint}，共 ${activeSite.photos.length} 张照片`
            : ''}
        </div>

        {isEmpty ? (
          <LocationMapEmpty photoCount={photos.length} onBack={onBack} />
        ) : (
          <>
            <MapZoomControls
              onZoomIn={() => handleZoomButton(1.5)}
              onReset={handleResetView}
              onZoomOut={() => handleZoomButton(1 / 1.5)}
            />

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
                stripEdge={stripEdge}
                scrollRef={stripScrollRef}
                onScroll={measureStripEdge}
                onClose={() => setActiveSite(null)}
                onOpenPhoto={(photo) => onQuickLook(photo, activeSite.photos)}
              />
            )}

            {/* 手势提示：进入后第一次交互即退场，不做常驻噪音 */}
            {!hasInteracted && (
              <div className="pointer-events-none absolute bottom-4 right-4 z-20 hidden md:block">
                <span className="glass-surface glass-surface--strong inline-flex items-center gap-2 rounded-full px-3 py-1 text-micro text-[var(--text-quaternary)]">
                  滚轮缩放 · 拖拽平移 · 双击放大 · 点击光点看照片 · PageUp / PageDown 切换地点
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
