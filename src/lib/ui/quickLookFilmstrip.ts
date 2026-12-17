/**
 * QuickLook 胶片条的窗口计算（纯函数）。
 *
 * 胶片条只渲染滚动视口附近的条目：一千张照片打开第 500 张时，首帧仍只挂
 * 十几张缩略图，不会为了「前后都能看」把整库缩略图一起请求出来。
 */

/** 胶片条单格宽度（CSS px） */
export const FILMSTRIP_ITEM_WIDTH = 72;
/** 胶片条单格高度（CSS px） */
export const FILMSTRIP_ITEM_HEIGHT = 52;
/** 条目间距（CSS px） */
export const FILMSTRIP_GAP = 4;
/** 胶片条只取 160 档缩略图：够看清前后是哪张，不触发更大档位的解码 */
export const FILMSTRIP_THUMB_SIZE = 160;
/** 视口外多留几格，横向滚动时不至于先白一格 */
export const FILMSTRIP_OVERSCAN = 4;

export interface FilmstripWindow {
  /** 起始下标（含） */
  start: number;
  /** 结束下标（不含） */
  end: number;
}

export function filmstripItemStride(
  itemWidth: number = FILMSTRIP_ITEM_WIDTH,
  gap: number = FILMSTRIP_GAP
): number {
  return itemWidth + gap;
}

export function filmstripContentWidth(
  count: number,
  itemWidth: number = FILMSTRIP_ITEM_WIDTH,
  gap: number = FILMSTRIP_GAP
): number {
  if (count <= 0) return 0;
  return count * itemWidth + (count - 1) * gap;
}

export function filmstripWindow(
  scrollLeft: number,
  viewportWidth: number,
  count: number,
  overscan: number = FILMSTRIP_OVERSCAN,
  itemWidth: number = FILMSTRIP_ITEM_WIDTH,
  gap: number = FILMSTRIP_GAP
): FilmstripWindow {
  if (count <= 0) return { start: 0, end: 0 };
  const stride = filmstripItemStride(itemWidth, gap);
  if (stride <= 0 || viewportWidth <= 0) {
    const edge = Math.max(0, Math.min(count, overscan * 2 + 1));
    return { start: 0, end: edge };
  }
  const left = Math.max(0, scrollLeft);
  const right = left + viewportWidth;
  const start = Math.max(0, Math.floor(left / stride) - overscan);
  const end = Math.min(count, Math.ceil(right / stride) + overscan);
  return { start, end: Math.max(start, end) };
}

/** 让当前条目的中心大致落在视口中心（夹在可滚动范围内）的 scrollLeft */
export function filmstripScrollLeftFor(
  index: number,
  viewportWidth: number,
  count: number,
  itemWidth: number = FILMSTRIP_ITEM_WIDTH,
  gap: number = FILMSTRIP_GAP
): number {
  if (count <= 0 || index < 0) return 0;
  const stride = filmstripItemStride(itemWidth, gap);
  const maxScroll = Math.max(0, filmstripContentWidth(count, itemWidth, gap) - viewportWidth);
  const centered = index * stride + itemWidth / 2 - viewportWidth / 2;
  return Math.max(0, Math.min(maxScroll, Math.round(centered)));
}
