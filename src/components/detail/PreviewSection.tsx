import React from 'react';
import type { Photo } from '@/types';
import { DetailsPreview, PREVIEW_IMG_CLASS } from './DetailsPreview';
import type { PhotoRename } from '@/hooks/usePhotoRename';

/** canvas 重编码后的预览图：url 负责显示，size 负责体积对比，blob 留作后续保存 */
export interface ExportPreviewData {
  url: string;
  size: number;
  blob: Blob;
}

export interface PreviewSectionProps {
  photo: Photo;
  isVideo: boolean;
  isExportMode: boolean;
  previewData: ExportPreviewData | null;
  isGeneratingPreview: boolean;
  rename: PhotoRename;
  onVideoMetadata: (e: React.SyntheticEvent<HTMLVideoElement>) => void;
  onVideoError: () => void;
  /** 在 Finder 中显示当前文件：路径行是它的入口 */
  onReveal?: () => void;
}

/**
 * 详情面板顶部的通栏预览：视频播放器 / 导出预览 / 原图。
 *
 * 预览图通栏展示：无圆角、无内边距与外框，图片按原始比例占满整栏。
 * 预览台用 `--bg-secondary` 垫底：竖幅与超宽幅letterbox 出来的留白与面板同色时，
 * 浅色天空的照片在白面板上会「没有边」，垫一层比面板深一档的台面边界才读得出来。
 *
 * 图下只留两件事：**名字**（可改）与**位置**（可点开 Finder）。
 * 体积 / 尺寸 / 格式交给「文件信息」——身份与数据分家，同一屏里不出现两遍。
 */
export const PreviewSection: React.FC<PreviewSectionProps> = ({
  photo,
  isVideo,
  isExportMode,
  previewData,
  isGeneratingPreview,
  rename,
  onVideoMetadata,
  onVideoError,
  onReveal,
}) => {
  const { isEditingName, tempName, nameError, nameInputRef } = rename;

  /** 路径只留末尾四段：越靠后的目录越能回答「这张在哪」 */
  const shownPath = (() => {
    const full = photo.path ?? '';
    const pathParts = full.split('/');
    if (pathParts.length <= 5) return full;
    return `…/${pathParts.slice(-5, -1).join('/')}`;
  })();

  return (
    <div className="relative flex w-full flex-col border-b-[0.5px] border-[var(--border-hairline)] pb-3">
      <div
        key={photo.id}
        className="group relative w-full animate-fadeIn overflow-hidden bg-[var(--bg-secondary)] after:pointer-events-none after:absolute after:inset-0 after:z-[8] after:shadow-[inset_0_0_0_1px_rgba(0,0,0,0.45)]"
      >
        {isVideo ? (
          <video
            src={photo.url}
            controls
            playsInline
            preload="metadata"
            onLoadedMetadata={onVideoMetadata}
            onError={onVideoError}
            className="w-full aspect-video object-contain bg-black"
          />
        ) : isExportMode && previewData ? (
          <img src={previewData.url} className={PREVIEW_IMG_CLASS} alt="导出预览" />
        ) : (
          <DetailsPreview photo={photo} alt={photo.name} />
        )}

        {isExportMode && isGeneratingPreview && (
          <div className="absolute inset-0 flex items-center justify-center bg-[rgba(0,0,0,0.6)] backdrop-blur-xs">
            <div className="h-10 w-10 animate-spin rounded-full border-2 border-[rgba(255,255,255,0.2)] border-t-[var(--accent-blue)]"></div>
          </div>
        )}

        {isExportMode && (
          <div className="absolute top-2.5 right-2.5 rounded-full bg-[var(--accent-blue)] px-2.5 py-1 text-micro font-medium text-[var(--accent-contrast)] shadow-lg">
            预览
          </div>
        )}
      </div>

      {/* 文件名：点击即重命名。此处刻意补一个铅笔提示 —— 原先只有一个 title 属性，
            鼠标没悬停上去之前，完全看不出这行字是可以改的 */}
      <div className="mt-3 w-full px-4">
        {isEditingName ? (
          <div className="w-full">
            <input
              ref={nameInputRef}
              type="text"
              value={tempName}
              onChange={(e) => rename.handleNameChange(e.target.value)}
              onBlur={() => rename.handleRenameSubmit(false)}
              onKeyDown={rename.handleNameKeyDown}
              aria-invalid={Boolean(nameError)}
              className={`w-full rounded-md border bg-[var(--bg-input)] px-2.5 py-1 text-left text-subhead font-semibold text-[var(--text-primary)] outline-hidden transition-shadow focus:ring-2 focus:ring-[rgba(var(--accent-blue-rgb),0.35)] ${
                nameError ? 'border-[var(--accent-pink)]' : 'border-[var(--accent-blue)]'
              }`}
            />
            {nameError && (
              <p className="mt-1 text-left text-body text-[var(--accent-pink)]">{nameError}</p>
            )}
          </div>
        ) : (
          <button
            type="button"
            onClick={rename.startEditing}
            title="重命名"
            className="group/name flex w-full items-center gap-1.5 rounded-md border border-transparent px-1 py-0.5 text-left transition-colors duration-120 hover:border-[var(--border-subtle)] hover:bg-[var(--bg-glass-hover)] focus-visible:outline-hidden"
          >
            <span className="min-w-0 text-subhead font-semibold tracking-[-0.01em] break-all text-[var(--text-primary)]">
              {photo.name}
            </span>
            <svg
              className="w-3.5 h-3.5 shrink-0 text-[var(--text-tertiary)] opacity-0 transition-opacity duration-120 group-hover/name:opacity-100"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"></path>
              <path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"></path>
            </svg>
          </button>
        )}
      </div>

      {/* 位置：原先是纯文本，看得到却去不了。做成按钮后它就是「在 Finder 中显示」，
          hover 才浮出图标 —— 常驻一个图标会让这行比文件名还抢眼 */}
      {photo.path && (
        <div className="mt-0.5 w-full px-4">
          <button
            type="button"
            onClick={onReveal}
            disabled={!onReveal}
            title={`在 Finder 中显示：${photo.path}`}
            aria-label={`在 Finder 中显示：${photo.path}`}
            className="group/path flex max-w-full items-center gap-1 rounded-md px-1 py-0.5 text-left font-numeric text-caption tabular-nums text-[var(--text-tertiary)] transition-colors duration-120 hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-secondary)] focus-visible:outline-hidden disabled:cursor-default"
          >
            <span className="truncate">{shownPath}</span>
            <svg
              className="h-3 w-3 shrink-0 opacity-0 transition-opacity duration-120 group-hover/path:opacity-100"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M3 7a2 2 0 012-2h3.6a2 2 0 011.6.8l1 1.4a2 2 0 001.6.8H19a2 2 0 012 2v7a2 2 0 01-2 2H5a2 2 0 01-2-2z" />
            </svg>
          </button>
        </div>
      )}
    </div>
  );
};
