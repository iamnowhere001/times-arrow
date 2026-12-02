import React, { useCallback } from 'react';
import { Photo } from '@/types';
import { reportVideoMetaFromElement, videoMetaKeyOf } from '@/lib/media/videoMeta';
import { bufferedEndAt } from '@/lib/media/videoBuffered';
import { describeMediaError } from '@/lib/media/videoErrors';

/**
 * `<video>` 事件的适配器：把 DOM 事件翻译成播放器状态。
 *
 * 这里**不持有任何状态**，只是把父组件传入的 setter 接到元素事件上；
 * 事件的先后顺序、状态字段与原来在 VideoPlayer 内联时完全一致，
 * 拆出来只是为了给渲染与手势逻辑腾出可读空间。
 */

interface VideoMediaEventsOptions {
  photo: Photo;
  volume: number;
  muted: boolean;
  rate: number;
  isScrubbing: boolean;
  /** 文件名暗示可能无法解码（如 HEVC）：错误原因里追加「可尝试用系统播放器」 */
  playbackUncertain: boolean;
  setStatus: React.Dispatch<React.SetStateAction<'loading' | 'ready' | 'error'>>;
  setErrorReason: React.Dispatch<React.SetStateAction<string>>;
  setDuration: React.Dispatch<React.SetStateAction<number>>;
  setMediaSize: React.Dispatch<React.SetStateAction<{ width: number; height: number }>>;
  setBufferedEnd: React.Dispatch<React.SetStateAction<number>>;
  setCurrentTime: React.Dispatch<React.SetStateAction<number>>;
  /** 关掉缓冲指示（含清除延时定时器） */
  hideBuffering: () => void;
}

export function useVideoMediaEvents({
  photo,
  volume,
  muted,
  rate,
  isScrubbing,
  playbackUncertain,
  setStatus,
  setErrorReason,
  setDuration,
  setMediaSize,
  setBufferedEnd,
  setCurrentTime,
  hideBuffering,
}: VideoMediaEventsOptions) {
  const handleLoadedMetadata = useCallback(
    (e: React.SyntheticEvent<HTMLVideoElement>) => {
      const video = e.currentTarget;
      reportVideoMetaFromElement(videoMetaKeyOf(photo), video);
      if (Number.isFinite(video.duration) && video.duration > 0) setDuration(video.duration);
      setMediaSize({ width: video.videoWidth, height: video.videoHeight });
      // 恢复音量 / 静音 / 倍速（元数据就绪后元素才可安全配置）。
      // 必须用**当前 state**，不能用 prefs：`prefs` 是 useMemo(loadPrefs, [])，
      // 只在挂载时读一次；用它会把用户在上一段视频里调好的音量与倍速
      // 覆盖回应用启动时的值（深夜戴耳机时尤其刺耳）。
      video.volume = volume;
      video.muted = muted;
      video.playbackRate = rate;
    },
    [photo, volume, muted, rate, setDuration, setMediaSize]
  );

  const handleProgress = useCallback(
    (e: React.SyntheticEvent<HTMLVideoElement>) => {
      const end = bufferedEndAt(e.currentTarget);
      if (end !== null) setBufferedEnd(end);
    },
    [setBufferedEnd]
  );

  const handleTimeUpdate = useCallback(
    (e: React.SyntheticEvent<HTMLVideoElement>) => {
      if (!isScrubbing) setCurrentTime(e.currentTarget.currentTime);
    },
    [isScrubbing, setCurrentTime]
  );

  const handleError = useCallback(
    (e: React.SyntheticEvent<HTMLVideoElement>) => {
      hideBuffering();
      setStatus('error');
      const code = e.currentTarget.error?.code;
      setErrorReason(
        code === 4 && playbackUncertain
          ? `${describeMediaError(code)}，可尝试用系统播放器打开`
          : describeMediaError(code)
      );
    },
    [hideBuffering, playbackUncertain, setStatus, setErrorReason]
  );

  return { handleLoadedMetadata, handleProgress, handleTimeUpdate, handleError };
}
