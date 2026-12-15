import React from 'react';
import type { UnavailableVolumeGroup } from '@/lib/persistence/sources';

/**
 * 「来源所在磁盘未挂载」横幅。
 *
 * 拔掉外置盘再启动时，旧版只给三个字「不可用」—— 用户看到一片空库，
 * 既不知道是哪块盘，也不知道插回去会发生什么，很容易做出「那就删了吧」的决定。
 * 这里把三件事一次说清：
 * 1. 是哪块盘（按 `/Volumes/<name>` 分组）；
 * 2. 照片还在，只是暂时读不到（标注按内容指纹记录，重连后会自动回来）；
 * 3. 下一步能做什么（重新连接 / 移除来源）。
 *
 * 它不是弹窗、不阻塞浏览：横幅常驻在工具栏下方，直到来源恢复或用户移除。
 */

export interface SourceVolumeBannerProps {
  groups: UnavailableVolumeGroup[];
  /** 打开「数据与备份 · 路径重连」 */
  onRelink: () => void;
  /** 移除这些不可用来源（只摘记录，不动磁盘） */
  onRemove: () => void;
}

const SourceVolumeBanner: React.FC<SourceVolumeBannerProps> = ({ groups, onRelink, onRemove }) => {
  if (groups.length === 0) return null;

  const total = groups.reduce((count, group) => count + group.paths.length, 0);
  const volumeNames = groups
    .map((group) => group.volumeName)
    .filter((name): name is string => Boolean(name));
  const hasUnmountedVolume = volumeNames.length > 0;
  const volumeText = volumeNames.map((name) => `「${name}」`).join('、');

  return (
    <div
      role="region"
      aria-label="来源不可用提示"
      className="shrink-0 border-b border-[rgba(var(--accent-orange-rgb),0.28)] bg-[rgba(var(--accent-orange-rgb),0.08)] px-4 py-2.5 text-caption text-[var(--text-secondary)]"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="flex min-w-0 flex-1 items-center gap-2">
          <svg
            className="h-4 w-4 shrink-0 text-[var(--accent-orange)]"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            strokeWidth="1.8"
            aria-hidden="true"
          >
            <path
              d="M12 9v4m0 4h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <span className="min-w-0">
            <span className="text-[var(--text-primary)]">
              {hasUnmountedVolume
                ? `外置盘 ${volumeText} 未挂载（${total} 个来源读不到）`
                : `${total} 个来源已被移动或删除`}
            </span>
            <span className="ml-1 text-[var(--text-tertiary)]">
              照片本身还在磁盘上；插回磁盘后重新连接，收藏 / 标签 / 相簿会按内容指纹自动回到照片上。
            </span>
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={onRelink}
            className="rounded-lg border border-[var(--border-default)] px-3 py-1.5 font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-glass-hover)]"
          >
            重新连接
          </button>
          <button
            type="button"
            onClick={onRemove}
            className="rounded-lg px-3 py-1.5 font-medium text-[var(--text-tertiary)] transition-colors hover:text-[var(--accent-pink)]"
          >
            移除这些来源
          </button>
        </span>
      </div>
    </div>
  );
};

export default React.memo(SourceVolumeBanner);
