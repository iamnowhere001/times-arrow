import { Photo } from '@/types';
import { LAND_MASK_HEIGHT, LAND_MASK_WIDTH, isLandCell } from '@/lib/geo/landMask';

/**
 * 「按地点浏览」的几何与投影。
 *
 * 全部为纯函数：投影、相机、屏幕聚类、点阵采样都与 React 无关，
 * 组件只负责把结果画出来。这样地图交互（缩放 / 平移 / 命中）好推理也好测。
 *
 * 坐标系约定：
 * - 地理坐标：经度 [-180, 180]、纬度 [-90, 90]（十进制度数）；
 * - 归一化墨卡托：x ∈ [0,1]（西 → 东）、y ∈ [0,1]（北 → 南），整个可见世界是 [0,1]²；
 * - 相机：中心（归一化）+ scale（世界宽度对应的屏幕像素数）。
 */

/** Web Mercator 可投影的最大纬度（再向极点投影会发散） */
export const MAX_MERCATOR_LATITUDE = 85.05112878;

/** 地图点阵底图的最小缩放：世界至少占视口较短边的一半，再拉远只会看到空场 */
export const cameraScaleBounds = (viewport: MapViewport): { min: number; max: number } => ({
  min: Math.min(viewport.width, viewport.height) * 0.8,
  // 世界宽度的 8192 倍 ≈ 1000px 视口只看到 0.044° 经度（约 4 公里）：
  // 同城拍摄点能继续拆开，而不是全部叠成一个气泡。原先 64 倍（约 5.6°）连
  // 一座城市的取景范围都远未到达，是聚合气泡互相压叠的直接原因。
  // 底图点阵在深缩放时会淡出（见 mapCanvas），避免 0.5° 掩码变成整屏色块。
  max: Math.max(viewport.width, 1) * 8192,
});

export interface MapViewport {
  width: number;
  height: number;
}

/** 归一化墨卡托坐标 */
export interface MercatorPoint {
  x: number;
  y: number;
}

/** 相机：中心点（归一化墨卡托）+ 缩放（世界宽度对应的屏幕像素） */
export interface MapCamera {
  centerX: number;
  centerY: number;
  scale: number;
}

export const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

export const projectLngLat = (lng: number, lat: number): MercatorPoint => {
  const safeLat = clamp(lat, -MAX_MERCATOR_LATITUDE, MAX_MERCATOR_LATITUDE);
  const rad = (safeLat * Math.PI) / 180;
  return {
    x: (lng + 180) / 360,
    y: 0.5 - Math.log(Math.tan(Math.PI / 4 + rad / 2)) / (2 * Math.PI),
  };
};

export const mercatorYToLatitude = (y: number): number =>
  (180 / Math.PI) * Math.atan(Math.sinh(Math.PI * (1 - 2 * y)));

export const worldToScreen = (
  point: MercatorPoint,
  camera: MapCamera,
  viewport: MapViewport
): { x: number; y: number } => ({
  x: (point.x - camera.centerX) * camera.scale + viewport.width / 2,
  y: (point.y - camera.centerY) * camera.scale + viewport.height / 2,
});

/** 把相机夹回可用范围：缩放不越界，视口尽量不越出世界边界 */
export const clampCamera = (camera: MapCamera, viewport: MapViewport): MapCamera => {
  if (viewport.width <= 0 || viewport.height <= 0) return camera;
  const bounds = cameraScaleBounds(viewport);
  const scale = clamp(camera.scale, bounds.min, bounds.max);

  // 视口半宽（归一化）。世界比视口窄时直接居中，否则留 30% 余量，
  // 让边缘的大陆可以有呼吸空间，但不会把视图拖进彻底空白的地方
  const halfW = viewport.width / 2 / scale;
  const halfH = viewport.height / 2 / scale;
  const marginX = halfW >= 0.5 ? 0.5 : halfW * 0.7;
  const marginY = halfH >= 0.5 ? 0.5 : halfH * 0.7;

  return {
    scale,
    centerX: clamp(camera.centerX, marginX, 1 - marginX),
    centerY: clamp(camera.centerY, marginY, 1 - marginY),
  };
};

/** 以某个屏幕点为锚点缩放：该点下方的画面保持不动（与 QuickLook 的滚轮缩放同一手感） */
export const zoomCameraAt = (
  camera: MapCamera,
  viewport: MapViewport,
  screenX: number,
  screenY: number,
  factor: number
): MapCamera => {
  const bounds = cameraScaleBounds(viewport);
  const scale = clamp(camera.scale * factor, bounds.min, bounds.max);
  if (scale === camera.scale) return camera;

  const anchorX = camera.centerX + (screenX - viewport.width / 2) / camera.scale;
  const anchorY = camera.centerY + (screenY - viewport.height / 2) / camera.scale;
  return clampCamera(
    {
      scale,
      centerX: anchorX - (screenX - viewport.width / 2) / scale,
      centerY: anchorY - (screenY - viewport.height / 2) / scale,
    },
    viewport
  );
};

/** 聚合光点最大半径（与 clusterRadius 的上限一致，合并邻域搜索要用） */
const MAX_CLUSTER_RADIUS = 14;

/** 聚合光点半径：单张一颗小圆，多张按对数放大（标签定位、避免重叠都要用） */
export const clusterRadius = (count: number): number =>
  count === 1 ? 3 : Math.min(MAX_CLUSTER_RADIUS, 3 + Math.log2(count) * 1.6);

/**
 * 相机插值：缩放按对数空间过渡（肉眼上才匀速），中心线性过渡。
 * 供相机动画与单元测试共用，组件不内联缓动公式。
 */
export const interpolateCamera = (from: MapCamera, to: MapCamera, t: number): MapCamera => {
  const k = clamp(t, 0, 1);
  if (k <= 0) return from;
  if (k >= 1) return to;
  const logScale = Math.log(from.scale) + (Math.log(to.scale) - Math.log(from.scale)) * k;
  return {
    centerX: from.centerX + (to.centerX - from.centerX) * k,
    centerY: from.centerY + (to.centerY - from.centerY) * k,
    scale: Math.exp(logScale),
  };
};

// ---------------------------------------------------------------------------
// 照片点位
// ---------------------------------------------------------------------------

/** 单张照片的地图点位（世界坐标与相机无关，只在照片集合变化时重建） */
export interface GeoPoint {
  photo: Photo;
  longitude: number;
  latitude: number;
  world: MercatorPoint;
}

/**
 * EXIF 里的缺失值通常是 0/0 或越界值，这类坐标不参与落点。
 * 卫星定位偶尔会写入 (0, 0)（几内亚湾），当作有效值只会让地图上多一个假地点。
 */
const isValidCoordinate = (lng: number, lat: number): boolean =>
  Number.isFinite(lng) &&
  Number.isFinite(lat) &&
  Math.abs(lng) <= 180 &&
  Math.abs(lat) <= 90 &&
  !(lng === 0 && lat === 0);

/** 从照片集合中筛出带有效 GPS 的点位（保持传入顺序） */
export const buildGeoPoints = (photos: Photo[]): GeoPoint[] => {
  const points: GeoPoint[] = [];
  for (const photo of photos) {
    const gps = photo.exif?.gps;
    if (!gps || !isValidCoordinate(gps.longitude, gps.latitude)) continue;
    points.push({
      photo,
      longitude: gps.longitude,
      latitude: gps.latitude,
      world: projectLngLat(gps.longitude, gps.latitude),
    });
  }
  return points;
};

/** 「地点」聚合粒度：0.5° 网格（约 55km），在没有地名可归并时兜底 */
const SITE_CELL_DEGREES = 0.5;

/** 调用方提供的地名归并键：同一座城市（含周边）的照片并成一个地点 */
export interface LocationKey {
  key: string;
  label: string;
}

/** 不随缩放变化的「地点」分组：统一点位平均经纬度、照片与可选地名 */
export interface GeoLocationGroup {
  key: string;
  /** 归一化后的地名；没有地名数据时退化为 0.5° 网格并返回 null */
  label: string | null;
  longitude: number;
  latitude: number;
  points: GeoPoint[];
}

const cellKeyOf = (longitude: number, latitude: number): string => {
  const cellX = Math.floor((longitude + 180) / SITE_CELL_DEGREES);
  const cellY = Math.floor((latitude + 90) / SITE_CELL_DEGREES);
  return `${cellX},${cellY}`;
};

/**
 * 把点位归并成「拍摄地点」。
 *
 * 传入 `resolve` 时优先按地名归并（例如同城不同区的照片都属于「武汉 · 湖北」），
 * 让地点列表与标题里的地点数符合用户直觉；没有地名可归并（大洋、极地、
 * 地名表尚未加载）时退回 0.5° 网格。纯函数，便于单测而不用启动地名异步加载。
 */
export const groupGeoLocations = (
  points: GeoPoint[],
  resolve?: (latitude: number, longitude: number) => LocationKey | null
): GeoLocationGroup[] => {
  const buckets = new Map<
    string,
    {
      label: string | null;
      sumLng: number;
      sumLat: number;
      points: GeoPoint[];
    }
  >();

  for (const point of points) {
    const resolved = resolve?.(point.latitude, point.longitude) ?? null;
    const key = resolved ? resolved.key : cellKeyOf(point.longitude, point.latitude);
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        label: resolved ? resolved.label : null,
        sumLng: 0,
        sumLat: 0,
        points: [],
      };
      buckets.set(key, bucket);
    }
    bucket.sumLng += point.longitude;
    bucket.sumLat += point.latitude;
    bucket.points.push(point);
  }

  const groups: GeoLocationGroup[] = [];
  for (const [key, bucket] of buckets) {
    const n = bucket.points.length;
    groups.push({
      key,
      label: bucket.label,
      longitude: bucket.sumLng / n,
      latitude: bucket.sumLat / n,
      points: bucket.points,
    });
  }
  return groups;
};

/** 不随缩放变化的「地点数」：同一 0.5° 网格内的照片算同一个地点 */
export const countGeoLocations = (points: GeoPoint[]): number => groupGeoLocations(points).length;

/** 屏幕空间聚合后的点簇 */
export interface GeoCluster {
  /** 当前相机下的网格 key（仅用于悬停态匹配，视图一变即失效） */
  key: string;
  /** 屏幕坐标（组内平均） */
  x: number;
  y: number;
  /** 代表坐标（组内平均经纬度） */
  longitude: number;
  latitude: number;
  points: GeoPoint[];
}

export interface ClusterGeoPointsOptions {
  /**
   * 视野裁剪余量（屏幕像素）。传入后只聚合视口附近的点，
   * 深缩放时不必为视口外的几万个点建桶与做重叠合并。
   */
  cullMarginPx?: number;
  /** 两个光点圆之间至少要留出的间距（屏幕像素），默认 6 */
  mergeGapPx?: number;
}

/**
 * 屏幕空间聚合：
 *   1. 先按屏幕网格粗分桶（O(n)）；
 *   2. 再按「光点半径之和 + 间距」合并会互相压叠的簇。
 *
 * 只按网格分桶时，相邻两格的质心可能只隔十几像素，数字会叠在一起；
 * 合并后同一个地点收敛成一个可读的气泡，放大后自然分开。
 */
export const clusterGeoPoints = (
  points: GeoPoint[],
  camera: MapCamera,
  viewport: MapViewport,
  cellSize: number,
  options?: ClusterGeoPointsOptions
): GeoCluster[] => {
  const cullMargin = options?.cullMarginPx;
  const mergeGap = options?.mergeGapPx ?? 6;
  const originX = viewport.width / 2;
  const originY = viewport.height / 2;

  const buckets = new Map<
    string,
    { sumX: number; sumY: number; sumLng: number; sumLat: number; points: GeoPoint[] }
  >();

  for (const point of points) {
    const sx = (point.world.x - camera.centerX) * camera.scale + originX;
    const sy = (point.world.y - camera.centerY) * camera.scale + originY;
    if (cullMargin !== undefined) {
      if (
        sx < -cullMargin ||
        sy < -cullMargin ||
        sx > viewport.width + cullMargin ||
        sy > viewport.height + cullMargin
      ) {
        continue;
      }
    }
    const gx = Math.floor(sx / cellSize);
    const gy = Math.floor(sy / cellSize);
    const key = `${gx},${gy}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { sumX: 0, sumY: 0, sumLng: 0, sumLat: 0, points: [] };
      buckets.set(key, bucket);
    }
    bucket.sumX += sx;
    bucket.sumY += sy;
    bucket.sumLng += point.longitude;
    bucket.sumLat += point.latitude;
    bucket.points.push(point);
  }

  const initial: GeoCluster[] = [];
  for (const [key, bucket] of buckets) {
    const n = bucket.points.length;
    initial.push({
      key,
      x: bucket.sumX / n,
      y: bucket.sumY / n,
      longitude: bucket.sumLng / n,
      latitude: bucket.sumLat / n,
      points: bucket.points,
    });
  }

  // 先处理点多的簇：合并后的代表位置更稳定，也保证大地点优先占位
  initial.sort((a, b) => b.points.length - a.points.length);

  const accepted = new Map<string, GeoCluster[]>();
  const cellOf = (cluster: GeoCluster): string =>
    `${Math.floor(cluster.x / cellSize)},${Math.floor(cluster.y / cellSize)}`;

  const removeFromBuckets = (cluster: GeoCluster): void => {
    const key = cellOf(cluster);
    const bucket = accepted.get(key);
    if (!bucket) return;
    const index = bucket.indexOf(cluster);
    if (index >= 0) bucket.splice(index, 1);
    if (bucket.length === 0) accepted.delete(key);
  };

  for (const cluster of initial) {
    let current = cluster;
    // 合并后的质心可能又靠上另一个簇，所以一直查到没有可合并对象为止
    for (;;) {
      const gx = Math.floor(current.x / cellSize);
      const gy = Math.floor(current.y / cellSize);
      const currentRadius = clusterRadius(current.points.length);
      // 搜索足够多的相邻格：即使调用方给了很小的 cellSize，也不会漏掉会压叠的簇
      const reach = Math.max(
        1,
        Math.ceil((currentRadius + MAX_CLUSTER_RADIUS + mergeGap) / cellSize)
      );
      let target: GeoCluster | null = null;
      let bestDist = Infinity;
      for (let dx = -reach; dx <= reach; dx += 1) {
        for (let dy = -reach; dy <= reach; dy += 1) {
          const bucket = accepted.get(`${gx + dx},${gy + dy}`);
          if (!bucket) continue;
          for (const candidate of bucket) {
            const distance = Math.hypot(candidate.x - current.x, candidate.y - current.y);
            const limit = currentRadius + clusterRadius(candidate.points.length) + mergeGap;
            if (distance < limit && distance < bestDist) {
              bestDist = distance;
              target = candidate;
            }
          }
        }
      }
      if (!target) break;

      removeFromBuckets(target);
      const countA = target.points.length;
      const countB = current.points.length;
      const total = countA + countB;
      target.x = (target.x * countA + current.x * countB) / total;
      target.y = (target.y * countA + current.y * countB) / total;
      target.longitude = (target.longitude * countA + current.longitude * countB) / total;
      target.latitude = (target.latitude * countA + current.latitude * countB) / total;
      for (const point of current.points) target.points.push(point);
      current = target;
    }
    const key = cellOf(current);
    const bucket = accepted.get(key);
    if (bucket) bucket.push(current);
    else accepted.set(key, [current]);
  }

  // 只从 accepted 展开结果：合并链中已被吸收的簇对象不会残留成重复项
  const result: GeoCluster[] = [];
  for (const bucket of accepted.values()) {
    for (const cluster of bucket) result.push(cluster);
  }
  return result;
};

/** 命中测试：返回距离最近的簇（超出半径返回 null） */
export const findClusterAt = (
  clusters: GeoCluster[],
  screenX: number,
  screenY: number,
  radius: number
): GeoCluster | null => {
  let best: GeoCluster | null = null;
  let bestDist = radius * radius;
  for (const cluster of clusters) {
    const dx = cluster.x - screenX;
    const dy = cluster.y - screenY;
    const dist = dx * dx + dy * dy;
    if (dist <= bestDist) {
      bestDist = dist;
      best = cluster;
    }
  }
  return best;
};

// ---------------------------------------------------------------------------
// 相机取景
// ---------------------------------------------------------------------------

/** 点数未知 / 为空时的世界视图：整个地球铺满视口 */
export const worldCamera = (viewport: MapViewport): MapCamera =>
  clampCamera(
    {
      centerX: 0.5,
      centerY: 0.5,
      scale: Math.max(viewport.width, 1),
    },
    viewport
  );

/** 单点 / 极近的点位：不要贴到最大缩放，给一个约 1.5° 跨度的「城市尺度」视野 */
const MIN_FIT_SPAN = 1.2 / 360;

/**
 * 把全部点位收进视口（留出 padding）。
 * 返回 null 表示没有可用的点，调用方改用世界视图。
 */
export const fitCameraToPoints = (
  points: GeoPoint[],
  viewport: MapViewport,
  padding = 72,
  minSpan = MIN_FIT_SPAN
): MapCamera | null => {
  if (points.length === 0 || viewport.width <= 0 || viewport.height <= 0) return null;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    if (point.world.x < minX) minX = point.world.x;
    if (point.world.x > maxX) maxX = point.world.x;
    if (point.world.y < minY) minY = point.world.y;
    if (point.world.y > maxY) maxY = point.world.y;
  }

  const availW = Math.max(1, viewport.width - padding * 2);
  const availH = Math.max(1, viewport.height - padding * 2);
  const spanX = Math.max(maxX - minX, minSpan);
  const spanY = Math.max(maxY - minY, minSpan);
  const scale = Math.min(availW / spanX, availH / spanY);

  return clampCamera(
    {
      centerX: (minX + maxX) / 2,
      centerY: (minY + maxY) / 2,
      scale,
    },
    viewport
  );
};

// ---------------------------------------------------------------------------
// 点阵底图采样
// ---------------------------------------------------------------------------

/**
 * 遍历当前视野内的陆地点阵。
 *
 * 点阵锚定在归一化墨卡托世界坐标上，但步长按屏幕像素换算：无论缩放到哪一级，
 * 屏上点距都稳定在 `spacingPx` 左右。旧实现按掩码格步进、再按整格边长画方块，
 * 放大后横向相邻格相互覆盖而纵向留有缝隙，陆地会碎成一条条横向灰杠；
 * 改成与掩码格解耦的点阵后，海岸线始终由同尺寸的均匀小方点拼出。
 *
 * 同时仅在 `[0,1]²` 世界范围内采样：拖到边缘时看到的是空场而不是第二个地球。
 */
export const forEachLandDot = (
  camera: MapCamera,
  viewport: MapViewport,
  spacingPx: number,
  onDot: (screenX: number, screenY: number) => void
): void => {
  if (!Number.isFinite(camera.scale) || camera.scale <= 0) return;
  const spacing = Math.max(2, spacingPx);
  const worldStep = spacing / camera.scale;
  const halfW = viewport.width / 2;
  const halfH = viewport.height / 2;

  const left = camera.centerX - halfW / camera.scale;
  const right = camera.centerX + halfW / camera.scale;
  const top = camera.centerY - halfH / camera.scale;
  const bottom = camera.centerY + halfH / camera.scale;

  const firstCol = Math.ceil(Math.max(0, left) / worldStep);
  const lastCol = Math.floor(Math.min(1, right) / worldStep);
  const firstRow = Math.ceil(Math.max(0, top) / worldStep);
  const lastRow = Math.floor(Math.min(1, bottom) / worldStep);
  if (firstCol > lastCol || firstRow > lastRow) return;

  const degPerRow = 180 / LAND_MASK_HEIGHT;
  for (let row = firstRow; row <= lastRow; row += 1) {
    const worldY = row * worldStep;
    const lat = mercatorYToLatitude(worldY);
    const maskRow = Math.floor((90 - lat) / degPerRow);
    if (maskRow < 0 || maskRow >= LAND_MASK_HEIGHT) continue;
    const screenY = (worldY - camera.centerY) * camera.scale + halfH;
    for (let col = firstCol; col <= lastCol; col += 1) {
      const worldX = col * worldStep;
      const maskCol = Math.floor(worldX * LAND_MASK_WIDTH);
      if (maskCol < 0 || maskCol >= LAND_MASK_WIDTH) continue;
      if (!isLandCell(maskCol, maskRow)) continue;
      onDot((worldX - camera.centerX) * camera.scale + halfW, screenY);
    }
  }
};

/** 经纬度文案：34.05°N · 118.24°W */
export const formatLatLng = (lat: number, lng: number, digits = 2): string => {
  const latText = `${Math.abs(lat).toFixed(digits)}°${lat >= 0 ? 'N' : 'S'}`;
  const lngText = `${Math.abs(lng).toFixed(digits)}°${lng >= 0 ? 'E' : 'W'}`;
  return `${latText} · ${lngText}`;
};
