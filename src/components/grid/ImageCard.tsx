import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Photo } from '@/types';
import { extOfName, formatVideoDuration, isAudioPhoto, isImagePhoto, isVideoPhoto } from '@/utils';
import { useThumbnailSrc } from '@/hooks/useThumbnailSrc';
import { useVideoPoster } from '@/hooks/useVideoPoster';
import { useDevicePixelRatio } from '@/hooks/useDevicePixelRatio';
import { createLruCache } from '@/lib/cache/cacheManager';
import {
  invalidateThumbUrl,
  peekThumbUrl,
  requestThumbnail,
  thumbRequestSize,
} from '@/lib/cache/thumbCache';
import { cardInfoDensity } from '@/lib/grid/cardDensity';
import { CARD_PEEK_DELAY_MS, CARD_PEEK_SIZE, prefersReducedMotion } from '@/lib/ui/cardPeek';

/**
 * 「这张图已经解码并显示过」的地址集合。
 *
 * 虚拟化会把滚出视口的卡片整个卸载，滚回来时是**重新挂载**：
 * 如果每张卡片都从 `loaded = false` 起步，即便地址命中了内存缓存，
 * 也要先画一帧占位、再播 300ms 淡入 —— 快速上下滚动时就是整屏闪。
 * 这里跨挂载记住已解码的地址，重新挂载时直接以不透明状态出图。
 *
 * 走统一 LRU 而不是无界 Set：长时间浏览后它必须能被内存压力裁剪。
 */
const loadedThumbCache = createLruCache<string, true>('loadedThumb', 4000, 'volatile');

/**
 * 网格中的一张卡片。
 *
 * 这个组件被 `React.memo` 包着，所以两条纪律必须守住：
 * 1. **所有回调都必须是稳定引用**（调用方用 ref 转发），否则 memo 完全失效，
 *    万级图库滚动时每帧都会重渲染全部可见卡片；
 * 2. **不要在这里读全局状态**（选择态、拖拽态都由 props 传入），
 *    否则 memo 的比较逻辑与真实依赖不一致。
 */
/** 注意：所有回调都必须是稳定引用，否则 React.memo 会失效 */
interface ImageCardProps {
  photo: Photo;
  isSelected: boolean;
  onSelect: (id: string, multiSelect: boolean) => void;
  onRange: (id: string) => void;
  onOpen: (photo: Photo) => void;
  onMenu: (e: React.MouseEvent, photo: Photo) => void;
  onToggleFavorite: (id: string) => void;
  /** 复制这张图片到系统剪贴板（仅图片可用；与右键「复制图片」同一条链路） */
  onCopyImage: (photo: Photo) => void;
  onShowDeleteConfirm: () => void;
  /**
   * 拖出到系统（访达 / 邮件 / 聊天窗口）。
   *
   * 事件必须交给调用方处理并 `preventDefault()`：浏览器默认拖影是缩略图的一个
   * 半透明残影，尺寸与内容都不受控；真正的拖放会话由主进程 `start-drag` 接管。
   */
  onDragOut: (photo: Photo, e: React.DragEvent) => void;
  /** 卡片渲染宽度（CSS px），用于按屏幕像素比按需提升缩略图分辨率 */
  cardWidth: number;
  /** 卡片图片区渲染高度（CSS px）：竖图的最长边是高度，必须一起参与档位计算 */
  cardHeight: number;
  /** 已从磁盘删除、正在播塌陷动画：此时卡片还在，但已不可交互 */
  isExiting: boolean;
  /** 首屏入场的交错延迟（ms）；undefined 表示不参与入场动画 */
  enterDelay?: number;
  /** 快速滚动中：延后请求缩略图，停稳后再补 */
  deferLoad?: boolean;
  /**
   * 缩略图载入后回报实测宽高比（宽 / 高）。
   * 入库时尺寸还没回填，网格只能按兜底比例铺；这是「看得见的那一张立刻收敛」的通道。
   */
  onMeasured?: (id: string, aspect: number) => void;
}

/**
 * 缩略图浮层控件（选择 / 复制 / 删除）共用同一套几何参数：
 * 三个按钮尺寸、圆角、描边、图标盒子完全相同，任意组合下都等大、居中、水平对齐。
 * - 28px 圆底 + 16px 图标：缩略图缩到很小时仍留有可点面积，图标也不会糊成一团；
 * - 半透明黑底 + 1px 白描边：亮底、暗底照片上都有稳定对比度；
 * - 选择 / 操作按钮平时隐藏，hover 或选中时才出现，不遮挡照片本身。
 *
 * 注意这里**不含** `backdrop-blur`：它会给每个卡片常驻一块合成层，
 * 一屏几十张就是上百块要参与滚动合成的滤镜。只在实际可见的状态里加，
 * 视觉不变，静态时不再为看不见的按钮付出代价。
 */
const OVERLAY_BTN =
  'flex items-center justify-center w-7 h-7 rounded-full border border-[rgba(255,255,255,0.24)] bg-[rgba(0,0,0,0.42)] text-white transition-all duration-180 hover:scale-[1.06] active:scale-[0.94] focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-[rgba(var(--accent-blue-rgb),0.6)]';

/** 图标盒子统一 16px：几何上对齐，视觉重量再靠 strokeWidth 微调 */
const OVERLAY_ICON = 'w-4 h-4';

const ImageCard = React.memo(
  ({
    photo,
    isSelected,
    onSelect,
    onRange,
    onOpen,
    onMenu,
    onCopyImage,
    onShowDeleteConfirm,
    onDragOut,
    cardWidth,
    cardHeight,
    isExiting,
    enterDelay,
    deferLoad = false,
    onMeasured,
  }: ImageCardProps) => {
    const imgRef = useRef<HTMLImageElement>(null);

    const isVideo = isVideoPhoto(photo);
    const isAudio = isAudioPhoto(photo);
    const isImage = isImagePhoto(photo);
    const infoDensity = cardInfoDensity(cardWidth);

    // 磁盘缩略图按需解析：进入视口才请求，按「渲染盒最长边 × 屏幕像素比」自动提升清晰度。
    // 只用宽度会让竖图（手机截屏 / 竖拍）被严重低估 —— 缩略图按最长边缩放，竖图的最长边是高度。
    // DPR 走共享订阅：窗口拖到 4K 外接屏 / 改缩放模式时自动重算档位。
    const dpr = useDevicePixelRatio();
    const targetSize = thumbRequestSize(cardWidth, cardHeight, dpr);
    const src = useThumbnailSrc(photo, targetSize, { defer: deferLoad });
    // 视频首帧：命中缩略图直接当图片用；否则退化为 <video> 静帧
    const poster = useVideoPoster(photo, targetSize);
    const mediaSrc = isVideo ? poster.src : src;

    /**
     * 悬停 peek：停 500ms 后用 2560 档预览在卡片原位浮一层，
     * 移开 / 快速滚动 / 卸载时立即取消。只走 low 优先级，不占视口内请求的槽位；
     * 视频不在这里自动播放，仍只显示首帧与时长。
     */
    const [peekSrc, setPeekSrc] = useState<string | null>(null);
    const [peekReduceMotion, setPeekReduceMotion] = useState(false);
    const peekTimerRef = useRef<number | null>(null);
    const peekCancelRef = useRef<(() => void) | null>(null);
    const peekGenerationRef = useRef(0);

    const clearPeekTimer = useCallback(() => {
      if (peekTimerRef.current !== null) {
        window.clearTimeout(peekTimerRef.current);
        peekTimerRef.current = null;
      }
      if (peekCancelRef.current) {
        peekCancelRef.current();
        peekCancelRef.current = null;
      }
      peekGenerationRef.current += 1;
    }, []);

    const cancelPeek = useCallback(() => {
      clearPeekTimer();
      setPeekSrc(null);
    }, [clearPeekTimer]);

    const handlePeekEnter = useCallback(() => {
      if (!isImage || deferLoad || !photo.path) return;
      clearPeekTimer();
      const generation = peekGenerationRef.current;
      peekTimerRef.current = window.setTimeout(() => {
        peekTimerRef.current = null;
        const filePath = photo.path;
        if (!filePath) return;
        const key = `${filePath}|${CARD_PEEK_SIZE}`;
        const cached = peekThumbUrl(key);
        if (cached) {
          setPeekReduceMotion(prefersReducedMotion());
          setPeekSrc(cached);
          return;
        }
        const request = requestThumbnail(filePath, CARD_PEEK_SIZE, { priority: 'low' });
        peekCancelRef.current = request.cancel;
        void request.promise.then((url) => {
          if (peekGenerationRef.current !== generation) return;
          peekCancelRef.current = null;
          if (!url) return;
          setPeekReduceMotion(prefersReducedMotion());
          setPeekSrc(url);
        });
      }, CARD_PEEK_DELAY_MS);
    }, [clearPeekTimer, deferLoad, isImage, photo.path]);

    const handlePeekLeave = useCallback(() => {
      cancelPeek();
    }, [cancelPeek]);

    // 快速滚动开始 / 结束时把还没浮出的预览掐掉：滚动过程中请求大图只会挤占队列
    useEffect(() => {
      if (deferLoad) cancelPeek();
    }, [cancelPeek, deferLoad]);

    useEffect(
      () => () => {
        clearPeekTimer();
      },
      [clearPeekTimer]
    );

    /**
     * 初始已加载状态从缓存推断：这张地址在本会话里显示过，就直接以终态出现，
     * 不再播「占位 → 淡入」。重新挂载（虚拟化回收）是这里唯一的判断场景。
     */
    const [loaded, setLoaded] = useState(() => (mediaSrc ? loadedThumbCache.has(mediaSrc) : false));
    const [loadError, setLoadError] = useState(false);

    const markLoaded = useCallback(() => {
      if (mediaSrc) loadedThumbCache.set(mediaSrc, true);
      setLoaded(true);
    }, [mediaSrc]);

    const handleImageLoad = useCallback(() => {
      markLoaded();
    }, [markLoaded]);

    /**
     * 图片载入：除了翻「已加载」标志，顺手把真实宽高比回报给网格。
     * 缩略图是等比缩放 + 已按 EXIF 方向校正的，所以这一段比例可信，且不必等主进程回填。
     */
    const handleImgLoad = useCallback(
      (e: React.SyntheticEvent<HTMLImageElement>) => {
        markLoaded();
        if (!onMeasured) return;
        const { naturalWidth, naturalHeight } = e.currentTarget;
        if (naturalWidth > 0 && naturalHeight > 0) {
          onMeasured(photo.id, naturalWidth / naturalHeight);
        }
      },
      [markLoaded, onMeasured, photo.id]
    );

    const handleImageError = useCallback(() => {
      // 失败地址不要留在「已加载」表里，否则修好后重新挂载仍会直接出图并再次报错
      if (mediaSrc) loadedThumbCache.delete(mediaSrc);
      // 同时作废这条解析结果：缩略图磁盘缓存会被裁剪，留着它只会让下次重挂载再失败一次
      if (!isVideo && photo.path) invalidateThumbUrl(photo.path, targetSize, mediaSrc ?? undefined);
      setLoadError(true);
    }, [isVideo, mediaSrc, photo.path, targetSize]);

    /**
     * 地址换了就清掉上一张的失败态。
     * 缩略图在后台升级 / 重新解析后会给出新地址，旧地址的错误不该继续压在新图上 ——
     * 否则用户会看到「图已经出来了，错误提示还盖在上面」，只能手动点重试。
     */
    useEffect(() => {
      setLoadError(false);
    }, [mediaSrc]);

    const retryLoading = useCallback(() => {
      setLoadError(false);
      setLoaded(false);
      if (imgRef.current && src) {
        imgRef.current.src = src;
      }
    }, [src]);

    const handleClick = useCallback(
      (e: React.MouseEvent) => {
        if (e.shiftKey) {
          onRange(photo.id);
          return;
        }
        onSelect(photo.id, e.metaKey || e.ctrlKey);
      },
      [photo.id, onSelect, onRange]
    );

    // 视频且主进程/抓帧均不可用：直接用 <video> 渲染首帧兜底
    const useVideoElement = isVideo && !poster.src && poster.failed;

    /**
     * 兜底 `<video>` 也不能无限转圈：容器不被支持时 Chromium 可能既不触发
     * loadeddata 也不触发 error，卡片就会一直停在骨架上。给它一个上限，
     * 超时按「无法预览」处理，并给出用系统播放器打开的提示。
     */
    useEffect(() => {
      if (!useVideoElement || loaded || loadError) return;
      const timer = window.setTimeout(() => setLoadError(true), 8000);
      return () => window.clearTimeout(timer);
    }, [useVideoElement, loaded, loadError]);
    // 音频不等 src：没有封面是常态，底板本身就是终态，空白相纸只会显得「一直在加载」
    const mediaPending = isVideo ? !poster.src && !poster.failed : !src && !isAudio;

    // 视频时长角标：元数据只能由播放器加载后上报，未就绪时不显示（而不是显示 0:00）
    const durationLabel = isVideo ? formatVideoDuration(photo.duration) : '';

    /**
     * 比例已知 → 按原形状完整显示（截屏里的文字、人脸边缘都不能裁）；
     * 比例未知 → 先填满卡片。后者只在尺寸回填前的极短窗口出现，
     * 用 contain 的话一张 3:4 竖图会在 1:1 卡片里空出两侧，满屏都是白洞。
     */
    const fitClass = photo.dimensions || photo.gridAspect ? 'object-contain' : 'object-cover';
    const tags = photo.tags ?? [];
    const showFavoriteMark = infoDensity !== 'small' && photo.isFavorite && !isSelected;
    const labelAlwaysVisible = infoDensity === 'large';

    return (
      <div
        data-testid="photo-card"
        /* e2e 用文件名定位「那一张」：卡片本身没有文字，图片地址是会话内的 blob/pm 协议，
           只有文件名在测试与用户眼里是同一个稳定标识。 */
        data-photo-name={photo.name}
        data-info-density={infoDensity}
        onClick={handleClick}
        onDoubleClick={() => onOpen(photo)}
        onContextMenu={(e) => onMenu(e, photo)}
        onPointerEnter={handlePeekEnter}
        onPointerLeave={handlePeekLeave}
        onPointerCancel={handlePeekLeave}
        /* 整张卡片是一个拖拽源：拖到访达是导出，拖到侧栏文件夹是移动。
           内部 <img> 显式 draggable={false}，否则浏览器会把图片自身当拖拽源，
           拖出来的残影是缩略图本身、且会触发全局导入遮罩。 */
        draggable={!isExiting}
        onDragCapture={cancelPeek}
        onDragStart={(e) => onDragOut(photo, e)}
        style={enterDelay !== undefined ? { animationDelay: `${enterDelay}ms` } : undefined}
        className={`group relative flex flex-col items-center p-px rounded-xs cursor-pointer w-full h-full transition-[transform,opacity] duration-180 ease-out ${enterDelay !== undefined ? 'animate-fadeIn ' : ''}${
          isExiting ? 'opacity-0 scale-[0.92] pointer-events-none' : ''
        }`}
      >
        {/* 照片本身：静止只有照片与一道发丝内描边；悬停浮起 1px、描边提亮一档，
            投影保持 --shadow-photo 不变 —— 「浮起」只有一种回答。 */}
        <div
          className={`relative flex-1 min-h-0 w-full rounded-[3px] overflow-hidden bg-[var(--bg-card)] border shadow-[var(--shadow-photo)] transition-[border-color,transform] duration-120 ease-out group-hover:-translate-y-px ${
            isSelected
              ? 'border-transparent'
              : 'border-[var(--photo-ring)] group-hover:border-[var(--border-hover)]'
          }`}
        >
          {/* 悬停 peek：停 500ms 后原位浮出 2560 档预览，移开即收。
              减少动态效果时直接出现，不播淡入。 */}
          {peekSrc && !loadError && (
            <div
              data-testid="card-peek"
              aria-hidden="true"
              className={`pointer-events-none absolute inset-0 z-[5] flex items-center justify-center bg-[rgba(12,11,10,0.86)] ${
                peekReduceMotion ? '' : 'animate-fadeIn'
              }`}
            >
              <img
                src={peekSrc}
                alt=""
                draggable={false}
                className="max-h-full max-w-full object-contain"
              />
            </div>
          )}

          {/* 选择圈：静止时不存在；悬停才在右上角浮现一枚 20px 细环，选中变成实心琥珀勾。
              它回答「我选了没有」，所以不需要底、不需要模糊、也不需要第二个按钮。
              选中后的复制 / 删除移到左上角，右上角始终只回答「选没选」。 */}
          <button
            type="button"
            role="checkbox"
            aria-checked={isSelected}
            aria-label={isSelected ? '取消选择' : '选择'}
            title={isSelected ? '取消选择' : '选择'}
            onClick={(e) => {
              e.stopPropagation();
              onSelect(photo.id, true);
            }}
            className={`absolute top-1.5 right-1.5 z-10 flex h-5 w-5 cursor-pointer items-center justify-center rounded-full transition-[opacity,transform,background-color,border-color] duration-120 ease-out ${
              isSelected
                ? 'opacity-100 scale-100 border border-[var(--accent-blue)] bg-[var(--accent-blue)] text-[var(--accent-contrast)]'
                : 'opacity-0 scale-95 border border-[rgba(255,255,255,0.85)] bg-[rgba(0,0,0,0.28)] text-transparent group-hover:opacity-100 group-hover:scale-100 group-focus-within:opacity-100 hover:border-white hover:bg-[rgba(0,0,0,0.5)]'
            }`}
          >
            <svg
              className={`h-3 w-3 transition-[transform] duration-120 ease-out ${isSelected ? 'scale-100' : 'scale-50'}`}
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              strokeWidth="2.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M5 13l4 4L19 7" />
            </svg>
          </button>

          {/* 密度信息层级：中档只露收藏态；小档只留图，信息进悬停条。
              全部叠在图片区内部，不改变卡片占位高度，切档不会让布局跳动。 */}
          {showFavoriteMark && (
            <span
              aria-label="已收藏"
              title="已收藏"
              className="pointer-events-none absolute top-1.5 left-1.5 z-[7] flex h-5 w-5 items-center justify-center rounded-full bg-[rgba(0,0,0,0.42)] text-[var(--accent-pink)] shadow-sm"
            >
              <svg className="h-3 w-3" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5A5.5 5.5 0 0 1 7.5 3c1.74 0 3.41.81 4.5 2.09A6 6 0 0 1 16.5 3 5.5 5.5 0 0 1 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
              </svg>
            </span>
          )}

          {/* 选中后的操作：只留「复制这张」与「删除」两个 —— 收藏在右键菜单与详情面板里。
              静止与悬停时这一区不存在，照片上不挂任何常驻仪表。 */}
          {isSelected && (
            <div className="absolute top-1.5 left-1.5 z-10 flex items-center gap-1.5 animate-fadeIn">
              {isImage && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onCopyImage(photo);
                  }}
                  className={`${OVERLAY_BTN} cursor-pointer hover:border-[rgba(var(--accent-blue-rgb),0.75)] hover:bg-[rgba(var(--accent-blue-rgb),0.35)]`}
                  title="复制图片"
                  aria-label="复制图片"
                >
                  {/* 两张错位叠放的圆角方片：标准「复制」语义，线宽与右侧删除一致 */}
                  <svg
                    className={OVERLAY_ICON}
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <rect x="9" y="9" width="11" height="11" rx="2" />
                    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                  </svg>
                </button>
              )}

              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onShowDeleteConfirm();
                }}
                className={`${OVERLAY_BTN} hover:text-[var(--accent-pink)] hover:border-[rgba(var(--accent-pink-rgb),0.7)] hover:bg-[rgba(var(--accent-pink-rgb),0.28)]`}
                title="删除"
                aria-label="删除选中"
              >
                <svg className={OVERLAY_ICON} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
                  />
                </svg>
              </button>
            </div>
          )}

          {/* 未加载：一张空白的相纸，不转圈。
              一屏几十张卡片同时旋转，是全应用最吵的画面，也和「界面退后」相反；
              缩略图请求本身保证会落定（见 useThumbnailSrc），空框只是极短的过程态，
              真正的「在动」由图片载入后的淡入表达 —— 占位与照片之间是一次交叉淡入。 */}
          {(!loaded || mediaPending) && !loadError && (
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-[var(--bg-card)] ring-1 ring-inset ring-[var(--photo-ring)]"
            />
          )}

          {loadError && (
            <div className="absolute inset-0 bg-[rgba(var(--accent-pink-rgb),0.05)] backdrop-blur-xs flex flex-col items-center justify-center p-4">
              <svg
                className="w-12 h-12 text-[rgba(var(--accent-pink-rgb),0.4)] mb-3"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <circle cx="12" cy="12" r="10"></circle>
                <line x1="12" y1="8" x2="12" y2="12"></line>
                <line x1="12" y1="16" x2="12.01" y2="16"></line>
              </svg>
              <p className="text-body-lg text-[rgba(var(--accent-pink-rgb),0.7)] text-center">
                {isVideo ? '无法预览此视频' : '图片加载失败'}
              </p>
              {isVideo && (
                <p className="mt-1.5 text-caption leading-snug text-[rgba(var(--accent-pink-rgb),0.55)] text-center">
                  编码格式可能不受支持，可右键「在访达中显示」用系统播放器打开
                </p>
              )}
              {!isVideo && (
                <button
                  onClick={retryLoading}
                  className="mt-3 px-3 py-1.5 text-caption bg-[rgba(var(--accent-pink-rgb),0.2)] text-[var(--accent-pink-hover)] rounded-lg hover:bg-[rgba(var(--accent-pink-rgb),0.3)] transition-colors border border-[rgba(var(--accent-pink-rgb),0.3)]"
                >
                  重试
                </button>
              )}
            </div>
          )}

          {useVideoElement ? (
            <video
              src={`${photo.url}#t=0.1`}
              preload="metadata"
              muted
              playsInline
              className={`w-full h-full ${fitClass} transition-[opacity,transform] duration-240 ease-out ${
                loaded ? 'opacity-100 scale-100 ' : 'opacity-0 scale-105'
              }`}
              onLoadedData={handleImageLoad}
              onError={handleImageError}
            />
          ) : (
            <img
              ref={imgRef}
              src={mediaSrc ?? undefined}
              alt={photo.name}
              className={`w-full h-full ${fitClass} transition-[opacity,transform] duration-240 ease-out ${
                loaded ? 'opacity-100 scale-100 ' : 'opacity-0 scale-105'
              }`}
              loading="lazy"
              decoding="async"
              /* <img> 默认可拖，会拖出一张半透明残影并触发全局导入遮罩 */
              draggable={false}
              onLoad={handleImgLoad}
              onError={handleImageError}
            />
          )}

          {/* 选中环独立成一层：用透明度过渡取代「conditional ring」的硬切，
              选中 / 取消选中都看得见它来去；只有 2px 琥珀内描边，不再叠加内发光 */}
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute inset-0 z-[4] rounded-[inherit] ring-2 ring-inset ring-[var(--accent-blue)] transition-opacity duration-120 ease-out ${
              isSelected ? 'opacity-100' : 'opacity-0'
            }`}
          />

          {/* 音频底板：有封面时被封面完全盖住，没有封面时它就是这张卡片的样子。
              不做「先查有没有封面再决定画什么」——那要多一次状态与一帧闪烁。 */}
          {isAudio && !loadError && (
            <div className="absolute inset-0 z-[3] flex items-center justify-center bg-[var(--bg-secondary)]">
              <svg
                className="w-10 h-10 text-[var(--text-quaternary)]"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              >
                <path d="M9 18V5l10-2v13" />
                <circle cx="6.5" cy="18" r="2.5" />
                <circle cx="16.5" cy="16" r="2.5" />
              </svg>
            </div>
          )}

          {/* 音频格式角标：音频没有时长可显示（时长只在播放后由播放器读到），
              用格式代替，比一个空的 0:00 诚实 */}
          {isAudio && !loadError && (
            <div className="pointer-events-none absolute bottom-1.5 right-2 z-[7] font-numeric text-micro font-medium uppercase tracking-[0.02em] text-[rgba(255,255,255,0.86)] [text-shadow:0_1px_2px_rgba(0,0,0,0.75)]">
              {extOfName(photo.name)}
            </div>
          )}

          {/* 时长：11px 等宽贴在右下角，不铺底、不模糊 —— 只在照片上落一个字 */}
          {isVideo && durationLabel && !loadError && (
            <div className="pointer-events-none absolute bottom-1.5 right-2 z-[7] font-numeric text-micro font-medium tabular-nums text-[rgba(255,255,255,0.86)] [text-shadow:0_1px_2px_rgba(0,0,0,0.75)]">
              {durationLabel}
            </div>
          )}

          {/* 文件名与标签点浮层：大档常显文件名 + 标签点；中档收藏态另见左上角；
              小档默认只留图，悬停时这条信息才浮出来。 */}
          {!loadError && (
            <div
              className={`pointer-events-none absolute inset-x-0 bottom-0 z-[6] flex h-10 items-end pl-2.5 pr-14 pb-1.5 bg-[linear-gradient(to_top,rgba(0,0,0,0.62),transparent)] transition-opacity duration-120 ease-out ${
                labelAlwaysVisible || isSelected
                  ? 'opacity-100'
                  : 'opacity-0 group-hover:opacity-100'
              }`}
            >
              <div className="flex min-w-0 items-center gap-1.5">
                <p
                  title={photo.name}
                  className="truncate text-caption font-medium leading-tight text-white"
                >
                  {photo.name}
                </p>
                {labelAlwaysVisible && tags.length > 0 && (
                  <span
                    aria-label={`${tags.length} 个标签`}
                    className="flex shrink-0 items-center gap-0.5"
                  >
                    {tags.slice(0, 3).map((tag) => (
                      <span
                        key={tag}
                        title={`#${tag}`}
                        className="h-1.5 w-1.5 rounded-full bg-[var(--accent-cyan)] ring-1 ring-[rgba(0,0,0,0.4)]"
                      />
                    ))}
                    {tags.length > 3 && (
                      <span className="font-numeric text-micro font-medium text-[rgba(255,255,255,0.72)]">
                        +{tags.length - 3}
                      </span>
                    )}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }
);

ImageCard.displayName = 'ImageCard';

export default ImageCard;
