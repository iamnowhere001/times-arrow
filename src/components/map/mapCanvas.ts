import {
  GeoCluster,
  MapCamera,
  MapViewport,
  clusterRadius,
  forEachLandDot,
  mercatorYToLatitude,
  projectLngLat,
  worldToScreen,
} from '@/lib/geo/mapMath';
import { LAND_MASK_WIDTH } from '@/lib/geo/landMask';
import { getPlaces } from '@/lib/geo/places';
import { findNearestPlace } from '@/lib/geo/placeIndex';
import {
  LABEL_FONT,
  LABEL_FONT_MINOR,
  LABEL_FONT_STRONG,
  LAND_DOT_DRAG_SPACING,
  LAND_DOT_SPACING,
  type LabelRect,
  PALETTE,
  formatClusterCount,
  overlaps,
} from './mapModel';

/** 掩码一格在当前缩放下占多少屏幕像素 */
const maskCellPx = (camera: MapCamera): number => camera.scale / LAND_MASK_WIDTH;

/** 深缩放时陆地掩码已细于 0.5° 数据本身，淡出避免变成整屏色块 */
const landFade = (camera: MapCamera): number => {
  const cellPx = maskCellPx(camera);
  if (cellPx <= 24) return 1;
  if (cellPx >= 72) return 0;
  return 1 - (cellPx - 24) / 48;
};

/**
 * 陆地底图：锚定世界坐标的均匀点阵。
 * 点距按屏幕像素固定、点尺寸固定，缩放 / 平移时海岸线始终由同尺寸小方点拼出，
 * 不会因为放大变成一条条横向灰杠（旧实现按掩码格边长画方块，横向相互覆盖、
 * 纵向留缝）。放大到掩码分辨率以下时整层淡出，留给照片光点与经纬网。
 */
function drawLandMask(
  ctx: CanvasRenderingContext2D,
  camera: MapCamera,
  viewport: MapViewport,
  isLight: boolean,
  spacing: number,
  fade: number
): void {
  if (fade <= 0.01) return;
  const colors = isLight ? PALETTE.light : PALETTE.dark;
  const path = new Path2D();
  const size = Math.max(1.6, Math.min(3, spacing * 0.42));
  forEachLandDot(camera, viewport, spacing, (x, y) => {
    path.rect(x - size / 2, y - size / 2, size, size);
  });
  ctx.save();
  ctx.fillStyle = colors.land;
  ctx.globalAlpha = fade;
  ctx.fill(path);
  ctx.restore();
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
  const stepDeg =
    [30, 15, 5, 2, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01, 0.005].find(
      (step) => pxPerDegree * step >= 80
    ) ?? 0.005;

  ctx.strokeStyle = colors.grid;
  ctx.lineWidth = 1;
  ctx.beginPath();

  // 只遍历视野内的线：深缩放时步长可到 0.005°，从 -180 全量枚举是七万次空转
  const halfW = viewport.width / 2;
  const halfH = viewport.height / 2;
  const leftLng = (camera.centerX - halfW / camera.scale) * 360 - 180;
  const rightLng = (camera.centerX + halfW / camera.scale) * 360 - 180;
  const firstLng = Math.max(-180, Math.ceil(leftLng / stepDeg) * stepDeg);
  const lastLng = Math.min(180, rightLng);
  for (let lng = firstLng; lng <= lastLng; lng += stepDeg) {
    const x = ((lng + 180) / 360 - camera.centerX) * camera.scale + halfW;
    if (x < -1 || x > viewport.width + 1) continue;
    ctx.moveTo(x, 0);
    ctx.lineTo(x, viewport.height);
  }

  const topWorldY = camera.centerY - halfH / camera.scale;
  const bottomWorldY = camera.centerY + halfH / camera.scale;
  const latTop = Math.min(80, mercatorYToLatitude(topWorldY));
  const latBottom = Math.max(-80, mercatorYToLatitude(bottomWorldY));
  const firstLat = Math.min(80, Math.floor(latTop / stepDeg) * stepDeg);
  for (let lat = firstLat; lat >= latBottom; lat -= stepDeg) {
    const worldY = projectLngLat(0, lat).y;
    const y = (worldY - camera.centerY) * camera.scale + halfH;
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
      const label = formatClusterCount(count);
      ctx.fillStyle = colors.dotText;
      // 四位以上（如 1357 / 1.2万）收小一号，保证数字不溢出气泡
      const fontSize = label.length >= 4 ? 9 : Math.max(8, Math.round(radius * 1.02));
      ctx.font = `600 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, cluster.x, cluster.y + 0.5);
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
  occupied: LabelRect[],
  dragging: boolean
): void {
  const colors = isLight ? PALETTE.light : PALETTE.dark;
  const centerX = viewport.width / 2;
  const centerY = viewport.height / 2;

  ctx.font = LABEL_FONT;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';

  const drawLabel = (text: string, x: number, y: number, fill: string, font: string): void => {
    ctx.font = font;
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
  // 同一个城市只标一次：同城拆成多个簇时不必在每个气泡旁重复写一遍城市名
  const byCount = [...clusters].sort((a, b) => b.points.length - a.points.length);
  const labeledPlaces = new Set<string>();
  const MAX_SITE_LABELS = 40;
  let sitePlaced = 0;
  for (const cluster of byCount) {
    if (sitePlaced >= MAX_SITE_LABELS) break;
    const nearest = findNearestPlace(cluster.latitude, cluster.longitude);
    if (!nearest) continue;
    const placeKey = `${nearest.place.name}|${nearest.place.sub}|${nearest.place.latitude},${nearest.place.longitude}`;
    if (labeledPlaces.has(placeKey)) continue;
    const before = occupied.length;
    drawLabel(
      nearest.place.name,
      cluster.x + clusterRadius(cluster.points.length) + 8,
      cluster.y,
      colors.siteLabel,
      LABEL_FONT_STRONG
    );
    if (occupied.length > before) {
      labeledPlaces.add(placeKey);
      sitePlaced += 1;
    }
  }

  // 拖拽 / 缩放动画中省略底图城市名：一整屏文字测量与描边是拖拽卡顿的主要来源
  if (dragging) return;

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
    const markerSize = candidate.rank === 1 ? 4 : 3;
    const marker: LabelRect = {
      x: candidate.x - markerSize / 2,
      y: candidate.y - markerSize / 2,
      width: markerSize,
      height: markerSize,
    };
    if (occupied.some((item) => overlaps(item, marker, 1))) continue;
    const font =
      candidate.rank === 1
        ? LABEL_FONT_STRONG
        : candidate.rank === 2
          ? LABEL_FONT
          : LABEL_FONT_MINOR;
    const color =
      candidate.rank === 1
        ? colors.placeLabelStrong
        : candidate.rank === 2
          ? colors.placeLabel
          : colors.placeLabelMuted;
    const before = occupied.length;
    drawLabel(candidate.name, candidate.x + 6, candidate.y, color, font);
    if (occupied.length === before) continue; // 被越界或重叠挡下
    occupied.push(marker);
    ctx.fillStyle = color;
    ctx.fillRect(marker.x, marker.y, marker.width, marker.height);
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
  drawLandMask(
    ctx,
    camera,
    viewport,
    isLight,
    dragging ? LAND_DOT_DRAG_SPACING : LAND_DOT_SPACING,
    landFade(camera)
  );
  drawGraticule(ctx, camera, viewport, isLight);
  drawClusters(ctx, clusters, hoverKey, activeScreen, isLight);

  // 光点占位只用气泡本身（加一点余量）；此前把柔光半径也算进来，
  // 大簇的地名总是压在自己身上而被跳过
  const occupied: LabelRect[] = clusters.map((cluster) => {
    const radius = clusterRadius(cluster.points.length) + 5;
    return {
      x: cluster.x - radius,
      y: cluster.y - radius,
      width: radius * 2,
      height: radius * 2,
    };
  });
  drawPlaceLabels(ctx, camera, viewport, clusters, isLight, occupied, dragging);
}
