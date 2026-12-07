import { describe, expect, it } from 'vitest';
import { enqueueToast } from '@/hooks/useToasts';
import type { ToastAction, ToastData, ToastType } from '@/types/toast';

/**
 * Toast 队列的不变式：同一条提示只能出现一次。
 *
 * 重复检测页退出时每次都发「检测在后台继续」，扫描开着、来回进出页面就会叠出
 * 好几张一模一样的卡片。队列层收口，所有调用点自动受益，不必各自记「发过了没」。
 */

const toast = (
  id: number,
  message: string,
  options: { type?: ToastType; action?: ToastAction } = {}
): ToastData => ({
  id,
  message,
  type: options.type ?? 'info',
  action: options.action,
});

const action = (label: string): ToastAction => ({ label, onClick: () => {} });

describe('同文案 Toast 去重', () => {
  it('重复触发只留最新一份，并换上新的操作回调', () => {
    const oldAction = action('取消检测');
    const newAction = action('取消检测');
    const queue = enqueueToast(
      [toast(1, '检测在后台继续，完成后会提示', { action: oldAction })],
      toast(2, '检测在后台继续，完成后会提示', { action: newAction })
    );

    expect(queue).toHaveLength(1);
    expect(queue[0].id).toBe(2);
    expect(queue[0].action).toBe(newAction);
  });

  it('历史遗留的多份同文案会一次收敛掉', () => {
    const message = '检测在后台继续，完成后会提示';
    const queue = enqueueToast(
      [toast(1, message), toast(2, message), toast(3, '另一条提示')],
      toast(4, message)
    );

    expect(queue.map((item) => item.message)).toEqual(['另一条提示', message]);
    expect(queue.filter((item) => item.message === message)).toHaveLength(1);
  });

  it('不同文案照常堆叠，超限时仍优先淘汰无按钮的旧条目', () => {
    const queue = enqueueToast(
      [toast(1, 'A', { action: action('重试') }), toast(2, 'B'), toast(3, 'C'), toast(4, 'D')],
      toast(5, 'E')
    );

    expect(queue.map((item) => item.message)).toEqual(['A', 'C', 'D', 'E']);
  });
});
