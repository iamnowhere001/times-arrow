/**
 * 设置搜索结果列表的键盘落点。
 *
 * 与左侧分栏的上下键走法保持一致（循环、Home / End 到首尾），
 * 只是作用对象从「五个页签」变成「当前过滤出的结果」。
 * 纯函数单独放出来，便于覆盖边界（空结果、当前焦点不在列表里）。
 */

export type SearchResultNavKey = 'ArrowDown' | 'ArrowUp' | 'Home' | 'End';

/**
 * 返回下一个应该获得焦点的结果下标；结果为空时返回 -1（调用方不移动焦点）。
 *
 * @param current 当前聚焦结果的下标；-1 表示焦点不在结果列表里
 */
export function resolveSearchResultIndex(
  current: number,
  key: SearchResultNavKey,
  total: number
): number {
  if (total <= 0) return -1;
  switch (key) {
    case 'Home':
      return 0;
    case 'End':
      return total - 1;
    case 'ArrowDown':
      if (current < 0) return 0;
      return (current + 1) % total;
    case 'ArrowUp':
      if (current < 0) return total - 1;
      return (current - 1 + total) % total;
  }
}
