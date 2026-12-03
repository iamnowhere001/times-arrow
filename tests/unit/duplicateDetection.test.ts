import { describe, expect, it } from 'vitest';
import type { Photo } from '@/types';
import {
  clusterEntriesByCompleteLinkage,
  groupByIdenticalContent,
  minPairwiseSimilarity,
  refineGroup,
  selectSimilarCandidates,
  type HashedEntry,
} from '@/lib/duplicate/duplicateDetection';
import { hammingDistance, hammingDistancePacked, packHash } from '@/lib/media/photoHash';
import { compareByOriginalTime } from '@/lib/media/photoTime';
import { makePhoto } from './fixtures';

/**
 * 去重检测的核心不变式（v0.8.0）。
 *
 * 这里守的是三件「用户敢不敢按下删除」的前提：
 *   1. **组内任意两张都达标**（K9）—— 不再用传递闭包把 A–C 硬凑在一起；
 *   2. **预筛不再只看体积**（K10）—— 同图存成 PNG / JPEG 也要有机会进入比对；
 *   3. **完全重复不解码也能抓到**（F28）—— 内容指纹是最硬的证据。
 */

/** 用「置位哪些 bit」造一个 64 bit 哈希，方便精确控制两张图的汉明距离 */
const hashAt = (...bits: number[]): string => {
  const nibbles = new Array(16).fill(0);
  for (const bit of bits) nibbles[bit >> 2] |= 1 << (bit & 3);
  return nibbles.map((n) => n.toString(16)).join('');
};

const range = (from: number, to: number): number[] =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

const entry = (photo: Photo, hash: string): HashedEntry => ({ photo, hash });

/** 造一组「拍摄 / 创建时间递增」的照片，保证锚点顺序稳定可预测 */
const photoAt = (id: string, day: number): Photo =>
  makePhoto({
    id,
    name: `${id}.jpg`,
    dateCreated: new Date(2024, 0, day, 12).getTime(),
    lastModified: new Date(2024, 0, day, 12).getTime(),
  });

describe('组内一致性（K9）', () => {
  it('A–B、B–C 达标但 A–C 不达标时，不再把三张凑成一组', async () => {
    const a = entry(photoAt('a', 1), hashAt());
    const b = entry(photoAt('b', 2), hashAt(...range(0, 5))); // 与 A 差 6
    const c = entry(photoAt('c', 3), hashAt(...range(0, 11))); // 与 A 差 12，与 B 差 6

    // 阈值 10：A–B 6 ✓、B–C 6 ✓、A–C 12 ✗ —— 并查集会错误地把三张归为一组
    const groups = await clusterEntriesByCompleteLinkage([a, b, c], 10);

    expect(groups).toHaveLength(1);
    expect(groups[0].map((item) => item.photo.id)).toEqual(['a', 'b']);
    // C 没被硬塞进来；它单独成组没有意义，因此不出现在结果里
    expect(groups.flat().some((item) => item.photo.id === 'c')).toBe(false);
  });

  it('任何返回的组，任意两张的距离都不超过阈值', async () => {
    // 用固定种子造 40 张互相接近但不完全相同的哈希，模拟「连拍 / 多版本」的真实场景
    let seed = 7;
    const nextBit = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % 64;
    };
    const entries: HashedEntry[] = Array.from({ length: 40 }, (_, index) => {
      const bits = new Set<number>();
      const count = 2 + (index % 4);
      for (let i = 0; i < count; i += 1) bits.add(nextBit());
      // 前 10 张共享同一批 bit，制造一个真正的「相似家族」
      if (index < 10) {
        bits.add(0);
        bits.add(1);
        bits.add(9);
      }
      return entry(photoAt(`p${index}`, 1 + (index % 28)), hashAt(...bits));
    });

    const threshold = 10;
    const groups = await clusterEntriesByCompleteLinkage(entries, threshold);
    expect(groups.length).toBeGreaterThan(0);
    for (const group of groups) {
      for (let i = 0; i < group.length; i += 1) {
        for (let j = i + 1; j < group.length; j += 1) {
          expect(hammingDistance(group[i].hash, group[j].hash)).toBeLessThanOrEqual(threshold);
        }
      }
    }
    // 不重复、不丢失：每张图最多出现在一个组里
    const seen = new Set<string>();
    for (const group of groups) {
      for (const item of group) {
        expect(seen.has(item.photo.id)).toBe(false);
        seen.add(item.photo.id);
      }
    }
  });

  it('最低相似度按组内两两最小值算，而不是相对保留项的平均值', () => {
    const a = { ...photoAt('a', 1), hash: hashAt() };
    const b = { ...photoAt('b', 2), hash: hashAt(...range(0, 5)) }; // 与 a 差 6
    const c = { ...photoAt('c', 3), hash: hashAt(...range(0, 9)) }; // 与 a 差 10，与 b 差 4
    // a–c 只有 84%，b–c 94%：最小值必须是 84，不能报成平均 89
    expect(minPairwiseSimilarity([a, b, c])).toBe(84);
  });

  it('删除最不像的一张后，组内最低相似度会上升', () => {
    const a = { ...photoAt('a', 1), hash: hashAt() };
    const b = { ...photoAt('b', 2), hash: hashAt(...range(0, 5)) };
    const c = { ...photoAt('c', 3), hash: hashAt(...range(0, 9)) };
    expect(refineGroup([a, b, c], 'similar', 80).minSimilarity).toBe(84);
    expect(refineGroup([a, b], 'similar', 80).minSimilarity).toBe(91);
  });
});

describe('完全重复快速通道（K10 / F28）', () => {
  it('按内容指纹成组，跨目录、跨文件名都能抓到', () => {
    const photos: Photo[] = [
      makePhoto({ id: 'p1', fileId: 'f-same', name: 'IMG_0001.JPG', path: '/a/IMG_0001.JPG' }),
      makePhoto({ id: 'p2', fileId: 'f-same', name: '副本.jpg', path: '/b/copy/副本.jpg' }),
      makePhoto({ id: 'p3', fileId: 'f-other', name: 'other.jpg', path: '/c/other.jpg' }),
    ];
    const { groups, consumedIds } = groupByIdenticalContent(photos);
    expect(groups).toHaveLength(1);
    expect(groups[0].kind).toBe('identical');
    expect(groups[0].minSimilarity).toBe(100);
    expect(groups[0].photos.map((p) => p.id).sort()).toEqual(['p1', 'p2']);
    expect([...consumedIds].sort()).toEqual(['p1', 'p2']);
  });

  it('没有内容指纹（拖放降级）的照片不参与，不会凭路径猜', () => {
    const photos: Photo[] = [
      makePhoto({ id: 'x', path: '/a/x.jpg' }),
      makePhoto({ id: 'y', path: '/a/y.jpg' }),
    ];
    expect(groupByIdenticalContent(photos).groups).toHaveLength(0);
  });
});

describe('候选预筛（K10）', () => {
  const withDims = (id: string, size: number, width: number, height: number): Photo =>
    makePhoto({ id, size, dimensions: { width, height } });

  it('同尺寸的 PNG 与 JPEG（体积差数倍）都会进入比对', () => {
    const png = withDims('png', 8_000_000, 4000, 3000);
    const jpeg = withDims('jpeg', 800_000, 4000, 3000);
    // 体积相差 10 倍，旧实现会各自成簇、直接跳过解码
    const { candidates, prefiltered } = selectSimilarCandidates([png, jpeg]);
    expect(prefiltered).toBe(0);
    expect(candidates.map((p) => p.id).sort()).toEqual(['jpeg', 'png']);
  });

  it('宽高比有伴也足以入选：缩放后的副本体积可以完全不同', () => {
    const original = withDims('big', 9_000_000, 6000, 4000);
    const resized = withDims('small', 400_000, 1500, 1000);
    expect(selectSimilarCandidates([original, resized]).prefiltered).toBe(0);
  });

  it('尺寸与体积都没有可比对象时才跳过，并且计数可解释', () => {
    const lonely = withDims('lonely', 1_234_567, 1000, 777);
    const neighbour = withDims('neighbour', 20_000_000, 4000, 3000);
    const another = withDims('another', 21_000_000, 4032, 3024);
    const { candidates, prefiltered } = selectSimilarCandidates([lonely, neighbour, another]);
    // neighbour / another 体积相邻且都是 4:3 → 入选；lonely 的宽高比与体积都孤立
    expect(prefiltered).toBe(1);
    expect(candidates.map((p) => p.id).sort()).toEqual(['another', 'neighbour']);
  });

  it('拿不到像素尺寸的照片一律参与：判断不了就不判断', () => {
    const unknown = makePhoto({ id: 'unknown', size: 999 });
    const { candidates, prefiltered } = selectSimilarCandidates([unknown]);
    expect(prefiltered).toBe(0);
    expect(candidates.map((p) => p.id)).toEqual(['unknown']);
  });
});

describe('哈希比较（性能优化后的正确性守卫）', () => {
  /** 旧实现的语义：逐字符 parseInt 后统计异或结果的位数 */
  const referenceDistance = (a: string, b: string): number => {
    const length = Math.max(a.length, b.length);
    let distance = 0;
    for (let i = 0; i < length; i += 1) {
      const x = parseInt(a[i] || '0', 16);
      const y = parseInt(b[i] || '0', 16);
      if (Number.isNaN(x) || Number.isNaN(y)) return Number.MAX_SAFE_INTEGER;
      let xor = x ^ y;
      while (xor !== 0) {
        distance += xor & 1;
        xor >>= 1;
      }
    }
    return distance;
  };

  it('查表版 / 打包版与逐位解析结果完全一致', () => {
    let seed = 12345;
    const next = () => {
      // Lehmer LCG：乘积始终落在安全整数范围内，结果确定且不会出现小数
      seed = (seed * 16807) % 2147483647;
      return seed;
    };
    const randomHash = () => Array.from({ length: 16 }, () => (next() % 16).toString(16)).join('');

    for (let i = 0; i < 300; i += 1) {
      const a = randomHash();
      const b = randomHash();
      const expected = referenceDistance(a, b);
      expect(hammingDistance(a, b)).toBe(expected);
      const packedA = packHash(a);
      const packedB = packHash(b);
      expect(packedA).not.toBeNull();
      expect(packedB).not.toBeNull();
      expect(hammingDistancePacked(packedA as Uint16Array, packedB as Uint16Array)).toBe(expected);
    }
  });

  it('缺失 / 非法哈希仍判为最不相似；大小写不影响结果', () => {
    expect(hammingDistance('', 'ffffffffffffffff')).toBe(Number.MAX_SAFE_INTEGER);
    expect(hammingDistance('zzzzzzzzzzzzzzzz', '0000000000000000')).toBe(Number.MAX_SAFE_INTEGER);
    expect(hammingDistance('ffffffffffffffff', 'FFFFFFFFFFFFFFFF')).toBe(0);
    expect(packHash('zzzzzzzzzzzzzzzz')).toBeNull();
    expect(packHash('abc')).toBeNull();
  });
});

describe('多索引枚举不漏真配对（对照 O(n²) 暴力实现）', () => {
  /** 暴力完整链接：邻接关系直接由全量两两距离给出，不经过任何分桶 */
  const clusterBruteForce = (entries: HashedEntry[], threshold: number): HashedEntry[][] => {
    const order = entries
      .map((_, index) => index)
      .sort(
        (a, b) =>
          compareByOriginalTime(entries[a].photo, entries[b].photo) ||
          entries[a].hash.localeCompare(entries[b].hash)
      );
    const rank = new Map<number, number>();
    order.forEach((index, position) => rank.set(index, position));

    const taken = new Set<number>();
    const groups: HashedEntry[][] = [];
    for (const anchor of order) {
      if (taken.has(anchor)) continue;
      taken.add(anchor);
      const members = [anchor];
      const neighbours = entries
        .map((_, index) => index)
        .filter(
          (index) =>
            !taken.has(index) &&
            hammingDistance(entries[anchor].hash, entries[index].hash) <= threshold
        )
        .sort((a, b) => (rank.get(a) ?? 0) - (rank.get(b) ?? 0));

      for (const candidate of neighbours) {
        if (taken.has(candidate)) continue;
        if (
          members.every(
            (m) => hammingDistance(entries[m].hash, entries[candidate].hash) <= threshold
          )
        ) {
          members.push(candidate);
          taken.add(candidate);
        }
      }
      if (members.length > 1) groups.push(members.map((index) => entries[index]));
    }
    return groups;
  };

  const buildCorpus = (): HashedEntry[] => {
    // 用 Lehmer LCG：乘数 16807 × 模数 2^31 仍在安全整数范围内，
    // 换成常见写法的 1103515245 会溢出成浮点数，`% 64` 得到小数后位集合永远凑不满
    let seed = 20261203;
    const next = () => {
      seed = (seed * 16807) % 2147483647;
      return seed;
    };
    const randomBits = (count: number) => {
      const bits = new Set<number>();
      while (bits.size < count) bits.add(next() % 64);
      return [...bits];
    };

    return Array.from({ length: 300 }, (_, index) => {
      if (index < 40) {
        // 前 40 张构成一个「连拍家族」：共享基础位，各自再带少量扰动
        const bits = new Set<number>([0, 1, 2, 3]);
        for (let k = 0; k < index % 5; k += 1) bits.add(4 + ((index * 7 + k) % 60));
        return entry(photoAt(`fam${index}`, 1 + (index % 28)), hashAt(...bits));
      }
      return entry(photoAt(`r${index}`, 1 + (index % 28)), hashAt(...randomBits(2 + (index % 30))));
    });
  };

  it.each([10, 12])('阈值 %i 下分组与暴力实现逐组一致', async (threshold) => {
    const entries = buildCorpus();
    const groups = await clusterEntriesByCompleteLinkage(entries, threshold);
    const reference = clusterBruteForce(entries, threshold);
    expect(groups.map((group) => group.map((item) => item.photo.id))).toEqual(
      reference.map((group) => group.map((item) => item.photo.id))
    );
  });
});

describe('推荐保留项（K31）', () => {
  it('共享 EXIF 与创建时间时，按面积 → 体积 → 文件名决出唯一推荐项', () => {
    const sameTime = { dateTaken: 1000, dateCreated: 2000, lastModified: 3000 };
    const big = makePhoto({
      id: 'big',
      name: 'a.jpg',
      size: 500,
      dimensions: { width: 4000, height: 3000 },
      ...sameTime,
    });
    const small = makePhoto({
      id: 'small',
      name: 'b.jpg',
      size: 900,
      dimensions: { width: 1600, height: 1200 },
      ...sameTime,
    });
    // 面积大的优先，即使体积更小
    expect(compareByOriginalTime(big, small)).toBeLessThan(0);

    const sameAreaA = makePhoto({ id: 'a', name: 'a.jpg', size: 900, ...sameTime });
    const sameAreaB = makePhoto({ id: 'b', name: 'b.jpg', size: 900, ...sameTime });
    // 面积 / 体积都相同时靠文件名兜底，保证排序稳定、不随输入顺序漂移
    expect(compareByOriginalTime(sameAreaA, sameAreaB)).toBeLessThan(0);
    expect(compareByOriginalTime(sameAreaB, sameAreaA)).toBeGreaterThan(0);
  });
});
