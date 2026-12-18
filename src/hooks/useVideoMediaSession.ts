import { useEffect } from 'react';
import type { Photo } from '@/types';

/**
 * 把视频播放接到系统媒体会话（macOS「正在播放」/ 键盘媒体键）。
 *
 * 除了系统媒体键，它还能让 macOS 通知中心 / 控制中心显示当前文件名、封面与进度，
 * 用户切到别的应用后依然能暂停、快进、跳到下一段 —— 这是纯本地能力，
 * 不发起任何网络请求；系统不支持时全部静默跳过。
 */

/** 系统媒体键一次快进 / 快退的秒数 */
const MEDIA_SEEK_STEP = 10;

const MEDIA_ACTIONS = [
  'play',
  'pause',
  'seekbackward',
  'seekforward',
  'seekto',
  'nexttrack',
  'previoustrack',
  'stop',
] as const;

interface UseVideoMediaSessionOptions {
  photo: Photo;
  posterSrc: string | null;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  isPlaying: boolean;
  duration: number;
  rate: number;
  currentTime: number;
  onPlay: () => void;
  onPause: () => void;
  onSeekTo: (seconds: number) => void;
  onSeekBy: (seconds: number) => void;
  onNext?: () => void;
  onPrev?: () => void;
}

const canUseMediaSession = (): boolean =>
  typeof navigator !== 'undefined' && 'mediaSession' in navigator;

export function useVideoMediaSession({
  photo,
  posterSrc,
  videoRef,
  isPlaying,
  duration,
  rate,
  currentTime,
  onPlay,
  onPause,
  onSeekTo,
  onSeekBy,
  onNext,
  onPrev,
}: UseVideoMediaSessionOptions): void {
  /* 元数据：文件名 + 应用名 + 首帧封面 */
  useEffect(() => {
    if (!canUseMediaSession()) return;
    try {
      const artwork = posterSrc
        ? [
            {
              src: posterSrc,
              ...(posterSrc.startsWith('data:image/')
                ? {
                    type:
                      posterSrc.slice('data:image/'.length, posterSrc.indexOf(';')) || 'image/jpeg',
                  }
                : {}),
            },
          ]
        : [];
      navigator.mediaSession.metadata = new MediaMetadata({
        title: photo.name,
        album: '显影',
        artwork,
      });
    } catch {
      /* 系统媒体会话不可用时不影响播放 */
    }
  }, [photo.name, posterSrc]);

  /* 媒体键动作：播放 / 暂停 / 快进快退 / 拖动 / 上一段下一段 */
  useEffect(() => {
    if (!canUseMediaSession()) return;
    const session = navigator.mediaSession;
    const setHandler = (
      action: (typeof MEDIA_ACTIONS)[number],
      handler: MediaSessionActionHandler | null
    ) => {
      try {
        session.setActionHandler(action, handler);
      } catch {
        /* 某些动作系统不支持，忽略即可 */
      }
    };

    setHandler('play', () => onPlay());
    setHandler('pause', () => onPause());
    setHandler('seekbackward', (details) => {
      onSeekBy(-(details.seekOffset ?? MEDIA_SEEK_STEP));
    });
    setHandler('seekforward', (details) => {
      onSeekBy(details.seekOffset ?? MEDIA_SEEK_STEP);
    });
    setHandler('seekto', (details) => {
      if (typeof details.seekTime === 'number') onSeekTo(details.seekTime);
    });
    setHandler('nexttrack', onNext ? () => onNext() : null);
    setHandler('previoustrack', onPrev ? () => onPrev() : null);
    setHandler('stop', () => onPause());

    return () => {
      for (const action of MEDIA_ACTIONS) setHandler(action, null);
    };
  }, [onPlay, onPause, onSeekTo, onSeekBy, onNext, onPrev]);

  /* 播放状态：控制中心显示的播放 / 暂停图标 */
  useEffect(() => {
    if (!canUseMediaSession()) return;
    try {
      navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
    } catch {
      /* 忽略 */
    }
  }, [isPlaying]);

  /* 进度：暂停时随 seek 立即更新，播放中每秒更新一次即可 */
  const pausedPosition = isPlaying ? -1 : currentTime;
  useEffect(() => {
    if (!canUseMediaSession() || typeof navigator.mediaSession.setPositionState !== 'function') {
      return;
    }
    const update = () => {
      const video = videoRef.current;
      const total =
        video && Number.isFinite(video.duration) && video.duration > 0 ? video.duration : duration;
      if (!(total > 0)) return;
      const position = video ? video.currentTime : pausedPosition;
      try {
        navigator.mediaSession.setPositionState({
          duration: total,
          playbackRate: rate > 0 ? rate : 1,
          position: Math.min(total, Math.max(0, position)),
        });
      } catch {
        /* 参数越界等情况下忽略，不影响播放 */
      }
    };
    update();
    if (!isPlaying) return;
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [isPlaying, duration, rate, pausedPosition, videoRef]);

  /* 离开播放器时清掉系统媒体会话，避免控制中心停留在旧视频上 */
  useEffect(
    () => () => {
      if (!canUseMediaSession()) return;
      try {
        navigator.mediaSession.metadata = null;
        navigator.mediaSession.playbackState = 'none';
        for (const action of MEDIA_ACTIONS) {
          navigator.mediaSession.setActionHandler(action, null);
        }
      } catch {
        /* 忽略 */
      }
    },
    []
  );
}
