import React from 'react';
import type { RefObject } from 'react';

export interface QuickLookImageLayerProps {
  photoName: string;
  /** 原图地址（HEIC 可能是 blob:，未就绪时为 null） */
  fullSrc: string | null;
  /** 缩略图占位：先铺一层模糊小图，原图解码完成后再无缝替换 */
  placeholderSrc: string;
  /** 宽高比：用于按比例撑开占位容器（0 表示缺失，退化为不做占位） */
  aspectRatio: number;
  imageReady: boolean;
  imageFailed: boolean;
  mediaRef: RefObject<HTMLDivElement | null>;
  /** 当前的缩放 / 平移 / 旋转（直接写进 transform） */
  transform: { x: number; y: number; rotation: number; scale: number; dragging: boolean };
  /** 是否有淡出层垫底：有则占位图先让位，避免两层叠着发亮 */
  hasOutgoing: boolean;
  onToggleZoom: () => void;
  onMouseDown: (e: React.MouseEvent) => void;
  /** 原图加载结果：由调用方按 photo.id 记账 */
  onStatus: (state: 'ready' | 'error') => void;
}

/**
 * 图片主层：缩略图占位 → 原图淡入，并承载缩放 / 旋转 / 平移的变换。
 *
 * 占位容器按照片宽高比显式撑开，缩略图不会被当成布局基准导致原图变小；
 * 宽高比缺失时退回「不做占位」，直接显示原图。
 */
const QuickLookImageLayer: React.FC<QuickLookImageLayerProps> = ({
  photoName,
  fullSrc,
  placeholderSrc,
  aspectRatio,
  imageReady,
  imageFailed,
  mediaRef,
  transform,
  hasOutgoing,
  onToggleZoom,
  onMouseDown,
  onStatus,
}) => {
  return (
    <div
      ref={mediaRef}
      className={`grid place-items-center transition-transform will-change-transform ${transform.dragging ? 'duration-0 ease-linear' : 'duration-500 ease-[cubic-bezier(0.19,1,0.22,1)]'}`}
      style={{
        transform: `translate(${transform.x}px, ${transform.y}px) rotate(${transform.rotation}deg) scale(${transform.scale})`,
        cursor: transform.scale > 1 ? (transform.dragging ? 'grabbing' : 'grab') : 'default',
      }}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onToggleZoom();
      }}
      onMouseDown={onMouseDown}
    >
      {/* 缩略图占位（模糊）：原图就绪前提供画面，避免纯黑等待。
          容器按照片宽高比显式撑开，缩略图不会被当成布局基准导致原图变小。 */}
      {placeholderSrc && aspectRatio > 0 ? (
        <div
          className="relative"
          style={{
            aspectRatio: String(aspectRatio),
            width: `min(90vw, calc(85vh * ${aspectRatio}))`,
          }}
        >
          <img
            src={placeholderSrc}
            alt=""
            aria-hidden
            draggable={false}
            className={`absolute inset-0 w-full h-full object-contain rounded-lg blur-xl transition-opacity duration-500 ${imageReady || hasOutgoing ? 'opacity-0' : 'opacity-80'}`}
          />
          {fullSrc && (
            <img
              src={fullSrc}
              alt={photoName}
              draggable={false}
              decoding="async"
              onLoad={() => onStatus('ready')}
              onError={() => onStatus('error')}
              className={`absolute inset-0 w-full h-full object-contain shadow-2xl rounded-lg border border-[rgba(255,255,255,0.1)] transition-opacity duration-300 ${
                imageFailed ? 'opacity-0' : imageReady ? 'opacity-100' : 'opacity-0'
              }`}
            />
          )}
        </div>
      ) : (
        fullSrc && (
          <img
            src={fullSrc}
            alt={photoName}
            draggable={false}
            decoding="async"
            onLoad={() => onStatus('ready')}
            onError={() => onStatus('error')}
            className={`max-w-[90vw] max-h-[85vh] object-contain shadow-2xl rounded-lg border border-[rgba(255,255,255,0.1)] transition-opacity duration-300 ${
              imageFailed ? 'opacity-0' : imageReady ? 'opacity-100' : 'opacity-0'
            }`}
          />
        )
      )}
    </div>
  );
};

export default QuickLookImageLayer;
