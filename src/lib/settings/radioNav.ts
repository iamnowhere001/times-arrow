/**
 * 单选卡片组（role="radiogroup"）的方向键走法。
 *
 * 自定义的 `role="radio"` 卡片只有当前项在 Tab 顺序里（roving tabindex），
 * 其余项必须靠方向键到达。只写「左右」而不写「上下」时，纵向排列的组会走不动；
 * 干脆把四种方向与 Home / End 收成同一份规则，两个组共用。
 *
 * 返回 -1 表示按键不归本组处理（调用方不拦截，交给页面滚动等默认行为）。
 */
export function resolveRadioNav(current: number, key: string, total: number): number {
  if (total <= 0) return -1;
  switch (key) {
    case 'ArrowLeft':
    case 'ArrowUp':
      return current < 0 ? 0 : (current - 1 + total) % total;
    case 'ArrowRight':
    case 'ArrowDown':
      return current < 0 ? 0 : (current + 1) % total;
    case 'Home':
      return 0;
    case 'End':
      return total - 1;
    default:
      return -1;
  }
}
