/**
 * 连拍分组 + 画质评分（视图层编排）。
 *
 * 分组依赖 dHash：先读回跨会话索引，再由 `planBursts` 只挑出「时间 / 相机 / 尺寸
 * 已经像连拍」的候选照片，交给 `resolveBurstHashes` 走缩略图 / 主进程缓存的批量
 * 哈希管线并发计算 —— 不为识别连拍把整个图库的原图解码一遍。
 *
 * 评分随后在 320px 缩略图上后台进行（4 路并发、low 优先级），分数按时间片批量
 * 合并进状态，不阻塞分组结果先展示，也不会每出一张分就重渲染整页。
 */

import { startTransition, useCallback, useEffect, useMemo, useState } from 'react';
import type { Photo } from '@/types';
import { logger } from '@/lib/logger';
import { loadHashIndex, seedHashesFromIndex } from '@/lib/media/photoHash';
import { buildBurstGroups, planBursts, type BurstGroup } from '@/lib/culling/burst';
import { resolveBurstHashes } from '@/lib/culling/burstHashes';
import { clearQualityFailures, peekQuality, qualityOfPhoto } from '@/lib/culling/thumbnailQuality';
import type { QualityScore } from '@/lib/culling/quality';

/** 评分并发：解码在浏览器工作线程，4 路足够吃满且不会把界面挤出帧 */
const SCORE_CONCURRENCY = 4;
/**
 * 单轮评分的上限：连拍集中在少数会话里，1200 张已覆盖真实场景；
 * 超出部分退回「文件更大 → 更早」的推荐规则，不把后台解码变成电池负担。
 */
const MAX_SCORE_TARGETS = 1200;
/** 评分状态合并间隔：每出一张分就 setState 会让整页每秒重渲染几十次 */
const SCORE_FLUSH_INTERVAL_MS = 100;
/** 连拍识别进度最多每 8 张汇报一次，避免进度条更新本身成为渲染负担 */
const GROUP_PROGRESS_STEP = 8;

export interface BurstGroupingProgress {
  done: number;
  total: number;
}

export interface UseBurstGroupsResult {
  groups: BurstGroup[];
  /** 正在计算连拍分组（含读取哈希索引） */
  isGrouping: boolean;
  /** 分组阶段的哈希进度；未在分组或无需解码时为 null */
  groupingProgress: BurstGroupingProgress | null;
  /** 分组失败时的提示文案（成功 / 空结果时为 null） */
  error: string | null;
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
  const [groupingProgress, setGroupingProgress] = useState<BurstGroupingProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [scores, setScores] = useState<Map<string, QualityScore>>(() => new Map());
  const [scored, setScored] = useState(0);
  const [scoreTotal, setScoreTotal] = useState(0);
  const [isScoring, setIsScoring] = useState(false);

  const rescan = useCallback(() => {
    // 显式重试：清掉上一轮的失败记忆，之前解不出来的照片再试一次
    clearQualityFailures();
    setRevision((value) => value + 1);
  }, []);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    setIsGrouping(true);
    setError(null);
    setGroupingProgress(null);

    void (async () => {
      try {
        const plan = planBursts(photos);
        if (plan.hashTargets.length === 0) {
          if (!cancelled) setGroups([]);
          return;
        }
        await loadHashIndex();
        if (cancelled) return;
        // 只把候选照片从跨会话索引灌进内存缓存，命中时分组几乎只做时间比较
        seedHashesFromIndex(plan.hashTargets);
        let lastReported = -1;
        const hashes = await resolveBurstHashes(plan.hashTargets, {
          shouldCancel: () => cancelled,
          onProgress: (done, total) => {
            if (cancelled) return;
            if (done !== total && done - lastReported < GROUP_PROGRESS_STEP) return;
            lastReported = done;
            setGroupingProgress({ done, total });
          },
        });
        if (cancelled) return;
        setGroups(buildBurstGroups(plan, hashes));
      } catch (err) {
        logger.warn('连拍分组失败:', err);
        if (!cancelled) {
          setGroups([]);
          setError('连拍识别失败，请重试');
        }
      } finally {
        if (!cancelled) {
          setIsGrouping(false);
          setGroupingProgress(null);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [active, photos, revision]);

  const scoreTargets = useMemo(() => {
    const targets: Photo[] = [];
    for (const group of groups) {
      for (const photo of group.photos) {
        if (targets.length >= MAX_SCORE_TARGETS) return targets;
        targets.push(photo);
      }
    }
    return targets;
  }, [groups]);

  // 分组变化：重置本轮评分状态（模块级评分缓存仍然保留，命中时下面会立刻填回）
  useEffect(() => {
    if (!active || scoreTargets.length === 0) {
      setScores(new Map());
      setScored(0);
      setScoreTotal(0);
      setIsScoring(false);
      return;
    }

    const initial = new Map<string, QualityScore>();
    const pending: Photo[] = [];
    for (const photo of scoreTargets) {
      const cached = peekQuality(photo);
      if (cached) initial.set(photo.id, cached);
      else pending.push(photo);
    }
    // 已命中缓存的分数一次性同步填回，避免最佳推荐要等后台跑完才出现
    setScores(initial);
    setScored(initial.size);
    setScoreTotal(scoreTargets.length);
    if (pending.length === 0) {
      setIsScoring(false);
      return;
    }

    setIsScoring(true);
    let cancelled = false;
    const controller = new AbortController();
    const batch = new Map<string, QualityScore>();
    let done = 0;
    let flushTimer: ReturnType<typeof setTimeout> | null = null;
    let lastFlush = 0;

    const flush = () => {
      if (flushTimer !== null) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
      if (cancelled) return;
      lastFlush = Date.now();
      if (batch.size > 0) {
        const entries = new Map(batch);
        batch.clear();
        // 分数更新不是紧急渲染：用 transition 让用户滚动 / 点击仍能插队
        startTransition(() => {
          setScores((previous) => {
            const next = new Map(previous);
            entries.forEach((value, id) => next.set(id, value));
            return next;
          });
        });
      }
      setScored(initial.size + done);
    };

    const scheduleFlush = (immediate: boolean) => {
      if (cancelled) return;
      const elapsed = Date.now() - lastFlush;
      if (immediate || elapsed >= SCORE_FLUSH_INTERVAL_MS) {
        flush();
        return;
      }
      if (flushTimer !== null) return;
      flushTimer = setTimeout(flush, SCORE_FLUSH_INTERVAL_MS - elapsed);
    };

    let cursor = 0;
    const worker = async () => {
      while (!cancelled) {
        const index = cursor;
        cursor += 1;
        if (index >= pending.length) return;
        const photo = pending[index];
        const score = await qualityOfPhoto(photo, { signal: controller.signal });
        if (cancelled) return;
        done += 1;
        if (score) batch.set(photo.id, score);
        scheduleFlush(done === pending.length);
      }
    };

    void Promise.all(
      Array.from({ length: Math.min(SCORE_CONCURRENCY, pending.length) }, () => worker())
    ).finally(() => {
      if (cancelled) return;
      flush();
      setIsScoring(false);
    });

    return () => {
      cancelled = true;
      controller.abort();
      if (flushTimer !== null) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
    };
  }, [active, scoreTargets]);

  return {
    groups,
    isGrouping,
    groupingProgress,
    error,
    isScoring,
    scored,
    scoreTotal,
    scores,
    rescan,
  };
}
