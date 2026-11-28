import { memo, type FC } from 'react';
import { Photo } from '@/types';
import { formatBytes } from '@/utils';
import { useThumbnailSrc } from '@/hooks/useThumbnailSrc';
import { formatDateTime, getFolderPath } from './duplicateModel';

/** 卡片上的一行「标签 + 时间」 */
const TimeRow: FC<{ label: string; value: string; strong?: boolean }> = ({
  label,
  value,
  strong,
}) => (
  <div className="flex items-center justify-between gap-1">
    <span className="text-xs text-[var(--text-quaternary)] shrink-0">{label}</span>
    <span
      className={`text-xs tabular-nums truncate ${
        strong ? 'text-[var(--text-primary)] font-medium' : 'text-[var(--text-secondary)]'
      }`}
      title={value}
    >
      {value}
    </span>
  </div>
);

/**
 * 单张重复图片卡片。
 * 抽成 memo 组件：勾选某张图时只重渲染这一张，避免大列表整体 diff。
 * 图片走磁盘缩略图（useThumbnailSrc），不再加载全尺寸原图。
 */
const DuplicatePhotoCard = memo(function DuplicatePhotoCard({
  photo,
  marked,
  similarity,
  onToggle,
  onQuickLook,
}: {
  photo: Photo;
  marked: boolean;
  /** 与组内「保留项」的相似度百分比；原图自身为 100，无法计算时为 null */
  similarity: number | null;
  onToggle: (photo: Photo) => void;
  onQuickLook: (photo: Photo) => void;
}) {
  const folderPath = getFolderPath(photo.path || '');
  // 有磁盘路径时用缩略图（不加载原图）；拖放降级等无路径场景回退到原图地址
  const thumbSrc = useThumbnailSrc(photo, 360);
  const src = thumbSrc || (photo.path ? null : photo.url);

  return (
    <div
      role="checkbox"
      aria-checked={marked}
      aria-label={`${marked ? '取消标记：' : '标记为待删除：'}${photo.name}`}
      title={`${photo.name}${photo.dateTaken ? `\n拍摄 ${formatDateTime(photo.dateTaken)}` : ''}\n创建 ${formatDateTime(photo.dateCreated)}\n修改 ${formatDateTime(photo.lastModified)}\n单击标记为待删除 · 双击预览`}
      tabIndex={0}
      onClick={() => onToggle(photo)}
      onDoubleClick={() => onQuickLook(photo)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onToggle(photo);
        }
      }}
      className={`group relative rounded-lg overflow-hidden border-2 cursor-pointer outline-hidden transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-[var(--accent-blue)] ${
        marked
          ? 'border-[var(--accent-pink)]'
          : photo.isRecommended
            ? 'border-[var(--accent-green)]'
            : 'border-[var(--border-subtle)] hover:border-[var(--border-hover)]'
      }`}
    >
      <div className="relative aspect-square bg-[var(--bg-card)]">
        {src ? (
          <img
            src={src}
            alt={photo.name}
            loading="lazy"
            decoding="async"
            className="w-full h-full object-cover"
          />
        ) : null}

        {/* 选择圈：与图库页同一套圆形语言；本页「标记」= 待删除，因此选中用粉色而非蓝色。
            点击由整张卡片接管（卡片本身就是 role="checkbox"），这里只做状态显示。 */}
        <span
          className={`absolute top-1.5 left-1.5 w-6 h-6 rounded-full border-2 flex items-center justify-center backdrop-blur-md transition-all duration-200 ease-entrance ${
            marked
              ? 'border-[var(--accent-pink)] bg-[var(--accent-pink)] text-[var(--accent-contrast)] shadow-lg shadow-[rgba(var(--accent-pink-rgb),0.45)] scale-100'
              : 'border-[rgba(255,255,255,0.85)] bg-[rgba(0,0,0,0.35)] text-transparent group-hover:scale-105'
          }`}
        >
          <svg
            className={`w-3.5 h-3.5 transition-transform duration-200 ease-entrance ${marked ? 'scale-100' : 'scale-50'}`}
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            strokeWidth="3.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M5 13l4 4L19 7" />
          </svg>
        </span>

        {photo.isRecommended && !marked && (
          <div className="absolute top-1.5 right-1.5 bg-[var(--accent-green)] text-[var(--accent-contrast)] text-xs font-medium px-1.5 py-0.5 rounded-full shadow-xs">
            原图 · 建议保留
          </div>
        )}

        {/* 100% 就是哈希完全一致：说「完全相同」比说 100% 更有信息量，
            也只有 <100% 时百分比才值得占一个角标 */}
        {!photo.isRecommended && similarity !== null && (
          <div
            className="absolute top-1.5 right-1.5 bg-[rgba(0,0,0,0.55)] text-white text-xs font-medium px-1.5 py-0.5 rounded-full shadow-xs backdrop-blur-xs"
            title={similarity === 100 ? '与保留项哈希完全一致' : '与「建议保留」项的感知哈希相似度'}
          >
            {similarity === 100 ? '完全相同' : `相似 ${similarity}%`}
          </div>
        )}

        {marked && (
          <div className="absolute inset-x-0 bottom-0 bg-[var(--accent-pink)] text-[var(--accent-contrast)] text-xs font-medium text-center py-0.5">
            移至回收站
          </div>
        )}
      </div>

      <div className="p-2 bg-[var(--bg-glass)]">
        <p className="text-xs font-medium text-[var(--text-primary)] truncate" title={photo.name}>
          {photo.name}
        </p>

        {/* 拍摄 / 创建时间才是判断「哪张是原图」的依据（与 photoOriginalTime 的优先级一致）；
            「修改时间」几乎不参与决策，收进卡片悬浮说明里，不再占一行。 */}
        <div className="mt-1 space-y-0.5">
          {photo.dateTaken ? (
            <TimeRow
              label="拍摄"
              value={formatDateTime(photo.dateTaken)}
              strong={photo.isRecommended}
            />
          ) : null}
          <TimeRow
            label="创建"
            value={formatDateTime(photo.dateCreated)}
            strong={photo.isRecommended}
          />
        </div>

        <div className="flex items-center justify-between gap-1 mt-1">
          <span
            className="text-xs text-[var(--text-tertiary)] truncate"
            title={photo.path || folderPath}
          >
            {folderPath}
          </span>
          <span className="text-xs text-[var(--text-tertiary)] shrink-0">
            {formatBytes(photo.size)}
          </span>
        </div>
      </div>
    </div>
  );
});

export default DuplicatePhotoCard;
