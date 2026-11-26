/**
 * 分组标题（纯函数，便于测试）。
 *
 * 组头原先只写「相似组 3」——这是**位置**，不是身份。
 * 删掉一组之后后面的组全部前移，用户上一眼记住的「第 3 组」已经变成另一组照片；
 * 再加上阈值重分组会改变组序，这个编号几乎不可用于跨时间的指代。
 *
 * 换成以「建议保留项」的文件名作标题：它由内容决定，删除相邻组、调整阈值都不会变。
 * 计数与相似度仍由旁边的胶囊负责，标题不重复这些信息。
 */

import type { Photo } from '@/types';

/** 组标题：优先建议保留项，其次组内第一张（组内已按时间升序，第一张即最早） */
export const groupDisplayNameOf = (group: Photo[]): string => {
  const original = group.find((photo) => photo.isRecommended) ?? group[0];
  const name = original?.name?.trim();
  return name && name.length > 0 ? name : '未命名照片';
};
