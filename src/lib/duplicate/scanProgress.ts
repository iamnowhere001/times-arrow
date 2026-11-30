/**
 * 检测进度的展示换算（纯函数，便于测试）。
 *
 * ## 为什么不能直接用 processed / total
 *
 * 指纹阶段结束后 `processed` 就等于 `total`，而比对分组的耗时并不体现在这两个数字里。
 * 直接把 `processed / total` 当百分比，界面会在比对阶段停在 100% 并写着「即将完成」，
 * 实际还要跑几十秒 —— 这是「看起来死了」的典型观感（K22 之后遗留的一处）。
 *
 * ## 为什么还要再包一层「整体进度」
 *
 * 只显示阶段内百分比会带来另一个毛病：指纹跑完 100% 的那一瞬间，界面切到比对阶段
 * 又从 0% 开始，看起来像退回去了。所以对外统一用两段式整体进度 ——
 * 指纹占前一半、比对占后一半，单调不回退；阶段内的真实完成度放在计数文案里
 * （「已比对 3 / 12 个候选组」），既不含糊也不撒谎。
 */

import type { DuplicateScanProgress } from './duplicateDetection';

/** 阶段序号：1 = 计算指纹，2 = 比对分组（done 视作第 2 步已完成） */
export const scanStageOf = (progress: DuplicateScanProgress | null): 1 | 2 =>
  progress?.phase === 'comparing' || progress?.phase === 'done' ? 2 : 1;

/**
 * 当前阶段自身的完成度（0–100）。
 * `compareTotal > 0` 才算有可比对的簇；为 0 时说明没有近似的候选，直接视为该阶段完成。
 */
export const scanPercentOf = (progress: DuplicateScanProgress | null): number => {
  if (!progress) return 0;
  if (progress.phase === 'done') return 100;

  if (progress.phase === 'comparing') {
    const total = progress.compareTotal ?? 0;
    if (total <= 0) return 100;
    const done = progress.compareDone ?? 0;
    return Math.max(0, Math.min(100, Math.round((done / total) * 100)));
  }

  if (progress.total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((progress.processed / progress.total) * 100)));
};

/**
 * 对外展示的整体进度（0–100）：两步各占一半。
 *
 * 权重取等分而不是按实测耗时，是为了让它**可预测** —— 用户第二次看到时，
 * 「指纹跑完 = 一半」这条规则依然成立；而按耗时加权会在不同库上给出不同的中点。
 */
export const scanOverallPercentOf = (progress: DuplicateScanProgress | null): number => {
  if (!progress) return 0;
  if (progress.phase === 'done') return 100;
  const stagePercent = Math.round(scanPercentOf(progress) / 2);
  return progress.phase === 'comparing' ? 50 + stagePercent : stagePercent;
};

/**
 * 主计数行的文案：前两个阶段报张数，比对阶段报锚点（每一张都要作为锚点试组一次）。
 */
export const scanCounterTextOf = (progress: DuplicateScanProgress | null): string => {
  if (!progress) return '准备中…';
  if (progress.phase === 'exact') return '正在找出完全重复的图片';
  if (progress.phase === 'comparing') {
    const total = progress.compareTotal ?? 0;
    if (total <= 0) return '正在归并相同指纹的图片';
    return `已比对 ${progress.compareDone ?? 0} / ${total} 张`;
  }
  return `已处理 ${progress.processed} / ${progress.total} 张`;
};
