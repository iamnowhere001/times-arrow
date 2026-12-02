import React, { useCallback } from 'react';

/**
 * 进度条拖拽：把指针位置换算成比例并落到时间点。
 *
 * 不持有状态：`isScrubbing` / `scrubRatio` / `hoverRatio` 仍由 VideoPlayer 持有，
 * 这里只负责「指针 → 比例 → 秒」的换算与指针捕获，行为与内联时完全一致
 * （拖拽中实时预览、松手落点、指针离开只清 hover）。
 */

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
    (clientX: number, commit: boolean) => {
      const video = videoRef.current;
      const total = duration;
      const ratio = ratioFromClientX(clientX);
      setScrubRatio(ratio);
      if (!video || total <= 0) return;
      const next = ratio * total;
      setCurrentTime(next);
      if (commit) {
        try {
          video.currentTime = next;
        } catch {
          /* 极少数容器在未就绪时会抛错，忽略即可 */
        }
      }
    },
    [duration, ratioFromClientX, setCurrentTime, setScrubRatio, videoRef]
  );

  const handleTrackPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (duration <= 0) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture?.(e.pointerId);
      setIsScrubbing(true);
      setScrubRatio(ratioFromClientX(e.clientX));
      applyScrub(e.clientX, true);
    },
    [applyScrub, duration, ratioFromClientX, setIsScrubbing, setScrubRatio]
  );

  const handleTrackPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      setHoverRatio(ratioFromClientX(e.clientX));
      if (isScrubbing) applyScrub(e.clientX, true);
    },
    [applyScrub, isScrubbing, ratioFromClientX, setHoverRatio]
  );

  const handleTrackPointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!isScrubbing) return;
      e.currentTarget.releasePointerCapture?.(e.pointerId);
      applyScrub(e.clientX, true);
      setIsScrubbing(false);
    },
    [applyScrub, isScrubbing, setIsScrubbing]
  );

  return { handleTrackPointerDown, handleTrackPointerMove, handleTrackPointerUp };
}
