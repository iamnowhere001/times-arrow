import React from 'react';
import type { Photo } from '@/types';
import { formatBytes } from '@/utils';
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
}

/**
 * 详情面板顶部的通栏预览：视频播放器 / 导出预览 / 原图 + 文件名 + 体积 + 路径。
 *
 * 预览图通栏展示：无圆角、无内边距与外框，图片按原始比例占满整栏。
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
}) => {
  const { isEditingName, tempName, nameError, nameInputRef } = rename;

  return (
    <div className="w-full flex flex-col items-center border-b border-[var(--border-subtle)] relative">
      <div key={photo.id} className="w-full overflow-hidden relative group animate-fadeIn">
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
          <div className="absolute inset-0 bg-[rgba(0,0,0,0.6)] flex items-center justify-center backdrop-blur-xs">
            <div className="w-10 h-10 rounded-full border-2 border-[rgba(255,255,255,0.2)] border-t-[var(--accent-blue)] animate-spin"></div>
          </div>
        )}

        {isExportMode && (
          <div className="absolute top-2.5 right-2.5 bg-[var(--accent-blue)] text-[var(--accent-contrast)] text-xs font-medium px-2.5 py-1 rounded-full shadow-lg">
            预览
          </div>
        )}
      </div>

      {/* 文件名：点击即重命名。此处刻意补一个铅笔提示 —— 原先只有一个 title 属性，
            鼠标没悬停上去之前，完全看不出这行字是可以改的 */}
      <div className="w-full px-2 mt-3.5">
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
              className={`w-full text-center font-medium text-[var(--text-primary)] bg-[var(--bg-input)] border rounded-full px-3 py-1.5 focus:outline-hidden focus:ring-2 focus:ring-[rgba(var(--accent-blue-rgb),0.4)] ${
                nameError ? 'border-[var(--accent-pink)]' : 'border-[var(--accent-blue)]'
              }`}
            />
            {nameError && (
              <p className="mt-1 text-center text-xs text-[var(--accent-pink)]">{nameError}</p>
            )}
          </div>
        ) : (
          <button
            type="button"
            onClick={rename.startEditing}
            title="重命名"
            className="group/name w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-full border border-transparent hover:border-[var(--border-subtle)] hover:bg-[var(--bg-glass-hover)] transition-colors duration-200"
          >
            <span className="min-w-0 font-medium text-[var(--text-primary)] text-center break-all">
              {photo.name}
            </span>
            <svg
              className="shrink-0 w-3.5 h-3.5 text-[var(--text-quaternary)] opacity-0 group-hover/name:opacity-100 transition-opacity duration-200"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"></path>
              <path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"></path>
            </svg>
          </button>
        )}
      </div>

      <div className="flex items-center gap-2 mt-2">
        <p
          className={`text-xs ${isExportMode ? 'text-[var(--text-tertiary)] line-through' : 'text-[var(--text-secondary)]'}`}
        >
          {formatBytes(photo.size)}
        </p>
        {isExportMode && previewData && (
          <>
            <span className="text-[var(--text-tertiary)]">→</span>
            <p
              className={`text-xs font-bold ${previewData.size > photo.size ? 'text-[var(--accent-pink)]' : 'text-[var(--accent-green)]'}`}
            >
              {formatBytes(previewData.size)}
            </p>
          </>
        )}
      </div>

      {photo.path && (
        <div className="mt-2 w-full px-2">
          <p
            className="text-xs text-[var(--text-tertiary)] truncate text-center leading-snug"
            title={photo.path}
          >
            {(() => {
              const pathParts = photo.path.split('/');
              if (pathParts.length <= 5) return photo.path;
              return `.../${pathParts.slice(-5, -1).join('/')}`;
            })()}
          </p>
        </div>
      )}
    </div>
  );
};
