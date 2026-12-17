import React, { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Photo } from '@/types';
import { audioPlaybackOutlook } from '@/lib/media/mediaTypes';
import { adjacentAudioTrack, audioTrackIndex } from '@/lib/media/audioPlaylist';
import { describeMediaError } from '@/lib/media/videoErrors';
import { formatClock } from '@/lib/format/videoClock';
import { openWithSystem } from '@/services/fileService';
import { useThumbnailSrc } from '@/hooks/useThumbnailSrc';
import { useAudioTags } from '@/hooks/useAudioTags';
import { loadPrefs, savePrefs } from './videoPrefs';

/**
 * 全屏预览里的音频播放器。
 *
 * 与 `VideoPlayer` 分开实现，理由不是「懒」：
 * - 视频那套的价值在画面（1:1 像素、平移、全屏、PiP），音频一条都用不上；
 * - 音频真正需要的是**可读性**：封面、曲目、艺术家、一条拖得准的进度条。
 * 硬把两者塞进一个组件，只会让视频那 700 行里再长出十几个 `if (isAudio)`。
 *
 * 音量 / 循环偏好与视频共用 `videoPrefs`：用户调过一次音量，看视频和听音乐都该记住。
 */

export interface AudioPlayerHandle {
  togglePlay: () => void;
  /** 相对当前位置快进 / 快退（秒，正数前进） */
  seekBy: (seconds: number) => void;
  /** 调整音量（正负皆可，内部钳制到 0–1） */
  nudgeVolume: (delta: number) => void;
  toggleMute: () => void;
}

interface AudioPlayerProps {
  photo: Photo;
  /** 同文件夹音频的播放列表（含当前曲目）；不传时按单曲处理 */
  playlist?: Photo[];
  /** 切到列表里的另一首（由外层更新当前照片） */
  onSelectTrack?: (photo: Photo) => void;
  onRevealInFinder?: () => void;
  controlRef?: React.Ref<AudioPlayerHandle>;
}

/** 封面呈现尺寸：取最大档缩略图，再放大到面板宽度也不会糊 */
const COVER_SIZE = 1024;

const AudioPlayer: React.FC<AudioPlayerProps> = ({
  photo,
  playlist,
  onSelectTrack,
  onRevealInFinder,
  controlRef,
}) => {
  const tracks = playlist && playlist.length > 0 ? playlist : [photo];
  const trackIndex = audioTrackIndex(tracks, photo);
  const previousTrack = adjacentAudioTrack(tracks, photo, -1);
  const nextTrack = adjacentAudioTrack(tracks, photo, 1);
  const prefs = useRef(loadPrefs()).current;
  const audioRef = useRef<HTMLAudioElement>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorReason, setErrorReason] = useState('');
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(photo.duration ?? 0);
  const [volume, setVolume] = useState(prefs.volume);
  const [muted, setMuted] = useState(prefs.muted);
  const [loop, setLoop] = useState(prefs.loop);

  const coverSrc = useThumbnailSrc(photo, COVER_SIZE);
  const { tags } = useAudioTags(photo, true);
  const outlook = audioPlaybackOutlook(photo.name);

  /** 偏好落盘：与视频共用同一份 setPrefs */
  useEffect(() => {
    savePrefs({ volume, muted, rate: 1, loop, quality: 'fit' });
  }, [volume, muted, loop]);

  /** 换曲时复位这一段的播放状态（音量 / 静音 / 循环属于偏好，跨曲保留） */
  useEffect(() => {
    setStatus('loading');
    setErrorReason('');
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(photo.duration ?? 0);
  }, [photo.id, photo.duration]);

  const togglePlay = useCallback(() => {
    const el = audioRef.current;
    if (!el) return;
    if (el.paused || el.ended) {
      if (el.ended) el.currentTime = 0;
      void el.play().catch(() => {
        /* 自动播放被拦截或编码不支持：保持暂停，由界面提示 */
      });
    } else {
      el.pause();
    }
  }, []);

  const seekTo = useCallback((seconds: number) => {
    const el = audioRef.current;
    if (!el) return;
    const total = Number.isFinite(el.duration) ? el.duration : 0;
    const next = Math.min(Math.max(0, seconds), total > 0 ? total : seconds);
    el.currentTime = next;
    setCurrentTime(next);
  }, []);

  const seekBy = useCallback(
    (seconds: number) => {
      const el = audioRef.current;
      if (!el) return;
      seekTo(el.currentTime + seconds);
    },
    [seekTo]
  );

  const applyVolume = useCallback((value: number) => {
    const el = audioRef.current;
    if (!el) return;
    const next = Math.min(1, Math.max(0, value));
    el.volume = next;
    if (next > 0 && el.muted) el.muted = false;
    setVolume(next);
    setMuted(el.muted);
  }, []);

  const nudgeVolume = useCallback(
    (delta: number) => {
      const el = audioRef.current;
      if (!el) return;
      applyVolume((el.muted ? 0 : el.volume) + delta);
    },
    [applyVolume]
  );

  const toggleMute = useCallback(() => {
    const el = audioRef.current;
    if (!el) return;
    el.muted = !el.muted;
    setMuted(el.muted);
  }, []);

  const toggleLoop = useCallback(() => {
    const el = audioRef.current;
    const next = !loop;
    setLoop(next);
    if (el) el.loop = next;
  }, [loop]);

  useImperativeHandle(controlRef, () => ({ togglePlay, seekBy, nudgeVolume, toggleMute }), [
    togglePlay,
    seekBy,
    nudgeVolume,
    toggleMute,
  ]);

  const title = tags?.title || photo.name;
  const subtitle = [tags?.artist, tags?.album].filter(Boolean).join(' · ');
  const progress = duration > 0 ? (currentTime / duration) * 100 : 0;

  // 切歌入口在正常态与错误态都要可用：一首格式不支持的曲目不能成为死胡同，
  // 否则用户只能退出预览再重新进，同文件夹里其余能播的曲子也听不到。
  const prevTrackButton =
    tracks.length > 1 ? (
      <button
        type="button"
        disabled={!previousTrack || !onSelectTrack}
        onClick={() => previousTrack && onSelectTrack?.(previousTrack)}
        aria-label="上一首"
        title="上一首"
        className="w-9 h-9 rounded-full flex items-center justify-center text-[rgba(255,255,255,0.75)] hover:text-white hover:bg-[rgba(255,255,255,0.1)] disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
          <path d="M6 5h2.2v14H6zM19 6l-9 6 9 6V6z" />
        </svg>
      </button>
    ) : null;
  const nextTrackButton =
    tracks.length > 1 ? (
      <button
        type="button"
        disabled={!nextTrack || !onSelectTrack}
        onClick={() => nextTrack && onSelectTrack?.(nextTrack)}
        aria-label="下一首"
        title="下一首"
        className="w-9 h-9 rounded-full flex items-center justify-center text-[rgba(255,255,255,0.75)] hover:text-white hover:bg-[rgba(255,255,255,0.1)] disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
          <path d="M15.8 5H18v14h-2.2zM5 6l9 6-9 6V6z" />
        </svg>
      </button>
    ) : null;
  const playlistBlock =
    tracks.length > 1 ? (
      <div className="mt-4 w-full text-left">
        <div className="mb-1.5 flex items-center justify-between text-micro text-[rgba(255,255,255,0.45)]">
          <span>同文件夹播放列表 · {tracks.length} 首</span>
          <span className="tabular-nums">
            {trackIndex >= 0 ? trackIndex + 1 : '—'} / {tracks.length}
          </span>
        </div>
        <ul className="max-h-[min(112px,16vh)] overflow-y-auto rounded-lg border border-[rgba(255,255,255,0.1)] bg-[rgba(255,255,255,0.04)] p-1">
          {tracks.map((track, index) => {
            const active = track.id === photo.id;
            return (
              <li key={track.id}>
                <button
                  type="button"
                  onClick={() => {
                    if (!active) onSelectTrack?.(track);
                  }}
                  aria-current={active ? 'true' : undefined}
                  title={track.name}
                  className={`flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-caption transition-colors ${
                    active
                      ? 'bg-[rgba(var(--accent-blue-rgb),0.22)] text-[rgba(255,255,255,0.95)]'
                      : 'text-[rgba(255,255,255,0.62)] hover:bg-[rgba(255,255,255,0.08)] hover:text-white'
                  }`}
                >
                  <span className="w-4 shrink-0 text-micro tabular-nums opacity-60">
                    {index + 1}
                  </span>
                  <span className="truncate">{track.name}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    ) : null;

  return (
    <div
      className="relative flex flex-col items-center justify-center w-full h-full gap-6 px-8 bg-black"
      onClick={(e) => e.stopPropagation()}
      data-audio-player
    >
      {/* 封面：没有内嵌封面时给一个音轨图形，而不是一块空白 */}
      <div className="relative w-[clamp(140px,26vh,260px)] aspect-square rounded-xl overflow-hidden shadow-[0_18px_50px_-18px_rgba(0,0,0,0.9)] ring-1 ring-[rgba(255,255,255,0.08)]">
        {coverSrc ? (
          <img src={coverSrc} alt="" className="w-full h-full object-cover" draggable={false} />
        ) : (
          <div className="w-full h-full flex items-center justify-center bg-[linear-gradient(135deg,rgba(var(--accent-blue-rgb),0.22),rgba(0,0,0,0.45))]">
            <svg
              className="w-16 h-16 text-[rgba(255,255,255,0.5)]"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
            >
              <path d="M9 18V5l10-2v13" />
              <circle cx="6.5" cy="18" r="2.5" />
              <circle cx="16.5" cy="16" r="2.5" />
            </svg>
          </div>
        )}
      </div>

      <div className="w-[min(460px,80vw)] text-center">
        <p className="text-body font-medium text-[rgba(255,255,255,0.94)] truncate" title={title}>
          {title}
        </p>
        <p className="mt-1 text-body text-[rgba(255,255,255,0.55)] truncate">
          {subtitle || photo.name.toUpperCase().slice(-4)}
        </p>
      </div>

      {status === 'error' ? (
        <div className="w-[min(460px,80vw)] rounded-lg bg-[rgba(255,255,255,0.06)] border border-[rgba(255,255,255,0.12)] px-4 py-3 text-center">
          <p className="text-body text-[rgba(255,255,255,0.85)]">无法在应用内播放这段音频</p>
          <p className="mt-1 text-micro text-[rgba(255,255,255,0.5)]">
            {errorReason || '编码格式可能不受支持'}
          </p>
          {photo.path && (
            <div className="mt-3 flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => openWithSystem(photo.path!)}
                className="px-3.5 py-1.5 text-caption font-medium rounded-lg text-[rgba(255,255,255,0.95)] bg-[rgba(255,255,255,0.2)] border border-[rgba(255,255,255,0.28)] hover:bg-[rgba(255,255,255,0.3)] transition-all active:scale-[0.98]"
              >
                用其他应用打开
              </button>
              {onRevealInFinder && (
                <button
                  type="button"
                  onClick={onRevealInFinder}
                  className="px-3.5 py-1.5 text-caption font-medium rounded-lg text-[rgba(255,255,255,0.82)] bg-[rgba(255,255,255,0.08)] border border-[rgba(255,255,255,0.18)] hover:bg-[rgba(255,255,255,0.16)] transition-all active:scale-[0.98]"
                >
                  在访达中显示
                </button>
              )}
            </div>
          )}
          {tracks.length > 1 && (
            <div className="mt-3 flex items-center justify-center gap-4">
              {prevTrackButton}
              <span className="text-micro text-[rgba(255,255,255,0.5)] tabular-nums">
                切到下一首可播放的曲目 · {trackIndex >= 0 ? trackIndex + 1 : '—'}/{tracks.length}
              </span>
              {nextTrackButton}
            </div>
          )}
          {playlistBlock}
        </div>
      ) : (
        <div className="w-[min(460px,80vw)]">
          {/* 进度：用原生 range 而不是自绘滑块 —— 它自带键盘可达与指针语义，
              音频没有画面要配合，没有必要为此再造一套手势 */}
          <input
            type="range"
            min={0}
            max={Math.max(duration, 0.1)}
            step={0.1}
            value={currentTime}
            aria-label="播放进度"
            onChange={(e) => seekTo(Number(e.target.value))}
            className="w-full h-1 cursor-pointer accent-[var(--accent-blue)]"
            style={{ backgroundSize: `${progress}% 100%` }}
          />
          <div className="mt-2 flex items-center justify-between text-body tabular-nums text-[rgba(255,255,255,0.6)]">
            <span>{formatClock(currentTime)}</span>
            <span>{duration > 0 ? formatClock(duration) : '--:--'}</span>
          </div>

          <div className="mt-3 flex items-center justify-center gap-4">
            <button
              type="button"
              onClick={toggleLoop}
              aria-pressed={loop}
              title={loop ? '关闭循环' : '单曲循环'}
              className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors ${
                loop
                  ? 'text-[var(--accent-blue)] bg-[rgba(var(--accent-blue-rgb),0.18)]'
                  : 'text-[rgba(255,255,255,0.55)] hover:text-white hover:bg-[rgba(255,255,255,0.1)]'
              }`}
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              >
                <path d="M17 2l4 4-4 4" />
                <path d="M3 11V9a4 4 0 014-4h14" />
                <path d="M7 22l-4-4 4-4" />
                <path d="M21 13v2a4 4 0 01-4 4H3" />
              </svg>
            </button>

            <button
              type="button"
              onClick={() => seekBy(-10)}
              aria-label="后退 10 秒"
              className="w-10 h-10 rounded-full flex items-center justify-center text-[rgba(255,255,255,0.75)] hover:text-white hover:bg-[rgba(255,255,255,0.1)] transition-colors"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                <path d="M11 12l7-5v10l-7-5z" />
                <rect x="4" y="6" width="2.2" height="12" rx="1" />
              </svg>
            </button>

            {prevTrackButton}

            <button
              type="button"
              onClick={togglePlay}
              aria-label={isPlaying ? '暂停' : '播放'}
              className="w-14 h-14 rounded-full flex items-center justify-center bg-[rgba(255,255,255,0.92)] text-black hover:bg-white transition-transform active:scale-95 shadow-lg"
            >
              {isPlaying ? (
                <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
                  <rect x="6" y="5" width="4" height="14" rx="1" />
                  <rect x="14" y="5" width="4" height="14" rx="1" />
                </svg>
              ) : (
                <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
                  <polygon points="7 4 20 12 7 20 7 4" />
                </svg>
              )}
            </button>

            {nextTrackButton}

            <button
              type="button"
              onClick={() => seekBy(10)}
              aria-label="前进 10 秒"
              className="w-10 h-10 rounded-full flex items-center justify-center text-[rgba(255,255,255,0.75)] hover:text-white hover:bg-[rgba(255,255,255,0.1)] transition-colors"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                <path d="M13 12L6 7v10l7-5z" />
                <rect x="17.8" y="6" width="2.2" height="12" rx="1" />
              </svg>
            </button>

            <button
              type="button"
              onClick={toggleMute}
              aria-label={muted ? '取消静音' : '静音'}
              className="w-9 h-9 rounded-full flex items-center justify-center text-[rgba(255,255,255,0.55)] hover:text-white hover:bg-[rgba(255,255,255,0.1)] transition-colors"
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              >
                <path d="M11 5L6 9H3v6h3l5 4V5z" />
                {muted ? <path d="M16 9l5 6M21 9l-5 6" /> : <path d="M16 8.5a4.5 4.5 0 010 7" />}
              </svg>
            </button>
          </div>

          <div className="mt-4 flex items-center justify-center gap-2">
            <span className="text-micro text-[rgba(255,255,255,0.4)]">音量</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={muted ? 0 : volume}
              aria-label="音量"
              onChange={(e) => applyVolume(Number(e.target.value))}
              className="w-32 h-1 cursor-pointer accent-[var(--accent-blue)]"
            />
          </div>

          {outlook !== 'native' && (
            <p className="mt-4 text-center text-micro text-[rgba(255,255,255,0.42)]">
              {outlook === 'unsupported'
                ? '内置播放器打不开这种格式，可右键「在访达中显示」后用系统播放器打开'
                : '能否播放取决于内部编码，若没有声音可用系统播放器打开'}
            </p>
          )}

          {playlistBlock}
        </div>
      )}

      {/* <audio> 始终挂载：即使进入错误态也要保留它，否则「换一首」时无法重新尝试 */}
      <audio
        ref={audioRef}
        src={photo.url}
        autoPlay
        preload="auto"
        loop={loop}
        className="hidden"
        onLoadedMetadata={(e) => {
          const el = e.currentTarget;
          if (Number.isFinite(el.duration) && el.duration > 0) setDuration(el.duration);
          el.volume = volume;
          el.muted = muted;
        }}
        onCanPlay={() => setStatus((prev) => (prev === 'error' ? prev : 'ready'))}
        onPlaying={() => {
          setStatus('ready');
          setIsPlaying(true);
        }}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onEnded={() => {
          setIsPlaying(false);
          // 顺序播：不循环且列表里还有下一首时自动切过去（新曲目由外层更新后自动播放）
          if (!loop && nextTrack && onSelectTrack) onSelectTrack(nextTrack);
        }}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onError={(e) => {
          const el = e.currentTarget;
          setStatus('error');
          setIsPlaying(false);
          setErrorReason(describeMediaError(el.error?.code));
        }}
      />
    </div>
  );
};

export default AudioPlayer;
