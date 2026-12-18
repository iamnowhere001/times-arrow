import React, { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { formatClock } from '@/lib/format/videoClock';
import { SPEED_OPTIONS } from '@/lib/media/videoPlayback';
import { QualityMode } from './videoPrefs';
import Glyph from '@/components/common/Glyph';
import {
  ControlButton,
  ForwardIcon,
  FrameStepIcon,
  Popover,
  PopoverItem,
  RewindIcon,
  VolumeIcon,
} from './VideoControlParts';

/**
 * 视频控制条的纯展示层。
 *
 * 这里**不持有任何播放状态**：所有状态机（video 事件、定时器、seek、全屏、手势）
 * 都留在 VideoPlayer 内，本文件只接收渲染所需的快照与回调。
 * 唯一的例外是进度条内部用 rAF 直接写 DOM 宽度 —— 播放时每秒 60 帧的状态更新
 * 会带着整个播放器重渲染，而这里只需要两条 CSS 属性，绕过 React 反而更平滑。
 * 拆开的理由是控制条占了原文件近三分之一，且改动频率远低于事件逻辑。
 */

/** 快捷快进 / 快退秒数 */
const SEEK_STEP = 10;
/** 进度条键盘微调：默认 5 秒，按住 Shift 细调到 1 秒 */
const KEYBOARD_SEEK_STEP = 5;
const KEYBOARD_SEEK_STEP_FINE = 1;
/** 进度条 rAF 更新间隔：约 20fps 足够顺滑，又不与解码抢主线程 */
const PROGRESS_FRAME_MS = 50;

/** 展开中的菜单：倍速 / 画质 */
export type VideoMenu = 'speed' | 'quality';

/* ------------------------------ 进度条 ------------------------------ */

/**
 * 进度条。
 *
 * 键盘微调放在这里而不是父组件：它属于滑杆自身的可达性交互（与原生 `range`
 * 一致），父组件只提供 `onSeekBy` / `onSeekTo` / `onTogglePlay` 三个动作。
 * 事件里的 preventDefault / stopPropagation 必须保留 —— 否则方向键会被外层
 * QuickLook 当成翻页。
 *
 * 播放中的进度用 rAF 直写宽度 / 滑柄位置：`timeupdate` 只有 ~4Hz，看起来一格
 * 一格跳；把它提到 React 状态又会让整棵控制树每秒重渲染几十次。直写 DOM 两者
 * 都能兼顾，暂停 / 拖拽 / 跳转时再按快照对齐一次。
 */
export const VideoProgressBar: React.FC<{
  trackRef: React.RefObject<HTMLDivElement | null>;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  duration: number;
  currentTime: number;
  isPlaying: boolean;
  bufferedRatio: number;
  progressRatio: number;
  isScrubbing: boolean;
  hoverRatio: number | null;
  previewRatio: number | null;
  onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
  onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => void;
  onPointerUp: (e: React.PointerEvent<HTMLDivElement>) => void;
  onPointerLeave: () => void;
  onSeekBy: (seconds: number) => void;
  onSeekTo: (seconds: number) => void;
  onTogglePlay: () => void;
}> = ({
  trackRef,
  videoRef,
  duration,
  currentTime,
  isPlaying,
  bufferedRatio,
  progressRatio,
  isScrubbing,
  hoverRatio,
  previewRatio,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerLeave,
  onSeekBy,
  onSeekTo,
  onTogglePlay,
}) => {
  const fillRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<HTMLDivElement>(null);

  const applyRatio = useCallback((ratio: number) => {
    const clamped = Math.min(1, Math.max(0, Number.isFinite(ratio) ? ratio : 0));
    const percent = `${clamped * 100}%`;
    if (fillRef.current) fillRef.current.style.width = percent;
    if (handleRef.current) handleRef.current.style.left = `calc(${percent} - 7px)`;
  }, []);

  // 暂停 / 拖拽 / 键盘跳转：以元素真实时间为准，避免 timeupdate 的 250ms 回跳
  useLayoutEffect(() => {
    if (isScrubbing) {
      applyRatio(progressRatio);
      return;
    }
    const video = videoRef.current;
    if (video && duration > 0 && video.readyState >= 1) {
      applyRatio(video.currentTime / duration);
    } else {
      applyRatio(progressRatio);
    }
  }, [applyRatio, duration, isScrubbing, progressRatio, videoRef]);

  // 播放中：只写样式，不触发 React 重渲染
  useEffect(() => {
    if (!isPlaying || isScrubbing || duration <= 0) return;
    let raf = 0;
    let last = 0;
    const tick = (now: number) => {
      raf = window.requestAnimationFrame(tick);
      if (now - last < PROGRESS_FRAME_MS) return;
      last = now;
      const video = videoRef.current;
      if (!video) return;
      applyRatio(video.currentTime / duration);
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [applyRatio, duration, isPlaying, isScrubbing, videoRef]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (duration <= 0) return;
    const step = e.shiftKey ? KEYBOARD_SEEK_STEP_FINE : KEYBOARD_SEEK_STEP;
    switch (e.key) {
      case 'ArrowLeft':
      case 'ArrowRight':
        e.preventDefault();
        e.stopPropagation();
        onSeekBy(e.key === 'ArrowRight' ? step : -step);
        break;
      case 'Home':
        e.preventDefault();
        e.stopPropagation();
        onSeekTo(0);
        break;
      case 'End':
        e.preventDefault();
        e.stopPropagation();
        onSeekTo(duration);
        break;
      case ' ':
      case 'Enter':
        e.preventDefault();
        e.stopPropagation();
        onTogglePlay();
        break;
      default:
        break;
    }
  };

  return (
    <div
      ref={trackRef}
      role="slider"
      tabIndex={0}
      aria-label="播放进度"
      aria-valuemin={0}
      aria-valuemax={Math.round(duration)}
      aria-valuenow={Math.round(currentTime)}
      aria-valuetext={`${formatClock(currentTime)} / ${formatClock(duration)}`}
      className="group relative h-4 flex items-center cursor-pointer touch-none"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerLeave={onPointerLeave}
      onKeyDown={handleKeyDown}
    >
      <div className="relative w-full h-1.5 rounded-full bg-[rgba(255,255,255,0.22)] overflow-hidden transition-[height] duration-120 group-hover:h-2">
        {/* 已缓冲 */}
        <div
          className="absolute inset-y-0 left-0 bg-[rgba(255,255,255,0.28)]"
          style={{ width: `${bufferedRatio * 100}%` }}
        />
        {/* 已播放：宽度由 rAF 直写，见组件注释 */}
        <div
          ref={fillRef}
          className="absolute inset-y-0 left-0 bg-[var(--accent-blue)]"
          style={{ width: `${progressRatio * 100}%` }}
        />
      </div>
      {/* 滑柄 */}
      <div
        ref={handleRef}
        className={`absolute top-1/2 -translate-y-1/2 w-3.5 h-3.5 rounded-full bg-white shadow-md transition-transform duration-120 ${
          isScrubbing || hoverRatio !== null ? 'scale-100' : 'scale-0'
        }`}
        style={{ left: `calc(${progressRatio * 100}% - 7px)` }}
      />
      {/* 时间提示：悬停预览位置，拖拽时跟随手指（拖拽中不能消失，否则看不到落到几点） */}
      {previewRatio !== null && duration > 0 && (
        <div
          className="absolute -top-8 -translate-x-1/2 px-2 py-1 rounded-md text-caption font-medium tabular-nums text-[rgba(255,255,255,0.95)] bg-[rgba(20,18,16,0.92)] border border-[rgba(255,255,255,0.14)] pointer-events-none whitespace-nowrap"
          style={{ left: `clamp(24px, ${previewRatio * 100}%, calc(100% - 24px))` }}
        >
          {formatClock(previewRatio * duration)}
        </div>
      )}
    </div>
  );
};

/* ------------------------------ 左侧：播放与时间 ------------------------------ */

export const PlaybackControls: React.FC<{
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  showRemaining: boolean;
  onTogglePlay: () => void;
  onSeekBy: (seconds: number) => void;
  onStepFrame: (direction: 1 | -1) => void;
  onToggleShowRemaining: () => void;
}> = ({
  isPlaying,
  currentTime,
  duration,
  showRemaining,
  onTogglePlay,
  onSeekBy,
  onStepFrame,
  onToggleShowRemaining,
}) => (
  <>
    <ControlButton label={isPlaying ? '暂停（空格）' : '播放（空格）'} onClick={onTogglePlay}>
      {isPlaying ? (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
          <rect x="6" y="4" width="4" height="16" rx="1" />
          <rect x="14" y="4" width="4" height="16" rx="1" />
        </svg>
      ) : (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
          <polygon points="6 4 20 12 6 20 6 4" />
        </svg>
      )}
    </ControlButton>

    <ControlButton label={`快退 ${SEEK_STEP} 秒（J）`} onClick={() => onSeekBy(-SEEK_STEP)}>
      <RewindIcon />
    </ControlButton>
    <ControlButton label={`快进 ${SEEK_STEP} 秒（L）`} onClick={() => onSeekBy(SEEK_STEP)}>
      <ForwardIcon />
    </ControlButton>
    <ControlButton label="上一帧（,）" onClick={() => onStepFrame(-1)}>
      <FrameStepIcon direction={-1} />
    </ControlButton>
    <ControlButton label="下一帧（.）" onClick={() => onStepFrame(1)}>
      <FrameStepIcon direction={1} />
    </ControlButton>

    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onToggleShowRemaining();
      }}
      title={showRemaining ? '显示总时长' : '显示剩余时间'}
      className="ml-1.5 mr-1 px-1 py-1 rounded-md font-mono text-caption tabular-nums whitespace-nowrap text-[rgba(255,255,255,0.82)] hover:text-white hover:bg-[rgba(255,255,255,0.1)] transition-colors"
    >
      {formatClock(currentTime)}
      <span className="mx-1 text-[rgba(255,255,255,0.4)]">/</span>
      {showRemaining
        ? `-${formatClock(Math.max(0, duration - currentTime))}`
        : formatClock(duration)}
    </button>
  </>
);

/* ------------------------------ 右侧：循环 / 倍速 / 画质 / 音量 / 全屏 ------------------------------ */

export const ViewControls: React.FC<{
  loop: boolean;
  rate: number;
  quality: QualityMode;
  mediaSize: { width: number; height: number };
  openMenu: VideoMenu | null;
  muted: boolean;
  effectiveVolume: number;
  isFullscreen: boolean;
  isPiP: boolean;
  pipAvailable: boolean;
  onToggleLoop: () => void;
  onToggleMenu: (menu: VideoMenu) => void;
  onSelectRate: (rate: number) => void;
  onSelectQuality: (quality: QualityMode) => void;
  onToggleMute: () => void;
  onApplyVolume: (value: number) => void;
  onTogglePiP: () => void;
  onToggleFullscreen: () => void;
}> = ({
  loop,
  rate,
  quality,
  mediaSize,
  openMenu,
  muted,
  effectiveVolume,
  isFullscreen,
  isPiP,
  pipAvailable,
  onToggleLoop,
  onToggleMenu,
  onSelectRate,
  onSelectQuality,
  onToggleMute,
  onApplyVolume,
  onTogglePiP,
  onToggleFullscreen,
}) => (
  <>
    <ControlButton label={loop ? '关闭循环播放' : '循环播放'} active={loop} onClick={onToggleLoop}>
      <Glyph size={18}>
        <path d="M17 2l4 4-4 4" />
        <path d="M3 11v-1a4 4 0 0 1 4-4h14" />
        <path d="M7 22l-4-4 4-4" />
        <path d="M21 13v1a4 4 0 0 1-4 4H3" />
      </Glyph>
    </ControlButton>

    {/* 倍速 */}
    <div className="relative" data-video-menu>
      <button
        type="button"
        onClick={() => onToggleMenu('speed')}
        title="播放速度（< / >）"
        aria-label="播放速度"
        className={`h-9 px-2.5 rounded-lg text-caption font-semibold tabular-nums transition-colors ${
          openMenu === 'speed' || rate !== 1
            ? 'text-[var(--accent-blue)] bg-[rgba(var(--accent-blue-rgb),0.15)]'
            : 'text-[rgba(255,255,255,0.85)] hover:text-white hover:bg-[rgba(255,255,255,0.12)]'
        }`}
      >
        {rate === 1 ? '1×' : `${rate}×`}
      </button>
      {openMenu === 'speed' && (
        <Popover>
          {SPEED_OPTIONS.map((option) => (
            <PopoverItem key={option} active={option === rate} onClick={() => onSelectRate(option)}>
              {option === 1 ? '正常' : `${option}×`}
            </PopoverItem>
          ))}
          <p className="px-3 pt-1 pb-1.5 text-caption leading-snug text-[rgba(255,255,255,0.42)] w-44">
            &lt; / &gt; 调倍速，, / . 逐帧
          </p>
        </Popover>
      )}
    </div>

    {/* 画质 */}
    <div className="relative" data-video-menu>
      <button
        type="button"
        onClick={() => onToggleMenu('quality')}
        title="画质：适应窗口 / 原始尺寸 1:1"
        aria-label="画质"
        className={`h-9 px-2.5 rounded-lg text-caption font-semibold transition-colors ${
          openMenu === 'quality' || quality === 'actual'
            ? 'text-[var(--accent-blue)] bg-[rgba(var(--accent-blue-rgb),0.15)]'
            : 'text-[rgba(255,255,255,0.85)] hover:text-white hover:bg-[rgba(255,255,255,0.12)]'
        }`}
      >
        画质
      </button>
      {openMenu === 'quality' && (
        <Popover>
          <PopoverItem active={quality === 'fit'} onClick={() => onSelectQuality('fit')}>
            适应窗口
          </PopoverItem>
          <PopoverItem active={quality === 'actual'} onClick={() => onSelectQuality('actual')}>
            原始尺寸 1:1
          </PopoverItem>
          <p className="px-3 pt-1 pb-1.5 text-caption leading-snug text-[rgba(255,255,255,0.42)] w-40">
            {mediaSize.width > 0
              ? `源分辨率 ${mediaSize.width}×${mediaSize.height}，原始尺寸按 1:1 像素显示，可拖动查看细节`
              : '原始尺寸按 1:1 像素显示，可拖动查看细节'}
          </p>
        </Popover>
      )}
    </div>

    {/* 音量：滑杆浮在按钮上方展开，避免把右侧控件挤来挤去 */}
    <div className="relative flex items-center group/volume">
      <ControlButton label={muted ? '取消静音（M）' : '静音（M）'} onClick={onToggleMute}>
        <VolumeIcon level={effectiveVolume} />
      </ControlButton>
      {/* 外层 pb-2 作为「过渡区」：从按钮移到滑杆时不会因为空隙丢 hover 导致闪关 */}
      <div className="absolute bottom-full right-0 pb-2 opacity-0 translate-y-1 pointer-events-none transition-all duration-180 group-hover/volume:opacity-100 group-hover/volume:translate-y-0 group-hover/volume:pointer-events-auto group-focus-within/volume:opacity-100 group-focus-within/volume:translate-y-0 group-focus-within/volume:pointer-events-auto">
        <div className="glass-surface glass-surface--strong px-3 py-2 rounded-xl">
          <div className="flex items-center gap-2">
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={effectiveVolume}
              onChange={(e) => onApplyVolume(Number(e.target.value))}
              aria-label="音量"
              aria-valuetext={`${Math.round(effectiveVolume * 100)}%`}
              className="w-24 cursor-pointer accent-[var(--accent-blue)]"
            />
            <span className="w-8 text-right text-caption font-medium tabular-nums text-[rgba(255,255,255,0.7)]">
              {Math.round(effectiveVolume * 100)}%
            </span>
          </div>
        </div>
      </div>
    </div>

    {pipAvailable && (
      <ControlButton label={isPiP ? '退出画中画' : '画中画'} active={isPiP} onClick={onTogglePiP}>
        <Glyph size={18}>
          <rect x="2" y="4" width="20" height="16" rx="2" />
          <rect x="12" y="12" width="8" height="6" rx="1" fill="currentColor" stroke="none" />
        </Glyph>
      </ControlButton>
    )}

    <ControlButton label={isFullscreen ? '退出全屏' : '全屏'} onClick={onToggleFullscreen}>
      {isFullscreen ? (
        <Glyph size={18}>
          <path d="M8 3v3a2 2 0 0 1-2 2H3" />
          <path d="M21 8h-3a2 2 0 0 1-2-2V3" />
          <path d="M3 16h3a2 2 0 0 1 2 2v3" />
          <path d="M16 21v-3a2 2 0 0 1 2-2h3" />
        </Glyph>
      ) : (
        <Glyph size={18}>
          <path d="M8 3H5a2 2 0 0 0-2 2v3" />
          <path d="M16 3h3a2 2 0 0 1 2 2v3" />
          <path d="M3 16v3a2 2 0 0 0 2 2h3" />
          <path d="M21 16v3a2 2 0 0 1-2 2h-3" />
        </Glyph>
      )}
    </ControlButton>
  </>
);
