import { describe, expect, it } from 'vitest';
import {
  ACTION_TOAST_MS,
  BASE_TOAST_MS,
  UNDO_TOAST_MS,
  resolveToastDuration,
} from '@/lib/ui/toastPolicy';
import type { ToastAction } from '@/types/toast';

/**
 * 停留时长的口径：错误必须由用户关闭，可撤回提示最早让位。
 * 这组断言守的是「提示不该赖着不走」这条产品判断，不是实现细节。
 */

const action = (extra: Partial<ToastAction> = {}): ToastAction => ({
  label: '重试',
  onClick: () => {},
  ...extra,
});

describe('Toast 停留时长', () => {
  it('错误常驻，即使它带了重试按钮', () => {
    expect(resolveToastDuration('error')).toBe(0);
    expect(resolveToastDuration('error', action())).toBe(0);
  });

  it('可撤回提示比带重试的提示更早让位', () => {
    expect(resolveToastDuration('success', action({ undo: true }))).toBe(UNDO_TOAST_MS);
    expect(resolveToastDuration('success', action())).toBe(ACTION_TOAST_MS);
    expect(UNDO_TOAST_MS).toBeLessThan(ACTION_TOAST_MS);
  });

  it('成功确认最短，警告次之，信息居中', () => {
    expect(BASE_TOAST_MS.success).toBeLessThan(BASE_TOAST_MS.info);
    expect(BASE_TOAST_MS.info).toBeLessThan(BASE_TOAST_MS.warning);
    expect(resolveToastDuration('success')).toBe(BASE_TOAST_MS.success);
    expect(resolveToastDuration('warning')).toBe(BASE_TOAST_MS.warning);
  });

  it('调用点显式指定时以它为准（0 = 常驻）', () => {
    expect(resolveToastDuration('success', action({ undo: true }), 12000)).toBe(12000);
    expect(resolveToastDuration('info', action(), 0)).toBe(0);
  });
});
