import type { FacePerson } from '@/types';

/** 未命名人物的统一展示名；命名后原样显示 */
export const UNNAMED_PERSON = '未命名';

type PersonNameLike = Pick<FacePerson, 'name'>;

/** 是否已经命名（空白字符视同未命名） */
export function isNamedPerson(person: PersonNameLike): boolean {
  return person.name.trim().length > 0;
}

/** 人物卡片的展示名：未命名时给出可读占位 */
export function displayPersonName(person: PersonNameLike): string {
  const name = person.name.trim();
  return name || UNNAMED_PERSON;
}

/**
 * 人物列表的展示顺序。
 *
 * 有名字的人物排在前面 —— 用户命名就是在「认领」这个人，不该被后面
 * 上百个自动聚类出来的未命名分组埋没；同组内仍按照片数从多到少，
 * 让常出现的人先被看到，最后用创建时间与 id 保证稳定顺序。
 */
export function sortPeopleForDisplay(people: FacePerson[]): FacePerson[] {
  return [...people].sort((a, b) => {
    const namedOrder = Number(isNamedPerson(b)) - Number(isNamedPerson(a));
    if (namedOrder !== 0) return namedOrder;
    return b.photoCount - a.photoCount || a.createdAt - b.createdAt || a.id.localeCompare(b.id);
  });
}

/** 按姓名 / 「未命名」过滤人物；空查询原样返回 */
export function filterPeople(people: FacePerson[], query: string): FacePerson[] {
  const keyword = query.trim().toLowerCase();
  if (!keyword) return people;
  return people.filter((person) => displayPersonName(person).toLowerCase().includes(keyword));
}

/**
 * 多选合并时保留哪一位人物（沿用姓名与封面）。
 *
 * 规则与用户心智一致：优先保留已经命名的那位，避免合并把名字冲掉；
 * 都没有命名时保留最先点选的那位，界面会在卡片上标出目标。
 */
export function pickMergeTarget(people: FacePerson[], selectedIds: string[]): FacePerson | null {
  if (selectedIds.length === 0) return null;
  const selected = people.filter((person) => selectedIds.includes(person.id));
  if (selected.length === 0) return null;
  const named = selected.find(isNamedPerson);
  if (named) return named;
  return people.find((person) => person.id === selectedIds[0]) ?? selected[0];
}
