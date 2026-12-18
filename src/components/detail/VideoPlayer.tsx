import React, {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Photo } from '@/types';
import { videoPlaybackOutlook } from '@/lib/media/mediaTypes';
import { isDecoderMissing, NO_DECODER_REASON } from '@/lib/media/videoErrors';
import { formatClock } from '@/lib/format/videoClock';
import {
  clampPlaybackTime,
  stepFrameTime,
  stepSpeed,
  surfaceDoubleClickAction,
} from '@/lib/media/videoPlayback';
import { assetKeyOf } from '@/lib/media/photoIdentity';
import { forgetPosition } from '@/lib/media/videoResume';
import { openWithSystem } from '@/services/fileService';
import { BASE_THUMB_SIZE } from '@/lib/cache/thumbCache';
import { useVideoPoster } from '@/hooks/useVideoPoster';
import { useVideoMediaEvents } from '@/hooks/useVideoMediaEvents';
import { useVideoMediaSession } from '@/hooks/useVideoMediaSession';
import { useVideoTrackScrub } from '@/hooks/useVideoTrackScrub';
import { loadPrefs, savePrefs, QualityMode, VideoPrefs } from './videoPrefs';
import { VideoHud, VideoHudState } from './VideoHud';
import { PlaybackControls, VideoMenu, VideoProgressBar, ViewControls } from './VideoControls';
import { VideoStage } from './VideoStage';
import { VideoBuffering, VideoCenterPlay, VideoErrorOverlay } from './VideoOverlays';

/**
 * 预览层的自定义视频播放器。
 *
 * 为什么不用原生 `controls`：
 * - 原生控件无法与「暗房」视觉统一，也不能承载倍速 / 画质 / 循环 / PiP；
 * - 原生的进度条拖拽体验受系统控制，无法显示「已缓冲区间」，大视频时用户看不出
 *   到底加载到哪了；
 * - 我们需要把「快进快退 / 音量」接进应用自己的键盘体系（见 QuickLook）。
 *
 * 因此这里自己实现一整套控制条，并补上缓冲反馈、画质（1:1 原始像素）与全屏。
 *
 * 结构约定：本文件持有**全部状态与事件顺序**（video 状态、定时器、seek、全屏、手势）；
 * 纯展示的画面区 / 控制条 / 反馈浮层拆到 `VideoStage` / `VideoControls` /
 * `VideoHud` / `VideoOverlays`，无状态的事件适配与换算拆到
 * `useVideoMediaEvents` / `useVideoTrackScrub`，纯函数拆到
 * `videoPrefs` / `lib/media/videoErrors` / `lib/format/videoClock`。
 */

export interface VideoPlayerHandle {
  /** 播放 / 暂停 */
  togglePlay: () => void;
  /** 相对当前位置快进 / 快退（秒，正数前进） */
  seekBy: (seconds: number) => void;
  /** 调整音量（正负皆可，内部钳制到 0–1） */
  nudgeVolume: (delta: number) => void;
  /** 静音切换 */
  toggleMute: () => void;
  /** 全屏切换 */
  toggleFullscreen: () => void;
  /** 逐帧前后移动（会先暂停） */
  stepFrame: (direction: 1 | -1) => void;
  /** 步进倍速档位 */
  adjustRate: (direction: 1 | -1) => void;
  /** 复位视图（回到适应窗口、清除平移） */
  resetView: () => void;
  /** 是否处于全屏（供外层键盘处理判断优先级） */
  isFullscreen: () => boolean;
}

interface VideoPlayerProps {
  photo: Photo;
  /** 无法解码时的兜底入口 */
  onRevealInFinder?: () => void;
  /** 系统媒体键的下一段 / 上一段（QuickLook 传入；没有相邻项时不接） */
  onNext?: () => void;
  onPrev?: () => void;
  /** 命令式句柄：让 QuickLook 的全局键盘能驱动播放 */
  controlRef?: React.Ref<VideoPlayerHandle>;
}

/** 控制条自动隐藏延时（播放中） */
const CONTROLS_HIDE_DELAY = 2800;
/** 缓冲动画延时：短暂卡顿不闪转圈，避免本地文件 seek 时频繁闪烁 */
const BUFFERING_HIDE_DELAY = 220;
/** 单双击判定窗口 */
const CLICK_DELAY = 180;
/** 操作反馈浮层（快进 / 快退 / 音量）的停留时长 */
const HUD_DURATION = 700;
/** 双击左右两侧快进 / 快退的秒数（与 J / L 一致） */
const DOUBLE_CLICK_SEEK_SECONDS = 10;
/**
 * 解码看门狗的判定延时。
 *
 * 必须「元数据已到（readyState ≥ HAVE_METADATA）却仍无画面尺寸」才算失败：
 * 小于这个值会把「大文件还没读完文件头」误判成解码失败，那是最难解释的假报错。
 */
const DECODER_PROBE_DELAY = 1500;

/** 视频表面可点击区域：单击播放/暂停，双击全屏 */
const VideoPlayer: React.FC<VideoPlayerProps> = ({
  photo,
  onRevealInFinder,
  onNext,
  onPrev,
  controlRef,
}) => {
  const prefs = useMemo(loadPrefs, []);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorReason, setErrorReason] = useState('');
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  /** 首次加载超过一小段延迟才亮「加载中」，避免快速切换时每次都闪一下转圈 */
  const [showLoading, setShowLoading] = useState(false);
  const [hasStarted, setHasStarted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [volume, setVolume] = useState(prefs.volume);
  const [muted, setMuted] = useState(prefs.muted);
  const [rate, setRate] = useState(prefs.rate);
  const [loop, setLoop] = useState(prefs.loop);
  const [quality, setQuality] = useState<QualityMode>(prefs.quality);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isPiP, setIsPiP] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [openMenu, setOpenMenu] = useState<VideoMenu | null>(null);
  const [hoverRatio, setHoverRatio] = useState<number | null>(null);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubRatio, setScrubRatio] = useState(0);
  const [mediaSize, setMediaSize] = useState({ width: 0, height: 0 });
  const [pan, setPan] = useState({ x: 0, y: 0 });
  /** 时间码展示口径：点击可在「总时长 / 剩余时间」之间切换 */
  const [showRemaining, setShowRemaining] = useState(false);
  const [hud, setHud] = useState<VideoHudState | null>(null);

  const videoRef = useRef<HTMLVideoElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const hideTimerRef = useRef<number | null>(null);
  const bufferingTimerRef = useRef<number | null>(null);
  const clickTimerRef = useRef<number | null>(null);
  const hudTimerRef = useRef<number | null>(null);
  const hudSeqRef = useRef(0);
  /** 指针是否停在控制条上：悬停操作期间不允许自动收起 */
  const pointerInControlsRef = useRef(false);
  const panStartRef = useRef({ pointerX: 0, pointerY: 0, originX: 0, originY: 0 });
  /** 本次指针交互是否真的发生了拖动：拖动结束时不应再触发「播放/暂停」 */
  const didPanRef = useRef(false);
  /** 拖拽进度时暂停缓冲指示（同步读取，避免事件闭包拿到旧 state） */
  const isScrubbingRef = useRef(false);
  const [isPanning, setIsPanning] = useState(false);

  /** 首帧海报：视频解码完成前先用它铺底，避免黑屏闪烁。
   *  尺寸对齐网格用的基础档位，直接复用已抓过的帧，不额外触发解码。 */
  const poster = useVideoPoster(photo, BASE_THUMB_SIZE);
  const dims = photo.dimensions;
  /** 容器层面的可播放性预期：只用于错误文案与外部播放器提示，不阻止播放尝试 */
  const playbackOutlook = videoPlaybackOutlook(photo.name);
  /** 视频时长优先用已探测到的元数据，元数据未到时用播放器读到的值 */
  const effectiveDuration = duration || photo.duration || 0;

  /**
   * 换片时复位「属于这一段视频」的状态。
   *
   * 不复位会出现三种可感知的错位：
   *   1. 上一个视频的「无法播放」遮罩继续盖在新视频上，还带着上一段的错误原因；
   *   2. 进度条按旧时长计算，可能超过 100%；
   *   3. `hasStarted` 仍是 true，海报被隐藏，新视频先黑屏一下。
   *
   * 音量 / 静音 / 倍速 / 循环 / 画质**刻意不复位** —— 它们属于用户偏好，
   * 跨视频连续才符合直觉（深夜戴耳机时不该每换一段就跳回 100%）。
   */
  useEffect(() => {
    setStatus('loading');
    setErrorReason('');
    setIsPlaying(false);
    setIsBuffering(false);
    setHasStarted(false);
    setCurrentTime(0);
    setDuration(0);
    setBufferedEnd(0);
    setShowControls(true);
    setOpenMenu(null);
    setHoverRatio(null);
    setIsScrubbing(false);
    setScrubRatio(0);
    setMediaSize({ width: 0, height: 0 });
    setPan({ x: 0, y: 0 });
    setShowRemaining(false);
    setHud(null);
  }, [photo.id]);

  /* ------------------------------ 偏好持久化 ------------------------------ */
  useEffect(() => {
    const next: VideoPrefs = { volume, muted, rate, loop, quality };
    savePrefs(next);
  }, [volume, muted, rate, loop, quality]);

  /* ------------------------------ 控制条显隐 ------------------------------ */
  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const scheduleHide = useCallback(() => {
    clearHideTimer();
    hideTimerRef.current = window.setTimeout(() => {
      hideTimerRef.current = null;
      setShowControls(false);
    }, CONTROLS_HIDE_DELAY);
  }, [clearHideTimer]);

  /** 鼠标 / 触摸活动：唤出控制条；播放中且无菜单打开、指针不在控制条上时延时收起 */
  const revealControls = useCallback(() => {
    setShowControls(true);
    const video = videoRef.current;
    const idleAllowed = video ? !video.paused : true;
    if (idleAllowed && !openMenu && !isScrubbing && !pointerInControlsRef.current) scheduleHide();
  }, [openMenu, isScrubbing, scheduleHide]);

  // 暂停 / 菜单展开 / 拖拽进度时锁定控制条，避免操作过程中控件消失
  useEffect(() => {
    if (!isPlaying || openMenu || isScrubbing) {
      clearHideTimer();
      setShowControls(true);
    } else {
      scheduleHide();
    }
  }, [isPlaying, openMenu, isScrubbing, clearHideTimer, scheduleHide]);

  useEffect(() => () => clearHideTimer(), [clearHideTimer]);

  /* ------------------------------ 首次加载反馈 ------------------------------ */
  useEffect(() => {
    if (status !== 'loading') {
      setShowLoading(false);
      return;
    }
    const timer = window.setTimeout(() => setShowLoading(true), 500);
    return () => window.clearTimeout(timer);
  }, [status, photo.id]);

  /* ------------------------------ 缓冲反馈 ------------------------------ */
  const showBuffering = useCallback(() => {
    // 拖进度条时每一跳都会触发 seeking，转圈会跟着手指一直闪
    if (isScrubbingRef.current) return;
    if (bufferingTimerRef.current !== null) window.clearTimeout(bufferingTimerRef.current);
    bufferingTimerRef.current = window.setTimeout(() => setIsBuffering(true), BUFFERING_HIDE_DELAY);
  }, []);

  const hideBuffering = useCallback(() => {
    if (bufferingTimerRef.current !== null) {
      window.clearTimeout(bufferingTimerRef.current);
      bufferingTimerRef.current = null;
    }
    setIsBuffering(false);
  }, []);

  /** 拖拽期间静默缓冲指示；松手落点若仍在 seek，则交回普通 seek 的 220ms 延时判定 */
  useEffect(() => {
    const wasScrubbing = isScrubbingRef.current;
    isScrubbingRef.current = isScrubbing;
    if (isScrubbing) {
      hideBuffering();
    } else if (wasScrubbing) {
      const video = videoRef.current;
      if (video?.seeking) showBuffering();
    }
  }, [isScrubbing, hideBuffering, showBuffering]);

  /** 中央短暂反馈：键盘 / 按钮调整进度与音量时给出可见结果，避免「按了但没反应」 */
  const showHud = useCallback((kind: VideoHudState['kind'], text: string) => {
    hudSeqRef.current += 1;
    setHud({ id: hudSeqRef.current, kind, text });
    if (hudTimerRef.current !== null) window.clearTimeout(hudTimerRef.current);
    hudTimerRef.current = window.setTimeout(() => {
      hudTimerRef.current = null;
      setHud(null);
    }, HUD_DURATION);
  }, []);

  useEffect(
    () => () => {
      if (bufferingTimerRef.current !== null) window.clearTimeout(bufferingTimerRef.current);
      if (clickTimerRef.current !== null) window.clearTimeout(clickTimerRef.current);
      if (hudTimerRef.current !== null) window.clearTimeout(hudTimerRef.current);
    },
    []
  );

  /* ------------------------------ 解码看门狗 ------------------------------ */
  /**
   * 容器解析成功、却始终拿不到画面尺寸 —— 解封装器在、解码器缺席。
   *
   * ProRes 的 `.mov` 是最坏的一种：`loadedmetadata` 正常触发、时长也能读，
   * 但既不抛 `error` 也不触发 `loadeddata`，界面就停在黑屏上，用户只会以为文件坏了。
   * 这里用「readyState 已到元数据 + videoWidth 仍为 0」把这类静默失败转成明确说明，
   * 并给出外部播放器入口（`VideoErrorOverlay` 里的按钮）。
   */
  useEffect(() => {
    if (status === 'error') return;
    const timer = window.setTimeout(() => {
      const video = videoRef.current;
      if (!video) return;
      if (isDecoderMissing(video.readyState, video.videoWidth)) {
        video.pause();
        hideBuffering();
        setStatus('error');
        setErrorReason(NO_DECODER_REASON);
      }
    }, DECODER_PROBE_DELAY);
    return () => window.clearTimeout(timer);
  }, [photo.id, status, hideBuffering]);

  /* ------------------------------ 播放控制 ------------------------------ */
  /** 只请求播放（系统媒体键的 play 事件不能走 toggle，否则状态错位时会反着来） */
  const requestPlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    // 播完后再次播放：从头开始，符合大多数播放器的预期
    if (video.ended) video.currentTime = 0;
    void video.play().catch(() => {
      /* 自动播放被拦截时保持暂停，由中央按钮提示用户 */
    });
  }, []);

  const requestPause = useCallback(() => {
    videoRef.current?.pause();
  }, []);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused || video.ended) requestPlay();
    else requestPause();
  }, [requestPause, requestPlay]);

  /** 跳到绝对时间点（秒），越界时钳制到 [0, 时长] */
  const seekTo = useCallback(
    (seconds: number) => {
      const video = videoRef.current;
      if (!video) return;
      const total = Number.isFinite(video.duration) ? video.duration : effectiveDuration;
      const next = clampPlaybackTime(seconds, total);
      video.currentTime = next;
      setCurrentTime(next);
    },
    [effectiveDuration]
  );

  const seekBy = useCallback(
    (seconds: number) => {
      const video = videoRef.current;
      if (!video) return;
      seekTo(video.currentTime + seconds);
      showHud(
        seconds >= 0 ? 'forward' : 'back',
        `${seconds >= 0 ? '+' : '−'}${Math.abs(Math.round(seconds))} 秒`
      );
    },
    [seekTo, showHud]
  );

  /** 逐帧查看：先暂停，再按约 1/30 秒步进 */
  const stepFrame = useCallback(
    (direction: 1 | -1) => {
      const video = videoRef.current;
      if (!video) return;
      if (!video.paused) video.pause();
      const total =
        Number.isFinite(video.duration) && video.duration > 0 ? video.duration : effectiveDuration;
      const next = stepFrameTime(video.currentTime, direction, total);
      try {
        video.currentTime = next;
      } catch {
        return;
      }
      setCurrentTime(next);
      showHud('frame', direction > 0 ? '下一帧' : '上一帧');
    },
    [effectiveDuration, showHud]
  );

  /** 应用一个倍速档位（菜单点击与键盘步进共用同一入口） */
  const applyRate = useCallback(
    (next: number) => {
      const video = videoRef.current;
      if (video) video.playbackRate = next;
      setRate(next);
      setOpenMenu(null);
      showHud('speed', `${next}×`);
    },
    [showHud]
  );

  const adjustRate = useCallback(
    (direction: 1 | -1) => {
      applyRate(stepSpeed(rate, direction));
    },
    [applyRate, rate]
  );

  const nudgeVolume = useCallback(
    (delta: number) => {
      const video = videoRef.current;
      if (!video) return;
      const next = Math.min(1, Math.max(0, (video.muted ? 0 : video.volume) + delta));
      video.volume = next;
      video.muted = false;
      setVolume(next);
      setMuted(false);
      showHud(next <= 0 ? 'muted' : 'volume', next <= 0 ? '静音' : `${Math.round(next * 100)}%`);
    },
    [showHud]
  );

  const toggleMute = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    setMuted(video.muted);
    showHud(
      video.muted ? 'muted' : 'volume',
      video.muted ? '已静音' : `${Math.round(video.volume * 100)}%`
    );
  }, [showHud]);

  const applyVolume = useCallback(
    (value: number) => {
      const video = videoRef.current;
      if (!video) return;
      video.volume = value;
      if (value > 0 && video.muted) video.muted = false;
      setVolume(value);
      setMuted(video.muted);
      showHud(value <= 0 ? 'muted' : 'volume', value <= 0 ? '静音' : `${Math.round(value * 100)}%`);
    },
    [showHud]
  );

  const toggleFullscreen = useCallback(() => {
    const el = rootRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    } else {
      void el.requestFullscreen?.().catch(() => {});
    }
  }, []);

  const togglePiP = useCallback(async () => {
    const video = videoRef.current;
    if (!video?.requestPictureInPicture || !document.pictureInPictureEnabled) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await video.requestPictureInPicture();
      }
    } catch {
      /* 系统不支持或用户拒绝时静默失败 */
    }
  }, []);

  /** 复位视图：回到适应窗口并清除平移（供外层「重置 / 0」调用） */
  const resetView = useCallback(() => {
    setQuality('fit');
    setPan({ x: 0, y: 0 });
  }, []);

  /**
   * 交给系统默认播放器。
   * 内置解码器覆盖不到 ProRes / DV / MPEG-2 这一层，此时外部播放器是唯一能看到画面的路
   * —— 提示要落在「按一下就能走」的按钮上，而不是让用户自己去访达里找文件。
   */
  const handleOpenExternal = useCallback(() => {
    if (photo.path) openWithSystem(photo.path);
  }, [photo.path]);

  /* ------------------------------ 控制条回调 ------------------------------ */
  const toggleMenu = useCallback((menu: VideoMenu) => {
    setOpenMenu((prev) => (prev === menu ? null : menu));
  }, []);

  const selectRate = useCallback((next: number) => applyRate(next), [applyRate]);

  const selectQuality = useCallback((next: QualityMode) => {
    setQuality(next);
    setOpenMenu(null);
  }, []);

  const toggleLoop = useCallback(() => {
    const el = videoRef.current;
    const next = !loop;
    setLoop(next);
    if (el) el.loop = next;
  }, [loop]);

  const toggleShowRemaining = useCallback(() => setShowRemaining((prev) => !prev), []);

  useImperativeHandle(
    controlRef,
    () => ({
      togglePlay,
      seekBy,
      nudgeVolume,
      toggleMute,
      toggleFullscreen,
      stepFrame,
      adjustRate,
      resetView,
      isFullscreen: () => Boolean(document.fullscreenElement),
    }),
    [
      togglePlay,
      seekBy,
      nudgeVolume,
      toggleMute,
      toggleFullscreen,
      stepFrame,
      adjustRate,
      resetView,
    ]
  );

  /* ------------------------------ 媒体事件 ------------------------------ */
  const handleResumed = useCallback(
    (seconds: number) => {
      showHud('resume', `从 ${formatClock(seconds)} 继续`);
    },
    [showHud]
  );

  const { handleLoadedMetadata, handleProgress, handleTimeUpdate, handleError } =
    useVideoMediaEvents({
      photo,
      volume,
      muted,
      rate,
      isScrubbing,
      playbackOutlook,
      setStatus,
      setErrorReason,
      setDuration,
      setMediaSize,
      setBufferedEnd,
      setCurrentTime,
      hideBuffering,
      onResumed: handleResumed,
    });

  useVideoMediaSession({
    photo,
    posterSrc: poster.src,
    videoRef,
    isPlaying,
    duration: effectiveDuration,
    rate,
    currentTime,
    onPlay: requestPlay,
    onPause: requestPause,
    onSeekTo: seekTo,
    onSeekBy: seekBy,
    onNext,
    onPrev,
  });

  /* ------------------------------ 画中画状态 ------------------------------ */
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const onEnterPiP = () => setIsPiP(true);
    const onLeavePiP = () => setIsPiP(false);
    video.addEventListener('enterpictureinpicture', onEnterPiP);
    video.addEventListener('leavepictureinpicture', onLeavePiP);
    return () => {
      video.removeEventListener('enterpictureinpicture', onEnterPiP);
      video.removeEventListener('leavepictureinpicture', onLeavePiP);
    };
  }, []);

  /* ------------------------------ 全屏状态同步 ------------------------------ */
  useEffect(() => {
    const onChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  // 关闭预览 / 切换条目时若仍停留在全屏或画中画，必须显式退出，否则整个应用会卡在全屏态
  useEffect(
    () => () => {
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
      if (document.pictureInPictureElement) void document.exitPictureInPicture().catch(() => {});
    },
    []
  );

  /* ------------------------------ 进度拖拽 ------------------------------ */
  const { handleTrackPointerDown, handleTrackPointerMove, handleTrackPointerUp } =
    useVideoTrackScrub({
      videoRef,
      trackRef,
      duration: effectiveDuration,
      isScrubbing,
      setCurrentTime,
      setIsScrubbing,
      setScrubRatio,
      setHoverRatio,
    });

  /* ------------------------------ 表面点击 / 拖动 ------------------------------ */
  const handleSurfaceClick = useCallback(() => {
    // 原始尺寸下刚拖动过画面：这次点击是拖动的收尾，不应切换播放状态
    if (didPanRef.current) {
      didPanRef.current = false;
      return;
    }
    if (clickTimerRef.current !== null) window.clearTimeout(clickTimerRef.current);
    clickTimerRef.current = window.setTimeout(() => {
      clickTimerRef.current = null;
      togglePlay();
    }, CLICK_DELAY);
  }, [togglePlay]);

  const handleSurfaceDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (clickTimerRef.current !== null) {
        window.clearTimeout(clickTimerRef.current);
        clickTimerRef.current = null;
      }
      const rect = rootRef.current?.getBoundingClientRect();
      const action = rect
        ? surfaceDoubleClickAction(e.clientX - rect.left, rect.width)
        : 'fullscreen';
      if (action === 'seek-back') seekBy(-DOUBLE_CLICK_SEEK_SECONDS);
      else if (action === 'seek-forward') seekBy(DOUBLE_CLICK_SEEK_SECONDS);
      else toggleFullscreen();
    },
    [seekBy, toggleFullscreen]
  );

  // 原始尺寸模式下画面可能超出视口，允许拖动查看（限制在画面范围内，避免拖飞）
  const handlePanStart = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (quality !== 'actual') return;
      e.currentTarget.setPointerCapture?.(e.pointerId);
      panStartRef.current = {
        pointerX: e.clientX,
        pointerY: e.clientY,
        originX: pan.x,
        originY: pan.y,
      };
      didPanRef.current = false;
      setIsPanning(true);
    },
    [pan.x, pan.y, quality]
  );

  const handlePanMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!isPanning) return;
      const dx = e.clientX - panStartRef.current.pointerX;
      const dy = e.clientY - panStartRef.current.pointerY;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) didPanRef.current = true;

      const surface = surfaceRef.current;
      const maxX = surface ? Math.max(0, (mediaSize.width - surface.clientWidth) / 2) : 0;
      const maxY = surface ? Math.max(0, (mediaSize.height - surface.clientHeight) / 2) : 0;
      setPan({
        x: Math.min(maxX, Math.max(-maxX, panStartRef.current.originX + dx)),
        y: Math.min(maxY, Math.max(-maxY, panStartRef.current.originY + dy)),
      });
    },
    [isPanning, mediaSize.height, mediaSize.width]
  );

  const handlePanEnd = useCallback(() => setIsPanning(false), []);

  // 切换画质 / 条目时复位平移，避免上一段的偏移残留
  useEffect(() => setPan({ x: 0, y: 0 }), [quality, photo.id]);

  /* ------------------------------ 菜单外点击关闭 ------------------------------ */
  useEffect(() => {
    if (!openMenu) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-video-menu]')) return;
      setOpenMenu(null);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [openMenu]);

  /* ------------------------------ 渲染 ------------------------------ */
  const progressRatio =
    effectiveDuration > 0 ? (isScrubbing ? scrubRatio : currentTime / effectiveDuration) : 0;
  /** 时间气泡的取值：拖拽中跟随手指，未拖拽时跟随悬停位置 */
  const previewRatio = isScrubbing ? scrubRatio : hoverRatio;
  const bufferedRatio = effectiveDuration > 0 ? Math.min(1, bufferedEnd / effectiveDuration) : 0;
  const showCenterPlay = !isPlaying && status === 'ready' && hasStarted && !isBuffering;
  const actualMode = quality === 'actual' && mediaSize.width > 0;
  /** 音量滑杆与时间码的当前值（静音时按 0 显示） */
  const effectiveVolume = muted ? 0 : volume;
  const pipAvailable = Boolean(document.pictureInPictureEnabled);

  /**
   * 画面容器的比例。
   * 必须由「已知宽高比」显式撑开，而不能让 320px 的首帧海报去决定布局尺寸
   * ——否则海报会按自身像素占位，把视频也限制在 320px 宽。
   */
  const intrinsicAspect =
    mediaSize.width > 0 && mediaSize.height > 0
      ? mediaSize.width / mediaSize.height
      : dims?.width && dims?.height
        ? dims.width / dims.height
        : 0;
  /** 适应窗口模式：由固定比例容器决定画面尺寸 */
  const fixedBox = !actualMode && intrinsicAspect > 0;
  const canStackPoster = fixedBox || actualMode;

  /** `<video>` 的事件接线：原样展开到 VideoStage 内的元素上 */
  const videoEvents: React.VideoHTMLAttributes<HTMLVideoElement> = {
    src: photo.url,
    autoPlay: true,
    playsInline: true,
    preload: 'auto',
    // loop 必须由 state 驱动：偏好是持久化的，只靠控制条上的 toggle 写 el.loop，
    // 重新打开预览时会显示「循环已开启」但元素仍是默认的不循环。
    loop,
    disablePictureInPicture: false,
    onLoadedMetadata: handleLoadedMetadata,
    onLoadedData: () => {
      setStatus('ready');
      setHasStarted(true);
    },
    onPlay: () => setIsPlaying(true),
    onPause: () => setIsPlaying(false),
    onPlaying: () => {
      setIsPlaying(true);
      setHasStarted(true);
      hideBuffering();
    },
    onWaiting: showBuffering,
    onStalled: showBuffering,
    onSeeking: showBuffering,
    onSeeked: hideBuffering,
    onCanPlay: hideBuffering,
    onProgress: handleProgress,
    onTimeUpdate: handleTimeUpdate,
    onEnded: () => {
      setIsPlaying(false);
      forgetPosition(assetKeyOf(photo));
    },
    onError: handleError,
    onVolumeChange: (e) => {
      setVolume(e.currentTarget.volume);
      setMuted(e.currentTarget.muted);
    },
    onRateChange: (e) => setRate(e.currentTarget.playbackRate),
  };

  return (
    <div
      ref={rootRef}
      className={`relative w-full h-full flex items-center justify-center overflow-hidden bg-black ${
        !showControls ? 'cursor-none' : ''
      }`}
      onMouseMove={revealControls}
      onMouseLeave={() => {
        if (isPlaying && !openMenu && !isScrubbing) setShowControls(false);
      }}
      // 阻断冒泡：QuickLook 外壳点击空白处会关闭预览，视频区域内不应触发
      onClick={(e) => e.stopPropagation()}
      data-video-player
    >
      <VideoStage
        videoRef={videoRef}
        surfaceRef={surfaceRef}
        photo={photo}
        posterSrc={poster.src ?? ''}
        showPoster={status !== 'error' && canStackPoster}
        posterHidden={hasStarted}
        pan={pan}
        isPanning={isPanning}
        actualMode={actualMode}
        fixedBox={fixedBox}
        intrinsicAspect={intrinsicAspect}
        mediaSize={mediaSize}
        videoEvents={videoEvents}
        onClick={handleSurfaceClick}
        onDoubleClick={handleSurfaceDoubleClick}
        onPointerDown={handlePanStart}
        onPointerMove={handlePanMove}
        onPointerUp={handlePanEnd}
      />

      {/* 缓冲 / 首次加载指示 */}
      {(isBuffering || showLoading) && status !== 'error' && (
        <VideoBuffering label={showLoading && !isBuffering ? '加载中…' : '缓冲中…'} />
      )}

      {/* 操作反馈：快进 / 快退 / 音量变化时短暂提示，避免键位操作没有可见结果 */}
      {hud && status !== 'error' && <VideoHud hud={hud} />}

      {/* 中央播放按钮：自动播放被拦截或播完后提示 */}
      {showCenterPlay && (
        <VideoCenterPlay
          currentTime={currentTime}
          duration={effectiveDuration}
          onTogglePlay={togglePlay}
        />
      )}

      {/* 解码失败：给出原因与外部播放器入口 */}
      {status === 'error' && (
        <VideoErrorOverlay
          photo={photo}
          errorReason={errorReason}
          onRevealInFinder={onRevealInFinder}
          onOpenExternal={photo.path ? handleOpenExternal : undefined}
        />
      )}

      {/* 控制条 */}
      {status !== 'error' && (
        <div
          className={`absolute bottom-0 left-0 right-0 z-20 px-4 pb-3 pt-10 bg-gradient-to-t from-[rgba(0,0,0,0.82)] via-[rgba(0,0,0,0.4)] to-transparent transition-opacity duration-240 ${
            showControls ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
          onClick={(e) => e.stopPropagation()}
          // 指针停在控制条上时不自动收起：调音量 / 拖进度时控件突然消失是最恼人的体验
          onMouseEnter={() => {
            pointerInControlsRef.current = true;
            clearHideTimer();
            setShowControls(true);
          }}
          onMouseLeave={() => {
            pointerInControlsRef.current = false;
            if (isPlaying && !openMenu && !isScrubbing) scheduleHide();
          }}
        >
          <VideoProgressBar
            trackRef={trackRef}
            videoRef={videoRef}
            duration={effectiveDuration}
            currentTime={currentTime}
            isPlaying={isPlaying}
            bufferedRatio={bufferedRatio}
            progressRatio={progressRatio}
            isScrubbing={isScrubbing}
            hoverRatio={hoverRatio}
            previewRatio={previewRatio}
            onPointerDown={(e) => {
              hideBuffering();
              handleTrackPointerDown(e);
            }}
            onPointerMove={handleTrackPointerMove}
            onPointerUp={handleTrackPointerUp}
            onPointerLeave={() => setHoverRatio(null)}
            onSeekBy={seekBy}
            onSeekTo={seekTo}
            onTogglePlay={togglePlay}
          />

          {/* 按钮区：窄窗口下允许换行，避免控件被挤出可视区 */}
          <div className="flex flex-wrap items-center gap-1 gap-y-1 mt-1.5 text-[rgba(255,255,255,0.9)]">
            <PlaybackControls
              isPlaying={isPlaying}
              currentTime={currentTime}
              duration={effectiveDuration}
              showRemaining={showRemaining}
              onTogglePlay={togglePlay}
              onSeekBy={seekBy}
              onStepFrame={stepFrame}
              onToggleShowRemaining={toggleShowRemaining}
            />

            <div className="flex-1" />

            <ViewControls
              loop={loop}
              rate={rate}
              quality={quality}
              mediaSize={mediaSize}
              openMenu={openMenu}
              muted={muted}
              effectiveVolume={effectiveVolume}
              isFullscreen={isFullscreen}
              isPiP={isPiP}
              pipAvailable={pipAvailable}
              onToggleLoop={toggleLoop}
              onToggleMenu={toggleMenu}
              onSelectRate={selectRate}
              onSelectQuality={selectQuality}
              onToggleMute={toggleMute}
              onApplyVolume={applyVolume}
              onTogglePiP={() => void togglePiP()}
              onToggleFullscreen={toggleFullscreen}
            />
          </div>
        </div>
      )}
    </div>
  );
};

export default VideoPlayer;
