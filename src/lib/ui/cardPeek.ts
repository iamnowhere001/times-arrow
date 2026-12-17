/**
 * 卡片悬停 peek 的时长与取图档位。
 *
 * 和「轻点选中 / 双击打开」错开：停够 500ms 才认为用户在看这张，
 * 快速划过的卡片不会触发大档预览，也不会占用视口内请求的高优先级槽位。
 */

/** 悬停多久后浮出预览（毫秒） */
export const CARD_PEEK_DELAY_MS = 500;
/** 预览与 QuickLook 首帧同档：2560 档缩略图，命中磁盘缓存时零解码 */
export const CARD_PEEK_SIZE = 2560;

/** 浏览器是否要求减少动态效果（无 matchMedia 环境按 false 处理） */
export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
