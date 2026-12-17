import React from 'react';
import type { Photo } from '@/types';
import ComparePane from '@/components/common/ComparePane';
import type { UseCompareViewportResult } from '@/hooks/useCompareViewport';

export interface QuickLookCompareViewProps {
  previous: Photo;
  current: Photo;
  viewport: UseCompareViewportResult;
}

const Badge: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <span className="pointer-events-none absolute left-2 top-2 rounded-full border border-[rgba(255,255,255,0.18)] bg-[rgba(0,0,0,0.48)] px-2 py-0.5 text-caption font-medium text-[rgba(255,255,255,0.9)]">
    {children}
  </span>
);

const Footer: React.FC<{ name: string }> = ({ name }) => (
  <div
    className="truncate px-3 py-2 text-center text-caption text-[rgba(255,255,255,0.78)]"
    title={name}
  >
    {name}
  </div>
);

/**
 * QuickLook 内的 A/B 并排对比：按住 `C` 时出现，松开即回到单张预览。
 *
 * 复用 `ComparePane` 与 `useCompareViewport` 的同步缩放 / 平移 / 焦点语义，
 * 但这里的空格与回车刻意不做任何写操作 —— 对比只是「看」，不能和挑片 /
 * 去重的保留状态机打架。
 */
const QuickLookCompareView: React.FC<QuickLookCompareViewProps> = ({
  previous,
  current,
  viewport,
}) => {
  return (
    <div
      data-testid="quicklook-compare"
      role="group"
      aria-label="与上一张并排对比"
      onClick={(event) => event.stopPropagation()}
      className="absolute inset-0 z-20 flex flex-col gap-2 bg-[rgba(12,11,10,0.92)] px-4 pb-28 pt-20"
    >
      <div className="pointer-events-none flex justify-center">
        <span className="glass-surface glass-surface--strong rounded-full px-3 py-1 text-caption text-[rgba(255,255,255,0.82)]">
          并排对比 · 松开 <kbd className="kbd">C</kbd> 返回 · <kbd className="kbd">←</kbd>
          <kbd className="kbd">→</kbd> 切焦点 · <kbd className="kbd">+</kbd>
          <kbd className="kbd">-</kbd>
          <kbd className="kbd">0</kbd> 缩放
        </span>
      </div>
      <div className="flex min-h-0 flex-1 overflow-hidden rounded-xl border border-[rgba(255,255,255,0.12)] bg-[rgba(255,255,255,0.03)]">
        <ComparePane
          photo={previous}
          zoom={viewport.zoom}
          offset={viewport.offset}
          focused={viewport.focusIndex === 0}
          dragHandlers={viewport.dragHandlers}
          onFocus={() => viewport.setFocusIndex(0)}
          badge={<Badge>上一张</Badge>}
          footer={<Footer name={previous.name} />}
        />
        <ComparePane
          photo={current}
          zoom={viewport.zoom}
          offset={viewport.offset}
          focused={viewport.focusIndex === 1}
          dragHandlers={viewport.dragHandlers}
          onFocus={() => viewport.setFocusIndex(1)}
          badge={<Badge>当前</Badge>}
          footer={<Footer name={current.name} />}
        />
      </div>
    </div>
  );
};

export default QuickLookCompareView;
