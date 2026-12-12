/**
 * 连拍分组 + 画质评分（视图层编排）。
 *
 * 分组依赖 dHash：先读回跨会话索引，再只对「时间 / 相机已经像连拍」的相邻对取哈希，
 * 不会为了识别连拍把整个图库解码一遍。评分随后在 320px 缩略图上后台进行（2 路并发），
 * 分数一到就更新，不阻塞分组结果先展示。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Photo } from '@/types';
import { logger } from '@/lib/logger';
import { getHashWithCache, loadHashIndex, seedHashesFromIndex } from '@/lib/media/photoHash';
import { groupBursts, type BurstGroup } from '@/lib/culling/burst';
import { peekQuality, qualityOfPhoto } from '@/lib/culling/thumbnailQuality';
import type { QualityScore } from '@/lib/culling/quality';

/** 评分并发：解码在渲染线程上，2 路足够且不会把界面挤出帧 */
const SCORE_CONCURRENCY = 2;
/**
 * 单轮评分的上限：连拍集中在少数会话里，1200 张已覆盖真实场景；
 * 超出部分退回「文件更大 → 更早」的推荐规则，不把后台解码变成电池负担。
 */
const MAX_SCORE_TARGETS = 1200;

export interface UseBurstGroupsResult {
  groups: BurstGroup[];
  /** 正在计算连拍分组（含读取哈希索引） */
  isGrouping: boolean;
  /** 正在后台计算画质分 */
  isScoring: boolean;
  /** 已完成的评分数 / 需要评分的总数 */
  scored: number;
  scoreTotal: number;
  /** 照片 id → 画质分（未算完的条目不在 Map 里） */
  scores: ReadonlyMap<string, QualityScore>;
  /** 重新分组（哈希索引已有缓存，通常很快） */
  rescan: () => void;
}

export function useBurstGroups(photos: Photo[], active: boolean): UseBurstGroupsResult {
  const [groups, setGroups] = useState<BurstGroup[]>([]);
  const [isGrouping, setIsGrouping] = useState(false);
  const [revision, setRevision] = useState(0);
  const [scores, setScores] = useState<Map<string, QualityScore>>(new Map());
  const [scored, setScored] = useState(0);
  const [isScoring, setIsScoring] = useState(false);
  const attemptedRef = useRef<Set<string>>(new Set());

  const rescan = useCallback(() => setRevision((value) => value + 1), []);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    setIsGrouping(true);

    void (async () => {
      try {
        await loadHashIndex();
        if (cancelled) return;
        // 先用跨会话索引灌一遍内存缓存，命中时分组几乎只做时间比较
        seedHashesFromIndex(photos);
        const result = await groupBursts(photos, (photo) => getHashWithCache(photo));
        if (!cancelled) setGroups(result);
      } catch (error) {
        logger.warn('连拍分组失败:', error);
        if (!cancelled) setGroups([]);
      } finally {
        if (!cancelled) setIsGrouping(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [active, photos, revision]);

  const scoreTargets = useMemo(
    () => groups.flatMap((group) => group.photos).slice(0, MAX_SCORE_TARGETS),
    [groups]
  );

  // 分组变化：重置本轮评分状态（模块级评分缓存仍然保留，命中时下面会立刻填回）
  useEffect(() => {
    attemptedRef.current = new Set();
    setScores(new Map());
    setScored(0);
  }, [groups]);

  useEffect(() => {
    if (!active || scoreTargets.length === 0) return;
    let cancelled = false;
    const pending = scoreTargets.filter(
      (photo) => !attemptedRef.current.has(photo.id) && !peekQuality(photo)
    );
    pending.forEach((photo) => attemptedRef.current.add(photo.id));

    // 已命中缓存的分数先同步填回，避免最佳推荐要等后台跑完才出现
    const cached = scoreTargets
      .map((photo) => [photo.id, peekQuality(photo)] as const)
      .filter((entry): entry is readonly [string, QualityScore] => Boolean(entry[1]));
    if (cached.length > 0) {
      setScores((previous) => {
        const next = new Map(previous);
        cached.forEach(([id, score]) => next.set(id, score));
        return next;
      });
      setScored(cached.length);
    }

    if (pending.length === 0) return;
    setIsScoring(true);

    void (async () => {
      let cursor = 0;
      let done = 0;
      const worker = async () => {
        while (!cancelled) {
          const index = cursor;
          cursor += 1;
          if (index >= pending.length) return;
          const photo = pending[index];
          // eslint-disable-next-line no-await-in-loop
          const score = await qualityOfPhoto(photo);
          if (cancelled) return;
          done += 1;
          if (score) {
            setScores((previous) => {
              const next = new Map(previous);
              next.set(photo.id, score);
              return next;
            });
          }
          if (done % 4 === 0) setScored(cached.length + done);
        }
      };
      await Promise.all(
        Array.from({ length: Math.min(SCORE_CONCURRENCY, pending.length) }, () => worker())
      );
      if (!cancelled) setScored(cached.length + done);
    })().finally(() => {
      if (!cancelled) setIsScoring(false);
    });

    return () => {
      cancelled = true;
    };
  }, [active, scoreTargets]);

  return {
    groups,
    isGrouping,
    isScoring,
    scored,
    scoreTotal: scoreTargets.length,
    scores,
    rescan,
  };
}
