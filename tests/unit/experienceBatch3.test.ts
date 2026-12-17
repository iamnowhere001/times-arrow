import { describe, expect, it } from 'vitest';
import type { DuplicateGroup, Photo } from '@/types';
import {
  buildCullingGroups,
  cullingGroupAt,
  cullingPace,
  formatCullingDuration,
  jumpCullingGroup,
  markManyForDelete,
} from '@/lib/culling/culling';
import { findDuplicatePhotos, predictDuplicateGroups } from '@/lib/duplicate/duplicateDetection';
import {
  compareByKeepRule,
  normalizeKeepRule,
  sortPhotosByKeepRule,
} from '@/lib/duplicate/keepRule';
import { buildDuplicateInsights } from '@/lib/duplicate/insights';
import { recordIgnoredGroup } from '@/lib/duplicate/ignoredGroups';
import {
  MARKED_LIST_FILE_NAME,
  buildMarkedListCsv,
  buildMarkedListText,
  encodeTextToBase64,
} from '@/lib/duplicate/markedList';
import { formatThresholdPreview } from '@/lib/duplicate/prediction';
import { recommendationReasonOf, sortDuplicateGroups } from '@/components/duplicate/duplicateModel';
import { localTime, makePhoto } from './fixtures';

const photo = (overrides: Partial<Photo> & { id: string }): Photo => makePhoto(overrides);

const groupOf = (photos: Photo[], kind: DuplicateGroup['kind'] = 'similar'): DuplicateGroup => ({
  photos,
  kind,
  minSimilarity: kind === 'similar' ? 90 : 100,
});

describe('挑片区间标记与按组跳转', () => {
  it('markManyForDelete 返回新集合，不改入参', () => {
    const original = new Set(['a']);
    const next = markManyForDelete(original, ['b', 'c']);
    expect([...next]).toEqual(['a', 'b', 'c']);
    expect([...original]).toEqual(['a']);
  });

  it('按日期切组；同日连续连拍单独成组', () => {
    const day1 = localTime(2024, 5, 1, 10, 0);
    const photos = [
      photo({
        id: 'a',
        dateTaken: day1,
        exif: { make: 'Apple', model: 'iPhone 15' },
        hash: '0000000000000000',
      }),
      photo({
        id: 'b',
        dateTaken: day1 + 1000,
        exif: { make: 'Apple', model: 'iPhone 15' },
        hash: '0000000000000001',
      }),
      photo({ id: 'c', dateTaken: day1 + 60_000 }),
      photo({ id: 'd', dateTaken: localTime(2024, 5, 2, 9, 0) }),
    ];
    const groups = buildCullingGroups(photos);
    expect(groups).toEqual([
      { start: 0, end: 1 },
      { start: 2, end: 2 },
      { start: 3, end: 3 },
    ]);
    expect(cullingGroupAt(photos, 1)).toEqual({ start: 0, end: 1 });
    expect(jumpCullingGroup(photos, 0, 1)).toBe(2);
    expect(jumpCullingGroup(photos, 2, -1)).toBe(0);
    expect(jumpCullingGroup(photos, 3, 1)).toBe(-1);
  });

  it('日期变化必断组，即使拍摄间隔与哈希都满足连拍条件', () => {
    const late = localTime(2024, 5, 1, 23, 59, 59);
    const early = localTime(2024, 5, 2, 0, 0, 0);
    const photos = [
      photo({ id: 'a', dateTaken: late, exif: { model: 'X' }, hash: '0000000000000000' }),
      photo({ id: 'b', dateTaken: early, exif: { model: 'X' }, hash: '0000000000000001' }),
    ];
    expect(buildCullingGroups(photos)).toEqual([
      { start: 0, end: 0 },
      { start: 1, end: 1 },
    ]);
  });

  it('节奏与剩余时间按已看张数与已用时估算，不编造数字', () => {
    expect(cullingPace({ elapsedMs: 0, seen: 0, total: 10 })).toEqual({
      perPhotoMs: null,
      remainingMs: null,
      remaining: 10,
    });
    expect(cullingPace({ elapsedMs: 10_000, seen: 4, total: 10 })).toEqual({
      perPhotoMs: 2500,
      remainingMs: 15_000,
      remaining: 6,
    });
    expect(cullingPace({ elapsedMs: 10_000, seen: 10, total: 10 }).remainingMs).toBe(0);
    expect(formatCullingDuration(45_000)).toBe('45 秒');
    expect(formatCullingDuration(200_000)).toBe('3 分 20 秒');
  });
});

describe('去重保留规则可配', () => {
  const early = photo({
    id: 'early',
    name: 'early.jpg',
    dateTaken: localTime(2020, 1, 1),
    size: 1000,
    dimensions: { width: 1200, height: 900 },
  });
  const large = photo({
    id: 'large',
    name: 'large.jpg',
    dateTaken: localTime(2024, 1, 1),
    size: 5000,
    dimensions: { width: 3000, height: 2000 },
  });
  const both = photo({
    id: 'both',
    name: 'both.jpg',
    dateTaken: localTime(2022, 1, 1),
    size: 8000,
    dimensions: { width: 6000, height: 4000 },
  });

  it('三档规则分别按时间 / 体积 / 像素面积排序，并列时稳定回退', () => {
    expect(sortPhotosByKeepRule([early, large, both], 'earliest')[0].id).toBe('early');
    expect(sortPhotosByKeepRule([early, large, both], 'largest')[0].id).toBe('both');
    expect(sortPhotosByKeepRule([early, large, both], 'highestResolution')[0].id).toBe('both');
    const tieA = photo({ id: 'a', name: 'a.jpg', size: 100, dateTaken: 100 });
    const tieB = photo({ id: 'b', name: 'b.jpg', size: 100, dateTaken: 200 });
    expect(compareByKeepRule('largest')(tieA, tieB)).toBeLessThan(0);
  });

  it('不认识的配置取值退回默认「最早」', () => {
    expect(normalizeKeepRule('largest')).toBe('largest');
    expect(normalizeKeepRule('bogus')).toBe('earliest');
    expect(normalizeKeepRule(undefined)).toBe('earliest');
  });

  it('推荐理由跟随规则：文件最大 / 分辨率最高', () => {
    const largest = groupOf([
      { ...early, isRecommended: false },
      { ...both, isRecommended: true },
    ]);
    expect(recommendationReasonOf(largest, 'largest')).toMatchObject({
      basis: 'size',
      label: '文件最大',
    });
    const hiRes = groupOf([
      { ...large, isRecommended: false },
      { ...both, isRecommended: true },
    ]);
    expect(recommendationReasonOf(hiRes, 'highestResolution')).toMatchObject({
      basis: 'area',
      label: '分辨率最高',
    });
  });

  it('检测管线按保留规则标注推荐项（完全重复通道）', async () => {
    const first = photo({
      id: 'p1',
      fileId: 'same-content',
      name: 'small.jpg',
      size: 100,
      dateTaken: localTime(2020, 1, 1),
    });
    const second = photo({
      id: 'p2',
      fileId: 'same-content',
      name: 'large.jpg',
      size: 900,
      dateTaken: localTime(2024, 1, 1),
    });
    const groups = await findDuplicatePhotos([first, second], {
      exactOnly: true,
      keepRule: 'largest',
    });
    expect(groups).toHaveLength(1);
    expect(groups[0].photos.find((item) => item.isRecommended)?.id).toBe('p2');
  });

  it('保留规则只影响推荐项，不改变排序模式与组统计', () => {
    const high = groupOf([{ ...large, isRecommended: true }, { ...early }]);
    const low = { ...groupOf([photo({ id: 'x1' }), photo({ id: 'x2' })]), minSimilarity: 82 };
    expect(sortDuplicateGroups([low, high], 'similarity')[0]).toBe(low);
  });
});

describe('重复来源洞察', () => {
  it('按文件夹 / 相机聚合，可清理数量与推荐项同源', () => {
    const groups: DuplicateGroup[] = [
      groupOf(
        [
          photo({
            id: 'a1',
            path: '/Users/me/Pictures/2024/Trip/a.jpg',
            size: 100,
            isRecommended: true,
            exif: { make: 'Apple', model: 'iPhone 15' },
          }),
          photo({
            id: 'a2',
            path: '/Users/me/Pictures/2024/Trip/a-copy.jpg',
            size: 90,
            exif: { make: 'Apple', model: 'iPhone 15' },
          }),
          photo({
            id: 'a3',
            path: '/Users/me/Downloads/export/a.jpg',
            size: 80,
            exif: { make: 'Canon', model: 'R5' },
          }),
        ],
        'identical'
      ),
    ];
    const insights = buildDuplicateInsights(groups);
    expect(insights.byFolder[0]).toMatchObject({
      label: '2024/Trip',
      groupCount: 1,
      photoCount: 2,
      releasableCount: 1,
      releasableBytes: 90,
    });
    expect(insights.byCamera.map((item) => item.label)).toEqual(['Apple iPhone 15', 'Canon R5']);
    expect(insights.byCamera[0]).toMatchObject({ groupCount: 1, releasableCount: 1 });
  });

  it('没有路径与相机信息的照片归入明确标签，limit 截断结果', () => {
    const groups: DuplicateGroup[] = [
      groupOf([photo({ id: 'x1', isRecommended: true }), photo({ id: 'x2' }), photo({ id: 'x3' })]),
    ];
    const insights = buildDuplicateInsights(groups, 1);
    expect(insights.byFolder[0]).toMatchObject({
      label: '未记录路径',
      groupCount: 1,
      releasableCount: 2,
    });
    expect(insights.byCamera[0]).toMatchObject({ label: '未知相机', releasableCount: 2 });
  });
});

describe('待删清单导出', () => {
  const photos = [
    photo({ id: 'a', name: 'a.jpg', path: '/Users/me/a.jpg', size: 100 }),
    photo({ id: 'b', name: 'b, "x".jpg', path: '', size: 200 }),
  ];

  it('复制文本优先完整路径，无路径回退文件名', () => {
    expect(buildMarkedListText(photos)).toBe('/Users/me/a.jpg\nb, "x".jpg');
  });

  it('CSV 带表头并转义逗号与引号', () => {
    const csv = buildMarkedListCsv(photos);
    expect(csv.split('\r\n')[0]).toBe('文件名,路径,大小(字节)');
    expect(csv).toContain('"b, ""x"".jpg",,200');
    expect(MARKED_LIST_FILE_NAME).toBe('待删清单.csv');
  });

  it('UTF-8 文本编码为 base64 后可还原中文', () => {
    const encoded = encodeTextToBase64('待删清单 a.jpg');
    const binary = atob(encoded);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    expect(new TextDecoder().decode(bytes)).toBe('待删清单 a.jpg');
  });
});

describe('阈值即时预测与边扫边出组', () => {
  it('用注入的缓存指纹预测组数与可清理数', () => {
    const photos = ['a', 'b', 'c'].map((id) =>
      photo({
        id,
        name: `${id}.jpg`,
        size: 1000,
        dimensions: { width: 4000, height: 3000 },
      })
    );
    const hashes = new Map([
      ['a', '0000000000000000'],
      ['b', '0000000000000001'],
      ['c', 'ffffffffffffffff'],
    ]);
    const prediction = predictDuplicateGroups(
      [{ ...photos[0], isRecommended: true }, photos[1], photos[2]],
      { threshold: 10, hashOf: (item) => hashes.get(item.id) ?? null }
    );
    expect(prediction).toMatchObject({
      groupCount: 1,
      releasableCount: 1,
      releasableBytes: 1000,
      partial: false,
    });
  });

  it('超时返回 null，不阻塞拖动', () => {
    const photos = ['a', 'b'].map((id) =>
      photo({ id, dimensions: { width: 4000, height: 3000 }, size: 1000 })
    );
    let tick = 0;
    const prediction = predictDuplicateGroups(photos, {
      threshold: 10,
      budgetMs: 1,
      now: () => {
        tick += 100;
        return tick;
      },
      hashOf: () => '0000000000000000',
    });
    expect(prediction).toBeNull();
  });

  it('预测文案同时给出增减与总数，部分缓存时标「约」', () => {
    const preview = {
      similarity: 85,
      keepRule: 'earliest' as const,
      groupCount: 14,
      deltaGroups: 3,
      releasableCount: 38,
      deltaReleasable: 12,
      partial: false,
    };
    expect(formatThresholdPreview(preview)).toBe(
      '预计 +3 组（共 14 组） · +12 张可清理（共 38 张）'
    );
    expect(formatThresholdPreview({ ...preview, partial: true })).toContain('约 ');
  });

  it('边扫边出组：完全重复阶段就回调部分结果，最终结果一致', async () => {
    const first = photo({ id: 'p1', fileId: 'same', size: 100 });
    const second = photo({ id: 'p2', fileId: 'same', size: 100 });
    const partials: number[] = [];
    const groups = await findDuplicatePhotos([first, second], {
      exactOnly: true,
      onPartialGroups: (partial) => partials.push(partial.length),
    });
    expect(partials.length).toBeGreaterThanOrEqual(2);
    expect(partials[0]).toBe(1);
    expect(groups).toHaveLength(1);
  });

  it('音频 / 视频不参与重复预测（不能用 !isVideoPhoto 把音频当图片）', () => {
    const audioA = photo({ id: 'a1', fileId: 'same-audio', kind: 'audio', name: 'a.mp3' });
    const audioB = photo({ id: 'a2', fileId: 'same-audio', kind: 'audio', name: 'b.mp3' });
    const videoA = photo({ id: 'v1', fileId: 'same-video', kind: 'video', name: 'a.mov' });
    const videoB = photo({ id: 'v2', fileId: 'same-video', kind: 'video', name: 'b.mov' });
    const hashOf = () => '0000000000000000';
    const prediction = predictDuplicateGroups([audioA, audioB, videoA, videoB], {
      threshold: 10,
      hashOf,
    });
    expect(prediction).toMatchObject({ groupCount: 0, releasableCount: 0 });
  });
});

describe('挑片分组：无拍摄时间的照片', () => {
  it('无时间的照片各自成组，不被并进同一天', () => {
    const photos = [
      photo({ id: 'n1', dateTaken: 0, lastModified: 0 }),
      photo({ id: 'n2', dateTaken: 0, lastModified: 0 }),
      photo({ id: 'n3', dateTaken: 0, lastModified: 0 }),
    ];
    const groups = buildCullingGroups(photos);
    // 三张都无时间：必须各自一组，否则 Shift+X 会一次选中全部
    expect(groups).toEqual([
      { start: 0, end: 0 },
      { start: 1, end: 1 },
      { start: 2, end: 2 },
    ]);
    expect(jumpCullingGroup(photos, 0, 1)).toBe(1);
  });

  it('无时间的照片夹在有时间的中间，仍按各自成组切开', () => {
    const day = localTime(2024, 5, 1, 10, 0);
    const photos = [
      photo({ id: 't1', dateTaken: day }),
      photo({ id: 'n1', dateTaken: 0, lastModified: 0 }),
      photo({ id: 't2', dateTaken: day + 1000 }),
    ];
    expect(buildCullingGroups(photos)).toEqual([
      { start: 0, end: 0 },
      { start: 1, end: 1 },
      { start: 2, end: 2 },
    ]);
  });
});

describe('阈值预测与忽略组同口径', () => {
  const hashes = new Map([
    ['a', '0000000000000000'],
    ['b', '0000000000000000'],
  ]);
  const pair = () => [
    photo({ id: 'a', fileId: 'id-a', name: 'a.jpg', size: 1000 }),
    photo({ id: 'b', fileId: 'id-b', name: 'b.jpg', size: 1000 }),
  ];
  const opts = { threshold: 10, hashOf: (item: Photo) => hashes.get(item.id) ?? null };

  it('未忽略时预测出 1 组', () => {
    expect(predictDuplicateGroups(pair(), opts)?.groupCount).toBe(1);
  });

  it('传入已忽略的组键后，该组不计入预测', () => {
    const ignored = recordIgnoredGroup([], pair());
    expect(ignored).not.toBeNull();
    const prediction = predictDuplicateGroups(pair(), { ...opts, ignoredGroups: ignored! });
    expect(prediction).toMatchObject({ groupCount: 0, releasableCount: 0 });
  });
});
