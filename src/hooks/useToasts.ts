/**
 * Toast 队列 Hook（从 App 抽出）。
 *
 * 支持多条同时展示、最多保留最近 4 条；停留时长见 `lib/ui/toastPolicy`。
 * 同一条消息重复触发时只保留一份（换新 id 以重置倒计时与按钮回调），
 * 避免反复退出重复检测页时堆叠出一模一样的「后台继续」提示。
 * 仅管理队列数据，渲染由 App 负责（底部居中堆叠）。
 */

import { useCallback, useRef, useState } from 'react';
import { ToastAction, ToastData, type ToastType } from '@/types/toast';

/** 同时最多展示几条：超出的按「优先淘汰无操作按钮的旧条目」策略移除 */
const MAX_TOASTS = 4;

export interface UseToastsResult {
  toasts: ToastData[];
  showToast: (message: string, type?: ToastType, action?: ToastAction) => void;
  dismissToast: (id: number) => void;
}

/**
 * 把一条新 Toast 放进队列。纯函数，便于单测直接守住「同文案不叠加」。
 *
 * 去重按消息文本：同一条提示无论触发几次都只留最新的一份。换新 id 让卡片重新挂载，
 * 这样「取消检测」按钮拿到的是最新回调，倒计时也从零开始（旧卡片可能已经跑掉一半）。
 */
export function enqueueToast(prev: ToastData[], next: ToastData): ToastData[] {
  const queue = [...prev.filter((toast) => toast.message !== next.message), next];
  if (queue.length <= MAX_TOASTS) return queue;

  // 超限时优先淘汰「不带操作按钮」的旧条目。
  // 直接砍最早一条的话，带「重试」的失败提示会被后来的普通提示静默顶掉，
  // 用户就失去了唯一的恢复入口（只有最后一条不参与淘汰）。
  const candidates = queue.slice(0, -1);
  const index = Math.max(
    0,
    candidates.findIndex((toast) => !toast.action)
  );
  queue.splice(index, 1);
  return queue;
}

export function useToasts(): UseToastsResult {
  const [toasts, setToasts] = useState<ToastData[]>([]);
  const toastIdRef = useRef(0);

  const showToast = useCallback(
    (
      message: string,
      type: ToastType = 'info',
      /** 可选操作按钮（如「重试」「撤销」）：停留时长按 lib/ui/toastPolicy 决定 */
      action?: ToastAction
    ) => {
      const id = ++toastIdRef.current;
      setToasts((prev) => enqueueToast(prev, { id, message, type, action }));
    },
    []
  );

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  return { toasts, showToast, dismissToast };
}
