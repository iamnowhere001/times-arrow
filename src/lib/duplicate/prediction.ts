/**
 * 调阈值时的即时预测数据结构与文案（纯函数）。
 */

import type { DuplicateKeepRule } from '@/types';

export interface DuplicateThresholdPreview {
  similarity: number;
  keepRule: DuplicateKeepRule;
  groupCount: number;
  deltaGroups: number;
  releasableCount: number;
  deltaReleasable: number;
  /** 有候选照片缺少已缓存指纹，数字只是下限 */
  partial: boolean;
}

/** 预测文案：「+3 组（共 14 组） · +12 张可清理（共 38 张）」 */
export function formatThresholdPreview(preview: DuplicateThresholdPreview): string {
  const prefix = preview.partial ? '约 ' : '预计 ';
  const groupPart =
    preview.deltaGroups === 0
      ? `仍为 ${preview.groupCount} 组`
      : `${preview.deltaGroups > 0 ? '+' : ''}${preview.deltaGroups} 组（共 ${preview.groupCount} 组）`;
  const cleanPart =
    preview.deltaReleasable === 0
      ? `可清理 ${preview.releasableCount} 张`
      : `${preview.deltaReleasable > 0 ? '+' : ''}${preview.deltaReleasable} 张可清理（共 ${preview.releasableCount} 张）`;
  return `${prefix}${groupPart} · ${cleanPart}`;
}
