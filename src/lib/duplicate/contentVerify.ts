/**
 * 「完全重复」删除前的全文校验。
 *
 * ## 为什么需要它
 *
 * `fileId` 的算法是 `sha256(size + 头 64KB + 尾 64KB)` 截 128 bit
 * （见 `electron/lib/fingerprint.cjs`）。照片几乎都大于 128 KB，
 * **中间的像素数据完全不参与哈希**。两张同相机、同参数、恰好体积相同、
 * 头尾（EXIF 头 + 内嵌缩略图）一致的连拍图，会落到同一个 fileId 上，
 * 而界面上写的是「内容指纹一致 · 同一份文件」。
 *
 * 在一个以「敢删」为核心卖点的功能里，这条证据链太弱：用户会因为这个判断
 * 放心点删除。因此删除动作前再问一次主进程要**全文 sha256**，
 * 只有逐字节相同的那几张才允许删。
 *
 * ## 分工
 *
 * - `fileId` = 身份：便宜，导入时对几万张都跑一遍；**不是**「内容相同」的证明。
 * - 全文哈希 = 证据：贵，只在真正要删东西之前跑一次。
 *
 * 拿不准就不删：读不到全文哈希（权限 / 文件已被移走 / 未授权）按「未通过校验」处理。
 */

import type { DuplicateGroup, Photo } from '@/types';

/** 一次删除请求里需要全文校验的组 */
export interface IdenticalDeletionGroup {
  group: DuplicateGroup;
  /**
   * 组内保留项。整组都被标记为待删时为空 —— 此时没有「原件」可比，
   * 只能要求组内所有成员彼此逐字节相同。
   */
  keep: Photo | null;
  /** 本次要删除的成员（不含保留项） */
  members: Photo[];
}

export interface IdenticalDeletionPlan {
  /** 需要全文校验的组 */
  groups: IdenticalDeletionGroup[];
  /** 不需要校验的待删照片：相似 / 几乎相同的组，以及不在任何组里的照片 */
  others: Photo[];
}

/**
 * 把一次删除拆成「需要证据的」与「不需要证据的」。
 *
 * 只有 `kind === 'identical'` 的组声称「同一份文件」，也只需要为它们付全文读盘的代价；
 * 「几乎相同」（dHash 一致）与「相似」本来就没有声称逐字节相同，界面文案也是这么写的。
 */
export const planIdenticalDeletions = (
  groups: readonly DuplicateGroup[],
  deleting: ReadonlySet<string>,
  keepIdOfGroup: (group: DuplicateGroup) => string
): IdenticalDeletionPlan => {
  const plan: IdenticalDeletionPlan = { groups: [], others: [] };
  if (deleting.size === 0) return plan;

  for (const group of groups) {
    const members = group.photos.filter((photo) => deleting.has(photo.id));
    if (members.length === 0) continue;
    if (group.kind !== 'identical') {
      plan.others.push(...members);
      continue;
    }
    const keepId = keepIdOfGroup(group);
    const keep = keepId ? (group.photos.find((photo) => photo.id === keepId) ?? null) : null;
    plan.groups.push({ group, keep, members });
  }
  return plan;
};

export interface ContentVerifyResult {
  /** 逐字节相同（或组内彼此相同），可以删 */
  verified: Photo[];
  /** 全文哈希不同：这不是同一份文件，绝不能删 */
  mismatched: Photo[];
  /** 拿不到全文哈希（读失败 / 未授权 / 没有磁盘路径）：按不通过处理 */
  unverified: Photo[];
}

/** 主进程全文校验的注入点：返回 path → sha256，查不到的路径不出现在结果里 */
export type ContentHasher = (paths: string[]) => Promise<Record<string, string>>;

/**
 * 走 IPC 的默认实现。
 *
 * 放在这里而不是组件里：`components/` 不直连 `window.electronAPI`（分层守卫会拦）。
 * 拿不到主进程答复时返回空表 —— 调用方会把它们全部按「未通过校验」处理，
 * 也就是「不删」。这是唯一安全的默认值。
 */
export const hashFileContentsViaIpc: ContentHasher = async (paths) => {
  const response = await window.electronAPI?.verifyFileContent?.(paths);
  return response?.ok ? response.data : {};
};

/** 这些组需要读全文的路径集合（保留项 + 待删成员），去重后一次性批量请求 */
export const pathsToVerify = (groups: readonly IdenticalDeletionGroup[]): string[] => {
  const paths = new Set<string>();
  for (const { keep, members } of groups) {
    if (keep?.path) paths.add(keep.path);
    for (const member of members) {
      if (member.path) paths.add(member.path);
    }
  }
  return [...paths];
};

/**
 * 逐组比对全文哈希。
 *
 * 两条规则，都偏向「少删」：
 * 1. 有保留项时，成员必须与保留项哈希相同；
 * 2. 整组都要删（没有保留项）时，只有**全组哈希一致**才放行 —— 否则无法判断
 *    哪几张是同一份文件，宁可整组退回让用户自己看。
 */
export const verifyIdenticalDeletions = async (
  groups: readonly IdenticalDeletionGroup[],
  hashPaths: ContentHasher
): Promise<ContentVerifyResult> => {
  const result: ContentVerifyResult = { verified: [], mismatched: [], unverified: [] };
  const paths = pathsToVerify(groups);
  if (paths.length === 0) {
    // 连路径都没有（拖放降级条目）：全部按未通过处理，不做任何猜测
    for (const { members } of groups) result.unverified.push(...members);
    return result;
  }

  let hashes: Record<string, string> = {};
  try {
    hashes = (await hashPaths(paths)) ?? {};
  } catch {
    hashes = {};
  }
  const hashOf = (photo: Photo): string | undefined =>
    photo.path ? hashes[photo.path] : undefined;

  for (const { keep, members } of groups) {
    const keepHash = keep ? hashOf(keep) : undefined;

    if (keep) {
      for (const member of members) {
        const hash = hashOf(member);
        if (!hash) result.unverified.push(member);
        else if (hash === keepHash) result.verified.push(member);
        else result.mismatched.push(member);
      }
      continue;
    }

    // 整组待删：要求全组哈希一致
    const hashesInGroup = members.map(hashOf);
    if (hashesInGroup.some((hash) => !hash)) {
      // 有一张读不出来就无法证明「整组同一份文件」，整组退回
      result.unverified.push(...members);
      continue;
    }
    const reference = hashesInGroup[0];
    const allSame = hashesInGroup.every((hash) => hash === reference);
    if (allSame) result.verified.push(...members);
    else result.mismatched.push(...members);
  }

  return result;
};
