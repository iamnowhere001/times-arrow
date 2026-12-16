import { describe, expect, it } from 'vitest';
import type { FacePerson } from '@/types';
import {
  displayPersonName,
  filterPeople,
  isNamedPerson,
  pickMergeTarget,
  UNNAMED_PERSON,
  sortPeopleForDisplay,
} from '@/lib/people/peopleList';

const person = (patch: Partial<FacePerson> & Pick<FacePerson, 'id'>): FacePerson => ({
  name: '',
  createdAt: 0,
  faceCount: 1,
  photoCount: 1,
  coverUrl: null,
  mergedCount: 0,
  ...patch,
});

describe('人物列表纯逻辑', () => {
  it('未命名统一展示为「未命名」，空白姓名不算已命名', () => {
    expect(displayPersonName(person({ id: 'a' }))).toBe(UNNAMED_PERSON);
    expect(displayPersonName(person({ id: 'b', name: '   ' }))).toBe(UNNAMED_PERSON);
    expect(displayPersonName(person({ id: 'c', name: '徐勇' }))).toBe('徐勇');
    expect(isNamedPerson(person({ id: 'd', name: '  ' }))).toBe(false);
    expect(isNamedPerson(person({ id: 'e', name: '徐勇' }))).toBe(true);
  });

  it('已命名人物排在未命名之前，同组内按照片数从多到少', () => {
    const people = [
      person({ id: 'u1', photoCount: 300 }),
      person({ id: 'n1', name: '甲', photoCount: 3 }),
      person({ id: 'u2', photoCount: 50 }),
      person({ id: 'n2', name: '乙', photoCount: 20 }),
    ];
    expect(sortPeopleForDisplay(people).map((item) => item.id)).toEqual(['n2', 'n1', 'u1', 'u2']);
  });

  it('同分时按创建时间与 id 保持稳定顺序，且不修改原数组', () => {
    const people = [
      person({ id: 'b', photoCount: 10, createdAt: 2 }),
      person({ id: 'a', photoCount: 10, createdAt: 2 }),
      person({ id: 'c', photoCount: 10, createdAt: 1 }),
    ];
    const snapshot = people.map((item) => item.id);
    expect(sortPeopleForDisplay(people).map((item) => item.id)).toEqual(['c', 'a', 'b']);
    expect(people.map((item) => item.id)).toEqual(snapshot);
  });

  it('按姓名过滤，空查询原样返回，输入「未命名」能找到未命名分组', () => {
    const people = [
      person({ id: 'n1', name: '徐勇' }),
      person({ id: 'n2', name: '徐小明' }),
      person({ id: 'u1' }),
    ];
    expect(filterPeople(people, '')).toBe(people);
    expect(filterPeople(people, '   ')).toBe(people);
    expect(filterPeople(people, ' 徐 ').map((item) => item.id)).toEqual(['n1', 'n2']);
    expect(filterPeople(people, '未命名').map((item) => item.id)).toEqual(['u1']);
    expect(filterPeople(people, '不存在')).toEqual([]);
  });

  it('合并目标优先保留已命名的人物，避免合并冲掉名字', () => {
    const people = [
      person({ id: 'u1', photoCount: 100 }),
      person({ id: 'n1', name: '徐勇', photoCount: 2 }),
    ];
    expect(pickMergeTarget(people, ['u1', 'n1'])?.id).toBe('n1');
  });

  it('都没有命名时保留第一个点选的人物', () => {
    const people = [person({ id: 'u1', photoCount: 100 }), person({ id: 'u2', photoCount: 2 })];
    expect(pickMergeTarget(people, ['u2', 'u1'])?.id).toBe('u2');
  });

  it('未选中或选中的 id 已不存在时返回 null', () => {
    const people = [person({ id: 'u1' })];
    expect(pickMergeTarget(people, [])).toBeNull();
    expect(pickMergeTarget(people, ['ghost'])).toBeNull();
  });
});
