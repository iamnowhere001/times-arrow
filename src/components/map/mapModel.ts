import type { MapCamera } from '@/lib/geo/mapMath';
import type { Photo } from '@/types';

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

/** 屏幕聚合半径：落进同一格的相邻光点合并为一个「地点」 */
export const CLUSTER_CELL_PX = 46;
/** 命中半径 */
export const HIT_RADIUS_PX = 20;
/** 点阵底图的目标点距（屏幕像素）；拖拽时翻倍以保住帧率 */
export const LAND_DOT_SPACING = 4;
/** 滚轮缩放灵敏度 */
export const WHEEL_ZOOM_SENSITIVITY = 0.0016;
/** 双击 / 按钮放大倍率 */
export const ZOOM_STEP = 1.7;
/** 键盘平移步长（屏幕像素） */
export const KEY_PAN_STEP = 90;
/** 照片条最多渲染的缩略图数量 */
export const STRIP_LIMIT = 120;

/** canvas 配色：与 styles.css 的暗房色板保持一致（canvas 读不到 CSS 变量） */
export const PALETTE = {
  dark: {
    land: 'rgba(250, 247, 242, 0.10)',
    grid: 'rgba(250, 247, 242, 0.045)',
    dot: 'rgba(232, 163, 61, 1)',
    dotSoft: 'rgba(232, 163, 61, 0.18)',
    dotSofter: 'rgba(232, 163, 61, 0.08)',
    dotText: '#1a1409',
    ring: 'rgba(232, 163, 61, 0.9)',
    /** 城市名（底图参照，退后一层） */
    placeLabel: 'rgba(250, 247, 242, 0.42)',
    /** 光点地名（主角，最醒目） */
    siteLabel: 'rgba(250, 247, 242, 0.95)',
    /** 文字描边 = 页面底色：让字从点阵与柔光里立起来 */
    labelHalo: 'rgba(12, 11, 10, 0.9)',
  },
  light: {
    land: 'rgba(26, 22, 17, 0.14)',
    grid: 'rgba(26, 22, 17, 0.05)',
    dot: 'rgba(166, 99, 21, 1)',
    dotSoft: 'rgba(166, 99, 21, 0.2)',
    dotSofter: 'rgba(166, 99, 21, 0.09)',
    dotText: '#ffffff',
    ring: 'rgba(166, 99, 21, 0.9)',
    placeLabel: 'rgba(26, 22, 17, 0.48)',
    siteLabel: 'rgba(26, 22, 17, 0.95)',
    labelHalo: 'rgba(245, 243, 239, 0.92)',
  },
} as const;

// ---------------------------------------------------------------------------
// 几何辅助
// ---------------------------------------------------------------------------

/** 光点半径：单张一颗小圆，多张按对数放大（标签定位也要用，抽出来共用） */
export const clusterRadius = (count: number): number =>
  count === 1 ? 3 : Math.min(11, 3 + Math.log2(count) * 1.7);

/** 标签占位矩形：用来避免文字互相压叠 */
export interface LabelRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const overlaps = (a: LabelRect, b: LabelRect, pad = 2): boolean =>
  a.x - pad < b.x + b.width &&
  a.x + a.width + pad > b.x &&
  a.y - pad < b.y + b.height &&
  a.y + a.height + pad > b.y;

/** 地图文字统一字体：与界面同族（中文交给系统字体） */
export const LABEL_FONT =
  '500 11px -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Helvetica Neue", sans-serif';

// ---------------------------------------------------------------------------
// 地点会话类型
// ---------------------------------------------------------------------------

export interface ActiveSite {
  longitude: number;
  latitude: number;
  photos: Photo[];
  /** 「这是哪儿」：地名 + 必要的距离参照 */
  placeHint: string;
}

export interface HoverSite {
  key: string;
  x: number;
  y: number;
  longitude: number;
  latitude: number;
  photos: Photo[];
  placeHint: string;
}

// ---------------------------------------------------------------------------
// 视野记忆
// ---------------------------------------------------------------------------

/** 离开地图时记住视野：从 QuickLook / 图库回来仍停在刚才看的那片地方 */
let savedCamera: MapCamera | null = null;

export const readSavedCamera = (): MapCamera | null => savedCamera;

export const writeSavedCamera = (camera: MapCamera | null): void => {
  savedCamera = camera;
};
