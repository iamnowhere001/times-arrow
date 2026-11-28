import {
  GeoCluster,
  MapCamera,
  MapViewport,
  forEachLandDot,
  projectLngLat,
  worldToScreen,
} from '@/lib/geo/mapMath';
import { getPlaces } from '@/lib/geo/places';
import { findNearestPlace } from '@/lib/geo/placeIndex';
import {
  LABEL_FONT,
  LAND_DOT_SPACING,
  type LabelRect,
  PALETTE,
  clusterRadius,
  overlaps,
} from './mapModel';

/**
 * 陆地底图：每个采样格都填满。
 * 缩到世界视图时格子只有两三个像素，落成一层均匀的淡网点；
 * 放大后格子连成整片，海岸线自然浮现 —— 同一套代码在两种尺度上都读得通。
 */
function drawLandMask(
  ctx: CanvasRenderingContext2D,
  camera: MapCamera,
  viewport: MapViewport,
  isLight: boolean,
  spacing: number
): void {
  const colors = isLight ? PALETTE.light : PALETTE.dark;
  const path = new Path2D();
  forEachLandDot(camera, viewport, spacing, (x, y, cellPx) => {
    // 略微溢出单元格，消除相邻格之间的发丝缝
    const size = Math.max(1.6, cellPx + 0.6);
    path.rect(x - size / 2, y - size / 2, size, size);
  });
  ctx.fillStyle = colors.land;
  ctx.fill(path);
}

/** 经纬网：间距随缩放自适应，提供方位参照又不与点阵抢注意力 */
function drawGraticule(
  ctx: CanvasRenderingContext2D,
  camera: MapCamera,
  viewport: MapViewport,
  isLight: boolean
): void {
  const colors = isLight ? PALETTE.light : PALETTE.dark;
  const pxPerDegree = camera.scale / 360;
  const stepDeg = [30, 15, 5, 2, 1, 0.5].find((step) => pxPerDegree * step >= 80) ?? 0.5;

  ctx.strokeStyle = colors.grid;
  ctx.lineWidth = 1;
  ctx.beginPath();

  for (let lng = -180; lng <= 180; lng += stepDeg) {
    const x = ((lng + 180) / 360 - camera.centerX) * camera.scale + viewport.width / 2;
    if (x < -1 || x > viewport.width + 1) continue;
    ctx.moveTo(x, 0);
    ctx.lineTo(x, viewport.height);
  }

  for (let lat = 80; lat >= -80; lat -= stepDeg) {
    const worldY = projectLngLat(0, lat).y;
    const y = (worldY - camera.centerY) * camera.scale + viewport.height / 2;
    if (y < -1 || y > viewport.height + 1) continue;
    ctx.moveTo(0, y);
    ctx.lineTo(viewport.width, y);
  }

  ctx.stroke();
}

/**
 * 光点：单张一颗小圆，多张按对数放大并标数字。
 * 柔光用两层同心圆代替渐变：几百个点每帧重建渐变对象会造成明显的 GC 抖动。
 */
function drawClusters(
  ctx: CanvasRenderingContext2D,
  clusters: GeoCluster[],
  hoverKey: string | null,
  activeScreen: { x: number; y: number } | null,
  isLight: boolean
): void {
  const colors = isLight ? PALETTE.light : PALETTE.dark;

  for (const cluster of clusters) {
    const count = cluster.points.length;
    const radius = clusterRadius(count);
    const hovered = hoverKey !== null && cluster.key === hoverKey;

    ctx.fillStyle = colors.dotSofter;
    ctx.beginPath();
    ctx.arc(cluster.x, cluster.y, radius * 3.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = colors.dotSoft;
    ctx.beginPath();
    ctx.arc(cluster.x, cluster.y, radius * 1.8, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = colors.dot;
    ctx.beginPath();
    ctx.arc(cluster.x, cluster.y, radius, 0, Math.PI * 2);
    ctx.fill();

    if (count > 1) {
      ctx.fillStyle = colors.dotText;
      ctx.font = `600 ${Math.max(8, Math.round(radius * 1.05))}px ui-monospace, SFMono-Regular, Menlo, monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(count), cluster.x, cluster.y + 0.5);
    }

    if (hovered) {
      ctx.strokeStyle = colors.ring;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(cluster.x, cluster.y, radius * 2.4, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // 选中地点：一圈安静的定位环，缩放平移时始终跟在它的地理位置上
  if (activeScreen) {
    ctx.strokeStyle = colors.ring;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(activeScreen.x, activeScreen.y, 17, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = colors.dot;
    ctx.beginPath();
    ctx.arc(activeScreen.x, activeScreen.y, 2.4, 0, Math.PI * 2);
    ctx.fill();
  }
}

/**
 * 地名标注：先画光点的地名（主角），再补城市地名（底图参照）。
 * 两者共用一份占位表，谁先放谁优先 —— 放不下的自动省略，
 * 因此缩放时标签数量会自然增减，而不是糊成一片。
 *
 * 城市表是按需加载的（`getPlaces()`）：数据未到位时这里只画光点地名，
 * 到位后由绘制 effect 的 `placesReady` 依赖补一次重绘。
 */
function drawPlaceLabels(
  ctx: CanvasRenderingContext2D,
  camera: MapCamera,
  viewport: MapViewport,
  clusters: GeoCluster[],
  isLight: boolean,
  occupied: LabelRect[]
): void {
  const colors = isLight ? PALETTE.light : PALETTE.dark;
  const centerX = viewport.width / 2;
  const centerY = viewport.height / 2;

  ctx.font = LABEL_FONT;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';

  const drawLabel = (text: string, x: number, y: number, fill: string): void => {
    const width = ctx.measureText(text).width;
    const rect: LabelRect = { x, y: y - 7, width, height: 14 };
    if (x < 2 || x + width > viewport.width - 2 || y < 8 || y > viewport.height - 8) return;
    if (occupied.some((item) => overlaps(item, rect))) return;
    occupied.push(rect);
    // 底色描边：让字从点阵与柔光里立起来，是所有地图标注的通用做法
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = colors.labelHalo;
    ctx.strokeText(text, x, y);
    ctx.fillStyle = fill;
    ctx.fillText(text, x, y);
  };

  // 1) 光点地名：照片多的先占位（越大的地点越值得被读到）
  const byCount = [...clusters].sort((a, b) => b.points.length - a.points.length);
  for (const cluster of byCount) {
    const nearest = findNearestPlace(cluster.latitude, cluster.longitude);
    if (!nearest) continue;
    drawLabel(
      nearest.place.name,
      cluster.x + clusterRadius(cluster.points.length) + 7,
      cluster.y,
      colors.siteLabel
    );
  }

  // 2) 城市地名：重要度高、离视野中心近的先放；放不下的自动省略
  const candidates: { name: string; x: number; y: number; rank: number; dist: number }[] = [];
  for (const place of getPlaces()) {
    const screen = worldToScreen(projectLngLat(place.longitude, place.latitude), camera, viewport);
    if (screen.x < 0 || screen.x > viewport.width || screen.y < 0 || screen.y > viewport.height)
      continue;
    candidates.push({
      name: place.name,
      x: screen.x,
      y: screen.y,
      rank: place.rank,
      dist: (screen.x - centerX) ** 2 + (screen.y - centerY) ** 2,
    });
  }
  candidates.sort((a, b) => a.rank - b.rank || a.dist - b.dist);

  const MAX_PLACE_LABELS = 48;
  let placed = 0;
  for (const candidate of candidates) {
    if (placed >= MAX_PLACE_LABELS) break;
    const marker: LabelRect = { x: candidate.x - 2, y: candidate.y - 2, width: 4, height: 4 };
    if (occupied.some((item) => overlaps(item, marker, 1))) continue;
    const before = occupied.length;
    drawLabel(candidate.name, candidate.x + 6, candidate.y, colors.placeLabel);
    if (occupied.length === before) continue; // 被越界或重叠挡下
    occupied.push(marker);
    ctx.fillStyle = colors.placeLabel;
    ctx.fillRect(candidate.x - 1.5, candidate.y - 1.5, 3, 3);
    placed += 1;
  }
}

export interface PaintMapOptions {
  camera: MapCamera;
  viewport: MapViewport;
  clusters: GeoCluster[];
  hoverKey: string | null;
  activeScreen: { x: number; y: number } | null;
  isLight: boolean;
  dragging: boolean;
}

/**
 * 一帧的完整绘制：底图 → 经纬网 → 光点 → 地名。
 * 调用方只负责画布尺寸与 `setTransform`，绘制顺序与配色都收在这里。
 */
export function paintMap(ctx: CanvasRenderingContext2D, options: PaintMapOptions): void {
  const { camera, viewport, clusters, hoverKey, activeScreen, isLight, dragging } = options;

  // 拖拽时底图减半密度：帧预算让给「跟手」
  drawLandMask(ctx, camera, viewport, isLight, dragging ? LAND_DOT_SPACING * 2 : LAND_DOT_SPACING);
  drawGraticule(ctx, camera, viewport, isLight);
  drawClusters(ctx, clusters, hoverKey, activeScreen, isLight);

  // 光点与其柔光先登记占位，地名标签不压在圆点上
  const occupied: LabelRect[] = clusters.map((cluster) => {
    const radius = clusterRadius(cluster.points.length) * 2;
    return {
      x: cluster.x - radius,
      y: cluster.y - radius,
      width: radius * 2,
      height: radius * 2,
    };
  });
  drawPlaceLabels(ctx, camera, viewport, clusters, isLight, occupied);
}
