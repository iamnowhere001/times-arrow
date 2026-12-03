/**
 * 标签管理的纯逻辑（F34）。
 *
 * 重命名 / 合并 / 删除看起来是三件事，本质是同一件事：
 * **把一个或几个标签名映射成另一个名字**（删除就是映射成空）。
 * 因此这里只有一个变换函数，三个入口各自包一层语义与文案，
 * 免得三份实现里有一份忘了去重、另一份忘了保留原有顺序。
 *
 * 去重只在本轮受影响的照片上做：历史数据里如果已经并存「Travel / travel」，
 * 不做顺手清理 —— 用户没要求的改动不该混进一次重命名里（AGENTS §5.3）。
 */

import type { Photo } from '@/types';
import type { TagChange } from './tagOperations';
import { normalizeTag } from './tagOperations';

export type TagAdminKind = 'rename' | 'merge' | 'delete';

export interface TagAdminRequest {
  kind: TagAdminKind;
  /** 被处理的源标签（重命名 / 删除各一个，合并可多个） */
  sources: string[];
  /** 目标标签；删除时为 null */
  target: string | null;
}

/** 大小写不敏感去重，保留首次出现的写法（原有顺序优先，其次是目标名） */
const dedupeTags = (tags: readonly string[]): string[] => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const tag of tags) {
    const fingerprint = tag.toLocaleLowerCase();
    if (seen.has(fingerprint)) continue;
    seen.add(fingerprint);
    out.push(tag);
  }
  return out;
};

/**
 * 对一组标签应用本次变换。
 * 未命中的标签原样保留；命中且目标为空的直接移除。
 */
export const transformTags = (
  current: readonly string[],
  sources: readonly string[],
  target: string | null
): string[] => {
  const sourceSet = new Set(sources);
  // 目标同样走归一化：详情面板的输入框允许用户带 # 前缀，
  // 这里若不处理，会写出「#新」这种与其它入口不一致的标签名
  const normalizedTarget = target === null ? null : normalizeTag(target);
  const next: string[] = [];
  for (const tag of current) {
    if (!sourceSet.has(tag)) {
      next.push(tag);
      continue;
    }
    if (normalizedTarget) next.push(normalizedTarget);
    // target 为空 = 删除，命中项不写入
  }
  return dedupeTags(next);
};

/**
 * 规划整库的标签变换（与批量标签共用 `TagChange` 结构，撤销逻辑不必再写一套）。
 *
 * 只返回真正发生变化的照片：目标标签已经存在且源标签不在的照片，
 * 不该被算进「影响 N 张」，否则确认弹窗的数字会虚高。
 */
export const planTagTransform = (
  photos: readonly Photo[],
  request: TagAdminRequest,
  keyOf: (photo: Photo) => string
): TagChange[] => {
  const sources = request.sources.map(normalizeTag).filter(Boolean);
  if (sources.length === 0) return [];
  const target = request.target ? normalizeTag(request.target) : null;
  // 目标就在源里、且只有一个源：等于没改（例如把「旅行」重命名成「旅行」）
  if (target && sources.length === 1 && sources[0] === target) return [];

  const changes: TagChange[] = [];
  for (const photo of photos) {
    const before = photo.tags ?? [];
    if (!before.some((tag) => sources.includes(tag))) continue;
    const after = transformTags(before, sources, target);
    const same =
      after.length === before.length && after.every((tag, index) => tag === before[index]);
    if (same) continue;
    changes.push({ id: photo.id, key: keyOf(photo) || photo.id, before: [...before], after });
  }
  return changes;
};

/** 某个标签当前覆盖多少张照片（删除 / 合并前的确认文案用） */
export const tagPhotoCount = (photos: readonly Photo[], tag: string): number => {
  const name = normalizeTag(tag);
  if (!name) return 0;
  return photos.reduce((count, photo) => (photo.tags?.includes(name) ? count + 1 : count), 0);
};

/** 合并 / 重命名后会出现多少个标签名（确认弹窗提示「合并为 N 个」用） */
export const distinctTagCount = (photos: readonly Photo[]): number => {
  const names = new Set<string>();
  for (const photo of photos) {
    for (const tag of photo.tags ?? []) names.add(tag.toLocaleLowerCase());
  }
  return names.size;
};

/** 操作后这些标签是否还会存在（决定 Toast 文案用「已合并」还是「已删除」） */
export const tagStillExists = (photos: readonly Photo[], tag: string): boolean => {
  const name = normalizeTag(tag);
  return photos.some((photo) => photo.tags?.includes(name));
};
