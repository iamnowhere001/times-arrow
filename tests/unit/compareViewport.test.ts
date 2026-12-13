import { describe, expect, it } from 'vitest';
import {
  COMPARE_ZOOM_STEPS,
  clampFocusIndex,
  clampZoomIndex,
  formatZoomPercent,
  stepFocusIndex,
  stepZoomIndex,
} from '@/lib/ui/compareViewport';

/**
 * 并排对比的缩放 / 焦点规则。
 *
 * 重复检测与连拍挑选共用这一份：它坏掉时两条链路会以**不同**的方式坏
 * （一边按 → 卡在最后一张、一边绕回第一张），却都不报错。
 */
describe('compareViewport', () => {
  it('缩放档位从「适应窗口」开始，到 3 倍封顶', () => {
    expect(COMPARE_ZOOM_STEPS[0]).toBe(1);
    expect(clampZoomIndex(-1)).toBe(0);
    expect(clampZoomIndex(COMPARE_ZOOM_STEPS.length)).toBe(COMPARE_ZOOM_STEPS.length - 1);
    expect(clampZoomIndex(Number.NaN)).toBe(0);
  });

  it('放大 / 缩小在端点上原地不动，不循环', () => {
    expect(stepZoomIndex(0, -1)).toBe(0);
    expect(stepZoomIndex(COMPARE_ZOOM_STEPS.length - 1, 1)).toBe(COMPARE_ZOOM_STEPS.length - 1);
    expect(stepZoomIndex(0, 1)).toBe(1);
    expect(stepZoomIndex(2, -1)).toBe(1);
  });

  it('焦点前进 / 后退在两端循环', () => {
    expect(stepFocusIndex(0, 3, 1)).toBe(1);
    expect(stepFocusIndex(2, 3, 1)).toBe(0);
    expect(stepFocusIndex(0, 3, -1)).toBe(2);
  });

  it('只有一张时焦点始终是 0，空集合不抛错', () => {
    expect(stepFocusIndex(0, 1, 1)).toBe(0);
    expect(stepFocusIndex(0, 1, -1)).toBe(0);
    expect(stepFocusIndex(0, 0, 1)).toBe(0);
    expect(clampFocusIndex(5, 0)).toBe(0);
  });

  it('越界的焦点下标被收敛，不会把 undefined 交给调用方', () => {
    expect(clampFocusIndex(9, 3)).toBe(2);
    expect(clampFocusIndex(-2, 3)).toBe(0);
    expect(clampFocusIndex(Number.NaN, 3)).toBe(0);
  });

  it('百分比文案与档位一致', () => {
    expect(formatZoomPercent(1)).toBe('100%');
    expect(formatZoomPercent(1.5)).toBe('150%');
  });
});
