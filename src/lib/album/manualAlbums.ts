/**
 * 手动相簿的纯逻辑（F1）。
 *
 * 这里只做「数组进、数组出」的变换，不碰 React、不写盘、不弹 Toast：
 * 撤销、查重、排序的规则都在这一层，hook 与弹窗共用同一份判断，
 * 不会出现「弹窗说重名、hook 却存进去了」这类两套规则的问题。
 *
 * 与智能相簿的关键差异：成员是**内容指纹**列表，不是筛选条件。
 * 图库新增照片不会自动进来，文件重命名 / 移动也不会掉出去。
 */

import type { ManualAlbum, Photo, SmartAlbum } from '@/types';
import { isNameTaken } from './albumNames';

/** 相簿成员的内容指纹集合；判断「在不在这本相簿里」统一走它 */
export const albumKeySet = (album: ManualAlbum): Set<string> => new Set(album.itemKeys);

/**
 * 手动 + 智能相簿共用一个名字空间。
 *
 * 侧栏把它们排在同一段「相簿」里，重名会让用户分不清点的是哪一本；
 * 因此保存 / 重命名时两边一起查重。
 */
export const allAlbumNames = (
  manualAlbums: readonly ManualAlbum[],
  smartAlbums: readonly SmartAlbum[]
): string[] => [
  ...manualAlbums.map((album) => album.name),
  ...smartAlbums.map((album) => album.name),
];

/** 名字是否已被任一相簿占用；excludeId 供重命名时排除自己 */
export const isAlbumNameConflict = (
  manualAlbums: readonly ManualAlbum[],
  smartAlbums: readonly SmartAlbum[],
  name: string,
  excludeId?: string
): boolean => {
  const names = [
    ...manualAlbums.filter((album) => album.id !== excludeId).map((album) => album.name),
    ...smartAlbums.filter((album) => album.id !== excludeId).map((album) => album.name),
  ];
  return isNameTaken(names, name);
};

/**
 * 成员键的规范化：调用方从照片上取内容指纹，取不到时用会话 id 兜底
 * （拖放降级路径没有 fileId，仍要能在本次会话里加入相簿）。
 */
export const memberKeyOf = (photo: Photo): string => photo.fileId || photo.id;

/** 追加成员：已存在的跳过，保持加入顺序，返回新数组 */
export const addKeysToAlbum = (album: ManualAlbum, keys: readonly string[]): ManualAlbum => {
  if (keys.length === 0) return album;
  const existing = new Set(album.itemKeys);
  const added = keys.filter((key) => key && !existing.has(key));
  if (added.length === 0) return album;
  return { ...album, itemKeys: [...album.itemKeys, ...added] };
};

/** 移除成员；不存在的忽略 */
export const removeKeysFromAlbum = (album: ManualAlbum, keys: readonly string[]): ManualAlbum => {
  if (keys.length === 0) return album;
  const drop = new Set(keys);
  const next = album.itemKeys.filter((key) => !drop.has(key));
  return next.length === album.itemKeys.length ? album : { ...album, itemKeys: next };
};

/** 重命名：调用方已做查重与空值校验，这里只改名 */
export const renameManualAlbum = (album: ManualAlbum, name: string): ManualAlbum => {
  const trimmed = name.trim();
  return trimmed && trimmed !== album.name ? { ...album, name: trimmed } : album;
};

/**
 * 调整相簿在侧栏里的顺序。
 *
 * 只支持相邻移动（上移 / 下移），不支持任意拖拽排序：侧栏是窄列表，
 * 上下移两下就能到想去的位置，而任意拖拽要处理插入位、占位、边缘滚动，
 * 换来的收益不成比例（ROADMAP 原则：不做没必要的复杂度）。
 */
export const moveManualAlbum = (
  albums: readonly ManualAlbum[],
  id: string,
  offset: -1 | 1
): ManualAlbum[] => {
  const index = albums.findIndex((album) => album.id === id);
  if (index < 0) return [...albums];
  const target = index + offset;
  if (target < 0 || target >= albums.length) return [...albums];
  const next = [...albums];
  const [moved] = next.splice(index, 1);
  next.splice(target, 0, moved);
  return next;
};

/**
 * 相簿成员的当前命中照片。
 *
 * 按内容指纹匹配而不是会话 id：重启后 id 全变，只有 fileId 稳定。
 * 同一文件重复导入会命中多份 —— 这是真实存在的两份条目，不做静默去重，
 * 否则用户会看到「相簿里 5 张，网格里 6 张」却不知道为什么。
 */
export const photosInAlbum = (
  photos: readonly Photo[],
  album: ManualAlbum,
  keyOf: (photo: Photo) => string = memberKeyOf
): Photo[] => {
  const keys = albumKeySet(album);
  return photos.filter((photo) => keys.has(keyOf(photo)));
};

/** 相簿里有多少成员当前不在图库中（换库 / 未导入 / 文件已删） */
export const missingMemberCount = (photos: readonly Photo[], album: ManualAlbum): number => {
  const present = new Set(photos.map(memberKeyOf));
  return album.itemKeys.reduce((count, key) => (present.has(key) ? count : count + 1), 0);
};

/**
 * 加入 / 移出的一组变更，供 Toast 的「撤销」按原样回滚。
 *
 * 存的是**变更前后的完整成员表**，而不是「加了哪些 / 删了哪些」：
 * 后者回滚时把删掉的成员追加到末尾，相簿内顺序就变了 —— 撤销应该回到原样，
 * 不是「回到差不多」。一本相簿的成员是字符串数组，快照成本可忽略。
 */
export interface AlbumMembershipChange {
  albumId: string;
  albumName: string;
  /** 变更前 / 后的成员表，撤销时用 before 覆盖 */
  before: string[];
  after: string[];
  /** 实际发生变化的张数（-1 表示移出，供文案用） */
  changedCount: number;
}

const changeOf = (
  album: ManualAlbum,
  next: ManualAlbum,
  changedCount: number
): AlbumMembershipChange | null =>
  changedCount === 0
    ? null
    : {
        albumId: album.id,
        albumName: album.name,
        before: [...album.itemKeys],
        after: [...next.itemKeys],
        changedCount,
      };

/** 把若干张照片加入一本相簿；全是已存在成员时返回 null（调用方据此提示「都已在相簿中」） */
export const planAddToAlbum = (
  album: ManualAlbum,
  photos: readonly Photo[]
): AlbumMembershipChange | null => {
  const next = addKeysToAlbum(album, photos.map(memberKeyOf));
  return changeOf(album, next, next.itemKeys.length - album.itemKeys.length);
};

/** 把若干张照片从一本相簿移除；一张都不在相簿里时返回 null */
export const planRemoveFromAlbum = (
  album: ManualAlbum,
  photos: readonly Photo[]
): AlbumMembershipChange | null => {
  const next = removeKeysFromAlbum(album, photos.map(memberKeyOf));
  return changeOf(album, next, album.itemKeys.length - next.itemKeys.length);
};

/** 按变更把成员表还原到 before（撤销用） */
export const revertMembership = (
  albums: readonly ManualAlbum[],
  change: AlbumMembershipChange
): ManualAlbum[] =>
  albums.map((album) =>
    album.id === change.albumId ? { ...album, itemKeys: [...change.before] } : album
  );
