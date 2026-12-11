import { describe, expect, it } from 'vitest';
import {
  hashKeyOf,
  imageHashCache,
  parseHashIndex,
  seedHashesFromIndex,
} from '@/lib/media/photoHash';
import { makePhoto } from './fixtures';

/**
 * 跨会话哈希索引。
 *
 * 这里守的是三件事：
 *   1. 坏数据不能进距离计算（只接受 64 bit 的 16 位十六进制）；
 *   2. 接回时按内容指纹命中，不碰路径；无指纹的照片不猜；
 *   3. 主进程返回的对象与旧版 localStorage 字符串都能解析（升级后不丢缓存）。
 *
 * 索引条数上限与 `path:` 键的拒绝由主进程 `media/hash-index.cjs` 负责，
 * 守卫见 `tests/main-process/hash-index-store.test.cjs`。
 */

const hash = (seed: number): string => seed.toString(16).padStart(16, '0').slice(-16);

describe('parseHashIndex', () => {
  it('空值与损坏 JSON 一律当空表', () => {
    expect(parseHashIndex(null).size).toBe(0);
    expect(parseHashIndex(undefined).size).toBe(0);
    expect(parseHashIndex('').size).toBe(0);
    expect(parseHashIndex('{oops').size).toBe(0);
    expect(parseHashIndex('null').size).toBe(0);
  });

  it('版本不符时整份忽略', () => {
    expect(parseHashIndex({ v: 2, entries: { a: hash(1) } }).size).toBe(0);
    expect(parseHashIndex(JSON.stringify({ v: 2, entries: { a: hash(1) } })).size).toBe(0);
  });

  it('只收合法哈希，坏条目不会带进距离计算', () => {
    const payload = {
      v: 1,
      entries: {
        good: hash(0xabc),
        short: 'abc',
        notHex: 'zzzzzzzzzzzzzzzz',
        number: 42,
      },
    };
    const index = parseHashIndex(payload);
    expect([...index.keys()]).toEqual(['good']);
    expect(index.get('good')).toBe(hash(0xabc));
  });

  it('同一份内容的旧 localStorage 字符串仍然可读', () => {
    const legacy = JSON.stringify({ v: 1, entries: { 'file-a': hash(0x11) } });
    expect(parseHashIndex(legacy).get('file-a')).toBe(hash(0x11));
  });
});

describe('seedHashesFromIndex', () => {
  it('按 fileId 接回，不按路径', () => {
    const one = makePhoto({ id: 'seed-1', path: '/a/one.jpg', fileId: 'file-one' });
    const two = makePhoto({ id: 'seed-2', path: '/moved/two.jpg', fileId: 'file-two' });
    const index = new Map([
      ['file-one', hash(0x11)],
      ['file-two', hash(0x22)],
    ]);
    const seeded = seedHashesFromIndex([one, two], index);
    expect(seeded).toBe(2);
    expect(imageHashCache.get(hashKeyOf(one))).toBe(hash(0x11));
    expect(imageHashCache.get(hashKeyOf(two))).toBe(hash(0x22));
  });

  it('没有内容指纹的照片不参与', () => {
    const photo = makePhoto({ id: 'seed-3', path: '/a/three.jpg' });
    expect(seedHashesFromIndex([photo], new Map([['file-three', hash(3)]]))).toBe(0);
    expect(imageHashCache.has(hashKeyOf(photo))).toBe(false);
  });

  it('内存里已有更新的结果时不覆盖', () => {
    const photo = makePhoto({ id: 'seed-4', path: '/a/four.jpg', fileId: 'file-four' });
    imageHashCache.set(hashKeyOf(photo), hash(0x44));
    const seeded = seedHashesFromIndex([photo], new Map([['file-four', hash(0x55)]]));
    expect(seeded).toBe(0);
    expect(imageHashCache.get(hashKeyOf(photo))).toBe(hash(0x44));
  });
});
