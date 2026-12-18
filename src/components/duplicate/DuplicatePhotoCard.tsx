import { memo, useEffect, useRef, useState, type FC } from 'react';
import { Photo, type DuplicateGroupKind } from '@/types';
import { formatBytes } from '@/utils';
import { useThumbnailSrc } from '@/hooks/useThumbnailSrc';
import { useDevicePixelRatio } from '@/hooks/useDevicePixelRatio';
import { thumbRequestSize } from '@/lib/cache/thumbCache';
import { formatDateTime, getFolderPath, type RecommendationCaveat } from './duplicateModel';
import { PreviewIcon, WarningIcon } from './duplicateIcons';

/** 卡片上的一行「标签 + 时间」 */
const TimeRow: FC<{ label: string; value: string; strong?: boolean }> = ({
  label,
  value,
  strong,
}) => (
  <div className="flex items-center justify-between gap-1">
    <span className="text-caption text-[var(--text-quaternary)] shrink-0">{label}</span>
    <span
      className={`text-caption tabular-nums truncate ${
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
  aspect,
  marked,
  keep,
  keepDecided,
  kind,
  caveat,
  similarity,
  onToggle,
  onKeep,
  onQuickLook,
}: {
  photo: Photo;
  /** 本组共用的预览框比例（按原图方向选 4:3 / 3:4 / 1:1） */
  aspect: { width: number; height: number };
  marked: boolean;
  /** 本组当前的保留项（用户显式选择或默认推荐） */
  keep: boolean;
  /** 用户是否显式选过保留项：为真时「原图」绿标让位给「保留」 */
  keepDecided: boolean;
  /** 组类型：决定「100%」该说「完全相同」还是「几乎相同」 */
  kind: DuplicateGroupKind;
  /** 推荐项的风险提示：更早但分辨率 / 体积更低时，徽标改成警示色 */
  caveat?: RecommendationCaveat | null;
  /** 与组内「保留项」的相似度百分比；保留项自身为 100，无法计算时为 null */
  similarity: number | null;
  onToggle: (photo: Photo) => void;
  onKeep: (photo: Photo) => void;
  onQuickLook: (photo: Photo) => void;
}) {
  const folderPath = getFolderPath(photo.path || '');
  /**
   * 缩略图尺寸按卡片实测宽度 × 预览框高度 × DPR 请求，取最长边向上取档。
   * 卡片列宽随组内张数变化，同步按实际比例算高度，避免把 640 档放大到 Retina 卡片上发糊。
   */
  const cardRef = useRef<HTMLDivElement>(null);
  const [cardWidth, setCardWidth] = useState(0);
  const dpr = useDevicePixelRatio();
  useEffect(() => {
    const el = cardRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = () => setCardWidth(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const measuredWidth = cardWidth > 0 ? cardWidth : 320;
  const measuredHeight =
    aspect.width > 0 ? (measuredWidth * aspect.height) / aspect.width : measuredWidth;
  const thumbSrc = useThumbnailSrc(photo, thumbRequestSize(measuredWidth, measuredHeight, dpr));
  // 有磁盘路径时用缩略图（不加载原图）；拖放降级等无路径场景回退到原图地址
  const src = thumbSrc || (photo.path ? null : photo.url);
  const dimsText = photo.dimensions ? `${photo.dimensions.width} × ${photo.dimensions.height}` : '';

  /**
   * 只在「当前保留项」上显示保留徽标。
   * 用户改选之后，原推荐项不再挂「建议保留」—— 那会和「保留」同时出现，等于两个答案。
   */
  const showKeepBadge = keep && !marked;
  /** 推荐项被标记后，组内会临时以第一张未标记的照片为保留项：它不是「原图」 */
  const fallbackKeep = keep && !photo.isRecommended;
  /** 风险提示只对「推荐项本身」生效：改留更大那张之后，不该再挂着「分辨率更低」 */
  const showCaveat = showKeepBadge && !keepDecided && photo.isRecommended && Boolean(caveat);

  return (
    <div
      ref={cardRef}
      role="checkbox"
      aria-checked={marked}
      aria-label={`${marked ? '取消标记：' : '标记为待删除：'}${photo.name}`}
      title={`${photo.name}${dimsText ? `\n分辨率 ${dimsText}` : ''}${photo.dateTaken ? `\n拍摄 ${formatDateTime(photo.dateTaken)}` : ''}\n创建 ${formatDateTime(photo.dateCreated)}\n修改 ${formatDateTime(photo.lastModified)}\n单击标记为待删除 · 双击预览`}
      tabIndex={0}
      onClick={() => onToggle(photo)}
      onDoubleClick={() => onQuickLook(photo)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onToggle(photo);
        }
      }}
      className={`group relative rounded-lg overflow-hidden border-2 cursor-pointer outline-hidden transition-colors duration-120 focus-visible:ring-2 focus-visible:ring-[var(--accent-blue)] ${
        marked
          ? 'border-[var(--accent-pink)]'
          : keep
            ? 'border-[var(--accent-green)]'
            : 'border-[var(--border-subtle)] hover:border-[var(--border-hover)]'
      }`}
    >
      {/* 预览框比例跟随原图方向（4:3 / 3:4 / 1:1），用 contain 完整展示画面，
          不裁掉截图与横图的边缘；需要看细节可点右下角放大或双击进 QuickLook */}
      <div
        className="relative bg-[var(--bg-card)]"
        style={{ aspectRatio: `${aspect.width} / ${aspect.height}` }}
      >
        {src ? (
          <img
            src={src}
            alt={photo.name}
            loading="lazy"
            decoding="async"
            draggable={false}
            className="w-full h-full object-contain"
          />
        ) : null}

        {/* 选择圈：与图库页同一套圆形语言；本页「标记」= 待删除，因此选中用粉色而非蓝色。
            点击由整张卡片接管（卡片本身就是 role="checkbox"），这里只做状态显示。 */}
        <span
          className={`absolute top-1.5 left-1.5 w-6 h-6 rounded-full border-2 flex items-center justify-center backdrop-blur-md transition-all duration-180 ease-entrance ${
            marked
              ? 'border-[var(--accent-pink)] bg-[var(--accent-pink)] text-[var(--accent-contrast)] shadow-lg scale-100'
              : 'border-[rgba(255,255,255,0.85)] bg-[rgba(0,0,0,0.35)] text-transparent group-hover:scale-105'
          }`}
        >
          <svg
            className={`w-3.5 h-3.5 transition-transform duration-180 ease-entrance ${marked ? 'scale-100' : 'scale-50'}`}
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

        {/* 保留徽标：绿色 = 按规则推荐；琥珀 = 推荐项可能有更好副本，删之前值得看一眼 */}
        {showKeepBadge && (
          <div
            className={`absolute top-1.5 right-1.5 flex items-center gap-1 text-caption font-medium px-1.5 py-0.5 rounded-full shadow-xs ${
              showCaveat
                ? 'bg-[var(--accent-orange)] text-[var(--accent-contrast)]'
                : 'bg-[var(--accent-green)] text-[var(--accent-contrast)]'
            }`}
            title={
              keepDecided
                ? '你选择保留的方案'
                : fallbackKeep
                  ? '推荐项已被标记为待删，暂以这张为保留项'
                  : showCaveat
                    ? `${caveat?.detail}；建议先并排对比再决定`
                    : '按当前保留规则推荐保留的一张'
            }
          >
            {showCaveat && <WarningIcon size={10} />}
            {keepDecided || fallbackKeep ? '保留' : '建议保留'}
          </div>
        )}

        {/* 100% 只说明「与保留项的画面完全一致」，不等于同一份文件：
            只有 identical（内容指纹一致）说「指纹一致」，exact 说「几乎相同」；
            逐字节相同要等删除前的全文校验，卡片上不做这个承诺 */}
        {!keep && !marked && similarity !== null && (
          <div
            className="absolute top-1.5 right-1.5 bg-[rgba(0,0,0,0.55)] text-white text-caption font-medium px-1.5 py-0.5 rounded-full shadow-xs backdrop-blur-xs"
            title={
              similarity === 100
                ? kind === 'identical'
                  ? '与保留项内容指纹一致（大小 + 头尾各 64KB）'
                  : '与保留项画面完全一致'
                : '与保留项的画面相似度'
            }
          >
            {similarity === 100
              ? kind === 'identical'
                ? '指纹一致'
                : '几乎相同'
              : `相似 ${similarity}%`}
          </div>
        )}

        {/* 保留单选：进组之后最常做的决定是「留哪张」，因此给一个明确的、与「标记待删」分开的动作。
            不放在卡片主体点击流里 —— 单击仍然是「标记待删除」，避免两个语义抢同一次点击。 */}
        {!keep && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              onKeep(photo);
            }}
            onKeyDown={(e) => e.stopPropagation()}
            className="absolute left-1.5 bottom-1.5 px-2 py-1 rounded-lg text-caption font-medium bg-[rgba(0,0,0,0.55)] text-white backdrop-blur-xs opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-120 hover:bg-[var(--accent-green)] hover:text-[var(--accent-contrast)]"
            title="保留这张，其余标记为待删除"
          >
            保留这张
          </button>
        )}

        {marked && (
          <div className="absolute inset-x-0 bottom-0 bg-[var(--accent-pink)] text-[var(--accent-contrast)] text-caption font-medium text-center py-0.5">
            移至废纸篓
          </div>
        )}

        {/* 大图入口：不想离开列表时也能点开 QuickLook 看细节；不改动待删标记 */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onQuickLook(photo);
          }}
          onDoubleClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
          aria-label={`预览大图：${photo.name}`}
          title="预览大图（也可双击卡片）"
          className={`absolute right-1.5 ${
            marked ? 'bottom-7' : 'bottom-1.5'
          } flex items-center gap-1 rounded-lg bg-[rgba(0,0,0,0.55)] px-2 py-1 text-caption font-medium text-white opacity-0 backdrop-blur-xs transition-opacity duration-120 group-hover:opacity-100 group-focus-within:opacity-100 hover:bg-[rgba(0,0,0,0.72)]`}
        >
          <PreviewIcon size={12} />
          预览
        </button>
      </div>

      <div className="p-2 bg-[var(--bg-glass)]">
        <p className="text-body font-medium text-[var(--text-primary)] truncate" title={photo.name}>
          {photo.name}
        </p>

        {/* 拍摄 / 创建时间才是判断「哪张是原图」的依据（与 photoOriginalTime 的优先级一致）；
            「修改时间」几乎不参与决策，收进卡片悬浮说明里，不再占一行。 */}
        <div className="mt-1 space-y-0.5">
          {photo.dateTaken ? (
            <TimeRow label="拍摄" value={formatDateTime(photo.dateTaken)} strong={keep} />
          ) : null}
          <TimeRow label="创建" value={formatDateTime(photo.dateCreated)} strong={keep} />
        </div>

        <div className="flex items-center justify-between gap-1 mt-1">
          <span
            className="text-caption text-[var(--text-tertiary)] truncate"
            title={photo.path || folderPath}
          >
            {folderPath}
          </span>
          <span
            className="text-caption text-[var(--text-tertiary)] tabular-nums shrink-0"
            title={dimsText ? `分辨率 ${dimsText} · ${formatBytes(photo.size)}` : undefined}
          >
            {dimsText ? `${dimsText} · ` : ''}
            {formatBytes(photo.size)}
          </span>
        </div>
      </div>
    </div>
  );
});

/**
 * 离屏展开组的等高占位。
 *
 * 与卡片使用完全相同的边框 / 比例 / 文字类名，只把内容透明化：
 * 行高与真实卡片一致，滚动条长度和恢复滚动位置不会跳；
 * 同时不创建图片请求、ResizeObserver 与缩略图 Hook。
 */
export function DuplicateCardSkeleton({
  photo,
  aspect,
}: {
  photo: Photo;
  aspect: { width: number; height: number };
}) {
  return (
    <div aria-hidden="true" className="rounded-lg border-2 border-transparent overflow-hidden">
      <div
        className="bg-[var(--bg-card)]"
        style={{ aspectRatio: `${aspect.width} / ${aspect.height}` }}
      />
      <div className="p-2 bg-[var(--bg-glass)]">
        <p className="text-body font-medium text-transparent select-none">&nbsp;</p>
        <div className="mt-1 space-y-0.5">
          {photo.dateTaken ? (
            <div className="text-caption text-transparent select-none">&nbsp;</div>
          ) : null}
          <div className="text-caption text-transparent select-none">&nbsp;</div>
        </div>
        <div className="flex items-center justify-between gap-1 mt-1 text-caption text-transparent select-none">
          <span>&nbsp;</span>
          <span>&nbsp;</span>
        </div>
      </div>
    </div>
  );
}

export default DuplicatePhotoCard;
