/**
 * 检测结果的快照与还原（F27）。
 *
 * ## 为什么只存内容指纹
 *
 * 快照要跨重启活下来，但照片本身不能塞进 `config.json`。唯一能跨会话、跨改名、
 * 跨移动对上号的标识是 `fileId`（内容指纹）。若改用路径，用户整理完目录再打开，
 * 快照会指向一堆不存在的位置；若改用会话内 `id`，重启后必然全部失配。
 *
 * ## 为什么要有上限
 *
 * 一份坏配置不该让应用启动变慢或写盘失败。组数与成员引用总数都设上限，
 * 超出时**显式**标记 `truncated`，界面必须说「只保存了前若干组」而不是假装完整。
 */

import type { DuplicateGroup, DuplicateScanSnapshot, Photo } from '@/types';
import { refineGroup } from './duplicateDetection';

/** 快照最多保留多少组：够覆盖常见库的清理规模，又不至于把配置撑大 */
export const MAX_SNAPSHOT_GROUPS = 400;
/** 快照里成员引用的总预算（每组 2～N 个 fileId） */
export const MAX_SNAPSHOT_MEMBERS = 6000;

export interface SnapshotInput {
  groups: DuplicateGroup[];
  similarity: number;
  scope: DuplicateScanSnapshot['scope'];
  exactOnly: boolean;
  scanned: number;
  finishedAt?: number;
}

/**
 * 生成快照。成员缺 `fileId` 的组会被丢弃 —— 还原不了的结果存下来只会制造假摘要。
 * 一个组都存不下时仍返回快照（`groups: []`），让界面能如实说「上次 0 组」。
 */
export const buildScanSnapshot = (input: SnapshotInput): DuplicateScanSnapshot => {
  const groups: DuplicateScanSnapshot['groups'] = [];
  let budget = MAX_SNAPSHOT_MEMBERS;
  let truncated = false;

  for (const group of input.groups) {
    if (groups.length >= MAX_SNAPSHOT_GROUPS) {
      truncated = true;
      break;
    }
    const fileIds = group.photos
      .map((photo) => photo.fileId)
      .filter((fileId): fileId is string => typeof fileId === 'string' && fileId.length > 0);
    // 成员不全（含拖放降级照片）时无法如实还原整组，宁可整组不存
    if (fileIds.length !== group.photos.length || fileIds.length < 2) {
      truncated = true;
      continue;
    }
    if (fileIds.length > budget) {
      truncated = true;
      break;
    }
    budget -= fileIds.length;
    groups.push({ kind: group.kind, minSimilarity: group.minSimilarity, fileIds });
  }

  return {
    finishedAt: input.finishedAt ?? Date.now(),
    similarity: input.similarity,
    scope: input.scope,
    exactOnly: input.exactOnly,
    scanned: Math.max(0, input.scanned),
    groups,
    ...(truncated ? { truncated: true } : {}),
  };
};

/** 从配置里安全读出快照：字段坏一条就整份作废，不做「猜一半」 */
export const normalizeScanSnapshot = (raw: unknown): DuplicateScanSnapshot | null => {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<DuplicateScanSnapshot>;
  if (!Array.isArray(candidate.groups)) return null;
  if (typeof candidate.finishedAt !== 'number' || !Number.isFinite(candidate.finishedAt)) {
    return null;
  }

  const groups: DuplicateScanSnapshot['groups'] = [];
  for (const entry of candidate.groups) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as { kind?: unknown; minSimilarity?: unknown; fileIds?: unknown };
    if (item.kind !== 'identical' && item.kind !== 'exact' && item.kind !== 'similar') continue;
    if (!Array.isArray(item.fileIds)) continue;
    const fileIds = item.fileIds.filter(
      (fileId): fileId is string => typeof fileId === 'string' && fileId.length > 0
    );
    if (fileIds.length < 2) continue;
    const minSimilarity =
      typeof item.minSimilarity === 'number' && Number.isFinite(item.minSimilarity)
        ? Math.max(0, Math.min(100, item.minSimilarity))
        : item.kind === 'similar'
          ? 0
          : 100;
    groups.push({ kind: item.kind, minSimilarity, fileIds });
    if (groups.length >= MAX_SNAPSHOT_GROUPS) break;
  }

  return {
    finishedAt: candidate.finishedAt,
    similarity:
      typeof candidate.similarity === 'number' && Number.isFinite(candidate.similarity)
        ? candidate.similarity
        : 90,
    scope:
      candidate.scope === 'sameFolder' || candidate.scope === 'selected'
        ? candidate.scope
        : candidate.scope === 'all'
          ? 'all'
          : 'all',
    exactOnly: candidate.exactOnly === true,
    scanned:
      typeof candidate.scanned === 'number' && Number.isFinite(candidate.scanned)
        ? Math.max(0, candidate.scanned)
        : 0,
    groups,
    ...(candidate.truncated === true ? { truncated: true } : {}),
  };
};

export interface RehydratedScan {
  groups: DuplicateGroup[];
  /** 完整还原的组数 */
  recovered: number;
  /** 成员已不在当前图库（删除 / 移出）而无法还原的组数 */
  missing: number;
}

/**
 * 按内容指纹把快照接回当前图库。
 * 成员不足 2 张的组记为 missing —— 只剩一张的组没有「重复」可言。
 */
export const rehydrateScanSnapshot = (
  snapshot: DuplicateScanSnapshot,
  photos: readonly Photo[]
): RehydratedScan => {
  const byFileId = new Map<string, Photo>();
  for (const photo of photos) {
    if (!photo.fileId) continue;
    if (!byFileId.has(photo.fileId)) byFileId.set(photo.fileId, photo);
  }

  const groups: DuplicateGroup[] = [];
  let missing = 0;
  for (const entry of snapshot.groups) {
    const members = entry.fileIds
      .map((fileId) => byFileId.get(fileId))
      .filter((photo): photo is Photo => Boolean(photo));
    if (members.length < 2) {
      missing += 1;
      continue;
    }
    groups.push(refineGroup(members, entry.kind, entry.minSimilarity));
  }

  return { groups, recovered: groups.length, missing };
};

/** 快照里的人话摘要：首屏「上次扫到哪」用它，数字与组数同源 */
export const describeScanSnapshot = (snapshot: DuplicateScanSnapshot): string => {
  const groupCount = snapshot.groups.length;
  if (groupCount === 0) return `上次共检查 ${snapshot.scanned} 张，没有找到重复`;
  const fileCount = snapshot.groups.reduce((sum, group) => sum + group.fileIds.length - 1, 0);
  const when = new Date(snapshot.finishedAt);
  const day = Number.isNaN(when.getTime())
    ? '上次'
    : `${when.getFullYear()}-${String(when.getMonth() + 1).padStart(2, '0')}-${String(when.getDate()).padStart(2, '0')}`;
  const basis = snapshot.exactOnly ? '只找完全重复' : `相似度 ≥ ${snapshot.similarity}%`;
  return `${day}检查 ${snapshot.scanned} 张（${basis}）：${groupCount} 组、可清理 ${fileCount} 张`;
};
