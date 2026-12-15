import React from 'react';

export interface QuickLookStatusOverlayProps {
  /** 大图解码较慢时才转圈（快速命中缓存不应每张都闪一下） */
  showSpinner: boolean;
  /** 解码失败：给出可见的失败态与文件名，而不是一直转圈 */
  failed: boolean;
  photoName: string;
}

/**
 * QuickLook 图片区的加载 / 失败反馈层。
 *
 * 两者互斥且都不接收点击：加载时只转圈，失败时明确说「无法显示这张图片」，
 * 避免整屏黑屏让人以为卡死。
 */
const QuickLookStatusOverlay: React.FC<QuickLookStatusOverlayProps> = ({
  showSpinner,
  failed,
  photoName,
}) => {
  return (
    <>
      {/* 大图解码期间给出明确反馈，避免整屏黑屏像是卡死 */}
      {showSpinner && !failed && (
        <div className="absolute inset-0 z-10 flex items-center justify-center pointer-events-none">
          <div className="w-12 h-12 rounded-full border-2 border-[rgba(255,255,255,0.18)] border-t-[rgba(255,255,255,0.9)] animate-spin" />
        </div>
      )}
      {failed && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 px-8 text-center pointer-events-none">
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
          <p className="text-body-lg font-medium text-[rgba(255,255,255,0.85)]">无法显示这张图片</p>
          <p className="text-caption text-[rgba(255,255,255,0.5)] truncate max-w-full">
            {photoName}
          </p>
        </div>
      )}
    </>
  );
};

export default QuickLookStatusOverlay;
