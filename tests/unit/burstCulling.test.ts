import { describe, expect, it } from 'vitest';
import type { Photo } from '@/types';
import {
  buildComparePages,
  comparePageOfBest,
  filterBurstGroups,
  formatBurstOffset,
  groupBursts,
  pickBurstBest,
  resolveBurstBest,
  sortBurstGroups,
  type BurstGroup,
} from '@/lib/culling/burst';
import { qualityIssues, scoreImageData } from '@/lib/culling/quality';
import { localTime } from './fixtures';

/**
 * 连拍分组与画质评分（§3.7）。
 *
 * 这两块的价值在「先淘汰 30% 废片」，所以用例只钉三件事：
 * 1. 该在一组的一定要在一组（时间 / 相机 / 哈希三条都满足）；
 * 2. 不该在一组的不能被硬凑（换相机、超间隔、哈希差太远）；
 * 3. 推荐项与画质分的方向正确 —— 清晰、曝光正常的排在前面。
 */

let idSeed = 0;

function burstPhoto(overrides: Partial<Photo> = {}): Photo {
  idSeed += 1;
  return {
    id: `b${idSeed}`,
    name: `IMG_${idSeed}.JPG`,
    url: `pm://local/file/b${idSeed}`,
    type: 'image/jpeg',
    size: 1024 * 1024,
    lastModified: 0,
    isFavorite: false,
    exif: { make: 'Apple', model: 'iPhone 15 Pro' },
    dimensions: { width: 4032, height: 3024 },
    ...overrides,
  };
}

const hashOf = (value: number): string => value.toString(16).padStart(16, '0');

describe('groupBursts', () => {
  it('同机、间隔 ≤ 2 秒、哈希接近 → 一组', async () => {
    const start = localTime(2024, 6, 12, 10, 0, 0);
    const photos = [0, 500, 1200].map((offset) => burstPhoto({ dateTaken: start + offset }));
    const hashes = new Map(photos.map((photo, index) => [photo.id, hashOf(index)]));
    const groups = await groupBursts(photos, async (photo) => hashes.get(photo.id) ?? null);
    expect(groups).toHaveLength(1);
    expect(groups[0].photos).toHaveLength(3);
    expect(groups[0].startTime).toBe(start);
  });

  it('间隔超过 2 秒不并组', async () => {
    const start = localTime(2024, 6, 12, 10, 0, 0);
    const photos = [0, 3000].map((offset) => burstPhoto({ dateTaken: start + offset }));
    const groups = await groupBursts(photos, async () => hashOf(0));
    expect(groups).toEqual([]);
  });

  it('换相机 / 尺寸不同不并组', async () => {
    const start = localTime(2024, 6, 12, 10, 0, 0);
    const otherCamera = burstPhoto({
      dateTaken: start + 500,
      exif: { make: 'Sony', model: 'A7' },
    });
    const photos = [burstPhoto({ dateTaken: start }), otherCamera];
    expect(await groupBursts(photos, async () => hashOf(0))).toEqual([]);

    const cropped = burstPhoto({
      dateTaken: start + 500,
      dimensions: { width: 3000, height: 2000 },
    });
    const similar = [burstPhoto({ dateTaken: start }), cropped];
    expect(await groupBursts(similar, async () => hashOf(0))).toEqual([]);
  });

  it('哈希差距过大不并组（换了场景）', async () => {
    const start = localTime(2024, 6, 12, 10, 0, 0);
    const photos = [burstPhoto({ dateTaken: start }), burstPhoto({ dateTaken: start + 500 })];
    const hashes = new Map([
      [photos[0].id, '0000000000000000'],
      [photos[1].id, '0000000000000fff'],
    ]);
    const groups = await groupBursts(photos, async (photo) => hashes.get(photo.id) ?? null);
    expect(groups).toEqual([]);
  });

  it('缺拍摄时间 / 视频 / 无 EXIF 相机不参与', async () => {
    const start = localTime(2024, 6, 12, 10, 0, 0);
    const noTime = burstPhoto({ dateTaken: undefined, lastModified: 0 });
    const video = burstPhoto({ dateTaken: start + 100, type: 'video/mp4', name: 'a.mp4' });
    const noCamera = burstPhoto({ dateTaken: start + 200, exif: {} });
    const normal = burstPhoto({ dateTaken: start });
    const groups = await groupBursts([normal, noTime, video, noCamera], async () => hashOf(0));
    expect(groups).toEqual([]);
  });

  it('音频不参与连拍分组（只处理图片）', async () => {
    const start = localTime(2024, 6, 12, 10, 0, 0);
    const image = burstPhoto({ dateTaken: start });
    const audio = burstPhoto({
      dateTaken: start + 500,
      type: 'audio/mpeg',
      name: 'track.mp3',
      kind: 'audio',
    });
    const groups = await groupBursts([image, audio], async () => hashOf(0));
    expect(groups).toEqual([]);
  });

  it('只对「时间 / 相机 / 尺寸已经像连拍」的候选照片取哈希', async () => {
    const start = localTime(2024, 6, 12, 10, 0, 0);
    const photos = [
      burstPhoto({ dateTaken: start }),
      burstPhoto({ dateTaken: start + 500 }),
      burstPhoto({ dateTaken: start + 60_000 }),
    ];
    const requested: string[] = [];
    const groups = await groupBursts(photos, async (photo) => {
      requested.push(photo.id);
      return hashOf(0);
    });
    expect(groups).toHaveLength(1);
    expect(groups[0].photos).toHaveLength(2);
    expect(requested).toHaveLength(2);
    expect(requested).not.toContain(photos[2].id);
  });

  it('候选哈希并发预取，不再一张等一张', async () => {
    const start = localTime(2024, 6, 12, 10, 0, 0);
    const photos = Array.from({ length: 10 }, (_, index) =>
      burstPhoto({ dateTaken: start + index * 300 })
    );
    let active = 0;
    let maxActive = 0;
    const groups = await groupBursts(
      photos,
      async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise((resolve) => setTimeout(resolve, 5));
        active -= 1;
        return hashOf(0);
      },
      { hashConcurrency: 4 }
    );
    expect(groups).toHaveLength(1);
    expect(groups[0].photos).toHaveLength(10);
    expect(maxActive).toBeGreaterThanOrEqual(3);
    expect(maxActive).toBeLessThanOrEqual(4);
  });

  it('相邻对缺哈希时不并组', async () => {
    const start = localTime(2024, 6, 12, 10, 0, 0);
    const photos = [0, 300, 600].map((offset) => burstPhoto({ dateTaken: start + offset }));
    const hashes = new Map([
      [photos[0].id, hashOf(0)],
      [photos[2].id, hashOf(0)],
    ]);
    const groups = await groupBursts(photos, async (photo) => hashes.get(photo.id) ?? null);
    expect(groups).toEqual([]);
  });
});

describe('pickBurstBest', () => {
  it('画质分最高者优先；同分取文件更大，再同分取更早', () => {
    const early = burstPhoto({ dateTaken: localTime(2024, 6, 12), size: 900 });
    const sharp = burstPhoto({ dateTaken: localTime(2024, 6, 12, 10, 0, 1), size: 800 });
    const scores = new Map([
      [early.id, { score: 0.4 }],
      [sharp.id, { score: 0.9 }],
    ]);
    expect(pickBurstBest([early, sharp], scores)?.id).toBe(sharp.id);

    const bigger = burstPhoto({ dateTaken: localTime(2024, 6, 12, 10, 0, 2), size: 2000 });
    expect(pickBurstBest([early, bigger], new Map())?.id).toBe(bigger.id);
  });

  it('空组返回 null', () => {
    expect(pickBurstBest([], new Map())).toBeNull();
  });
});

describe('scoreImageData', () => {
  const makeImage = (width: number, height: number, value: (x: number, y: number) => number) => {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const index = (y * width + x) * 4;
        const gray = value(x, y);
        data[index] = gray;
        data[index + 1] = gray;
        data[index + 2] = gray;
        data[index + 3] = 255;
      }
    }
    return data;
  };

  it('纯色图清晰度为 0；棋盘格的清晰度明显更高', () => {
    const flat = scoreImageData(
      makeImage(64, 64, () => 128),
      64,
      64
    );
    const checker = scoreImageData(
      makeImage(64, 64, (x, y) => ((Math.floor(x / 2) + Math.floor(y / 2)) % 2 === 0 ? 0 : 255)),
      64,
      64
    );
    expect(flat.sharpness).toBe(0);
    expect(checker.sharpness).toBeGreaterThan(flat.sharpness);
    expect(checker.score).toBeGreaterThan(flat.score);
  });

  it('全黑图曝光分很低', () => {
    const black = scoreImageData(
      makeImage(32, 32, () => 0),
      32,
      32
    );
    expect(black.exposure).toBeLessThan(0.1);
  });

  it('尺寸过小返回 0 分，不抛错', () => {
    expect(scoreImageData(new Uint8ClampedArray(4), 1, 1).score).toBe(0);
  });
});

describe('resolveBurstBest', () => {
  it('手动指定优先于画质推荐', () => {
    const early = burstPhoto({ dateTaken: localTime(2024, 6, 12) });
    const sharp = burstPhoto({ dateTaken: localTime(2024, 6, 12, 10, 0, 1) });
    const scores = new Map([
      [early.id, { score: 0.4 }],
      [sharp.id, { score: 0.9 }],
    ]);
    expect(resolveBurstBest([early, sharp], scores, null)?.id).toBe(sharp.id);
    expect(resolveBurstBest([early, sharp], scores, early.id)?.id).toBe(early.id);
  });

  it('指定的照片不在组内时退回系统推荐，不返回 null', () => {
    const first = burstPhoto({ dateTaken: localTime(2024, 6, 12), size: 100 });
    const second = burstPhoto({ dateTaken: localTime(2024, 6, 12, 10, 0, 1), size: 200 });
    expect(resolveBurstBest([first, second], new Map(), 'gone-id')?.id).toBe(second.id);
  });

  it('空组返回 null', () => {
    expect(resolveBurstBest([], new Map(), 'x')).toBeNull();
  });
});

describe('buildComparePages / comparePageOfBest', () => {
  const photos = [0, 1, 2, 3, 4, 5].map((index) => burstPhoto({ name: `IMG_${index}.JPG` }));

  it('不超过上限时为一页并按拍摄顺序排列', () => {
    const pages = buildComparePages(photos.slice(0, 3), 4);
    expect(pages).toHaveLength(1);
    expect(pages[0].map((photo) => photo.id)).toEqual(photos.slice(0, 3).map((photo) => photo.id));
  });

  it('超过上限时覆盖每一张，不丢中间照片也不重复', () => {
    const pages = buildComparePages(photos, 4);
    expect(pages.map((page) => page.length)).toEqual([4, 2]);
    const flat = pages.flat().map((photo) => photo.id);
    expect(flat).toEqual(photos.map((photo) => photo.id));
    expect(new Set(flat).size).toBe(photos.length);
  });

  it('初始页落在建议保留项所在页；空组 / 无推荐返回第 0 页', () => {
    expect(comparePageOfBest(photos, photos[5].id, 4)).toBe(1);
    expect(comparePageOfBest(photos, photos[0].id, 4)).toBe(0);
    expect(comparePageOfBest(photos, null, 4)).toBe(0);
    expect(comparePageOfBest(photos, 'missing', 4)).toBe(0);
    expect(comparePageOfBest([], null, 4)).toBe(0);
  });

  it('空组返回空页数组；上限非法时至少每页一张', () => {
    expect(buildComparePages([], 4)).toEqual([]);
    expect(buildComparePages(photos.slice(0, 2), 0).map((page) => page.length)).toEqual([1, 1]);
  });
});

describe('sortBurstGroups / filterBurstGroups', () => {
  const makeGroup = (id: string, startTime: number, count: number): BurstGroup => {
    const photos = Array.from({ length: count }, (_, index) =>
      burstPhoto({ dateTaken: startTime + index * 500 })
    );
    return { id, photos, startTime, endTime: startTime + (count - 1) * 500 };
  };
  const groups = [
    makeGroup('a', localTime(2024, 6, 12, 10, 0, 0), 2),
    makeGroup('b', localTime(2024, 6, 13, 10, 0, 0), 5),
    makeGroup('c', localTime(2024, 6, 14, 10, 0, 0), 3),
  ];

  it('默认排序：最新在前，最早在前与之相反', () => {
    expect(sortBurstGroups(groups, 'newest').map((g) => g.id)).toEqual(['c', 'b', 'a']);
    expect(sortBurstGroups(groups, 'oldest').map((g) => g.id)).toEqual(['a', 'b', 'c']);
  });

  it('按张数最多排序，同张数时新的在前', () => {
    const tied = [...groups, makeGroup('d', localTime(2024, 6, 15, 10, 0, 0), 5)];
    expect(sortBurstGroups(tied, 'largest').map((g) => g.id)).toEqual(['d', 'b', 'c', 'a']);
  });

  it('排序不修改原数组', () => {
    const before = groups.map((g) => g.id);
    sortBurstGroups(groups, 'largest');
    expect(groups.map((g) => g.id)).toEqual(before);
  });

  it('按张数筛选：2 张以下视为不筛选，其余只留满足下限的组', () => {
    expect(filterBurstGroups(groups, 0).map((g) => g.id)).toEqual(['a', 'b', 'c']);
    expect(filterBurstGroups(groups, 2).map((g) => g.id)).toEqual(['a', 'b', 'c']);
    expect(filterBurstGroups(groups, 3).map((g) => g.id)).toEqual(['b', 'c']);
    expect(filterBurstGroups(groups, 5).map((g) => g.id)).toEqual(['b']);
  });
});

describe('qualityIssues', () => {
  it('模糊与曝光欠佳分别给出短标签，正常图没有标签', () => {
    expect(qualityIssues({ sharpness: 0.9, exposure: 0.9, score: 0.9 })).toEqual([]);
    expect(qualityIssues({ sharpness: 0.1, exposure: 0.9, score: 0.37 })).toEqual(['偏糊']);
    expect(qualityIssues({ sharpness: 0.9, exposure: 0.2, score: 0.7 })).toEqual(['曝光欠佳']);
    expect(qualityIssues({ sharpness: 0.1, exposure: 0.2, score: 0.13 })).toEqual([
      '偏糊',
      '曝光欠佳',
    ]);
  });
});

describe('formatBurstOffset', () => {
  it('按秒展示组内偏移，负值收敛到 0', () => {
    expect(formatBurstOffset(1400)).toBe('+1.4s');
    expect(formatBurstOffset(0)).toBe('+0.0s');
    expect(formatBurstOffset(-500)).toBe('+0.0s');
  });
});
