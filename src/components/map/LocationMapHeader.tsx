import { ChevronLeftIcon } from '@/components/icons';
import { Stat, StatPill } from '@/components/common/Stat';
import { DotPinIcon } from '@/components/icons/dotPin';

interface LocationMapHeaderProps {
  onBack: () => void;
  isLeftPaneOpen: boolean;
  /** 没有任何带 GPS 的照片：统计区没有信息量，直接不渲染 */
  isEmpty: boolean;
  locationCount: number;
  photoCount: number;
  missingCount: number;
}

/** 地图视图标题栏：返回 + 地点 / 照片读数（窄窗口下只留标题） */
export default function LocationMapHeader({
  onBack,
  isLeftPaneOpen,
  isEmpty,
  locationCount,
  photoCount,
  missingCount,
}: LocationMapHeaderProps) {
  return (
    <header
      className={`app-drag z-20 shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] ${
        isLeftPaneOpen ? 'px-4' : 'pl-[var(--sidebar-safe-left)] pr-4'
      }`}
    >
      <div className="app-no-drag flex h-[52px] items-center gap-3">
        <button
          type="button"
          onClick={onBack}
          title="返回图库（Esc）"
          aria-label="返回图库"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[var(--text-secondary)] transition-all duration-200 hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] active:scale-[0.98]"
        >
          <ChevronLeftIcon />
        </button>

        <div className="flex min-w-0 items-center gap-2.5">
          <h1 className="truncate text-heading font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
            按地点浏览
          </h1>
          {!isEmpty && (
            <div className="hidden items-center gap-2 lg:flex">
              <StatPill
                icon={<DotPinIcon size={12} />}
                value={locationCount}
                unit="个地点"
                title="带 GPS 的拍摄地点数量"
              />
              <Stat value={photoCount} unit="张照片" emphasis="micro" />
              {missingCount > 0 && (
                <span className="text-micro text-[var(--text-quaternary)]">
                  · 另有 {missingCount} 张未记录地点
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
