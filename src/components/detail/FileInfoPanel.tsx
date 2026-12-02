import React from 'react';
import type { Photo } from '@/types';
import { formatDate } from '@/utils';

export interface FileInfoPanelProps {
  photo: Photo;
  isVideo: boolean;
}

/**
 * 文件信息（尺寸 / 时间 / EXIF）。纯展示，不持有状态。
 * 调用点用 key 绑定 photo.id，切图时重播一次入场动画。
 */
export const FileInfoPanel: React.FC<FileInfoPanelProps> = ({ photo, isVideo }) => {
  return (
    <div className="bg-[var(--bg-glass)] rounded-xl p-4 border border-[var(--border-subtle)] animate-fadeIn">
      <label className="text-xs font-semibold text-[var(--text-secondary)]">文件信息</label>
      <div className="mt-3 space-y-3 text-sm">
        {!isVideo && photo.dimensions && (
          <div className="flex justify-between">
            <span className="text-[var(--text-secondary)]">尺寸</span>
            <span className="text-[var(--text-primary)] font-medium tabular-nums">
              {photo.dimensions.width} × {photo.dimensions.height}
            </span>
          </div>
        )}
        <div className="flex justify-between items-start">
          <span className="text-[var(--text-secondary)]">
            内容创建时间
            {photo.dateAdjusted && (
              <span
                className="ml-1.5 text-xs font-medium text-[var(--accent-cyan)]"
                title="该时间已被手动调整（原文件未改动）"
              >
                已修正
              </span>
            )}
          </span>
          <span
            title={photo.dateTaken ? undefined : '该照片未包含拍摄时间（EXIF）信息'}
            className={`font-medium text-right w-40 truncate ${photo.dateTaken ? 'text-[var(--text-primary)]' : 'text-[var(--text-tertiary)]'}`}
          >
            {/* 缺失值统一用长破折号：与视频信息里的「分辨率 / 容器格式」保持同一套占位符号 */}
            {photo.dateTaken ? formatDate(photo.dateTaken) : '—'}
          </span>
        </div>
        <div className="flex justify-between items-start">
          <span className="text-[var(--text-secondary)]">修改时间</span>
          <span className="text-[var(--text-primary)] font-medium text-right w-40 truncate">
            {formatDate(photo.lastModified)}
          </span>
        </div>
        <div className="flex justify-between items-start">
          <span className="text-[var(--text-secondary)]">创建时间</span>
          {/* 文件系统没给出 birthtime 时不再拿「修改时间」顶替：
                      两者一旦长得一样，就分不清这是真值还是兜底值 */}
          <span
            title={photo.dateCreated ? undefined : '文件系统未提供该文件创建时间（birthtime）'}
            className={`font-medium text-right w-40 truncate ${photo.dateCreated ? 'text-[var(--text-primary)]' : 'text-[var(--text-tertiary)]'}`}
          >
            {photo.dateCreated ? formatDate(photo.dateCreated) : '—'}
          </span>
        </div>

        {photo.exif &&
          (photo.exif.make ||
            photo.exif.model ||
            photo.exif.fNumber ||
            photo.exif.orientation ||
            photo.exif.colorSpace ||
            photo.exif.gps) && (
            <div className="pt-3 mt-3 border-t border-dashed border-[var(--border-subtle)] space-y-2">
              {photo.exif.model && (
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--text-secondary)] shrink-0">相机</span>
                  <span
                    className="min-w-0 text-right text-[var(--text-primary)] font-medium truncate"
                    title={photo.exif.model}
                  >
                    {photo.exif.make} {photo.exif.model}
                  </span>
                </div>
              )}
              {photo.exif.lensModel && (
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--text-secondary)] shrink-0">镜头</span>
                  <span
                    className="min-w-0 text-right text-[var(--text-primary)] font-medium truncate"
                    title={photo.exif.lensModel}
                  >
                    {photo.exif.lensModel}
                  </span>
                </div>
              )}
              <div className="flex justify-between text-xs text-[var(--text-tertiary)] font-mono pt-1">
                <span>{photo.exif.focalLength ? `${photo.exif.focalLength}` : ''}</span>
                <div className="flex gap-2">
                  <span>{photo.exif.fNumber ? `${photo.exif.fNumber}` : ''}</span>
                  <span>{photo.exif.exposureTime ? `${photo.exif.exposureTime}s` : ''}</span>
                  <span>{photo.exif.iso ? `ISO ${photo.exif.iso}` : ''}</span>
                </div>
              </div>
              {photo.exif.orientation && (
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--text-secondary)] shrink-0">方向</span>
                  <span className="min-w-0 text-right text-[var(--text-primary)] font-medium truncate">
                    {photo.exif.orientation}
                  </span>
                </div>
              )}
              {photo.exif.colorSpace && (
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--text-secondary)] shrink-0">色彩空间</span>
                  <span className="min-w-0 text-right text-[var(--text-primary)] font-medium truncate">
                    {photo.exif.colorSpace}
                  </span>
                </div>
              )}
              {photo.exif.gps && (
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--text-secondary)] shrink-0">位置</span>
                  <span
                    className="min-w-0 text-right text-[var(--text-primary)] font-medium font-mono text-xs truncate"
                    title={`${photo.exif.gps.latitude}, ${photo.exif.gps.longitude}`}
                  >
                    {photo.exif.gps.latitude.toFixed(4)}, {photo.exif.gps.longitude.toFixed(4)}
                  </span>
                </div>
              )}
            </div>
          )}
      </div>
    </div>
  );
};
