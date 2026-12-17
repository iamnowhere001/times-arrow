import React from 'react';
import type { Photo } from '@/types';
import type { PlaybackOutlook } from '@/lib/media/mediaTypes';
import { openWithSystem } from '@/services/fileService';

export interface VideoInfoPanelProps {
  photo: Photo;
  /** 元数据读取状态：失败时给出外部播放器兜底 */
  videoStatus: 'idle' | 'ready' | 'error';
  videoDuration: string;
  videoExt: string;
  /** 容器层面的可播性预期：uncertain / unsupported 都要给外部播放器出口 */
  playbackOutlook: PlaybackOutlook;
  onRevealInFinder: () => void;
}

/**
 * 视频信息：时长 / 分辨率 / 容器只能由播放器读取后上报。
 * 调用点用 key 绑定 photo.id，切图时重播一次入场动画。
 */
export const VideoInfoPanel: React.FC<VideoInfoPanelProps> = ({
  photo,
  videoStatus,
  videoDuration,
  videoExt,
  playbackOutlook,
  onRevealInFinder,
}) => {
  return (
    <div className="border-t-[0.5px] border-[var(--border-hairline)] pt-4 animate-fadeIn">
      <label className="section-label">视频信息</label>
      <div className="mt-3 space-y-2.5 text-body">
        <div className="flex justify-between">
          <span className="text-[var(--text-secondary)]">时长</span>
          <span
            className={`font-medium tabular-nums ${videoDuration ? 'text-[var(--text-primary)]' : 'text-[var(--text-tertiary)]'}`}
          >
            {videoDuration || (videoStatus === 'error' ? '无法读取' : '读取中…')}
          </span>
        </div>
        <div className="flex justify-between">
          <span className="text-[var(--text-secondary)]">分辨率</span>
          <span
            className={`font-medium tabular-nums ${photo.dimensions ? 'text-[var(--text-primary)]' : 'text-[var(--text-tertiary)]'}`}
          >
            {photo.dimensions ? `${photo.dimensions.width} × ${photo.dimensions.height}` : '—'}
          </span>
        </div>
        <div className="flex justify-between">
          <span className="text-[var(--text-secondary)]">格式</span>
          <span className="font-medium text-[var(--text-primary)] uppercase">
            {videoExt || '—'}
          </span>
        </div>
      </div>

      {videoStatus === 'idle' && !videoDuration && (
        <p className="mt-3 text-micro leading-relaxed text-[var(--text-quaternary)]">
          时长与分辨率由播放器首次读取后补上；若长时间停留在「读取中」，可直接在访达中用系统播放器打开。
        </p>
      )}

      {playbackOutlook !== 'native' && videoStatus !== 'error' && (
        <p className="mt-3 text-micro leading-relaxed text-[var(--text-quaternary)]">
          {playbackOutlook === 'unsupported'
            ? `内置播放器不支持 ${videoExt.toUpperCase()} 这类容器，可用系统播放器打开。`
            : `该容器（${videoExt.toUpperCase()}
          ）能否播放取决于封装内的编码，可能需要在系统播放器中打开。`}
        </p>
      )}

      {videoStatus === 'error' && (
        <div className="mt-3 rounded-lg border border-[rgba(var(--accent-pink-rgb),0.25)] bg-[rgba(var(--accent-pink-rgb),0.08)] p-3">
          <p className="text-micro leading-relaxed text-[var(--accent-pink)]">
            无法在应用内解码此视频（编码格式不受支持）。文件本身完好，可用系统播放器打开。
          </p>
          {photo.path && (
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                onClick={() => openWithSystem(photo.path!)}
                className="flex-1 py-1.5 text-body font-medium rounded-md text-[var(--text-primary)] bg-[var(--bg-glass-hover)] border border-[var(--border-default)] hover:bg-[var(--bg-glass-active)] transition-all duration-180 active:scale-[0.98]"
              >
                用其他应用打开
              </button>
              <button
                type="button"
                onClick={onRevealInFinder}
                className="px-2.5 py-1.5 text-body font-medium rounded-md text-[var(--text-secondary)] border border-[var(--border-default)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-glass-hover)] transition-all duration-180 active:scale-[0.98]"
              >
                在访达中显示
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
