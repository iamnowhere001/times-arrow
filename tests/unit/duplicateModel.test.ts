import { describe, expect, it } from 'vitest';
import type { DuplicateGroup, Photo } from '@/types';
import {
  computeGroupMeta,
  filterDuplicateGroups,
  groupKeyOf,
  isGroupDecided,
  keepIdOf,
  matchesDuplicateSearch,
  planKeepAllOriginals,
  previewAspectOf,
  recommendationCaveatOf,
  recommendationReasonOf,
  sortDuplicateGroups,
  summarizeMarked,
} from '@/components/duplicate/duplicateModel';
import { localTime, makePhoto } from './fixtures';

/**
 * 推荐依据 / 风险提示 / 队列进度（v0.8.x 去重页 UX 批次）。
 *
 * 守三件会直接影响「敢不敢按删除」的事：
 *   1. 推荐理由必须与 `compareByOriginalTime` 的优先级一致，不能编一个看起来合理的理由；
 *   2. 「更早但更糊」必须被识别出来，批量动作才有依据跳过它；
 *   3. 待删汇总必须与确认框、情境条同源，且能回答「会不会把某组清空」。
 */

const groupOf = (photos: Photo[], kind: DuplicateGroup['kind'] = 'similar'): DuplicateGroup => ({
  photos,
  kind,
  minSimilarity: kind === 'similar' ? 90 : 100,
});

const photo = (overrides: Partial<Photo> & { id: string }): Photo => makePhoto(overrides);

describe('推荐依据', () => {
  it('拍摄时间最早：给出与其余照片的差距', () => {
    const group = groupOf([
      photo({
        id: 'a',
        name: 'a.jpg',
        dateTaken: localTime(2024, 5, 2, 14, 30),
        isRecommended: true,
      }),
      photo({ id: 'b', name: 'b.jpg', dateTaken: localTime(2024, 5, 2, 17, 0) }),
    ]);
    expect(recommendationReasonOf(group)).toEqual({
      basis: 'taken',
      label: '拍摄最早',
      detail: '比其余早 2 小时 30 分',
    });
  });

  it('拍摄时间并列时，创建时间才是决定项', () => {
    const taken = localTime(2024, 5, 2, 14, 30);
    const group = groupOf([
      photo({
        id: 'a',
        dateTaken: taken,
        dateCreated: localTime(2024, 5, 2, 15, 0),
        isRecommended: true,
      }),
      photo({
        id: 'b',
        dateTaken: taken,
        dateCreated: localTime(2024, 5, 2, 15, 5),
      }),
    ]);
    expect(recommendationReasonOf(group)).toMatchObject({ basis: 'created', label: '创建最早' });
  });

  it('时间全并列时退到分辨率，再退到体积', () => {
    const base = {
      dateTaken: localTime(2024, 1, 1),
      dateCreated: localTime(2024, 1, 1),
      lastModified: localTime(2024, 1, 1),
    };
    const byArea = groupOf([
      photo({
        ...base,
        id: 'a',
        dimensions: { width: 4000, height: 3000 },
        isRecommended: true,
      }),
      photo({ ...base, id: 'b', dimensions: { width: 2000, height: 1500 } }),
    ]);
    expect(recommendationReasonOf(byArea)).toMatchObject({
      basis: 'area',
      label: '分辨率最高',
      detail: '比其余最大的一张多 300% 像素',
    });

    const bySize = groupOf([
      photo({ ...base, id: 'a', size: 4 * 1024 * 1024, isRecommended: true }),
      photo({ ...base, id: 'b', size: 1024 * 1024 }),
    ]);
    expect(recommendationReasonOf(bySize)).toMatchObject({
      basis: 'size',
      label: '文件最大',
      detail: '比其余最大的一份多 300%',
    });
  });

  it('所有元数据都相同：如实说「按稳定顺序」，不编造理由', () => {
    const base = {
      dateTaken: localTime(2024, 1, 1),
      dateCreated: localTime(2024, 1, 1),
      lastModified: localTime(2024, 1, 1),
      name: 'same.jpg',
      size: 1024,
    };
    const group = groupOf([
      photo({ ...base, id: 'a', isRecommended: true }),
      photo({ ...base, id: 'b' }),
    ]);
    expect(recommendationReasonOf(group)).toMatchObject({ basis: 'stable', label: '元数据相同' });
  });

  it('单张组没有「为什么留这张」', () => {
    expect(recommendationReasonOf(groupOf([photo({ id: 'a' })]))).toBeNull();
  });
});

describe('推荐项的风险提示', () => {
  it('更早的那张分辨率明显更低：标记出来，并给出更高的那张', () => {
    const group = groupOf([
      photo({
        id: 'small',
        name: '压缩版.jpg',
        dimensions: { width: 2000, height: 1500 },
        isRecommended: true,
      }),
      photo({
        id: 'large',
        name: '原图.jpg',
        dimensions: { width: 4000, height: 3000 },
      }),
    ]);
    expect(recommendationCaveatOf(group)).toMatchObject({
      kind: 'lowerResolution',
      gapPercent: 300,
      label: '有更大副本',
    });
    expect(recommendationCaveatOf(group)?.detail).toContain('4000 × 3000');
    expect(recommendationCaveatOf(group)?.better.id).toBe('large');
  });

  it('1–2 px 的裁切差异不算风险', () => {
    const group = groupOf([
      photo({
        id: 'a',
        dimensions: { width: 2000, height: 1500 },
        size: 1024 * 1024,
        isRecommended: true,
      }),
      photo({
        id: 'b',
        dimensions: { width: 2040, height: 1500 },
        size: 1024 * 1024,
      }),
    ]);
    expect(recommendationCaveatOf(group)).toBeNull();
  });

  it('分辨率相同、体积明显更大：提示「有更大文件」', () => {
    const group = groupOf([
      photo({
        id: 'a',
        name: '小.jpg',
        dimensions: { width: 2000, height: 1500 },
        size: 1024 * 1024,
        isRecommended: true,
      }),
      photo({
        id: 'b',
        name: '大.jpg',
        dimensions: { width: 2000, height: 1500 },
        size: 4 * 1024 * 1024,
      }),
    ]);
    expect(recommendationCaveatOf(group)).toMatchObject({
      kind: 'smallerFile',
      gapPercent: 300,
      label: '有更大文件',
    });
  });

  it('体积差不足 50% / 512 KB 时不打扰用户', () => {
    const group = groupOf([
      photo({ id: 'a', size: 1024 * 1024, isRecommended: true }),
      photo({ id: 'b', size: 1.4 * 1024 * 1024 }),
    ]);
    expect(recommendationCaveatOf(group)).toBeNull();
  });

  it('推荐项本身就是最大的那张：没有风险', () => {
    const group = groupOf([
      photo({
        id: 'a',
        dimensions: { width: 4000, height: 3000 },
        size: 4 * 1024 * 1024,
        isRecommended: true,
      }),
      photo({
        id: 'b',
        dimensions: { width: 2000, height: 1500 },
        size: 1024 * 1024,
      }),
    ]);
    expect(recommendationCaveatOf(group)).toBeNull();
  });

  it('没有任何尺寸 / 体积信息时不瞎猜', () => {
    expect(
      recommendationCaveatOf(groupOf([photo({ id: 'a', isRecommended: true }), photo({ id: 'b' })]))
    ).toBeNull();
  });
});

describe('保留项的选取', () => {
  const group = groupOf([
    photo({ id: 'a', isRecommended: true }),
    photo({ id: 'b' }),
    photo({ id: 'c' }),
  ]);

  it('显式选择优先于推荐项', () => {
    expect(keepIdOf(group, new Set(), 'b')).toBe('b');
  });

  it('显式选择被标记为待删后失效，回到未标记的推荐项', () => {
    expect(keepIdOf(group, new Set(['b']), 'b')).toBe('a');
  });

  it('推荐项被标记后，落到第一张未标记的照片', () => {
    expect(keepIdOf(group, new Set(['a']))).toBe('b');
  });

  it('整组都被标记时没有保留项 —— 组头不能再写「1 保留」', () => {
    expect(keepIdOf(group, new Set(['a', 'b', 'c']))).toBe('');
  });
});

describe('待删汇总', () => {
  const groups: DuplicateGroup[] = [
    groupOf(
      [
        photo({ id: 'a1', size: 1000, isRecommended: true }),
        photo({ id: 'a2', size: 300 }),
        photo({ id: 'a3', size: 200 }),
      ],
      'identical'
    ),
    {
      photos: [
        photo({ id: 'b1', size: 5000, isRecommended: true }),
        photo({ id: 'b2', size: 4000 }),
      ],
      kind: 'similar',
      minSimilarity: 82,
    },
    {
      photos: [photo({ id: 'c1', size: 900, isRecommended: true }), photo({ id: 'c2', size: 800 })],
      kind: 'similar',
      minSimilarity: 91,
    },
  ];

  it('张数、体积、整组清空与相似组一次算清', () => {
    // 第一组整组标记（含推荐项）：删除后这组一张不剩
    const marked = new Set(['a1', 'a2', 'a3', 'b2']);
    expect(summarizeMarked(groups, marked)).toEqual({
      count: 4,
      bytes: 5500,
      groupCount: 2,
      fullyMarkedGroups: 1,
      similarGroups: 1,
      lowestSimilarity: 82,
    });
  });

  it('没有标记时全是零，不出现 NaN', () => {
    expect(summarizeMarked(groups, new Set())).toEqual({
      count: 0,
      bytes: 0,
      groupCount: 0,
      fullyMarkedGroups: 0,
      similarGroups: 0,
      lowestSimilarity: null,
    });
  });
});

describe('组的处理状态', () => {
  const group = groupOf([photo({ id: 'a', isRecommended: true }), photo({ id: 'b' })]);

  it('选过保留项或标记过待删都算已处理', () => {
    expect(isGroupDecided(group, new Set(), false)).toBe(false);
    expect(isGroupDecided(group, new Set(), true)).toBe(true);
    expect(isGroupDecided(group, new Set(['b']), false)).toBe(true);
  });
});

describe('分组元信息', () => {
  it('一次算出推荐项、相似度、推荐依据与风险提示', () => {
    const group = groupOf([
      photo({
        id: 'a',
        dateTaken: localTime(2024, 1, 1),
        dimensions: { width: 2000, height: 1500 },
        isRecommended: true,
      }),
      photo({
        id: 'b',
        dateTaken: localTime(2024, 1, 2),
        dimensions: { width: 4000, height: 3000 },
      }),
    ]);
    const [meta] = computeGroupMeta([group]);
    expect(meta.original.id).toBe('a');
    expect(meta.reason).toMatchObject({ basis: 'taken' });
    expect(meta.caveat).toMatchObject({ kind: 'lowerResolution' });
    expect(meta.sims.get('a')).toBe(100);
  });
});

describe('结果排序', () => {
  const heavy = groupOf(
    [
      photo({ id: 'h1', size: 1000, isRecommended: true }),
      photo({ id: 'h2', size: 5000 }),
      photo({ id: 'h3', size: 5000 }),
    ],
    'identical'
  );
  const light = groupOf([
    photo({ id: 'l1', size: 100, isRecommended: true }),
    photo({ id: 'l2', size: 1000 }),
  ]);
  const mid = groupOf([
    photo({ id: 'm1', size: 100, isRecommended: true }),
    photo({ id: 'm2', size: 2000 }),
  ]);

  it('默认排序保持检测管线的原顺序，且不改入参数组', () => {
    const input = [light, heavy, mid];
    expect(sortDuplicateGroups(input, 'default')).toEqual([light, heavy, mid]);
    expect(input).toEqual([light, heavy, mid]);
  });

  it('可释放最多：按除保留项外的体积降序，同值保持原顺序', () => {
    // mid 与 light 都是 2000 / 1000 字节，前者可释放 2000、后者 1000
    expect(sortDuplicateGroups([light, mid, heavy], 'space')).toEqual([heavy, mid, light]);
    const tieA = groupOf([
      photo({ id: 't1', size: 0, isRecommended: true }),
      photo({ id: 't2', size: 500 }),
    ]);
    const tieB = groupOf([
      photo({ id: 'u1', size: 0, isRecommended: true }),
      photo({ id: 'u2', size: 500 }),
    ]);
    expect(sortDuplicateGroups([tieA, tieB], 'space')).toEqual([tieA, tieB]);
  });

  it('相似度最低：最不确定的相似组排最前，指纹一致 / 几乎相同按原顺序在后', () => {
    const identical = groupOf(
      [photo({ id: 'i1', size: 100, isRecommended: true }), photo({ id: 'i2', size: 100 })],
      'identical'
    );
    const low = { ...groupOf([photo({ id: 'x1' }), photo({ id: 'x2' })]), minSimilarity: 82 };
    const high = { ...groupOf([photo({ id: 'y1' }), photo({ id: 'y2' })]), minSimilarity: 95 };
    expect(sortDuplicateGroups([identical, high, low], 'similarity')).toEqual([
      low,
      high,
      identical,
    ]);
  });

  it('时间最早：按原图时间升序，时间缺失的组排在最后', () => {
    const early = groupOf([
      photo({ id: 'e1', dateTaken: localTime(2020, 1, 1), isRecommended: true }),
      photo({ id: 'e2', dateTaken: localTime(2020, 1, 2) }),
    ]);
    const late = groupOf([
      photo({ id: 'n1', dateTaken: localTime(2024, 1, 1), isRecommended: true }),
      photo({ id: 'n2', dateTaken: localTime(2024, 1, 2) }),
    ]);
    const unknown = groupOf([photo({ id: 'w1', isRecommended: true }), photo({ id: 'w2' })]);
    expect(sortDuplicateGroups([late, unknown, early], 'oldest')).toEqual([early, late, unknown]);
  });
});

describe('搜索与筛选', () => {
  const identical = groupOf(
    [
      photo({
        id: 's1',
        name: 'IMG_001.jpg',
        path: '/Volumes/Photos/2024/旅行/IMG_001.jpg',
        dimensions: { width: 4000, height: 3000 },
        isRecommended: true,
      }),
      photo({
        id: 's2',
        name: 'IMG_001 copy.jpg',
        path: '/Volumes/Photos/2024/旅行/IMG_001 copy.jpg',
      }),
    ],
    'identical'
  );
  const bigger = groupOf(
    [
      photo({
        id: 'r1',
        name: 'cover.jpg',
        path: '/Volumes/Photos/2024/截图/cover.jpg',
        dimensions: { width: 2000, height: 1500 },
        isRecommended: true,
      }),
      photo({
        id: 'r2',
        name: 'cover-original.jpg',
        path: '/Volumes/Photos/2024/截图/cover-original.jpg',
        dimensions: { width: 4000, height: 3000 },
      }),
    ],
    'similar'
  );
  const plain = groupOf([
    photo({ id: 'p1', name: 'other.jpg', path: '/Volumes/Archive/other.jpg', isRecommended: true }),
    photo({ id: 'p2', name: 'other (1).jpg', path: '/Volumes/Archive/other (1).jpg' }),
  ]);

  it('搜索覆盖文件名、完整路径与短文件夹标签，多个词按 AND 组合', () => {
    expect(matchesDuplicateSearch(identical, 'img_001')).toBe(true);
    expect(matchesDuplicateSearch(identical, '2024 旅行')).toBe(true);
    expect(matchesDuplicateSearch(identical, '旅行 copy')).toBe(true);
    expect(matchesDuplicateSearch(identical, '2020')).toBe(false);
    expect(matchesDuplicateSearch(identical, '旅行 不存在')).toBe(false);
    expect(matchesDuplicateSearch(plain, '   ')).toBe(true);
  });

  it('按类型拆分：指纹一致 / 画面相似', () => {
    const groups = [identical, bigger, plain];
    const base = {
      decidedKeys: new Set<string>(),
      expandedKeys: new Set<string>(),
      caveatKeys: new Set<string>(),
    };
    expect(
      filterDuplicateGroups(groups, { ...base, listFilter: 'identical' }).map(groupKeyOf)
    ).toEqual([groupKeyOf(identical)]);
    expect(
      filterDuplicateGroups(groups, { ...base, listFilter: 'similar' }).map(groupKeyOf)
    ).toEqual([groupKeyOf(bigger), groupKeyOf(plain)]);
  });

  it('风险筛选只看存在更大副本的组', () => {
    const groups = [identical, bigger, plain];
    const filtered = filterDuplicateGroups(groups, {
      listFilter: 'risky',
      decidedKeys: new Set(),
      expandedKeys: new Set(),
      caveatKeys: new Set([groupKeyOf(bigger)]),
    });
    expect(filtered).toEqual([bigger]);
  });

  it('待处理隐藏已决定的组，但正在展开的组保留以免点击第一张就整组消失', () => {
    const groups = [identical, bigger, plain];
    const decidedKeys = new Set([groupKeyOf(identical), groupKeyOf(bigger)]);
    const options = {
      listFilter: 'pending' as const,
      decidedKeys,
      expandedKeys: new Set([groupKeyOf(bigger)]),
      caveatKeys: new Set<string>(),
    };
    expect(filterDuplicateGroups(groups, options).map(groupKeyOf)).toEqual([
      groupKeyOf(bigger),
      groupKeyOf(plain),
    ]);
  });

  it('全部筛选返回副本，不改入参数组', () => {
    const input = [identical, bigger];
    const result = filterDuplicateGroups(input, {
      listFilter: 'all',
      decidedKeys: new Set(),
      expandedKeys: new Set(),
      caveatKeys: new Set(),
    });
    expect(result).toEqual(input);
    expect(result).not.toBe(input);
  });
});

describe('预览框比例', () => {
  it('横图 / 竖图 / 方图分别用 4:3、3:4、1:1，优先参考推荐项', () => {
    const landscape = groupOf([
      photo({ id: 'l1', isRecommended: true, dimensions: { width: 4000, height: 3000 } }),
      photo({ id: 'l2', dimensions: { width: 3000, height: 4000 } }),
    ]);
    expect(previewAspectOf(landscape)).toEqual({
      width: 4,
      height: 3,
      orientation: 'landscape',
    });

    const portrait = groupOf([
      photo({ id: 'p1', dimensions: { width: 2000, height: 3000 } }),
      photo({ id: 'p2', isRecommended: true, dimensions: { width: 3000, height: 4000 } }),
    ]);
    expect(previewAspectOf(portrait)).toEqual({
      width: 3,
      height: 4,
      orientation: 'portrait',
    });

    const square = groupOf([
      photo({ id: 's1', isRecommended: true, dimensions: { width: 2048, height: 2048 } }),
    ]);
    expect(previewAspectOf(square)).toEqual({
      width: 1,
      height: 1,
      orientation: 'square',
    });
  });

  it('缺少尺寸信息时退回横图 4:3', () => {
    expect(previewAspectOf(groupOf([photo({ id: 'x1' }), photo({ id: 'x2' })]))).toEqual({
      width: 4,
      height: 3,
      orientation: 'landscape',
    });
  });
});

describe('一键只留每组原图', () => {
  const normal = groupOf([
    photo({ id: 'n1', size: 100, isRecommended: true }),
    photo({ id: 'n2', size: 200 }),
    photo({ id: 'n3', size: 300 }),
  ]);

  it('未表态的普通组：保留推荐项，其余标记待删', () => {
    const plan = planKeepAllOriginals([normal], new Set(), new Map());
    expect([...plan.markedIds].sort()).toEqual(['n2', 'n3']);
    expect(plan.keepIds.get('n1')).toBe('n1');
    expect(plan.skippedGroups).toBe(0);
    expect(plan.respectedGroups).toBe(0);
  });

  it('用户显式选过保留项：沿用他的选择，不覆盖回推荐项', () => {
    const plan = planKeepAllOriginals([normal], new Set(), new Map([['n1', 'n2']]));
    expect([...plan.markedIds].sort()).toEqual(['n1', 'n3']);
    expect(plan.keepIds.get('n1')).toBe('n2');
    expect(plan.respectedGroups).toBe(1);
  });

  it('有更大副本的风险组：未表态时跳过并保留原有标记', () => {
    const risky = groupOf([
      photo({
        id: 'r1',
        dimensions: { width: 2000, height: 1500 },
        isRecommended: true,
      }),
      photo({ id: 'r2', dimensions: { width: 4000, height: 3000 } }),
      photo({ id: 'r3', dimensions: { width: 2000, height: 1500 } }),
    ]);
    const plan = planKeepAllOriginals([risky], new Set(['r3']), new Map());
    expect(plan.skippedGroups).toBe(1);
    expect(plan.respectedGroups).toBe(0);
    expect([...plan.markedIds]).toEqual(['r3']);
    expect(plan.keepIds.size).toBe(0);
  });

  it('风险组里用户显式改留了更大那张：按他的选择执行，不再跳过', () => {
    const risky = groupOf([
      photo({
        id: 'r1',
        dimensions: { width: 2000, height: 1500 },
        isRecommended: true,
      }),
      photo({ id: 'r2', dimensions: { width: 4000, height: 3000 } }),
      photo({ id: 'r3', dimensions: { width: 2000, height: 1500 } }),
    ]);
    const plan = planKeepAllOriginals([risky], new Set(), new Map([['r1', 'r2']]));
    expect(plan.skippedGroups).toBe(0);
    expect(plan.respectedGroups).toBe(1);
    expect(plan.keepIds.get('r1')).toBe('r2');
    expect([...plan.markedIds].sort()).toEqual(['r1', 'r3']);
  });
});
