/**
 * 挑片模式的纯逻辑。
 *
 * 刻意不碰 React、磁盘与持久化：标记只是会话内的一次判断，
 * 真正落盘仍走 useFileOperations 的回收站链路。
 */

/** 标记一张照片待删（返回新 Set，避免就地修改引发 React 漏渲染） */
export function markForDelete(marked: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(marked);
  next.add(id);
  return next;
}

/** 撤销一张照片的待删标记 */
export function unmarkForDelete(marked: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(marked);
  next.delete(id);
  return next;
}

export interface CullingProgress {
  /** 已看到第几张（1-based；不在范围内时为 0） */
  seen: number;
  total: number;
  markedCount: number;
}

/** 底部进度带的数据；越界输入一律夹到合法范围 */
export function cullingProgress(
  total: number,
  currentIndex: number,
  markedCount: number
): CullingProgress {
  const safeTotal = Math.max(0, total);
  const seen = safeTotal === 0 || currentIndex < 0 ? 0 : Math.min(currentIndex + 1, safeTotal);
  return { seen, total: safeTotal, markedCount: Math.max(0, markedCount) };
}

export interface CullingSummaryInput {
  /** 本轮实际看过的照片 id */
  seenIds: ReadonlySet<string>;
  /** 当前列表里的照片：只用来统计「看过的里面现在有多少是收藏」 */
  photos: readonly { id: string; isFavorite: boolean }[];
  /** 本次提交刚删除的 id：这些照片可能还没从 photos 里移除 */
  deletedIds?: ReadonlySet<string>;
  /** 本次提交之前已经删除的数量 */
  deletedBefore?: number;
  /** 退出时仍标记待删的数量 */
  pendingMarks: number;
  /** 进入挑片时的总数 */
  total: number;
}

export interface CullingSummary {
  seen: number;
  total: number;
  favorites: number;
  deleted: number;
  pendingMarks: number;
}

/**
 * 一轮挑片的结束总结。
 *
 * 只回答四个数字：看过多少、其中收藏多少、这次删了多少、还剩多少标记未删。
 * 收藏按「看过的照片当前是否收藏」算，而不是统计本轮点了多少次 F——
 * 用户更关心结果，且反复收藏 / 取消不会把数字刷大。
 */
export function buildCullingSummary(input: CullingSummaryInput): CullingSummary {
  const seen = input.seenIds.size;
  const deletedNow = input.deletedIds?.size ?? 0;
  const favorites = input.photos.filter(
    (photo) =>
      input.seenIds.has(photo.id) && photo.isFavorite && !(input.deletedIds?.has(photo.id) ?? false)
  ).length;
  return {
    seen,
    total: Math.max(input.total, seen),
    favorites,
    deleted: Math.max(0, (input.deletedBefore ?? 0) + deletedNow),
    pendingMarks: Math.max(0, input.pendingMarks),
  };
}

/**
 * 删除后停在下一张：从当前项向下找第一张没被删掉的照片，找不到就绕回开头。
 * 全被删光时返回 null，由调用方退出挑片。
 */
export function pickNextAfterRemoval(
  ids: readonly string[],
  currentId: string | null,
  removed: ReadonlySet<string>
): string | null {
  if (ids.length === 0) return null;
  const start = currentId ? ids.indexOf(currentId) : -1;
  for (let offset = 1; offset <= ids.length; offset += 1) {
    const id = ids[(start + offset + ids.length) % ids.length];
    if (id && !removed.has(id)) return id;
  }
  return null;
}
