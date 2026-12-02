import React from 'react';

export interface QuickLookTopBarProps {
  /** 文件名（过长时截断） */
  name: string;
  /** 当前视图中的位置（1-based 展示）与总数 */
  currentIndex?: number;
  totalCount?: number;
  isVideo: boolean;
  /** 图片模式的缩放百分比 */
  scale: number;
  isSlideshow: boolean;
  /** 幻灯片间隔（秒）：播放中同步展示 */
  slideshowInterval: number;
  /** 视频的「视频 · 宽高 · 时长」摘要 */
  videoMetaText: string;
  showControls: boolean;
}

/**
 * QuickLook 顶栏：文件名 / 序号 / 缩放或视频信息 / 幻灯片状态。
 *
 * 纯展示：只把调用方算好的值摆出来，不持有时序与交互（点击一律阻断冒泡，
 * 免得点顶栏被外壳当成「点空白」关掉预览）。
 */
const QuickLookTopBar: React.FC<QuickLookTopBarProps> = ({
  name,
  currentIndex,
  totalCount,
  isVideo,
  scale,
  isSlideshow,
  slideshowInterval,
  videoMetaText,
  showControls,
}) => {
  const chromeClass = showControls ? 'opacity-100' : 'opacity-0 pointer-events-none';

  return (
    <div
      aria-hidden={!showControls}
      className={`absolute top-6 left-0 right-0 flex justify-center z-30 transition-opacity duration-500 ${chromeClass}`}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="max-w-[min(72vw,560px)] bg-[var(--bg-elevated)] backdrop-blur-xl border border-[rgba(255,255,255,0.1)] px-6 py-2 rounded-full shadow-2xl flex items-center gap-4 text-sm font-medium text-[rgba(255,255,255,0.95)]">
        <span className="truncate max-w-[280px]">{name}</span>
        {typeof currentIndex === 'number' &&
          currentIndex >= 0 &&
          typeof totalCount === 'number' && (
            <>
              <div className="w-px h-3 bg-[rgba(255,255,255,0.2)]" />
              <span className="text-[rgba(255,255,255,0.6)] font-mono text-xs whitespace-nowrap">
                {currentIndex + 1} / {totalCount}
              </span>
            </>
          )}
        {!isVideo && (
          <>
            <div className="w-px h-3 bg-[rgba(255,255,255,0.2)]" />
            <span className="text-[rgba(255,255,255,0.6)] font-mono text-xs whitespace-nowrap">
              {Math.round(scale * 100)}%
            </span>
          </>
        )}
        {isVideo && (
          <>
            <div className="w-px h-3 bg-[rgba(255,255,255,0.2)]" />
            <span className="flex items-center gap-1.5 text-[var(--accent-cyan)] text-xs whitespace-nowrap">
              <svg className="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="currentColor">
                <path d="M8 5v14l11-7z" />
              </svg>
              {videoMetaText}
            </span>
          </>
        )}
        {isSlideshow && (
          <>
            <div className="w-px h-3 bg-[rgba(255,255,255,0.2)]" />
            <span className="flex items-center gap-1.5 text-[var(--accent-cyan)] text-xs whitespace-nowrap">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--accent-cyan)] opacity-60" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-[var(--accent-cyan)]" />
              </span>
              幻灯片播放中
              <span className="font-numeric tabular-nums text-[rgba(255,255,255,0.55)]">
                {slideshowInterval}s
              </span>
            </span>
          </>
        )}
      </div>
    </div>
  );
};

export default QuickLookTopBar;
