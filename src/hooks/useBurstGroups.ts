/**
 * 连拍分组 + 画质评分（视图层编排）。
 *
 * 分组依赖 dHash：先读回跨会话索引，再由 `planBursts` 只挑出「时间 / 相机 / 尺寸
 * 已经像连拍」的候选照片，交给 `resolveBurstHashes` 走缩略图 / 主进程缓存的批量
 * 哈希管线并发计算 —— 不为识别连拍把整个图库的原图解码一遍。
 *
 * 评分拆成独立 hook，只评当前已渲染出来的连拍组（4 路并发、low 优先级），
 * 分数按时间片批量合并进状态；用户往下滚、加载更多组时再继续评下一批。
 * 这样 1500 组的大库不会在进入页面时把几千张缩略图一次性塞进队列，
 * 也不会出现「前 1200 张评完了、后面的永远显示未评分」的半截状态。
 */

import { startTransition, useCallback, useEffect, useState } from 'react';
import type { Photo } from '@/types';
import { logger } from '@/lib/logger';
import { loadHashIndex, seedHashesFromIndex } from '@/lib/media/photoHash';
import { buildBurstGroups, planBursts, type BurstGroup } from '@/lib/culling/burst';
import { resolveBurstHashes } from '@/lib/culling/burstHashes';
import { clearQualityFailures, peekQuality, qualityOfPhoto } from '@/lib/culling/thumbnailQuality';
import type { QualityScore } from '@/lib/culling/quality';

/** 评分并发：解码在浏览器工作线程，4 路足够吃满且不会把界面挤出帧 */
const SCORE_CONCURRENCY = 4;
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
  /** 重新分组（哈希索引已有缓存，通常很快） */
  rescan: () => void;
}

export function useBurstGroups(photos: Photo[], active: boolean): UseBurstGroupsResult {
  const [groups, setGroups] = useState<BurstGroup[]>([]);
  const [isGrouping, setIsGrouping] = useState(false);
  const [groupingProgress, setGroupingProgress] = useState<BurstGroupingProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);

  const rescan = useCallback(() => {
    // 显式重新识别也清掉评分失败记忆：分组重算后评分范围会再次排队，失败的照片可顺带重试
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

  return { groups, isGrouping, groupingProgress, error, rescan };
}

export interface UseBurstScoresResult {
  /** 照片 id → 画质分（当前评分范围内已出分的条目） */
  scores: ReadonlyMap<string, QualityScore>;
  /** 正在后台计算画质分 */
  isScoring: boolean;
  /** 已处理（成功或失败）的评分数 / 本轮评分总数 */
  scored: number;
  scoreTotal: number;
  /** 无法解码评分的照片 id，用于卡片显示「无法评分」与顶部重试入口 */
  failedIds: ReadonlySet<string>;
  /** 清空失败记忆并重试当前范围内失败的条目 */
  retryFailed: () => void;
}

/**
 * 连拍画质评分：只处理传入的照片（视图层传当前可见组展开后的照片）。
 * 范围变化时从模块级缓存恢复已有分数，只对还没分的新照片排队，不会重复解码。
 */
export function useBurstScores(
  scopePhotos: readonly Photo[],
  active: boolean
): UseBurstScoresResult {
  const [scores, setScores] = useState<Map<string, QualityScore>>(() => new Map());
  const [failedIds, setFailedIds] = useState<Set<string>>(() => new Set());
  const [scored, setScored] = useState(0);
  const [scoreTotal, setScoreTotal] = useState(0);
  const [isScoring, setIsScoring] = useState(false);
  const [revision, setRevision] = useState(0);

  const retryFailed = useCallback(() => {
    // 显式重试：清掉失败记忆，让之前解不出来的照片再试一次
    clearQualityFailures();
    setRevision((value) => value + 1);
  }, []);

  useEffect(() => {
    if (!active || scopePhotos.length === 0) {
      setScores(new Map());
      setFailedIds(new Set());
      setScored(0);
      setScoreTotal(0);
      setIsScoring(false);
      return;
    }

    const unique: Photo[] = [];
    const seen = new Set<string>();
    for (const photo of scopePhotos) {
      if (seen.has(photo.id)) continue;
      seen.add(photo.id);
      unique.push(photo);
    }

    const initial = new Map<string, QualityScore>();
    const pending: Photo[] = [];
    for (const photo of unique) {
      const cached = peekQuality(photo);
      if (cached) initial.set(photo.id, cached);
      else pending.push(photo);
    }

    // 已命中缓存的分数一次性同步填回，避免最佳推荐要等后台跑完才出现
    setScores(initial);
    setFailedIds(new Set());
    setScored(initial.size);
    setScoreTotal(unique.length);
    if (pending.length === 0) {
      setIsScoring(false);
      return;
    }

    setIsScoring(true);
    let cancelled = false;
    const controller = new AbortController();
    const batch = new Map<string, QualityScore>();
    const failedBatch = new Set<string>();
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
      if (batch.size > 0 || failedBatch.size > 0) {
        const entries = new Map(batch);
        batch.clear();
        const failures = new Set(failedBatch);
        failedBatch.clear();
        // 分数更新不是紧急渲染：用 transition 让用户滚动 / 点击仍能插队
        startTransition(() => {
          setScores((previous) => {
            const next = new Map(previous);
            entries.forEach((value, id) => next.set(id, value));
            return next;
          });
          setFailedIds((previous) => {
            const next = new Set(previous);
            failures.forEach((id) => next.add(id));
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
        else failedBatch.add(photo.id);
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
  }, [active, scopePhotos, revision]);

  return { scores, isScoring, scored, scoreTotal, failedIds, retryFailed };
}
