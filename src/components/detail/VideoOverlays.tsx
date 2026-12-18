import React from 'react';
import { Photo } from '@/types';
import Glyph from '@/components/common/Glyph';

/**
 * 视频播放器上方的三类浮层：缓冲指示、中央播放按钮、解码失败说明。
 *
 * 三者都只关心「画成什么样」，出现条件由 VideoPlayer 判断（`isBuffering` /
 * `showCenterPlay` / `status`），这里不持有任何状态。
 */

/** 缓冲 / 首次加载指示：文案由外层按当前阶段传入 */
export const VideoBuffering: React.FC<{ label?: string }> = ({ label = '缓冲中…' }) => (
  <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 pointer-events-none">
    <div className="w-12 h-12 rounded-full border-2 border-[rgba(255,255,255,0.18)] border-t-[var(--accent-blue)] animate-spin" />
    <span className="text-caption font-medium tracking-wide text-[rgba(255,255,255,0.7)]">
      {label}
    </span>
  </div>
);

/** 中央播放按钮：自动播放被拦截或播完后提示；播到结尾时显示「重播」图标 */
export const VideoCenterPlay: React.FC<{
  currentTime: number;
  duration: number;
  onTogglePlay: () => void;
}> = ({ currentTime, duration, onTogglePlay }) => (
  <button
    type="button"
    onClick={(e) => {
      e.stopPropagation();
      onTogglePlay();
    }}
    aria-label="播放"
    className="glass-surface absolute z-10 flex items-center justify-center w-20 h-20 rounded-full text-[rgba(255,255,255,0.95)] transition-colors duration-120 hover:bg-[rgba(255,255,255,0.12)]"
  >
    {currentTime >= duration - 0.5 && duration > 0 ? (
      <Glyph size={30}>
        <path d="M3 12a9 9 0 1 0 3-6.7" />
        <path d="M3 4v5h5" />
      </Glyph>
    ) : (
      <svg width="30" height="30" viewBox="0 0 24 24" fill="currentColor" className="ml-1">
        <polygon points="6 4 20 12 6 20 6 4" />
      </svg>
    )}
  </button>
);

/** 解码失败：给出原因与外部播放器入口 */
export const VideoErrorOverlay: React.FC<{
  photo: Photo;
  errorReason: string;
  onRevealInFinder?: () => void;
  /** 交还给系统播放器 —— 编码不在内置解码器覆盖范围内时，这是唯一能真正看到画面的路 */
  onOpenExternal?: () => void;
}> = ({ photo, errorReason, onRevealInFinder, onOpenExternal }) => (
  <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 px-8 text-center bg-black/70">
    <svg
      className="w-10 h-10 text-[rgba(255,255,255,0.4)]"
      fill="none"
      stroke="currentColor"
      viewBox="0 0 24 24"
      strokeWidth="1.5"
    >
      <circle cx="12" cy="12" r="10" />
      <line x1="12" y1="8" x2="12" y2="12" />
      <line x1="12" y1="16" x2="12.01" y2="16" />
    </svg>
    <p className="text-body-lg font-medium text-[rgba(255,255,255,0.88)]">无法播放这段视频</p>
    <p className="text-caption text-[rgba(255,255,255,0.5)] truncate max-w-full">{photo.name}</p>
    {errorReason && <p className="text-caption text-[rgba(255,255,255,0.42)]">{errorReason}</p>}
    {(onOpenExternal || onRevealInFinder) && photo.path && (
      <div className="mt-2 flex items-center gap-2">
        {onOpenExternal && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenExternal();
            }}
            className="px-3.5 py-1.5 text-caption font-medium rounded-lg text-[rgba(255,255,255,0.95)] bg-[rgba(255,255,255,0.2)] border border-[rgba(255,255,255,0.28)] hover:bg-[rgba(255,255,255,0.3)] transition-all duration-180 active:scale-[0.98]"
          >
            用其他应用打开
          </button>
        )}
        {onRevealInFinder && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onRevealInFinder();
            }}
            className="px-3.5 py-1.5 text-caption font-medium rounded-lg text-[rgba(255,255,255,0.82)] bg-[rgba(255,255,255,0.08)] border border-[rgba(255,255,255,0.18)] hover:bg-[rgba(255,255,255,0.16)] transition-all duration-180 active:scale-[0.98]"
          >
            在访达中显示
          </button>
        )}
      </div>
    )}
  </div>
);
