import { PlusIcon } from '@/components/icons';
import { CrosshairIcon, MinusIcon } from './mapIcons';

interface MapZoomControlsProps {
  onZoomIn: () => void;
  onReset: () => void;
  onZoomOut: () => void;
}

/**
 * 缩放控件：悬浮在地图右上方的玻璃竖簇。地图类工具的通用位置，
 * 标题栏因此只剩陈述，不堆操作。
 *
 * stopPropagation：地图容器上挂着点击选中地点的逻辑，按钮点击若冒泡上去，
 * 会在缩放的同时又选中 / 取消一个地点。
 */
export default function MapZoomControls({ onZoomIn, onReset, onZoomOut }: MapZoomControlsProps) {
  return (
    <div
      className="app-no-drag absolute right-4 top-4 z-20 flex flex-col overflow-hidden rounded-xl border border-[var(--border-default)] bg-[var(--bg-elevated)] shadow-[var(--shadow-lg)] backdrop-blur-xl"
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        onClick={onZoomIn}
        title="放大"
        aria-label="放大"
        className="flex h-8 w-8 items-center justify-center text-[var(--text-secondary)] transition-all duration-150 hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] active:scale-[0.95]"
      >
        <PlusIcon size={15} strokeWidth={2} />
      </button>
      <div className="h-px bg-[var(--border-subtle)]" aria-hidden />
      <button
        type="button"
        onClick={onReset}
        title="回到全部地点"
        aria-label="回到全部地点"
        className="flex h-8 w-8 items-center justify-center text-[var(--text-secondary)] transition-all duration-150 hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] active:scale-[0.95]"
      >
        <CrosshairIcon />
      </button>
      <div className="h-px bg-[var(--border-subtle)]" aria-hidden />
      <button
        type="button"
        onClick={onZoomOut}
        title="缩小"
        aria-label="缩小"
        className="flex h-8 w-8 items-center justify-center text-[var(--text-secondary)] transition-all duration-150 hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] active:scale-[0.95]"
      >
        <MinusIcon />
      </button>
    </div>
  );
}
