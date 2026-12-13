/**
 * 并排对比的缩放 / 焦点推进规则。
 *
 * 重复检测与连拍挑选共用同一套「同步缩放 + 键盘切换」手势：两处各写一份，
 * 手感必然漂移（一边循环、一边撞边界停住），用户就得重新学一次。
 * 这里只放纯函数，状态与指针事件在 `useCompareViewport`。
 */

/** 缩放档位：1 = 适应窗口；只有要核对像素级差异时才需要 3 倍 */
export const COMPARE_ZOOM_STEPS = [1, 1.5, 2, 3] as const;

/** 把任意输入收敛到合法档位下标 */
export function clampZoomIndex(index: number): number {
  if (!Number.isFinite(index)) return 0;
  return Math.min(COMPARE_ZOOM_STEPS.length - 1, Math.max(0, Math.trunc(index)));
}

/** 缩放一档；已经在端点上时原地不动 */
export function stepZoomIndex(index: number, direction: -1 | 1): number {
  return clampZoomIndex(clampZoomIndex(index) + direction);
}

/** 焦点下标收敛到 `[0, count)`；空集合返回 0 */
export function clampFocusIndex(index: number, count: number): number {
  if (count <= 0) return 0;
  if (!Number.isFinite(index)) return 0;
  return Math.min(count - 1, Math.max(0, Math.trunc(index)));
}

/** 焦点前进 / 后退一格，两端**循环** —— 键盘切换不该在组边上卡住 */
export function stepFocusIndex(index: number, count: number, direction: -1 | 1): number {
  if (count <= 0) return 0;
  return (clampFocusIndex(index, count) + direction + count) % count;
}

/** 顶栏展示的缩放百分比 */
export function formatZoomPercent(zoom: number): string {
  return `${Math.round(zoom * 100)}%`;
}
