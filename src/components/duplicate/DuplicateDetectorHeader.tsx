import { CullIcon, RefreshIcon } from '@/components/icons';
import type { UpdatePillState } from '@/components/common/UpdatePill';
import ViewHeader from '@/components/layout/ViewHeader';

interface DuplicateDetectorHeaderProps {
  onBack: () => void;
  onRecheck: () => void;
  /** 整理链路的下一站：退出重复照片，回到图库逐张挑片 */
  onStartCulling: () => void;
  /** 侧栏收起时补位显示的更新胶囊 */
  updatePill?: UpdatePillState;
  /** 检测或重新分组中：禁用「重新检测」 */
  busy: boolean;
  /** 较窄窗口（xl 以下）打开参数 / 报告抽屉 */
  onOpenSettings: () => void;
}

/**
 * 顶栏：与时光画廊 / 按地点 / 人像 / 连拍共用 `ViewHeader`（44px、侧栏开关 + 返回 + 标题）。
 *
 * 侧栏在重复照片页依然可见；窄窗下右栏收起时由「参数」按钮打开抽屉。
 */
export default function DuplicateDetectorHeader({
  onBack,
  onRecheck,
  onStartCulling,
  updatePill,
  busy,
  onOpenSettings,
}: DuplicateDetectorHeaderProps) {
  return (
    <ViewHeader onBack={onBack} updatePill={updatePill}>
      <div className="min-w-0">
        <h1 className="truncate text-heading font-semibold leading-tight tracking-[-0.02em] text-[var(--text-primary)]">
          重复照片
        </h1>
      </div>

      <div className="ml-auto flex shrink-0 items-center gap-2">
        {/* 较窄窗口右栏隐藏时的唯一入口：阈值 / 范围 / 排序 / 报告 / 已忽略都在抽屉里 */}
        <button
          type="button"
          onClick={onOpenSettings}
          disabled={busy}
          title="检测参数、排序与报告"
          aria-label="打开检测参数与报告"
          className="xl:hidden flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-glass)] px-3 text-body font-medium text-[var(--text-secondary)] transition-all duration-200 hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-40 active:scale-[0.98]"
        >
          <svg
            className="h-4 w-4"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            strokeWidth="1.8"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M4 7h10M18 7h2M4 17h2M10 17h10" />
            <circle cx="16" cy="7" r="2" />
            <circle cx="8" cy="17" r="2" />
          </svg>
          参数
        </button>
        <button
          type="button"
          onClick={onRecheck}
          disabled={busy}
          className="flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-glass)] px-3 text-body font-medium text-[var(--text-secondary)] transition-all duration-200 hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-40 active:scale-[0.98]"
        >
          <RefreshIcon size={14} />
          重新检测
        </button>
        {/* 去重决定「同一张留哪份」，挑片决定「这一批留哪些」；
            两个动作在同一条整理链路上，出口放在这里，不用回侧栏找。 */}
        <button
          type="button"
          onClick={onStartCulling}
          disabled={busy}
          title="回到图库逐张过片；重复照片的清理结果会保留"
          className="flex h-8 items-center gap-1.5 rounded-lg border border-[rgba(var(--accent-blue-rgb),0.28)] bg-[rgba(var(--accent-blue-rgb),0.1)] px-3 text-body font-medium text-[var(--accent-blue)] transition-all duration-200 hover:bg-[rgba(var(--accent-blue-rgb),0.16)] hover:text-[var(--accent-blue)] disabled:cursor-not-allowed disabled:opacity-40 active:scale-[0.98]"
        >
          <CullIcon size={14} strokeWidth={1.9} />
          去挑片
        </button>
      </div>
    </ViewHeader>
  );
}
