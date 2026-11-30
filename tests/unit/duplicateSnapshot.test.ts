import { describe, expect, it } from 'vitest';
import type { DuplicateGroup, Photo } from '@/types';
import {
  MAX_SNAPSHOT_GROUPS,
  buildScanSnapshot,
  describeScanSnapshot,
  normalizeScanSnapshot,
  rehydrateScanSnapshot,
} from '@/lib/duplicate/snapshot';
import { makePhoto } from './fixtures';

/**
 * 结果快照（F27）。
 *
 * 快照是「重启后还能说清上次扫到哪」的唯一凭据，因此它必须做到：
 *   1. 只认内容指纹 —— 改名 / 移动不影响，删掉就诚实地少一组；
 *   2. 容量有界 —— 一份大库结果不能把 config.json 撑到写不进去；
 *   3. 坏配置整份作废 —— 不做「猜一半」，避免摘要数字骗人。
 */

const photo = (id: string, fileId: string): Photo =>
  makePhoto({ id, fileId, name: `${id}.jpg`, path: `/库/${id}.jpg` });

const group = (
  kind: DuplicateGroup['kind'],
  photos: Photo[],
  min = kind === 'similar' ? 90 : 100
): DuplicateGroup => ({
  kind,
  minSimilarity: min,
  photos,
});

describe('快照生成', () => {
  it('组与成员都按内容指纹保存，参数一并记下', () => {
    const snapshot = buildScanSnapshot({
      groups: [group('identical', [photo('a', 'fa'), photo('b', 'fb')])],
      similarity: 92,
      scope: 'sameFolder',
      exactOnly: false,
      scanned: 120,
      finishedAt: 1000,
    });

    expect(snapshot).toMatchObject({
      finishedAt: 1000,
      similarity: 92,
      scope: 'sameFolder',
      exactOnly: false,
      scanned: 120,
    });
    expect(snapshot.groups).toEqual([
      { kind: 'identical', minSimilarity: 100, fileIds: ['fa', 'fb'] },
    ]);
    expect(snapshot.truncated).toBeUndefined();
  });

  it('成员缺内容指纹时整组不存，并标记为不完整', () => {
    const degraded = makePhoto({ id: 'drag', name: '拖放.jpg' });
    const snapshot = buildScanSnapshot({
      groups: [group('similar', [photo('a', 'fa'), degraded])],
      similarity: 90,
      scope: 'all',
      exactOnly: false,
      scanned: 10,
    });
    expect(snapshot.groups).toHaveLength(0);
    expect(snapshot.truncated).toBe(true);
  });

  it('组数超上限时保留前若干组，并明确标记 truncated', () => {
    const groups = Array.from({ length: MAX_SNAPSHOT_GROUPS + 3 }, (_, i) =>
      group('similar', [photo(`a${i}`, `fa${i}`), photo(`b${i}`, `fb${i}`)])
    );
    const snapshot = buildScanSnapshot({
      groups,
      similarity: 90,
      scope: 'all',
      exactOnly: false,
      scanned: 1000,
    });
    expect(snapshot.groups).toHaveLength(MAX_SNAPSHOT_GROUPS);
    expect(snapshot.truncated).toBe(true);
  });

  it('一组都没有时仍返回摘要，让界面能说「上次 0 组」', () => {
    const snapshot = buildScanSnapshot({
      groups: [],
      similarity: 90,
      scope: 'all',
      exactOnly: true,
      scanned: 8,
    });
    expect(snapshot.groups).toEqual([]);
    expect(describeScanSnapshot(snapshot)).toContain('没有找到重复');
  });
});

describe('快照还原', () => {
  it('按内容指纹接回照片，并恢复排序与推荐项', () => {
    const snapshot = buildScanSnapshot({
      groups: [
        group('similar', [
          { ...photo('later', 'fl'), dateCreated: 2000 },
          { ...photo('earlier', 'fe'), dateCreated: 1000 },
        ]),
      ],
      similarity: 90,
      scope: 'all',
      exactOnly: false,
      scanned: 4,
    });

    const { groups, recovered, missing } = rehydrateScanSnapshot(snapshot, [
      { ...photo('later', 'fl'), dateCreated: 2000 },
      { ...photo('earlier', 'fe'), dateCreated: 1000 },
    ]);
    expect(recovered).toBe(1);
    expect(missing).toBe(0);
    expect(groups[0].photos.map((p) => p.id)).toEqual(['earlier', 'later']);
    expect(groups[0].photos[0].isRecommended).toBe(true);
    expect(groups[0].minSimilarity).toBe(90);
  });

  it('照片已不在图库时如实减少组数，不凭空造组', () => {
    const snapshot = buildScanSnapshot({
      groups: [group('identical', [photo('a', 'fa'), photo('b', 'fb')])],
      similarity: 90,
      scope: 'all',
      exactOnly: false,
      scanned: 2,
    });
    const { groups, recovered, missing } = rehydrateScanSnapshot(snapshot, [photo('a', 'fa')]);
    expect(groups).toHaveLength(0);
    expect(recovered).toBe(0);
    expect(missing).toBe(1);
  });
});

describe('坏配置容错', () => {
  it('缺字段 / 类型不对 / 成员不足两张的组都被安全丢弃', () => {
    expect(normalizeScanSnapshot(null)).toBeNull();
    expect(normalizeScanSnapshot({ groups: [] })).toBeNull(); // 缺 finishedAt
    const normalized = normalizeScanSnapshot({
      finishedAt: 1000,
      similarity: 95,
      scope: 'selected',
      exactOnly: true,
      scanned: 12,
      groups: [
        { kind: 'identical', minSimilarity: 100, fileIds: ['f1', 'f2'] },
        { kind: 'unknown', minSimilarity: 100, fileIds: ['f3', 'f4'] },
        { kind: 'similar', fileIds: ['f5'] },
        'not-a-group',
      ],
    });
    expect(normalized?.groups).toHaveLength(1);
    expect(normalized).toMatchObject({ similarity: 95, scope: 'selected', exactOnly: true });
  });

  it('摘要句子把参数与规模写清楚，不只是一个数字', () => {
    const snapshot = buildScanSnapshot({
      groups: [group('similar', [photo('a', 'fa'), photo('b', 'fb'), photo('c', 'fc')])],
      similarity: 88,
      scope: 'all',
      exactOnly: false,
      scanned: 300,
      finishedAt: new Date(2026, 10, 30, 10).getTime(),
    });
    const text = describeScanSnapshot(snapshot);
    expect(text).toContain('300');
    expect(text).toContain('相似度 ≥ 88%');
    expect(text).toContain('1 组');
    expect(text).toContain('可清理 2 张');
  });
});
