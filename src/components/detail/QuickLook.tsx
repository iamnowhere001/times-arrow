import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Photo } from '@/types';
import { formatVideoDuration, isAudioPhoto, isVideoPhoto } from '@/utils';
import { videoPlaybackOutlook } from '@/lib/media/mediaTypes';
import VideoPlayer, { VideoPlayerHandle } from '@/components/detail/VideoPlayer';
import AudioPlayer, { AudioPlayerHandle } from '@/components/detail/AudioPlayer';
import QuickLookCrossfade from '@/components/detail/QuickLookCrossfade';
import QuickLookImageLayer from '@/components/detail/QuickLookImageLayer';
import QuickLookStatusOverlay from '@/components/detail/QuickLookStatusOverlay';
import QuickLookToolbar from '@/components/detail/QuickLookToolbar';
import QuickLookTopBar from '@/components/detail/QuickLookTopBar';
import QuickLookFilmstrip from '@/components/detail/QuickLookFilmstrip';
import QuickLookTagPopover from '@/components/detail/QuickLookTagPopover';
import QuickLookInfoOverlay from '@/components/detail/QuickLookInfoOverlay';
import QuickLookCompareView from '@/components/detail/QuickLookCompareView';
import QuickLookCullingBasket from '@/components/detail/QuickLookCullingBasket';
import { useAdjacentPreload } from '@/hooks/useAdjacentPreload';
import { useCompareViewport } from '@/hooks/useCompareViewport';
import { useModalA11y } from '@/hooks/useModalA11y';
import { usePhotoCrossfade } from '@/hooks/usePhotoCrossfade';
import { usePhotoFullSrc } from '@/hooks/usePhotoFullSrc';
import { useQuickLookPreviewSrc } from '@/hooks/useQuickLookPreviewSrc';
import { usePhotoZoom } from '@/hooks/usePhotoZoom';
import { useSlideshow } from '@/hooks/useSlideshow';
import {
  cullingPace,
  cullingProgress,
  formatCullingDuration,
  jumpCullingGroup,
} from '@/lib/culling/culling';
import { peekAnyThumbUrl } from '@/lib/cache/thumbCache';
import { isImagePhoto } from '@/lib/media/mediaTypes';
import { recordPerfSample } from '@/lib/perf/perfMetrics';
import { shouldLoadFullOriginal } from '@/lib/media/quickLookPreview';
import type { RankedTag } from '@/lib/tags/tagOperations';
import type { ToastAction, ToastType } from '@/types/toast';
import { revealInFolder } from '@/services/fileService';

interface QuickLookProps {
  photo: Photo;
  onClose: () => void;
  onNext: () => void;
  onPrev: () => void;
  /** 跳回第一张（幻灯片循环播放） */
  onFirst?: () => void;
  hasNext: boolean;
  hasPrev: boolean;
  /** 当前视图中的位置（1-based 展示）与总数 */
  currentIndex?: number;
  totalCount?: number;
  /** 收藏切换 */
  onToggleFavorite?: (id: string) => void;
  /**
   * 相邻条目的原图地址：提前预热解码，翻页时不再看到「从黑到亮」的过程。
   * 由调用方按当前翻页范围给出（通常只有前后各一张）。
   */
  preloadSources?: string[];
  /**
   * 实况照片的配对视频。
   *
   * 配对视频已经不再作为独立条目出现在图库与「视频」里，但用户拍的是实况照片，
   * 那段视频仍然是这张照片的一部分 —— 这里给一个就地播放出口，
   * 而不是让用户为了看三秒视频去翻原目录。
   */
  liveVideo?: Photo;
  /**
   * 挑片模式：只多出「标记待删」这一层会话状态。
   * 不传时 QuickLook 的行为与界面完全不变。
   */
  culling?: {
    /** 当前这张是否已标记待删 */
    marked: boolean;
    /** 本轮已标记的总数 */
    markedCount: number;
    /** 已标删的照片（待删篮缩略图条；点任意一张撤销该张） */
    markedPhotos: Photo[];
    /** 本轮开始时间（节奏与剩余时间估算的基准） */
    startedAt: number;
    onMark: () => void;
    /** Shift+X：标记当前到所在日期 / 连拍组末尾 */
    onMarkRange: () => void;
    onUnmark: () => void;
    onUnmarkPhoto: (id: string) => void;
    onCommit: () => void;
  };
  /** 胶片条：当前翻页范围与当前索引（`G` 开关；打开时滚到当前张） */
  filmstrip?: {
    photos: Photo[];
    currentIndex: number;
    onJump: (photo: Photo) => void;
  };
  /** 上一张照片：按住 `C` 与它并排对比（不提供写操作） */
  previousPhoto?: Photo;
  /** 同文件夹音频播放列表（含当前曲目）；仅在音频时使用 */
  audioPlaylist?: Photo[];
  /** 跳到翻页范围里的任意一张（播放列表点选 / 自动下一首） */
  onSelectPhoto?: (photo: Photo) => void;
  /** 全库标签频次：QuickLook 内 `T` 打标签的建议来源 */
  rankedTags?: RankedTag[];
  /** 标签落盘（按内容指纹）；不提供时 `T` 浮层不启用 */
  onUpdatePhoto?: (id: string, data: Partial<Photo>) => void;
  /** Toast 通道（打标签后的撤销提示） */
  onNotify?: (message: string, type?: ToastType, action?: ToastAction) => void;
}

/**
 * 全屏预览（QuickLook）。
 *
 * 图片与视频共用同一层外壳（顶栏 / 翻页 / 收藏 / 幻灯片），
 * 媒体本身分别交给图片查看逻辑与 `VideoPlayer`：
 * - 图片：缩略图占位 → 原图淡入、滚轮锚点缩放、拖动边界约束；
 * - 视频：自定义控制条、缓冲反馈、倍速 / 画质 / 音量 / 循环 / PiP / 全屏。
 *
 * 具体状态分别住在几个 hook 里（缩放平移 / 幻灯片 / 翻页过渡 / 相邻预加载），
 * 控件显隐留在本文件：它与外壳焦点、键盘 Tab 是同一套时序，拆出去反而要来回传状态。
 */
const QuickLook: React.FC<QuickLookProps> = ({
  photo,
  onClose,
  onNext,
  onPrev,
  onFirst,
  hasNext,
  hasPrev,
  currentIndex,
  totalCount,
  onToggleFavorite,
  preloadSources,
  liveVideo,
  culling,
  filmstrip,
  previousPhoto,
  audioPlaylist,
  onSelectPhoto,
  rankedTags,
  onUpdatePhoto,
  onNotify,
}) => {
  // 大图加载状态：按 photo.id 记录，避免上一张的 load 事件误判当前这张（HEIC / 大图解码较慢）
  const [mediaStatus, setMediaStatus] = useState<{ id: string; state: 'ready' | 'error' } | null>(
    null
  );
  // 慢图才显示转圈：连续翻页时快速命中缓存，不应每张都闪一下加载动画
  const [showSpinner, setShowSpinner] = useState(false);

  const dialogRef = useRef<HTMLDivElement>(null);
  useModalA11y({ isOpen: true, onClose, containerRef: dialogRef, initialFocus: 'container' });
  const videoControlRef = useRef<VideoPlayerHandle | null>(null);
  const audioControlRef = useRef<AudioPlayerHandle | null>(null);

  const isVideo = isVideoPhoto(photo);
  const isAudio = isAudioPhoto(photo);
  /** 「只对图片有意义」的动作（缩放 / 旋转 / 幻灯片）统一用它判断 */
  const isImage = !isVideo && !isAudio;
  /** 实况播放：把配对视频就地放到媒体区，翻页 / 换图时自动退回图片 */
  const [isLivePlaying, setIsLivePlaying] = useState(false);
  useEffect(() => {
    setIsLivePlaying(false);
  }, [photo.id]);
  const showingVideo = isVideo || (isLivePlaying && Boolean(liveVideo));
  /** 容器层面的可播性预期：非 native 时给一次性提示（而非长期占据画面） */
  const playbackOutlook = isVideo ? videoPlaybackOutlook(photo.name) : 'native';
  const [showCodecHint, setShowCodecHint] = useState(playbackOutlook !== 'native');

  /* --------------------------- 浏览浮层（胶片条 / 标签 / 信息 / 对比） --------------------------- */
  const [showFilmstrip, setShowFilmstrip] = useState(false);
  const [showTagPopover, setShowTagPopover] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const [compareHeld, setCompareHeld] = useState(false);
  // 挑片节奏每秒重算一次：均速与剩余时间需要随时间走动，而不是只在翻页时更新
  const [cullingNow, setCullingNow] = useState(() => Date.now());
  const cullingActive = Boolean(culling);
  const cullingStartedAt = culling?.startedAt ?? 0;
  useEffect(() => {
    if (!cullingActive) return;
    setCullingNow(Date.now());
    const timer = window.setInterval(() => setCullingNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [cullingActive, cullingStartedAt]);
  const canTag = Boolean(rankedTags && onUpdatePhoto);
  const canCompare = Boolean(
    previousPhoto && isImagePhoto(photo) && isImagePhoto(previousPhoto) && !isVideo
  );
  const compareOpen = compareHeld && canCompare && Boolean(previousPhoto);

  // 换图时收起随当前张的编辑浮层，避免输入框内容跟到下一张
  useEffect(() => {
    setShowTagPopover(false);
    setCompareHeld(false);
  }, [photo.id]);

  const compareViewport = useCompareViewport({
    isOpen: compareOpen,
    resetKey: `${previousPhoto?.id ?? ''}|${photo.id}`,
    paneCount: 2,
  });
  const compareHandleKeyDown = compareViewport.handleKeyDown;

  // 兼容性提示只出现一次，8 秒后自动退场，不干扰观看
  useEffect(() => {
    if (playbackOutlook === 'native') return;
    setShowCodecHint(true);
    const timer = window.setTimeout(() => setShowCodecHint(false), 8000);
    return () => window.clearTimeout(timer);
  }, [photo.id, playbackOutlook]);

  const imageReady = mediaStatus?.id === photo.id && mediaStatus.state === 'ready';
  const imageFailed = mediaStatus?.id === photo.id && mediaStatus.state === 'error';
  /** QuickLook 首帧采样：进入 / 翻到这张 → 当前图片 ready（只留本机样本） */
  const perfFrameAtRef = useRef<number | null>(null);
  useLayoutEffect(() => {
    perfFrameAtRef.current = performance.now();
  }, [photo.id]);
  useEffect(() => {
    if (mediaStatus?.id !== photo.id || mediaStatus.state !== 'ready') return;
    const startedAt = perfFrameAtRef.current;
    if (startedAt === null) return;
    perfFrameAtRef.current = null;
    recordPerfSample('quicklook', performance.now() - startedAt);
  }, [mediaStatus, photo.id]);
  /**
   * 缩略图占位：先铺一层模糊小图，原图解码完成后再无缝替换。
   *
   * 大批量导入的条目没有 `photo.thumbnail`，但网格里通常已经解析过某个尺寸的
   * 缩略图。这里顺手取「任意尺寸已缓存」的那一张，打开预览时立刻有画面，
   * 而不是先黑一帧再等原图解码。
   */
  const placeholderSrc = useMemo(
    () =>
      !isVideo ? photo.thumbnail || (photo.path ? (peekAnyThumbUrl(photo.path) ?? '') : '') : '',
    [isVideo, photo.thumbnail, photo.path]
  );

  const {
    containerRef,
    mediaRef,
    scale,
    rotation,
    position,
    isDragging,
    zoomTo,
    handleZoom,
    handleToggleZoom,
    handleRotate,
    resetView,
    readTransform,
    handleMouseDown,
    handleMouseMove,
    handleMouseUp,
  } = usePhotoZoom({ photoId: photo.id, isVideo });

  /**
   * 两段式取图：
   * - 第一段（首帧）：2560 档预览，命中磁盘缓存零解码，未命中由主进程 / WebCodecs 生成；
   * - 第二段（放大后）：缩放进入 `shouldLoadFullOriginal` 区间才加载原图
   *   （HEIC 走 WebCodecs 硬解成 blob，其余就是 pm:// 原图）。
   * 原图未就绪时继续显示预览，不出现空帧；退回 1x 后立刻回到预览。
   */
  const zoomed = isImage && shouldLoadFullOriginal(scale);
  const { previewSrc } = useQuickLookPreviewSrc(photo, isImage);
  const fullSrc = usePhotoFullSrc(photo, { enabled: zoomed });
  const imageSrc = zoomed && fullSrc ? fullSrc : previewSrc;

  const {
    isSlideshow,
    toggleSlideshow,
    slideshowInterval,
    setSlideshowInterval,
    isIntervalMenuOpen,
    setIsIntervalMenuOpen,
    intervalMenuRef,
  } = useSlideshow({ isPlayback: isVideo || isAudio, hasNext, onNext, onFirst });

  const { outgoing, outgoingSrc, outgoingBoxed, outgoingRatio } = usePhotoCrossfade({
    photo,
    readTransform,
    currentSrc: imageSrc,
    imageReady,
    imageFailed,
  });

  useAdjacentPreload({ isVideo, preloadSources });

  useEffect(() => {
    if (imageReady || imageFailed) {
      setShowSpinner(false);
      return;
    }
    const timer = window.setTimeout(() => setShowSpinner(true), 160);
    return () => window.clearTimeout(timer);
  }, [imageReady, imageFailed, photo.id]);

  const toggleFavorite = useCallback(() => {
    onToggleFavorite?.(photo.id);
  }, [onToggleFavorite, photo.id]);

  /** 原图加载结果按 photo.id 记账，避免上一张的事件误判当前这张 */
  const handleMediaStatus = useCallback(
    (state: 'ready' | 'error') => {
      setMediaStatus({ id: photo.id, state });
    },
    [photo.id]
  );

  // 刚打开的一瞬间忽略点击：地图上双击光点会先打开预览，紧接着的第二次点击
  // 若不拦截，就会把刚打开（或正在入场）的预览直接关掉
  const openedAtRef = useRef(Date.now());
  const handleBackdropClick = useCallback(() => {
    if (Date.now() - openedAtRef.current < 300) return;
    onClose();
  }, [onClose]);

  /** 无法在应用内解码时，用系统播放器兜底 */
  const revealInFinder = useCallback(() => {
    if (photo.path) revealInFolder(photo.path);
  }, [photo.path]);

  const resetViewAll = useCallback(() => {
    resetView();
    videoControlRef.current?.resetView();
  }, [resetView]);

  /* ------------------------------ 键盘 ------------------------------ */
  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      // 挑片：⌘⌫ 必须走文件删除，不能被下面「修饰键留给系统」的守卫吞掉
      if (
        culling &&
        (e.metaKey || e.ctrlKey) &&
        !e.shiftKey &&
        !e.altKey &&
        e.key === 'Backspace'
      ) {
        e.preventDefault();
        culling.onCommit();
        return;
      }
      // 挑片：⌘→ / ⌘← 按日期或连拍组跳到下一组 / 上一组（不需要逐张翻）
      if (
        culling &&
        (e.metaKey || e.ctrlKey) &&
        !e.shiftKey &&
        !e.altKey &&
        (e.key === 'ArrowRight' || e.key === 'ArrowLeft')
      ) {
        e.preventDefault();
        const photos = filmstrip?.photos ?? [];
        const index =
          typeof currentIndex === 'number' && currentIndex >= 0
            ? currentIndex
            : photos.findIndex((item) => item.id === photo.id);
        const target = jumpCullingGroup(photos, index, e.key === 'ArrowRight' ? 1 : -1);
        const targetPhoto = target >= 0 ? photos[target] : undefined;
        if (targetPhoto && filmstrip) filmstrip.onJump(targetPhoto);
        return;
      }
      // 带修饰键的组合留给系统 / 应用级快捷键：否则 ⌘F 会被当成「收藏」、
      // ⌘R 旋转图片、⌘0 重置缩放，与系统习惯直接冲突
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      // 文本输入优先：标签输入框里敲 T / I / G / C 是文字，不是快捷键
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      const isInteractive = target?.closest(
        'button, input, select, textarea, a, [contenteditable="true"], [role="menuitemradio"]'
      );
      if (
        isInteractive &&
        [' ', 'Enter', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)
      )
        return;

      // 全屏时 Esc 交给浏览器退出全屏，不能让预览被一并关掉
      if (e.key === 'Escape' && document.fullscreenElement) return;

      // 按住 C：与上一张并排对比；对比态的方向键 / 缩放交给 CompareViewport，
      // 不能再触发翻页或收藏 —— 对比只做「看」，不碰挑片 / 去重状态。
      if (e.key === 'c' || e.key === 'C') {
        if (canCompare) {
          e.preventDefault();
          setCompareHeld(true);
        }
        return;
      }
      if (compareOpen) {
        const handled = [
          'ArrowLeft',
          'ArrowRight',
          'ArrowUp',
          'ArrowDown',
          '+',
          '=',
          '-',
          '_',
          '0',
          ' ',
          'Enter',
        ].includes(e.key);
        if (handled) {
          compareHandleKeyDown(e as unknown as React.KeyboardEvent);
          return;
        }
      }

      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
      }

      // 视频与音频共用同一套键盘语义（K 播放 / J L 快进快退 / M 静音 / ↑↓ 音量），
      // 只是背后的元素不同：句柄在这里先合并，下面的分支就不必各自判断媒体类型。
      const playback = isVideo ? videoControlRef.current : isAudio ? audioControlRef.current : null;

      switch (e.key) {
        // 翻页：视频模式下 H 仍可上一张，L 让位给「快进」
        case 'ArrowRight':
        case 'PageDown':
          if (hasNext) onNext();
          break;
        case 'l':
          if (playback) playback.seekBy(10);
          else if (hasNext) onNext();
          break;
        case 'ArrowLeft':
        case 'PageUp':
          if (hasPrev) onPrev();
          break;
        case 'h':
        case 'H':
          if (hasPrev) onPrev();
          break;
        case 'j':
        case 'J':
          if (playback) playback.seekBy(-10);
          break;
        // 逐帧查看：逗号 / 句点；上下档位用 Shift + 逗号 / 句点（即 < / >）
        case ',':
          if (isVideo) videoControlRef.current?.stepFrame(-1);
          break;
        case '.':
          if (isVideo) videoControlRef.current?.stepFrame(1);
          break;
        case '<':
          if (isVideo) videoControlRef.current?.adjustRate(-1);
          break;
        case '>':
          if (isVideo) videoControlRef.current?.adjustRate(1);
          break;
        case 'k':
        case 'K':
          if (playback) playback.togglePlay();
          break;
        case 'm':
        case 'M':
          if (playback) playback.toggleMute();
          break;
        case 'ArrowUp':
          if (playback) {
            e.preventDefault();
            playback.nudgeVolume(0.05);
          }
          break;
        case 'ArrowDown':
          if (playback) {
            e.preventDefault();
            playback.nudgeVolume(-0.05);
          }
          break;
        case 'Escape':
        case 'q':
        case 'Q':
          onClose();
          break;
        case '+':
        case '=':
          if (isImage) handleZoom(0.25);
          break;
        case '-':
        case '_':
          if (isImage) handleZoom(-0.25);
          break;
        case '0':
          resetViewAll();
          break;
        case 'r':
        case 'R':
          if (isImage) handleRotate(e.shiftKey ? -90 : 90);
          break;
        case 'f':
        case 'F':
          toggleFavorite();
          break;
        // 挑片模式：X 标记当前并前进，Z 撤销当前标记；都不带修饰键，避免和全局快捷键抢
        case 'x':
        case 'X':
          if (culling && !e.metaKey && !e.ctrlKey && !e.altKey) {
            // Shift+X：标记当前到所在组末尾；普通 X 仍逐张标记并前进
            if (e.shiftKey) culling.onMarkRange();
            else culling.onMark();
          }
          break;
        case 'z':
        case 'Z':
          if (culling && !e.metaKey && !e.ctrlKey && !e.altKey) culling.onUnmark();
          break;
        // 浏览内浮层：胶片条、标签输入、EXIF + 直方图，三者都不离开全屏
        case 'g':
        case 'G':
          if (filmstrip) {
            e.preventDefault();
            setShowFilmstrip((prev) => !prev);
          }
          break;
        case 't':
        case 'T':
          if (canTag) {
            e.preventDefault();
            setShowTagPopover((prev) => !prev);
          }
          break;
        case 'i':
        case 'I':
          e.preventDefault();
          setShowInfo((prev) => !prev);
          break;
        case ' ':
          e.preventDefault();
          if (playback) playback.togglePlay();
          else toggleSlideshow();
          break;
        default:
          break;
      }
    },
    [
      onClose,
      onNext,
      onPrev,
      hasNext,
      hasPrev,
      handleZoom,
      handleRotate,
      toggleFavorite,
      isVideo,
      isAudio,
      isImage,
      resetViewAll,
      toggleSlideshow,
      culling,
      canCompare,
      canTag,
      compareOpen,
      compareHandleKeyDown,
      filmstrip,
      currentIndex,
      photo.id,
    ]
  );

  useEffect(() => {
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleKeyDown]);

  // 松开 C（或窗口失焦）立即退出并排对比，避免按键状态粘住
  useEffect(() => {
    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.key === 'c' || event.key === 'C') setCompareHeld(false);
    };
    const handleBlur = () => setCompareHeld(false);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleBlur);
    return () => {
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
    };
  }, []);

  /* ------------------------------ 控制条显隐 ------------------------------ */
  const [showControls, setShowControls] = useState(true);
  const controlsTimeoutRef = useRef<number | null>(null);
  /** 控件被自动收起后按 Tab：先把控件显形，再让焦点落到关闭按钮 */
  const shouldFocusCloseRef = useRef(false);

  // 播放期间控件常显：随时能暂停 / 改间隔（并清掉播放开始前挂起的隐藏计时器）
  useEffect(() => {
    if (!isSlideshow) return;
    if (controlsTimeoutRef.current !== null) {
      window.clearTimeout(controlsTimeoutRef.current);
      controlsTimeoutRef.current = null;
    }
    setShowControls(true);
  }, [isSlideshow]);

  const resetControlsTimeout = useCallback(() => {
    setShowControls(true);
    if (controlsTimeoutRef.current !== null) window.clearTimeout(controlsTimeoutRef.current);
    // 幻灯片播放期间顶栏常显，方便随时暂停
    if (isSlideshow) return;
    controlsTimeoutRef.current = window.setTimeout(() => {
      const active = document.activeElement;
      const hasFocusedControl =
        active !== dialogRef.current && Boolean(dialogRef.current?.contains(active));
      if (scale === 1 && !hasFocusedControl) setShowControls(false);
    }, 3000);
  }, [isSlideshow, scale]);

  useEffect(() => {
    window.addEventListener('mousemove', resetControlsTimeout);
    resetControlsTimeout();
    return () => {
      window.removeEventListener('mousemove', resetControlsTimeout);
      if (controlsTimeoutRef.current !== null) window.clearTimeout(controlsTimeoutRef.current);
    };
  }, [resetControlsTimeout]);

  useLayoutEffect(() => {
    if (!showControls || !shouldFocusCloseRef.current) return;
    shouldFocusCloseRef.current = false;
    dialogRef.current?.querySelector<HTMLElement>('button[aria-label="关闭预览"]')?.focus();
  }, [showControls]);

  useEffect(() => {
    if (showControls) return;
    const revealForKeyboard = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      event.preventDefault();
      event.stopPropagation();
      shouldFocusCloseRef.current = true;
      setShowControls(true);
    };
    window.addEventListener('keydown', revealForKeyboard, true);
    return () => window.removeEventListener('keydown', revealForKeyboard, true);
  }, [showControls]);

  /* ------------------------------ 顶栏信息 ------------------------------ */
  const dims = photo.dimensions;
  /**
   * 宽高比：用于按比例撑开占位容器。
   * 尺寸还没回填时退回网格实测的 `gridAspect` —— 没有它占位分支不会启用，
   * 首帧就只剩一层纯黑底。
   */
  const aspectRatio =
    dims?.width && dims?.height
      ? dims.width / dims.height
      : photo.gridAspect && photo.gridAspect > 0
        ? photo.gridAspect
        : 0;
  const durationText = isVideo ? formatVideoDuration(photo.duration) : '';
  const chromeClass = showControls ? 'opacity-100' : 'opacity-0 pointer-events-none';

  const videoMetaText = useMemo(() => {
    if (!isVideo) return '';
    const parts = ['视频'];
    if (dims?.width && dims?.height) parts.push(`${dims.width}×${dims.height}`);
    if (durationText) parts.push(durationText);
    return parts.join(' · ');
  }, [dims?.height, dims?.width, durationText, isVideo]);

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={`预览 ${photo.name}`}
      className="darkroom-surface fixed inset-0 z-[100] bg-[rgba(12,11,10,0.96)] flex flex-col animate-overlayIn overflow-hidden select-none"
      onClick={handleBackdropClick}
      onFocusCapture={resetControlsTimeout}
    >
      {/* 顶栏：文件名 / 序号 / 缩放或视频信息 */}
      <QuickLookTopBar
        name={photo.name}
        currentIndex={currentIndex}
        totalCount={totalCount}
        isVideo={isVideo}
        scale={scale}
        isSlideshow={isSlideshow}
        slideshowInterval={slideshowInterval}
        videoMetaText={videoMetaText}
        showControls={showControls}
      />

      <button
        type="button"
        inert={!showControls}
        onClick={(e) => {
          e.stopPropagation();
          onClose();
        }}
        className={`absolute top-6 right-6 z-30 w-10 h-10 bg-[var(--bg-elevated)] backdrop-blur-xl hover:bg-[var(--bg-glass-hover)] rounded-full flex items-center justify-center text-[rgba(255,255,255,0.9)] transition-colors duration-120 border border-[rgba(255,255,255,0.1)] ${chromeClass}`}
        title="关闭（Esc）"
        aria-label="关闭预览"
      >
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
        >
          <line x1="18" y1="6" x2="6" y2="18" />
          <line x1="6" y1="6" x2="18" y2="18" />
        </svg>
      </button>

      {onToggleFavorite && (
        <button
          type="button"
          inert={!showControls}
          onClick={(e) => {
            e.stopPropagation();
            toggleFavorite();
          }}
          className={`absolute top-6 right-20 z-30 w-10 h-10 backdrop-blur-xl rounded-full flex items-center justify-center transition-colors duration-120 border ${chromeClass} ${
            photo.isFavorite
              ? 'bg-[rgba(var(--accent-pink-rgb),0.25)] border-[rgba(var(--accent-pink-rgb),0.4)] text-[var(--accent-pink)]'
              : 'bg-[rgba(30,30,40,0.85)] border-[rgba(255,255,255,0.1)] text-[rgba(255,255,255,0.9)] hover:text-[var(--accent-pink)]'
          }`}
          title={photo.isFavorite ? '取消收藏（F）' : '收藏（F）'}
          aria-label="收藏"
        >
          <svg
            width="18"
            height="18"
            fill={photo.isFavorite ? 'currentColor' : 'none'}
            stroke="currentColor"
            viewBox="0 0 24 24"
            strokeWidth="2"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z"
            />
          </svg>
        </button>
      )}

      {/* 挑片：当前这张已标记待删时给一个明确的状态，而不是只靠按键记忆 */}
      {culling?.marked && (
        <div
          className="absolute left-6 top-20 z-30 flex items-center gap-1.5 rounded-full border border-[rgba(var(--accent-pink-rgb),0.5)] bg-[rgba(var(--accent-pink-rgb),0.2)] px-3 py-1 text-body font-semibold text-[var(--accent-pink)] backdrop-blur-xl"
          title="这张已标记待删，按 Z 可撤销"
        >
          待删
        </div>
      )}

      {/* 实况照片：配对视频已被合并进这张图，这里给一个就地播放出口 */}
      {!isVideo && liveVideo && (
        <button
          type="button"
          inert={!showControls}
          onClick={(e) => {
            e.stopPropagation();
            setIsLivePlaying((prev) => !prev);
          }}
          title={
            isLivePlaying
              ? '停止实况视频，回到照片'
              : `播放实况视频（${liveVideo.name}，不会被复制或移动）`
          }
          aria-pressed={isLivePlaying}
          className={`absolute right-6 top-20 z-30 flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-body font-semibold backdrop-blur-xl transition-all duration-180 ${chromeClass} ${
            isLivePlaying
              ? 'border-[rgba(var(--accent-blue-rgb),0.6)] bg-[rgba(var(--accent-blue-rgb),0.28)] text-[var(--accent-blue)]'
              : 'border-[rgba(255,255,255,0.16)] bg-[rgba(20,19,18,0.55)] text-[rgba(255,255,255,0.86)] hover:border-[rgba(255,255,255,0.3)]'
          }`}
        >
          <svg
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="9" />
            <circle cx="12" cy="12" r="3" />
          </svg>
          {isLivePlaying ? '停止实况' : '实况'}
        </button>
      )}

      {/* 媒体区 */}
      <div
        className="flex-1 relative flex items-center justify-center w-full h-full overflow-hidden"
        ref={containerRef}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
      >
        {showingVideo ? (
          <VideoPlayer
            photo={isVideo ? photo : liveVideo!}
            controlRef={videoControlRef}
            onRevealInFinder={revealInFinder}
            onNext={isVideo && hasNext ? onNext : undefined}
            onPrev={isVideo && hasPrev ? onPrev : undefined}
          />
        ) : isAudio ? (
          <AudioPlayer
            photo={photo}
            playlist={audioPlaylist}
            onSelectTrack={onSelectPhoto}
            controlRef={audioControlRef}
            onRevealInFinder={revealInFinder}
          />
        ) : (
          <>
            {/* 交叉淡入：上一张的定格快照垫底；新图就绪时两层一起换位。
                尺寸规则与被替换的主图完全一致，否则过渡瞬间会看到一次缩放跳动 */}
            {outgoing && (
              <QuickLookCrossfade
                transform={outgoing.transform}
                src={outgoingSrc}
                boxed={outgoingBoxed}
                ratio={outgoingRatio}
                hidden={imageReady || imageFailed}
              />
            )}
            <QuickLookStatusOverlay
              showSpinner={showSpinner}
              failed={imageFailed}
              photoName={photo.name}
            />

            <QuickLookImageLayer
              photoName={photo.name}
              fullSrc={imageSrc}
              placeholderSrc={placeholderSrc}
              aspectRatio={aspectRatio}
              imageReady={imageReady}
              imageFailed={imageFailed}
              mediaRef={mediaRef}
              transform={{ x: position.x, y: position.y, rotation, scale, dragging: isDragging }}
              hasOutgoing={Boolean(outgoing)}
              onToggleZoom={handleToggleZoom}
              onMouseDown={handleMouseDown}
              onStatus={handleMediaStatus}
            />
          </>
        )}

        {hasPrev && (
          <div
            inert={!showControls}
            className={`absolute left-0 z-20 group cursor-pointer transition-opacity duration-240 ${chromeClass} ${
              isVideo
                ? 'top-1/2 -translate-y-1/2 -mt-3 p-3 pl-4'
                : 'inset-y-0 w-24 flex items-center justify-start pl-4 hover:bg-gradient-to-r hover:from-[rgba(0,0,0,0.4)] hover:to-transparent'
            }`}
            onClick={(e) => {
              e.stopPropagation();
              onPrev();
            }}
          >
            <button
              className="w-12 h-12 bg-[var(--bg-elevated)] backdrop-blur-xl border border-[rgba(255,255,255,0.1)] rounded-full flex items-center justify-center text-[rgba(255,255,255,0.9)] opacity-40 group-hover:opacity-100 group-hover:border-[rgba(255,255,255,0.4)] transform -translate-x-2 group-hover:translate-x-0 transition-all duration-240 shadow-lg"
              title="上一张（←）"
              aria-label="上一张"
            >
              <svg
                width="24"
                height="24"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <path d="M15 18l-6-6 6-6" />
              </svg>
            </button>
          </div>
        )}

        {hasNext && (
          <div
            inert={!showControls}
            className={`absolute right-0 z-20 group cursor-pointer transition-opacity duration-240 ${chromeClass} ${
              isVideo
                ? 'top-1/2 -translate-y-1/2 -mt-3 p-3 pr-4'
                : 'inset-y-0 w-24 flex items-center justify-end pr-4 hover:bg-gradient-to-l hover:from-[rgba(0,0,0,0.4)] hover:to-transparent'
            }`}
            onClick={(e) => {
              e.stopPropagation();
              onNext();
            }}
          >
            <button
              className="w-12 h-12 bg-[var(--bg-elevated)] backdrop-blur-xl border border-[rgba(255,255,255,0.1)] rounded-full flex items-center justify-center text-[rgba(255,255,255,0.9)] opacity-40 group-hover:opacity-100 group-hover:border-[rgba(255,255,255,0.4)] transform translate-x-2 group-hover:translate-x-0 transition-all duration-240 shadow-lg"
              title="下一张（→）"
              aria-label="下一张"
            >
              <svg
                width="24"
                height="24"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <path d="M9 18l6-6-6-6" />
              </svg>
            </button>
          </div>
        )}
      </div>

      {/* 按住 C：与上一张并排；松开回到单张预览，不提供保留 / 标记等写操作 */}
      {compareOpen && previousPhoto && (
        <QuickLookCompareView previous={previousPhoto} current={photo} viewport={compareViewport} />
      )}

      {/* EXIF + 当前画面直方图：I 开关，固定在左上角不遮挡中心 */}
      <QuickLookInfoOverlay photo={photo} src={imageSrc} show={showInfo} />

      {/* 全屏内打标签：T 开关，复用 TagEditor 与 handleUpdatePhoto 落盘链路 */}
      {showTagPopover && rankedTags && onUpdatePhoto && (
        <QuickLookTagPopover
          photo={photo}
          rankedTags={rankedTags}
          onUpdatePhoto={onUpdatePhoto}
          onNotify={onNotify}
          onClose={() => setShowTagPopover(false)}
        />
      )}

      {/* 胶片条：G 开关，只渲染视口附近十几格（160 尺寸缩略图，不占 high 槽位） */}
      {filmstrip && showFilmstrip && (
        <div inert={!showControls} className="contents">
          <QuickLookFilmstrip
            photos={filmstrip.photos}
            currentIndex={filmstrip.currentIndex}
            onJump={(target) => filmstrip.onJump(target)}
            raised={Boolean(culling)}
          />
        </div>
      )}

      {/* 视频自带的控制条已足够完整，这里只在图片模式下给底部工具栏 */}
      {!isVideo && (
        <QuickLookToolbar
          showControls={showControls}
          isFavorite={photo.isFavorite}
          onToggleFavorite={onToggleFavorite ? toggleFavorite : undefined}
          zoom={{ scale, onZoom: handleZoom, onFit: () => zoomTo(1) }}
          onRotate={handleRotate}
          slideshow={{
            active: isSlideshow,
            onToggle: toggleSlideshow,
            interval: slideshowInterval,
            onSelectInterval: setSlideshowInterval,
            menuOpen: isIntervalMenuOpen,
            onToggleMenu: () => setIsIntervalMenuOpen((prev) => !prev),
            onCloseMenu: () => setIsIntervalMenuOpen(false),
            menuRef: intervalMenuRef,
          }}
          onReset={resetViewAll}
        />
      )}

      {/* 挑片进度带 + 待删篮：键盘工作流的主反馈，不随鼠标闲置隐藏 */}
      {culling && (
        <div
          className="absolute bottom-24 left-1/2 z-30 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-col items-center gap-2"
          onClick={(e) => e.stopPropagation()}
        >
          {culling.markedPhotos.length > 0 && (
            <QuickLookCullingBasket
              photos={culling.markedPhotos}
              onUnmark={culling.onUnmarkPhoto}
            />
          )}
          <div className="glass-surface glass-surface--strong flex max-w-full items-center gap-3 rounded-xl px-3 py-2">
            {(() => {
              const progress = cullingProgress(
                totalCount ?? 0,
                currentIndex ?? -1,
                culling.markedCount
              );
              const pace = cullingPace({
                elapsedMs: Math.max(0, cullingNow - culling.startedAt),
                seen: progress.seen,
                total: progress.total,
              });
              return (
                <>
                  <span className="whitespace-nowrap font-numeric text-body tabular-nums text-[rgba(255,255,255,0.75)]">
                    第 {progress.seen} / {progress.total} 张
                  </span>
                  <span className="h-4 w-px shrink-0 bg-[rgba(255,255,255,0.18)]" />
                  <span className="whitespace-nowrap text-body text-[rgba(255,255,255,0.75)]">
                    标记删除{' '}
                    <span className="font-numeric font-semibold text-[var(--accent-pink)]">
                      {culling.markedCount}
                    </span>
                  </span>
                  {pace.perPhotoMs !== null && (
                    <>
                      <span className="hidden h-4 w-px shrink-0 bg-[rgba(255,255,255,0.18)] md:block" />
                      <span
                        data-testid="culling-pace"
                        className="hidden whitespace-nowrap text-caption tabular-nums text-[rgba(255,255,255,0.6)] md:inline"
                        title="按本轮已看张数估算；仅本机计时，不写盘"
                      >
                        均速 {formatCullingDuration(pace.perPhotoMs)}/张
                        {pace.remainingMs !== null && pace.remaining > 0
                          ? ` · 剩余约 ${formatCullingDuration(pace.remainingMs)}`
                          : ''}
                      </span>
                    </>
                  )}
                  <span className="hidden items-center gap-1 text-micro text-[rgba(255,255,255,0.5)] xl:flex">
                    <kbd className="kbd">X</kbd> 标记 <kbd className="kbd">⇧X</kbd> 整组{' '}
                    <kbd className="kbd">Z</kbd> 撤销 <kbd className="kbd">⌘→</kbd> 下一组
                  </span>
                </>
              );
            })()}
            <button
              type="button"
              onClick={culling.onCommit}
              disabled={culling.markedCount === 0}
              title="删除全部标记（⌘⌫）"
              className="flex shrink-0 items-center gap-1.5 rounded-lg bg-[var(--accent-pink)] px-2.5 py-1.5 text-body font-semibold text-[var(--accent-contrast)] transition-all hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
            >
              删除标记 <span className="font-numeric">⌘⌫</span>
            </button>
          </div>
        </div>
      )}

      {/* 视频兼容性提示：容器可能不被内置解码器支持时提前给出预期管理 */}
      {isVideo && showCodecHint && (
        <div className="absolute bottom-32 left-0 right-0 flex justify-center z-20 pointer-events-none px-4">
          <span className="glass-surface glass-surface--strong max-w-[min(80vw,520px)] px-3 py-1.5 rounded-full text-micro text-center font-medium text-[rgba(255,255,255,0.82)] animate-fadeInUp">
            {playbackOutlook === 'unsupported'
              ? '内置播放器打不开这种格式，可在访达中用系统播放器打开'
              : '这种格式可能无法在应用内播放，若没有画面可用系统播放器打开'}
          </span>
        </div>
      )}
    </div>
  );
};

export default QuickLook;
