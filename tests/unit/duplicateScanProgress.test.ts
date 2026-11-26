import { describe, expect, it } from 'vitest';
import type { DuplicateScanProgress } from '@/lib/duplicate/duplicateDetection';
import {
  scanCounterTextOf,
  scanOverallPercentOf,
  scanPercentOf,
  scanStageOf,
} from '@/lib/duplicate/scanProgress';
import { groupDisplayNameOf } from '@/lib/duplicate/groupTitle';
import { makePhoto } from './fixtures';

/**
 * 进度语义与组标题（P2 体验细节）。
 *
 * 这两处原先都是「界面自己算」，一旦 pipeline 的字段含义变化就会悄悄退化：
 *   1. 比对阶段 `processed` 已等于 `total` → 进度条停在 100%，看起来卡死；
 *   2. 组头只写「相似组 N」→ 删除一组后编号前移，用户无法跨时间指代同一组。
 * 把换算抽成纯函数后，退化会被这里的断言挡住。
 */

const progress = (overrides: Partial<DuplicateScanProgress>): DuplicateScanProgress => ({
  processed: 0,
  total: 40,
  candidates: 40,
  cached: 0,
  skipped: 0,
  elapsedMs: 0,
  phase: 'hashing',
  ...overrides,
});

describe('scanPercentOf', () => {
  it('指纹阶段按已处理张数推进', () => {
    expect(scanPercentOf(progress({ processed: 10 }))).toBe(25);
    expect(scanPercentOf(progress({ processed: 40 }))).toBe(100);
  });

  it('比对阶段改看候选簇，不因 processed 已满而直接显示 100%', () => {
    // 这是原来的 bug：processed 等于 total，但簇才比完 3 / 12
    const comparing = progress({
      processed: 40,
      phase: 'comparing',
      compareDone: 3,
      compareTotal: 12,
    });
    expect(scanPercentOf(comparing)).toBe(25);
    expect(scanPercentOf({ ...comparing, compareDone: 12 })).toBe(100);
  });

  it('没有可比对的簇时视为该阶段已完成，不留 0% 的死值', () => {
    expect(scanPercentOf(progress({ phase: 'comparing', compareTotal: 0 }))).toBe(100);
  });

  it('非法 / 缺省输入不产生 NaN 或越界', () => {
    expect(scanPercentOf(null)).toBe(0);
    expect(scanPercentOf(progress({ total: 0, processed: 0 }))).toBe(0);
    expect(scanPercentOf(progress({ processed: 999 }))).toBe(100);
    expect(scanPercentOf(progress({ phase: 'done' }))).toBe(100);
  });
});

describe('scanOverallPercentOf', () => {
  it('两段式：指纹占前一半，比对占后一半', () => {
    expect(scanOverallPercentOf(progress({ processed: 20, total: 40 }))).toBe(25);
    expect(scanOverallPercentOf(progress({ processed: 40, phase: 'hashing' }))).toBe(50);
    expect(scanOverallPercentOf(progress({ phase: 'comparing', compareTotal: 4 }))).toBe(50);
    expect(
      scanOverallPercentOf(progress({ phase: 'comparing', compareDone: 4, compareTotal: 4 }))
    ).toBe(100);
    expect(scanOverallPercentOf(progress({ phase: 'done' }))).toBe(100);
  });

  it('模拟一轮完整检测：整体进度单调不回退', () => {
    const sequence: DuplicateScanProgress[] = [
      progress({ processed: 0 }),
      progress({ processed: 10 }),
      progress({ processed: 40 }),
      progress({ processed: 40, phase: 'comparing', compareDone: 0, compareTotal: 8 }),
      progress({ processed: 40, phase: 'comparing', compareDone: 4, compareTotal: 8 }),
      progress({ processed: 40, phase: 'comparing', compareDone: 8, compareTotal: 8 }),
      progress({ processed: 40, phase: 'done' }),
    ];
    const percents = sequence.map(scanOverallPercentOf);
    // 切阶段那一刻不能从 50 掉回 0（这是只显示阶段百分比会犯的错）
    for (let i = 1; i < percents.length; i += 1) {
      expect(percents[i]).toBeGreaterThanOrEqual(percents[i - 1]);
    }
    expect(percents[percents.length - 1]).toBe(100);
  });
});

describe('scanStageOf / scanCounterTextOf', () => {
  it('阶段序号只在比对阶段跳到第 2 步', () => {
    expect(scanStageOf(null)).toBe(1);
    expect(scanStageOf(progress({ phase: 'hashing' }))).toBe(1);
    expect(scanStageOf(progress({ phase: 'comparing' }))).toBe(2);
    expect(scanStageOf(progress({ phase: 'done' }))).toBe(2);
  });

  it('计数文案随阶段换计量单位：张数 → 候选组', () => {
    expect(scanCounterTextOf(progress({ processed: 12, total: 40 }))).toBe('已处理 12 / 40 张');
    expect(
      scanCounterTextOf(progress({ phase: 'comparing', compareDone: 2, compareTotal: 9 }))
    ).toBe('已比对 2 / 9 个候选组');
    // 没有可近似比对的簇：不谎报 0 / 0
    expect(scanCounterTextOf(progress({ phase: 'comparing', compareTotal: 0 }))).toBe(
      '正在归并相同指纹的图片'
    );
    expect(scanCounterTextOf(null)).toBe('准备中…');
  });
});

describe('groupDisplayNameOf', () => {
  it('取建议保留项的文件名', () => {
    const group = [
      makePhoto({ id: 'a', name: 'IMG_2034.jpg' }),
      { ...makePhoto({ id: 'b', name: 'IMG_2034-副本.jpg' }), isRecommended: true },
    ];
    expect(groupDisplayNameOf(group)).toBe('IMG_2034-副本.jpg');
  });

  it('没有推荐标记时退回组内第一张（最早的那张）', () => {
    expect(
      groupDisplayNameOf([
        makePhoto({ id: 'a', name: '最早.jpg' }),
        makePhoto({ id: 'b', name: '后来.jpg' }),
      ])
    ).toBe('最早.jpg');
  });

  it('名字缺失或全是空白时给出可读兜底，不渲染空白组头', () => {
    expect(groupDisplayNameOf([makePhoto({ id: 'a', name: '   ' })])).toBe('未命名照片');
    expect(groupDisplayNameOf([])).toBe('未命名照片');
  });
});
