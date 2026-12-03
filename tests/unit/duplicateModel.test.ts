import { describe, expect, it } from 'vitest';
import type { DuplicateGroup, Photo } from '@/types';
import {
  computeGroupMeta,
  isGroupDecided,
  keepIdOf,
  recommendationCaveatOf,
  recommendationReasonOf,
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
