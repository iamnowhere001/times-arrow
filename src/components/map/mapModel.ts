import type { MapCamera } from '@/lib/geo/mapMath';
import type { Photo } from '@/types';

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

/** 屏幕聚合半径：落进同一格的相邻光点合并为一个「地点」 */
export const CLUSTER_CELL_PX = 42;
/** 命中半径 */
export const HIT_RADIUS_PX = 20;
/** 点阵底图的目标点距（屏幕像素）；拖拽时翻倍以保住帧率 */
export const LAND_DOT_SPACING = 5;
/** 拖拽时的点阵间距：底图减半密度，把帧预算让给跟手 */
export const LAND_DOT_DRAG_SPACING = 8;
/** 滚轮缩放灵敏度 */
export const WHEEL_ZOOM_SENSITIVITY = 0.0016;
/** 触控板捏合（ctrl + wheel）灵敏度：触控板单次 delta 远小于鼠标滚轮一格 */
export const PINCH_ZOOM_SENSITIVITY = 0.01;
/** 双击 / 键盘放大倍率 */
export const ZOOM_STEP = 1.7;
/** 按钮放大倍率（比键盘略保守，便于微调） */
export const ZOOM_BUTTON_FACTOR = 1.5;
/** 键盘平移步长（屏幕像素） */
export const KEY_PAN_STEP = 90;
/** 照片条每次渲染的缩略图数量（滚动到底部继续追加） */
export const STRIP_LIMIT = 120;
/** 从地点列表定位到某地时的最小视野跨度（经度，约 0.08° ≈ 8km） */
export const SITE_FIT_MIN_SPAN = 0.08 / 360;
/** 相机过渡动画时长（ms） */
export const CAMERA_ANIMATION_MS = 320;

/** canvas 配色：与 styles.css 的暗房色板保持一致（canvas 读不到 CSS 变量） */
export const PALETTE = {
  dark: {
    land: 'rgba(250, 247, 242, 0.12)',
    grid: 'rgba(250, 247, 242, 0.045)',
    dot: 'rgba(232, 163, 61, 1)',
    dotSoft: 'rgba(232, 163, 61, 0.18)',
    dotSofter: 'rgba(232, 163, 61, 0.08)',
    dotText: '#1a1409',
    ring: 'rgba(232, 163, 61, 0.9)',
    /** 重要城市名（底图参照里优先读到的一层） */
    placeLabelStrong: 'rgba(250, 247, 242, 0.62)',
    /** 城市名（底图参照，退后一层） */
    placeLabel: 'rgba(250, 247, 242, 0.42)',
    /** 一般城镇名（最轻的一层，不与光点抢注意力） */
    placeLabelMuted: 'rgba(250, 247, 242, 0.3)',
    /** 光点地名（主角，最醒目） */
    siteLabel: 'rgba(250, 247, 242, 0.95)',
    /** 文字描边 = 页面底色：让字从点阵与柔光里立起来 */
    labelHalo: 'rgba(12, 11, 10, 0.9)',
  },
  light: {
    land: 'rgba(26, 22, 17, 0.16)',
    grid: 'rgba(26, 22, 17, 0.05)',
    dot: 'rgba(166, 99, 21, 1)',
    dotSoft: 'rgba(166, 99, 21, 0.2)',
    dotSofter: 'rgba(166, 99, 21, 0.09)',
    dotText: '#ffffff',
    ring: 'rgba(166, 99, 21, 0.9)',
    placeLabelStrong: 'rgba(26, 22, 17, 0.68)',
    placeLabel: 'rgba(26, 22, 17, 0.48)',
    placeLabelMuted: 'rgba(26, 22, 17, 0.38)',
    siteLabel: 'rgba(26, 22, 17, 0.95)',
    labelHalo: 'rgba(245, 243, 239, 0.92)',
  },
} as const;

// ---------------------------------------------------------------------------
// 几何辅助
// ---------------------------------------------------------------------------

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
const LABEL_FONT_FAMILY =
  '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Helvetica Neue", sans-serif';
export const LABEL_FONT = `500 11px ${LABEL_FONT_FAMILY}`;
export const LABEL_FONT_STRONG = `600 11px ${LABEL_FONT_FAMILY}`;
export const LABEL_FONT_MINOR = `400 10px ${LABEL_FONT_FAMILY}`;

/** 聚合气泡里的数字：过万折算成「万」，避免文字比圆还宽 */
export const formatClusterCount = (count: number): string => {
  if (count < 10000) return String(count);
  const value = (count / 10000).toFixed(1);
  return `${value.endsWith('.0') ? value.slice(0, -2) : value}万`;
};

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
