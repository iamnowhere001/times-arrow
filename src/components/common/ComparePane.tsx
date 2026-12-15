import React from 'react';
import type { Photo } from '@/types';
import { useThumbnailSrc } from '@/hooks/useThumbnailSrc';
import type { CompareDragHandlers, CompareOffset } from '@/hooks/useCompareViewport';

interface ComparePaneProps {
  photo: Photo;
  zoom: number;
  offset: CompareOffset;
  focused: boolean;
  dragHandlers: CompareDragHandlers;
  onFocus: () => void;
  /** 左上角角标（保留 / 建议保留） */
  badge?: React.ReactNode;
  /** 底部信息与操作：各条链路要展示的字段不同，由调用方决定 */
  footer: React.ReactNode;
}

/**
 * 并排对比里的单格画面。
 *
 * 只负责「同一份 transform 下画出这张图」，缩放 / 平移由 `useCompareViewport` 统一给出；
 * 底部信息与角标由调用方注入 —— 重复检测要「保留这张」，连拍要展示时间与画质。
 * 取图档位固定为 1024（缩略图最高档），比原图小两个数量级，放大到 3 倍仍够核对细节。
 */
const ComparePane: React.FC<ComparePaneProps> = ({
  photo,
  zoom,
  offset,
  focused,
  dragHandlers,
  onFocus,
  badge,
  footer,
}) => {
  const src = useThumbnailSrc(photo, 1024);

  return (
    <div
      className={`relative flex min-w-0 flex-1 flex-col border-r border-[var(--border-subtle)] last:border-r-0 ${
        focused ? 'bg-[var(--bg-glass-hover)]' : ''
      }`}
      onMouseDown={onFocus}
    >
      <div
        className="flex min-h-0 flex-1 cursor-grab items-center justify-center overflow-hidden active:cursor-grabbing"
        {...dragHandlers}
      >
        {src ? (
          <img
            src={src}
            alt={photo.name}
            draggable={false}
            className="max-h-full max-w-full select-none object-contain transition-transform duration-150"
            style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${zoom})` }}
          />
        ) : (
          <span className="text-caption text-[var(--text-quaternary)]">无法预览</span>
        )}
      </div>

      {footer}

      {badge}
    </div>
  );
};

export default ComparePane;
