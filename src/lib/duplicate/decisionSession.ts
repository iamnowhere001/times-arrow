/**
 * 重复检测页的会话内决策状态。
 *
 * 整页视图在切回图库 / 去挑片时会卸载，此前标记待删、手动保留、展开与筛选
 * 都只活在组件本地 state 里 —— 离开再回来全部清空，而扫描本身却在后台继续，
 * 用户做完一半的工作会无声消失。这里把这几项放进一个会话级小仓库：
 *   - **只在内存里**：不写盘、不进快照；重启后本来就要重新确认，旧的待删标记
 *     不该跨天保留（安全优先）；
 *   - **按当前分组收敛**：回来时照片可能已在图库被删，`sanitize` 会丢掉幽灵项；
 *   - **新的一轮全量检测会清空**：由 `useDuplicateDetection` 在开扫时调用 `clear`。
 */

import type { DuplicateGroup, DuplicateSortMode } from '@/types';
import { groupKeyOf } from './groupKey';

/**
 * 结果列表的筛选维度。
 *
 * - `pending` 保持原有队列语义：已处理的组收起，但正在展开的组留在列表里，
 *   否则点第一张卡片时整组会瞬间消失；
 * - `identical` / `similar` 按可信度拆分结果，方便只清理风险最低的指纹一致组；
 * - `risky` 只看存在更大副本、一键清理会主动跳过的组。
 */
export type DuplicateListFilter = 'all' | 'pending' | 'identical' | 'similar' | 'risky';

const LIST_FILTERS: readonly DuplicateListFilter[] = [
  'all',
  'pending',
  'identical',
  'similar',
  'risky',
];

export const normalizeDuplicateListFilter = (raw: unknown): DuplicateListFilter =>
  LIST_FILTERS.includes(raw as DuplicateListFilter) ? (raw as DuplicateListFilter) : 'all';

export interface DuplicateDecisionSession {
  /** 待删除的照片 id（会话内 Photo.id） */
  markedIds: Set<string>;
  /** 每组显式选定的保留项：组 key（组内第一张的 id）→ 照片 id */
  keepIds: Map<string, string>;
  /** 已展开的组 key */
  expandedGroups: Set<string>;
  listFilter: DuplicateListFilter;
  /** 文件名 / 文件夹搜索词；离开再回来仍然保留 */
  searchQuery: string;
  sortMode: DuplicateSortMode;
}

export const createEmptyDecisionSession = (): DuplicateDecisionSession => ({
  markedIds: new Set(),
  keepIds: new Map(),
  expandedGroups: new Set(),
  listFilter: 'all',
  searchQuery: '',
  sortMode: 'default',
});

let current: DuplicateDecisionSession | null = null;

const cloneSession = (session: DuplicateDecisionSession): DuplicateDecisionSession => ({
  markedIds: new Set(session.markedIds),
  keepIds: new Map(session.keepIds),
  expandedGroups: new Set(session.expandedGroups),
  listFilter: session.listFilter,
  searchQuery: session.searchQuery,
  sortMode: session.sortMode,
});

/** 读出会话副本；没有保存过时返回 null（用来区分「用户收起全部」与「从未展开」） */
export const loadDecisionSession = (): DuplicateDecisionSession | null =>
  current ? cloneSession(current) : null;

/** 保存会话副本：调用方之后继续改自己的 Set / Map 不会污染仓库 */
export const saveDecisionSession = (session: DuplicateDecisionSession): void => {
  current = cloneSession(session);
};

export const clearDecisionSession = (): void => {
  current = null;
};

/**
 * 把会话收敛到当前分组：丢掉已不存在的照片、不再成立的组 key 与保留项。
 * 保留项必须仍属于它记录的那一组 —— 阈值变化后组可能被拆散重排，
 * 旧 key 碰巧命中另一组时不能把选择套到不相干的照片上。
 */
export const sanitizeDecisionSession = (
  session: DuplicateDecisionSession,
  groups: readonly DuplicateGroup[]
): DuplicateDecisionSession => {
  const validPhotoIds = new Set<string>();
  const photosByGroupKey = new Map<string, Set<string>>();

  for (const group of groups) {
    const ids = new Set<string>();
    for (const photo of group.photos) {
      ids.add(photo.id);
      validPhotoIds.add(photo.id);
    }
    const key = groupKeyOf(group);
    if (key) photosByGroupKey.set(key, ids);
  }

  const markedIds = new Set<string>();
  session.markedIds.forEach((id) => {
    if (validPhotoIds.has(id)) markedIds.add(id);
  });

  const keepIds = new Map<string, string>();
  session.keepIds.forEach((photoId, key) => {
    if (photosByGroupKey.get(key)?.has(photoId)) keepIds.set(key, photoId);
  });

  const expandedGroups = new Set<string>();
  session.expandedGroups.forEach((key) => {
    if (photosByGroupKey.has(key)) expandedGroups.add(key);
  });

  return {
    markedIds,
    keepIds,
    expandedGroups,
    listFilter: normalizeDuplicateListFilter(session.listFilter),
    searchQuery: typeof session.searchQuery === 'string' ? session.searchQuery.slice(0, 200) : '',
    sortMode: session.sortMode,
  };
};
