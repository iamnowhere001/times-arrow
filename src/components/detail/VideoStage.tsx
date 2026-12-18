import React from 'react';
import { Photo } from '@/types';

/**
 * 视频画面区：首帧海报 + `<video>` + 原始尺寸下的平移容器。
 *
 * 只负责「画面怎么摆」，不持有状态：指针 / 单击 / 双击等交互由父组件的
 * 状态机处理，这里只把事件接回父组件的回调；`<video>` 的事件同理，
 * 通过 `videoEvents` 原样展开，避免把十几个事件逐个转发。
 */

export const VideoStage: React.FC<{
  videoRef: React.RefObject<HTMLVideoElement | null>;
  surfaceRef: React.RefObject<HTMLDivElement | null>;
  photo: Photo;
  posterSrc: string;
  /** 海报是否参与铺底（出错时不再显示，避免遮住错误原因） */
  showPoster: boolean;
  /** 视频已开始播放：海报淡出 */
  posterHidden: boolean;
  pan: { x: number; y: number };
  isPanning: boolean;
  actualMode: boolean;
  fixedBox: boolean;
  intrinsicAspect: number;
  mediaSize: { width: number; height: number };
  videoEvents: React.VideoHTMLAttributes<HTMLVideoElement>;
  onClick: () => void;
  onDoubleClick: (e: React.MouseEvent<HTMLDivElement>) => void;
  onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
  onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => void;
  onPointerUp: (e: React.PointerEvent<HTMLDivElement>) => void;
}> = ({
  videoRef,
  surfaceRef,
  photo,
  posterSrc,
  showPoster,
  posterHidden,
  pan,
  isPanning,
  actualMode,
  fixedBox,
  intrinsicAspect,
  mediaSize,
  videoEvents,
  onClick,
  onDoubleClick,
  onPointerDown,
  onPointerMove,
  onPointerUp,
}) => (
  /* 画面区：单击播放/暂停，双击全屏 */
  <div
    ref={surfaceRef}
    className={`absolute inset-0 flex items-center justify-center overflow-hidden ${
      actualMode ? (isPanning ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-default'
    }`}
    onClick={onClick}
    onDoubleClick={onDoubleClick}
    onPointerDown={onPointerDown}
    onPointerMove={onPointerMove}
    onPointerUp={onPointerUp}
    onPointerCancel={onPointerUp}
  >
    <div
      className="relative flex items-center justify-center"
      style={{
        transform: `translate(${pan.x}px, ${pan.y}px)`,
        transition: isPanning ? 'none' : 'transform 220ms var(--ease-smooth)',
        ...(fixedBox
          ? {
              aspectRatio: String(intrinsicAspect),
              width: `min(92vw, calc(86vh * ${intrinsicAspect}))`,
            }
          : {}),
      }}
    >
      {/* 首帧海报：解码完成前铺底，与视频做交叉淡入 */}
      {posterSrc && showPoster && (
        <img
          src={posterSrc}
          alt=""
          aria-hidden
          draggable={false}
          className={`absolute inset-0 w-full h-full object-contain transition-opacity duration-320 ${
            posterHidden ? 'opacity-0' : 'opacity-100'
          }`}
        />
      )}
      <video
        ref={videoRef}
        {...videoEvents}
        aria-label={photo.name}
        className={`object-contain bg-black transition-opacity duration-320 ${
          // 未就绪时先藏起来，避免黑框盖住海报
          posterHidden ? 'opacity-100' : 'opacity-0'
        } ${fixedBox ? 'absolute inset-0 w-full h-full' : 'max-w-[92vw] max-h-[86vh]'}`}
        style={
          actualMode
            ? {
                width: mediaSize.width,
                height: mediaSize.height,
                maxWidth: 'none',
                maxHeight: 'none',
              }
            : undefined
        }
      />
    </div>
  </div>
);
