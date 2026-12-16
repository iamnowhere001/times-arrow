import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Photo } from '@/types';
import { extOfName, formatVideoDuration, isAudioPhoto, isImagePhoto, isVideoPhoto } from '@/utils';
import { cameraKeyOf } from '@/lib/filter/filters';
import { useThumbnailSrc } from '@/hooks/useThumbnailSrc';
import { useVideoPoster } from '@/hooks/useVideoPoster';
import { useDevicePixelRatio } from '@/hooks/useDevicePixelRatio';
import { createLruCache } from '@/lib/cache/cacheManager';
import { invalidateThumbUrl, thumbRequestSize } from '@/lib/cache/thumbCache';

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
  /** 快速滚动中：延后请求缩略图，停稳后再补（v0.7.2） */
  deferLoad?: boolean;
  /**
   * 缩略图载入后回报实测宽高比（宽 / 高）。
   * 入库时尺寸还没回填，网格只能按兜底比例铺；这是「看得见的那一张立刻收敛」的通道。
   */
  onMeasured?: (id: string, aspect: number) => void;
}

/**
 * 缩略图浮层控件（选择 / 删除 / 收藏）共用同一套几何参数：
 * 三个按钮尺寸、圆角、描边、图标盒子完全相同，任意组合下都等大、居中、水平对齐。
 * - 28px 圆底 + 16px 图标：缩略图缩到很小时仍留有可点面积，图标也不会糊成一团；
 * - 半透明黑底 + 1px 白描边：亮底、暗底照片上都有稳定对比度；
 * - 选择 / 收藏平时隐藏，hover 或选中时才出现，不遮挡照片本身。
 *
 * 注意这里**不含** `backdrop-blur`：它会给每个卡片常驻一块合成层，
 * 一屏几十张就是上百块要参与滚动合成的滤镜。只在实际可见的状态里加，
 * 视觉不变，静态时不再为看不见的按钮付出代价。
 */
const OVERLAY_BTN =
  'flex items-center justify-center w-7 h-7 rounded-full border border-[rgba(255,255,255,0.24)] bg-[rgba(0,0,0,0.42)] text-white transition-all duration-200 hover:scale-[1.06] active:scale-[0.94] focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-[rgba(var(--accent-blue-rgb),0.6)]';

/** 图标盒子统一 16px：几何上对齐，视觉重量再靠 strokeWidth 微调 */
const OVERLAY_ICON = 'w-4 h-4';

/** 悬停信息条里的极简相机轮廓：只标注「这行是机型」，不承担角标职能 */
const CameraGlyph = ({ className = 'w-3.5 h-3.5' }: { className?: string }) => (
  <svg
    className={className}
    fill="none"
    stroke="currentColor"
    viewBox="0 0 24 24"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
    <circle cx="12" cy="13" r="4" />
  </svg>
);

const ImageCard = React.memo(
  ({
    photo,
    isSelected,
    onSelect,
    onRange,
    onOpen,
    onMenu,
    onToggleFavorite,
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
     * loadeddata 也不触发 error，卡片就会一直停在骨架上（v0.7.2 修复）。
     * 给它一个上限，超时按「无法预览」处理，并给出用系统播放器打开的提示。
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
    // 统一相机标识（厂商 + 机型，自动去重前缀）；缺省 EXIF 时返回 null
    const cameraLabel = cameraKeyOf(photo);

    /**
     * 比例已知 → 按原形状完整显示（截屏里的文字、人脸边缘都不能裁）；
     * 比例未知 → 先填满卡片。后者只在尺寸回填前的极短窗口出现，
     * 用 contain 的话一张 3:4 竖图会在 1:1 卡片里空出两侧，满屏都是白洞。
     */
    const fitClass = photo.dimensions || photo.gridAspect ? 'object-contain' : 'object-cover';

    return (
      <div
        data-testid="photo-card"
        /* e2e 用文件名定位「那一张」：卡片本身没有文字，图片地址是会话内的 blob/pm 协议，
           只有文件名在测试与用户眼里是同一个稳定标识。 */
        data-photo-name={photo.name}
        onClick={handleClick}
        onDoubleClick={() => onOpen(photo)}
        onContextMenu={(e) => onMenu(e, photo)}
        /* 整张卡片是一个拖拽源：拖到访达是导出，拖到侧栏文件夹是移动。
           内部 <img> 显式 draggable={false}，否则浏览器会把图片自身当拖拽源，
           拖出来的残影是缩略图本身、且会触发全局导入遮罩。 */
        draggable={!isExiting}
        onDragStart={(e) => onDragOut(photo, e)}
        style={enterDelay !== undefined ? { animationDelay: `${enterDelay}ms` } : undefined}
        className={`group relative flex flex-col items-center p-px rounded-xs cursor-pointer w-full h-full transition-[transform,opacity,background-color,box-shadow] duration-300 ease-entrance ${enterDelay !== undefined ? 'animate-fadeInUp ' : ''}${
          isExiting
            ? 'opacity-0 scale-[0.92] pointer-events-none'
            : isSelected
              ? 'shadow-[0_4px_18px_-8px_rgba(var(--accent-blue-rgb),0.4)]'
              : 'hover:bg-[var(--bg-glass)]'
        }`}
      >
        <div
          className={`relative flex-1 min-h-0 w-full rounded-[2px] overflow-hidden bg-[var(--bg-card)] border shadow-[var(--shadow-photo)] transition-[border-color,box-shadow] duration-300 ease-entrance ${
            isSelected
              ? 'border-transparent group-hover:shadow-[var(--shadow-photo-hover)]'
              : 'border-[var(--border-subtle)] group-hover:border-[var(--border-hover)] group-hover:shadow-[var(--shadow-photo-hover)]'
          }`}
        >
          {/* 选择圈：入场做淡入 + 轻微放大，与右侧两个按钮同尺寸、同顶边对齐 */}
          <div
            className={`absolute top-1.5 left-1.5 z-10 transition-[opacity,transform] duration-200 ease-entrance ${
              isSelected
                ? 'opacity-100 scale-100'
                : 'opacity-0 scale-90 group-hover:opacity-100 group-hover:scale-100 group-focus-within:opacity-100 group-focus-within:scale-100'
            }`}
          >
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
              className={`${OVERLAY_BTN} cursor-pointer ${
                isSelected
                  ? 'backdrop-blur-md border-[rgba(255,246,232,0.55)] bg-[var(--accent-blue)] text-[var(--accent-contrast)] shadow-[0_2px_8px_-2px_rgba(0,0,0,0.5)]'
                  : 'text-transparent group-hover:backdrop-blur-md hover:border-white hover:bg-[rgba(0,0,0,0.65)]'
              }`}
            >
              {/* 勾选出现在圆心：从小放大 + 回弹，让「选中」这个动作看得见。
                描边比右侧线性图标粗一档，补偿实心底上的视觉重量差 */}
              <svg
                className={`${OVERLAY_ICON} transition-transform duration-200 ease-entrance ${isSelected ? 'scale-100' : 'scale-50'}`}
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
                strokeWidth="2.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M5 13l4 4L19 7" />
              </svg>
            </button>
          </div>

          {/* 复制 + 删除 + 收藏：放在同一个右对齐的 flex 行里，
            左侧按钮出现/消失时只向左扩展，收藏按钮的位置始终不变 */}
          <div className="absolute top-1.5 right-1.5 z-10 flex items-center gap-1.5">
            {/* 复制：只对图片出现（视频 / 音频写不进图片剪贴板，不渲染会落空的按钮）；
                选中后与删除并排出现，语义是「复制这一张」——多选时也只看这一张 */}
            {isSelected && isImage && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onCopyImage(photo);
                }}
                className={`${OVERLAY_BTN} cursor-pointer backdrop-blur-md hover:border-[rgba(var(--accent-blue-rgb),0.75)] hover:bg-[rgba(var(--accent-blue-rgb),0.35)] hover:shadow-[0_2px_10px_-2px_rgba(var(--accent-blue-rgb),0.55)]`}
                title="复制图片"
                aria-label="复制图片"
              >
                {/* 两张错位叠放的圆角方片：标准「复制」语义，线宽与右侧删除 / 收藏一致 */}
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

            {isSelected && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onShowDeleteConfirm();
                }}
                className={`${OVERLAY_BTN} backdrop-blur-md hover:text-[var(--accent-pink)] hover:border-[rgba(var(--accent-pink-rgb),0.7)] hover:bg-[rgba(var(--accent-pink-rgb),0.28)]`}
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
            )}

            <button
              onClick={(e) => {
                e.stopPropagation();
                onToggleFavorite(photo.id);
              }}
              className={`${OVERLAY_BTN} ${
                photo.isFavorite
                  ? 'backdrop-blur-md border-[rgba(var(--accent-pink-rgb),0.55)] bg-[rgba(var(--accent-pink-rgb),0.25)] text-[var(--accent-pink)] shadow-lg shadow-[rgba(var(--accent-pink-rgb),0.25)] hover:bg-[rgba(var(--accent-pink-rgb),0.35)]'
                  : isSelected
                    ? 'backdrop-blur-md opacity-100 hover:border-white hover:bg-[rgba(0,0,0,0.65)]'
                    : 'opacity-0 group-hover:backdrop-blur-md group-hover:opacity-100 group-focus-within:opacity-100 hover:border-white hover:bg-[rgba(0,0,0,0.65)]'
              }`}
              title="收藏"
              aria-label="收藏"
            >
              <svg
                className={OVERLAY_ICON}
                fill={photo.isFavorite ? 'currentColor' : 'none'}
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth="2"
                  d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z"
                ></path>
              </svg>
            </button>
          </div>

          {/* 未加载：一张空白的相纸，不转圈。
              一屏几十张卡片同时旋转，是全应用最吵的画面，也和「界面退后」相反；
              缩略图请求本身保证会落定（见 useThumbnailSrc），空框只是极短的过程态，
              真正的「在动」由图片载入后的淡入表达 —— 占位与照片之间是一次交叉淡入。 */}
          {(!loaded || mediaPending) && !loadError && (
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-[var(--bg-card)] ring-1 ring-inset ring-[rgba(255,246,232,0.03)]"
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
              className={`w-full h-full ${fitClass} transition-[opacity,transform] duration-300 ease-entrance ${
                loaded
                  ? 'opacity-100 scale-100 group-hover:scale-[1.04] group-hover:duration-500'
                  : 'opacity-0 scale-105'
              }`}
              onLoadedData={handleImageLoad}
              onError={handleImageError}
            />
          ) : (
            <img
              ref={imgRef}
              src={mediaSrc ?? undefined}
              alt={photo.name}
              className={`w-full h-full ${fitClass} transition-[opacity,transform] duration-300 ease-entrance ${
                loaded
                  ? 'opacity-100 scale-100 group-hover:scale-[1.04] group-hover:duration-500'
                  : 'opacity-0 scale-105'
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
              选中 / 取消选中都看得见它来去；内层再压一道极淡琥珀光，让选中的照片「亮起来」 */}
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute inset-0 z-[4] rounded-[inherit] ring-2 ring-inset ring-[var(--accent-blue)] shadow-[inset_0_0_0_1px_rgba(255,246,232,0.24),inset_0_0_24px_-12px_rgba(var(--accent-blue-rgb),0.55)] transition-opacity duration-200 ease-entrance ${
              isSelected ? 'opacity-100' : 'opacity-0'
            }`}
          />

          {/* 音频底板：有封面时被封面完全盖住，没有封面时它就是这张卡片的样子。
              不做「先查有没有封面再决定画什么」——那要多一次状态与一帧闪烁。 */}
          {isAudio && !loadError && (
            <div className="absolute inset-0 z-[3] flex items-center justify-center bg-[linear-gradient(135deg,rgba(var(--accent-blue-rgb),0.12),rgba(0,0,0,0.05))]">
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

          {/* 视频播放标识：让静态首帧一眼可辨 */}
          {isVideo && !loadError && (
            <div className="absolute inset-0 z-[5] flex items-center justify-center pointer-events-none">
              <span className="w-11 h-11 rounded-full bg-[rgba(0,0,0,0.45)] backdrop-blur-md border border-[rgba(255,255,255,0.25)] flex items-center justify-center text-white shadow-lg transition-transform duration-300 group-hover:scale-110">
                <svg className="w-5 h-5" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M8 5v14l11-7z" />
                </svg>
              </span>
            </div>
          )}

          {/* 音频格式角标：音频没有时长可显示（时长只在播放后由播放器读到），
              用格式代替，比一个空的 0:00 诚实 */}
          {isAudio && !loadError && (
            <div className="absolute bottom-1.5 left-1.5 z-[7] px-1.5 py-0.5 rounded-sm bg-[rgba(0,0,0,0.55)] text-white font-numeric text-body font-medium uppercase backdrop-blur-md shadow-xs">
              {extOfName(photo.name)}
            </div>
          )}

          {/* 时长角标：贴在左下角，位于文件名浮层之上 */}
          {isVideo && durationLabel && !loadError && (
            <div className="absolute bottom-1.5 left-1.5 z-[7] px-1.5 py-0.5 rounded-sm bg-[rgba(0,0,0,0.55)] text-white font-numeric text-body font-medium tabular-nums backdrop-blur-md shadow-xs">
              {durationLabel}
            </div>
          )}

          {/* 相机机型只留在下方的悬停信息条里。
              原先这里还有一个常驻的圆形角标：一屏两百张照片就是两百个图标，
              与时长角标、文件名条抢同一块视觉预算，而信息是重复的。 */}

          {/* 文件名与相机型号浮层：悬停或选中时贴在图底渐显，左侧让开时长角标 */}
          {!loadError && (
            <div
              className={`pointer-events-none absolute inset-x-0 bottom-0 z-[6] ${
                durationLabel || isAudio ? 'pl-14' : 'pl-2.5'
              } pr-2.5 pt-7 pb-2 bg-[linear-gradient(to_top,rgba(0,0,0,0.78),rgba(0,0,0,0.42)_58%,transparent)] transition-[opacity,transform] duration-300 ease-entrance ${
                isSelected
                  ? 'opacity-100 translate-y-0'
                  : 'opacity-0 translate-y-1.5 group-hover:translate-y-0 group-hover:opacity-100'
              }`}
            >
              <p
                title={photo.name}
                className="text-body leading-tight font-medium tracking-[0.01em] truncate text-white"
              >
                {photo.name}
              </p>
              {cameraLabel && (
                <p
                  title={cameraLabel}
                  className="mt-0.5 flex items-center gap-1 text-body leading-tight text-[rgba(255,255,255,0.75)] truncate"
                >
                  <CameraGlyph className="w-3 h-3 shrink-0 opacity-85" />
                  <span className="truncate">{cameraLabel}</span>
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }
);

ImageCard.displayName = 'ImageCard';

export default ImageCard;
