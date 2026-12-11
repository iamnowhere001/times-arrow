import { describe, expect, it } from 'vitest';
import type { DuplicateGroup, Photo } from '@/types';
import {
  pathsToVerify,
  planIdenticalDeletions,
  verifyIdenticalDeletions,
  type IdenticalDeletionGroup,
} from '@/lib/duplicate/contentVerify';

/**
 * 「完全重复」删除前的全文校验。
 *
 * 这里的核心不变式只有一条：**拿不出逐字节相同的证据，就不允许删**。
 * 内容指纹（size + 头尾各 64KB）证明不了这件事，所以删前必须再问一次全文哈希。
 */

const photo = (id: string, overrides: Partial<Photo> = {}): Photo =>
  ({
    id,
    fileId: `fp-${id}`,
    name: `${id}.jpg`,
    url: `pm://file/${id}.jpg`,
    path: `/lib/${id}.jpg`,
    size: 1024,
    type: 'image/jpeg',
    kind: 'image',
    isFavorite: false,
    ...overrides,
  }) as Photo;

const group = (kind: DuplicateGroup['kind'], photos: Photo[]): DuplicateGroup => ({
  kind,
  photos,
  minSimilarity: 100,
});

describe('planIdenticalDeletions', () => {
  const a = photo('a');
  const b = photo('b');
  const c = photo('c');
  const groups = [group('identical', [a, b, c]), group('similar', [photo('d'), photo('e')])];

  it('只为指纹一致的组收集保留项与待删成员', () => {
    const plan = planIdenticalDeletions(groups, new Set(['b', 'c']), () => 'a');
    expect(plan.groups).toHaveLength(1);
    expect(plan.groups[0].keep?.id).toBe('a');
    expect(plan.groups[0].members.map((p) => p.id)).toEqual(['b', 'c']);
    expect(plan.others).toEqual([]);
  });

  it('相似组不进入校验清单（界面从未声称它们逐字节相同）', () => {
    const plan = planIdenticalDeletions(groups, new Set(['e']), () => 'd');
    expect(plan.groups).toEqual([]);
    expect(plan.others.map((p) => p.id)).toEqual(['e']);
  });

  it('没有标记时是空计划', () => {
    expect(planIdenticalDeletions(groups, new Set(), () => 'a')).toEqual({
      groups: [],
      others: [],
    });
  });

  it('整组待删时没有保留项', () => {
    const plan = planIdenticalDeletions(groups, new Set(['a', 'b', 'c']), () => '');
    expect(plan.groups[0].keep).toBeNull();
    expect(plan.groups[0].members).toHaveLength(3);
  });
});

describe('verifyIdenticalDeletions', () => {
  const keep = photo('keep');
  const twin = photo('twin');
  const different = photo('different');
  const unreadable = photo('unreadable');
  const plan: IdenticalDeletionGroup[] = [
    {
      group: group('identical', [keep, twin, different, unreadable]),
      keep,
      members: [twin, different, unreadable],
    },
  ];

  it('只有全文哈希与保留项相同的才放行', async () => {
    const result = await verifyIdenticalDeletions(plan, async () => ({
      [keep.path as string]: 'H1',
      [twin.path as string]: 'H1',
      // 指纹一致、中间像素不同：这正是内容指纹证明不了的那类
      [different.path as string]: 'H2',
      // unreadable 故意缺失：读不到就是没证据
    }));

    expect(result.verified.map((p) => p.id)).toEqual(['twin']);
    expect(result.mismatched.map((p) => p.id)).toEqual(['different']);
    expect(result.unverified.map((p) => p.id)).toEqual(['unreadable']);
  });

  it('整组待删时要求全组哈希一致', async () => {
    const all = [photo('x'), photo('y')];
    const same = await verifyIdenticalDeletions(
      [{ group: group('identical', all), keep: null, members: all }],
      async () => ({ '/lib/x.jpg': 'H', '/lib/y.jpg': 'H' })
    );
    expect(same.verified).toHaveLength(2);
    expect(same.mismatched).toHaveLength(0);

    const differ = await verifyIdenticalDeletions(
      [{ group: group('identical', all), keep: null, members: all }],
      async () => ({ '/lib/x.jpg': 'H', '/lib/y.jpg': 'OTHER' })
    );
    // 分不清哪张才是原件：整组退回，一张都不删
    expect(differ.verified).toHaveLength(0);
    expect(differ.mismatched).toHaveLength(2);
  });

  it('主进程不可用时一张都不放行', async () => {
    const result = await verifyIdenticalDeletions(plan, async () => {
      throw new Error('ipc down');
    });
    expect(result.verified).toEqual([]);
    expect(result.unverified).toHaveLength(3);
  });

  it('没有磁盘路径的条目按未通过处理', async () => {
    const noPath = photo('nopath', { path: undefined });
    const result = await verifyIdenticalDeletions(
      [{ group: group('identical', [keep, noPath]), keep, members: [noPath] }],
      async () => ({ '/lib/keep.jpg': 'H' })
    );
    expect(result.unverified.map((p) => p.id)).toEqual(['nopath']);
  });

  it('路径去重后一次批量请求', () => {
    expect(pathsToVerify(plan).sort()).toEqual(
      ['/lib/different.jpg', '/lib/keep.jpg', '/lib/twin.jpg', '/lib/unreadable.jpg'].sort()
    );
  });
});
