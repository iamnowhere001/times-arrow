/**
 * Toast 停留时长策略（唯一源）。
 *
 * 提示的价值在「用户能不能看到并处理」，不在「停留多久」。四条口径：
 *   - **错误常驻**：只有用户主动关闭才算读过，自动消失等于把问题藏起来；
 *   - **成功确认最短**：结果在界面上已经看得见，这句只是补一条回执；
 *   - **可撤回（撤销）适中**：留一次反悔的机会就够，绝大多数情况没人会点，
 *     久留只会挡住底部的工具条；
 *   - **带重试 / 查看的提示留足 8 秒**：得先读完，再决定点不点。
 *
 * 纯函数，不碰 React：停留规则可以单测，组件只负责按它跑倒计时。
 */
import type { ToastAction, ToastType } from '@/types/toast';

/** 各类提示的默认停留（毫秒）；0 = 常驻 */
export const BASE_TOAST_MS: Record<ToastType, number> = {
  success: 1800,
  info: 2600,
  warning: 4500,
  error: 0,
};

/** 带操作按钮（重试 / 查看 / 移除来源）的提示：留够读完再点的时间 */
export const ACTION_TOAST_MS = 8000;

/** 可撤回提示（撤销）：只在刚做完那一刻有意义，过了就该让开 */
export const UNDO_TOAST_MS = 5000;

/**
 * 算出这条提示该停留多久。
 *
 * 优先级：调用点显式指定 > 错误常驻 > 可撤回 > 带操作按钮 > 按类型取默认。
 * 错误排在最前是有意的：即使带了按钮（如「重试」），失败的提示也不该自己消失。
 */
export function resolveToastDuration(
  type: ToastType,
  action?: ToastAction,
  explicitMs?: number
): number {
  if (explicitMs !== undefined) return explicitMs;
  if (type === 'error') return 0;
  if (action?.undo) return UNDO_TOAST_MS;
  if (action) return ACTION_TOAST_MS;
  return BASE_TOAST_MS[type];
}
