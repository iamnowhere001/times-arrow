import React from 'react';
import { Photo } from '@/types';
import Glyph from '@/components/common/Glyph';
import { ThumbImage } from '@/components/grid/ThumbnailImage';
import type { OnThisDayGroup } from './timelineModel';

interface TimelineMemoriesProps {
  groups: OnThisDayGroup[];
  /** 今天的日期文案（如「6月11日」），用于说明回望的是哪一天 */
  todayLabel: string;
  /** 在 QuickLook 里逐张回顾：翻页范围收窄到当天那组照片 */
  onOpen: (photo: Photo, scope: Photo[]) => void;
}

const RewindIcon = () => (
  <Glyph size={14} strokeWidth={1.8}>
    <path d="M3 12a9 9 0 1 0 3-6.7" />
    <polyline points="3 4 3 9 8 9" />
    <polyline points="12 8 12 12 15 14" />
  </Glyph>
);

/**
 * 「那年今日」回忆条。
 *
 * 只在库里确实有往年今天拍的照片时出现，不做空占位：它不是常驻导航，
 * 而是时间长卷开头的一枚书签——把同一天不同年份的瞬间并排放出来，
 * 点一下就在 QuickLook 里按当天范围逐张回看。
 */
const TimelineMemories: React.FC<TimelineMemoriesProps> = ({ groups, todayLabel, onOpen }) => {
  if (groups.length === 0) return null;

  return (
    <section aria-label="那年今日" className="mb-7">
      <div className="mb-2.5 flex items-center gap-2">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[rgba(var(--accent-blue-rgb),0.14)] text-[var(--accent-blue)]">
          <RewindIcon />
        </span>
        <h2 className="text-subhead font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
          那年今日
        </h2>
        <span className="truncate text-caption text-[var(--text-tertiary)]">
          {todayLabel} · 往年此刻
        </span>
      </div>

      <div className="flex flex-wrap gap-3">
        {groups.map((group) => (
          <button
            key={group.year}
            type="button"
            onClick={() => onOpen(group.photos[0], group.photos)}
            aria-label={`回顾 ${group.year} 年 ${todayLabel} 的 ${group.count} 个瞬间`}
            title={`在预览里回看 ${group.year} 年 ${todayLabel} 的 ${group.count} 张照片`}
            className="group flex min-w-[248px] max-w-[380px] flex-1 items-center gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] p-2.5 text-left shadow-[var(--shadow-sm)] transition-[transform,border-color,box-shadow] duration-180 ease-entrance hover:-translate-y-0.5 hover:border-[var(--border-hover)] hover:shadow-[var(--shadow-md)] active:translate-y-0"
          >
            <span className="flex shrink-0 -space-x-2" aria-hidden>
              {group.photos.slice(0, 3).map((photo, index) => (
                <span
                  key={photo.id}
                  className="relative h-11 w-11 overflow-hidden rounded-[5px] border border-[var(--bg-primary)] bg-[var(--bg-secondary)] shadow-sm"
                  style={{ zIndex: 3 - index }}
                >
                  <ThumbImage
                    photo={photo}
                    size={96}
                    className="h-full w-full object-cover"
                    alt=""
                  />
                </span>
              ))}
            </span>

            <span className="min-w-0 flex-1">
              <span className="flex items-baseline gap-1.5">
                <span className="font-display text-title font-medium leading-none tabular-nums text-[var(--text-primary)]">
                  {group.year}
                </span>
                <span className="text-caption text-[var(--text-tertiary)]">年的今天</span>
              </span>
              <span className="mt-1 block truncate text-caption tabular-nums text-[var(--text-tertiary)]">
                {group.count} 个瞬间 · 点击回顾
              </span>
            </span>

            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[var(--border-subtle)] text-[var(--text-tertiary)] transition-[color,border-color,transform] duration-180 group-hover:translate-x-0.5 group-hover:border-[var(--border-hover)] group-hover:text-[var(--text-primary)]">
              <Glyph size={13} strokeWidth={2}>
                <polyline points="9 6 15 12 9 18" />
              </Glyph>
            </span>
          </button>
        ))}
      </div>
    </section>
  );
};

export default TimelineMemories;
