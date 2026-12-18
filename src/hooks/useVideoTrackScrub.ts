import React, { useCallback, useEffect, useRef } from 'react';

/**
 * 进度条拖拽：把指针位置换算成比例并落到时间点。
 *
 * 不持有 React 状态：`isScrubbing` / `scrubRatio` / `hoverRatio` 仍由 VideoPlayer 持有，
 * 这里只负责「指针 → 比例 → 秒」的换算、指针捕获与**节流 seek**。
 *
 * 拖拽时每次 pointermove 都直接写 `video.currentTime` 会让解码器不停重新定位
 * （大文件尤其明显，画面一格一卡）；这里把实时预览限制在约 80ms 一次，
 * 松手时再落一次精确时间点，既保留实时画面，也不让拖动本身变成技术瓶颈。
 */

/** 拖拽中途实时 seek 的最小间隔（毫秒） */
const LIVE_SEEK_INTERVAL = 80;

interface VideoTrackScrubOptions {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  trackRef: React.RefObject<HTMLDivElement | null>;
  /** 有效时长（元数据未到时可能来自已探测的元数据） */
  duration: number;
  isScrubbing: boolean;
  setCurrentTime: React.Dispatch<React.SetStateAction<number>>;
  setIsScrubbing: React.Dispatch<React.SetStateAction<boolean>>;
  setScrubRatio: React.Dispatch<React.SetStateAction<number>>;
  setHoverRatio: React.Dispatch<React.SetStateAction<number | null>>;
}

export function useVideoTrackScrub({
  videoRef,
  trackRef,
  duration,
  isScrubbing,
  setCurrentTime,
  setIsScrubbing,
  setScrubRatio,
  setHoverRatio,
}: VideoTrackScrubOptions) {
  const lastSeekAtRef = useRef(0);
  const pendingSeekRef = useRef<number | null>(null);
  const pendingTimerRef = useRef<number | null>(null);

  const clearPendingSeek = useCallback(() => {
    if (pendingTimerRef.current !== null) {
      window.clearTimeout(pendingTimerRef.current);
      pendingTimerRef.current = null;
    }
    pendingSeekRef.current = null;
  }, []);

  useEffect(() => clearPendingSeek, [clearPendingSeek]);

  const commitSeek = useCallback((video: HTMLVideoElement, time: number) => {
    try {
      video.currentTime = time;
    } catch {
      /* 极少数容器在未就绪时会抛错，忽略即可 */
    }
    lastSeekAtRef.current = performance.now();
  }, []);

  /** 拖拽中的实时预览 seek：立即执行或在间隔结束后补发最后一个位置 */
  const previewSeek = useCallback(
    (time: number) => {
      const video = videoRef.current;
      if (!video) return;
      const elapsed = performance.now() - lastSeekAtRef.current;
      if (elapsed >= LIVE_SEEK_INTERVAL) {
        clearPendingSeek();
        commitSeek(video, time);
        return;
      }
      pendingSeekRef.current = time;
      if (pendingTimerRef.current !== null) return;
      pendingTimerRef.current = window.setTimeout(() => {
        pendingTimerRef.current = null;
        const value = pendingSeekRef.current;
        pendingSeekRef.current = null;
        const current = videoRef.current;
        if (value !== null && current) commitSeek(current, value);
      }, LIVE_SEEK_INTERVAL - elapsed);
    },
    [clearPendingSeek, commitSeek, videoRef]
  );

  const ratioFromClientX = useCallback(
    (clientX: number): number => {
      const el = trackRef.current;
      if (!el) return 0;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return 0;
      return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    },
    [trackRef]
  );

  /** 拖拽过程中实时预览位置；松手时落到精确时间点 */
  const applyScrub = useCallback(
    (clientX: number, mode: 'commit' | 'preview') => {
      const video = videoRef.current;
      const total = duration;
      const ratio = ratioFromClientX(clientX);
      setScrubRatio(ratio);
      if (!video || total <= 0) return;
      const next = ratio * total;
      setCurrentTime(next);
      if (mode === 'commit') {
        clearPendingSeek();
        commitSeek(video, next);
      } else {
        previewSeek(next);
      }
    },
    [
      clearPendingSeek,
      commitSeek,
      duration,
      previewSeek,
      ratioFromClientX,
      setCurrentTime,
      setScrubRatio,
      videoRef,
    ]
  );

  const handleTrackPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (duration <= 0) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture?.(e.pointerId);
      setIsScrubbing(true);
      setScrubRatio(ratioFromClientX(e.clientX));
      applyScrub(e.clientX, 'commit');
    },
    [applyScrub, duration, ratioFromClientX, setIsScrubbing, setScrubRatio]
  );

  const handleTrackPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      setHoverRatio(ratioFromClientX(e.clientX));
      if (isScrubbing) applyScrub(e.clientX, 'preview');
    },
    [applyScrub, isScrubbing, ratioFromClientX, setHoverRatio]
  );

  const handleTrackPointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!isScrubbing) return;
      e.currentTarget.releasePointerCapture?.(e.pointerId);
      applyScrub(e.clientX, 'commit');
      setIsScrubbing(false);
    },
    [applyScrub, isScrubbing, setIsScrubbing]
  );

  return { handleTrackPointerDown, handleTrackPointerMove, handleTrackPointerUp };
}
