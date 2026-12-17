import React from 'react';
import type { Photo } from '@/types';
import type { PlaybackOutlook } from '@/lib/media/mediaTypes';
import { formatVideoDuration } from '@/lib/format/format';
import { openWithSystem } from '@/services/fileService';
import type { AudioTags, AudioTagsStatus } from '@/hooks/useAudioTags';

/**
 * 音频信息：曲名 / 艺术家 / 专辑 / 时长 / 容器。
 *
 * 与 `VideoInfoPanel` 分开而不是加 if：两者的字段几乎不重叠（视频要分辨率，
 * 音频要曲目元信息），合在一起只会让两边都读起来像补丁。
 * 没有标签的文件（录音、导出音频）不显示空行 —— 缺字段就整行不出现。
 */

export interface AudioInfoPanelProps {
  photo: Photo;
  tags: AudioTags | null;
  status: AudioTagsStatus;
  /** 例如 `MP3` / `FLAC`，用来拼「容器格式」一行与提示文案 */
  ext: string;
  /** 容器层面的可播性预期：unsupported 时直接给外部播放器入口 */
  playbackOutlook: PlaybackOutlook;
  onRevealInFinder: () => void;
}

const Row: React.FC<{ label: string; value: string; muted?: boolean }> = ({
  label,
  value,
  muted,
}) => (
  <div className="flex justify-between gap-3">
    <span className="shrink-0 text-[var(--text-secondary)]">{label}</span>
    <span
      className={`min-w-0 truncate text-right font-medium ${
        muted ? 'text-[var(--text-tertiary)]' : 'text-[var(--text-primary)]'
      }`}
      title={value}
    >
      {value}
    </span>
  </div>
);

export const AudioInfoPanel: React.FC<AudioInfoPanelProps> = ({
  photo,
  tags,
  status,
  ext,
  playbackOutlook,
  onRevealInFinder,
}) => {
  const duration = tags?.duration ?? photo.duration ?? 0;
  const hasTags = Boolean(tags && (tags.title || tags.artist || tags.album));

  return (
    <div className="border-t-[0.5px] border-[var(--border-hairline)] pt-4 animate-fadeIn">
      <label className="section-label">音频信息</label>

      {hasTags && (
        <div className="mt-3 space-y-2.5 text-body">
          {tags?.title && <Row label="曲目" value={tags.title} />}
          {tags?.artist && <Row label="艺术家" value={tags.artist} />}
          {tags?.album && <Row label="专辑" value={tags.album} />}
        </div>
      )}

      <div className={`${hasTags ? 'mt-3' : 'mt-3'} space-y-2.5 text-body`}>
        <div className="flex justify-between">
          <span className="text-[var(--text-secondary)]">时长</span>
          <span
            className={`font-medium tabular-nums ${duration ? 'text-[var(--text-primary)]' : 'text-[var(--text-tertiary)]'}`}
          >
            {duration ? formatVideoDuration(duration) : status === 'error' ? '无法读取' : '—'}
          </span>
        </div>
        <div className="flex justify-between">
          <span className="text-[var(--text-secondary)]">格式</span>
          <span className="font-medium uppercase text-[var(--text-primary)]">{ext || '—'}</span>
        </div>
      </div>

      {playbackOutlook !== 'native' && (
        <div className="mt-3 rounded-lg border border-[rgba(var(--accent-pink-rgb),0.25)] bg-[rgba(var(--accent-pink-rgb),0.08)] p-3">
          <p className="text-micro leading-relaxed text-[var(--accent-pink)]">
            {playbackOutlook === 'unsupported'
              ? `内置播放器不支持 ${ext.toUpperCase()}，文件本身完好，可用系统播放器打开。`
              : `${ext.toUpperCase()} 能否在应用内播放取决于内部编码，若没有声音可用系统播放器打开。`}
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
