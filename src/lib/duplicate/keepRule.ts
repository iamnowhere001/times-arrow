/**
 * 重复照片的「保留规则」。
 *
 * 推荐保留项此前写死为「谁更原始」（拍摄 → 创建 → 修改时间 → 尺寸 → 体积 → 文件名）。
 * 但用户留哪张并不总是同一个问题：有人要原始件，有人只认分辨率最高，
 * 有人按文件最大留。规则只是在比较器最前面换一组主键，后面的次级键仍沿用
 * `compareByOriginalTime`，保证同组永远能决出唯一推荐项、不会随输入顺序漂移。
 */

import type { DuplicateKeepRule, Photo } from '@/types';
import { compareByOriginalTime } from '@/lib/media/photoTime';

export const DEFAULT_KEEP_RULE: DuplicateKeepRule = 'earliest';

export const DUPLICATE_KEEP_RULE_OPTIONS: ReadonlyArray<{
  value: DuplicateKeepRule;
  label: string;
  hint: string;
}> = [
  { value: 'earliest', label: '最早拍摄', hint: '拍摄 → 创建 → 修改时间优先，保留最原始的那份' },
  { value: 'largest', label: '文件最大', hint: '优先保留体积最大的文件，适合压缩副本混合的库' },
  {
    value: 'highestResolution',
    label: '分辨率最高',
    hint: '优先保留像素面积最大的文件，同像素再比体积与时间',
  },
];

/** 从配置 / 旧数据安全读出规则：不认识的取值退回默认「最早」 */
export const normalizeKeepRule = (raw: unknown): DuplicateKeepRule =>
  raw === 'largest' || raw === 'highestResolution' || raw === 'earliest' ? raw : DEFAULT_KEEP_RULE;

export const keepRuleLabelOf = (rule: DuplicateKeepRule): string =>
  DUPLICATE_KEEP_RULE_OPTIONS.find((option) => option.value === rule)?.label ?? '最早拍摄';

const areaOf = (photo: Photo): number =>
  photo.dimensions ? photo.dimensions.width * photo.dimensions.height : 0;

/** 按规则排序：主键由规则决定，并列时退回「谁更原始」的逐字段比较 */
export const compareByKeepRule =
  (rule: DuplicateKeepRule) =>
  (a: Photo, b: Photo): number => {
    if (rule === 'largest') {
      const diff = (b.size || 0) - (a.size || 0) || areaOf(b) - areaOf(a);
      if (diff !== 0) return diff;
    } else if (rule === 'highestResolution') {
      const diff = areaOf(b) - areaOf(a) || (b.size || 0) - (a.size || 0);
      if (diff !== 0) return diff;
    }
    return compareByOriginalTime(a, b);
  };

export const sortPhotosByKeepRule = (photos: readonly Photo[], rule: DuplicateKeepRule): Photo[] =>
  [...photos].sort(compareByKeepRule(rule));

export const recommendedPhotoOf = (
  photos: readonly Photo[],
  rule: DuplicateKeepRule
): Photo | undefined => sortPhotosByKeepRule(photos, rule)[0];
