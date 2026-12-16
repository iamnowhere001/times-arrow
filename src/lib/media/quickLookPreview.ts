/**
 * QuickLook 两段式取图的档位口径。
 *
 * 首帧只取 2560 档缩略图（磁盘已有就是命中；没有由主进程 / WebCodecs 生成一张
 * 2560 档 JPEG），而不是直接解码原图：一张 4000×3000 的原图在渲染进程里
 * 是约 46 MB 位图，4800 万像素接近 190 MB，翻页时相邻三张同时在内存里。
 * 只有在用户把视图放大到肉眼能分辨出 2560 不够用时，才切到原图看细节。
 *
 * 阈值取 1.25（不是 1.0）：滚轮一格的缩放幅度很小，刚过 1.0 就换原图会让
 * 「轻轻放大确认一下」也付出全尺寸解码成本；1.25 以上才需要超过 2560 的像素。
 */

/** QuickLook 首帧 / 相邻预加载的缩略图档位（与 thumbCache 的最大档一致） */
export const QUICK_LOOK_PREVIEW_SIZE = 2560;

/** 放大到该倍率（含）才切原图；1 = 适应窗口 */
export const FULL_ORIGINAL_MIN_SCALE = 1.25;

/** 当前缩放是否已进入「需要原图」的区间 */
export function shouldLoadFullOriginal(scale: number): boolean {
  return Number.isFinite(scale) && scale >= FULL_ORIGINAL_MIN_SCALE;
}
