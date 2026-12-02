import { ChevronLeftIcon, RefreshIcon } from '@/components/icons';

interface DuplicateDetectorHeaderProps {
  onBack: () => void;
  onRecheck: () => void;
  isLeftPaneOpen: boolean;
  /** 这一页在做什么：由阶段 / 范围推导，具体数量留给情境条 */
  summaryLine: string;
  /** 检测或重新分组中：禁用「重新检测」 */
  busy: boolean;
}

/**
 * 顶栏：与时光画廊 / 按地点两个整页视图同高（52px）、同一套外壳。
 *
 * 三个整页视图统一为「返回图标 + 标题 + 一行说明」：
 * 之前这里多一块 36px 的图标砖、标题 15px、返回带文字，
 * 与其他两页并排时像来自另一个应用。页面的识别靠标题，
 * 不靠再叠一个图形。
 */
export default function DuplicateDetectorHeader({
  onBack,
  onRecheck,
  isLeftPaneOpen,
  summaryLine,
  busy,
}: DuplicateDetectorHeaderProps) {
  return (
    <div
      className={`app-drag bg-[var(--bg-elevated)] backdrop-blur-xl border-b border-[var(--border-subtle)] z-20 shrink-0 shadow-[var(--shadow-toolbar)] ${isLeftPaneOpen ? 'px-4' : 'pl-[78px] pr-4'}`}
    >
      <div className="app-no-drag flex items-center justify-between h-[52px] gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            title="返回图库（Esc）"
            aria-label="返回图库"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[var(--text-secondary)] transition-all duration-200 hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] active:scale-[0.98]"
          >
            <ChevronLeftIcon size={16} strokeWidth={2.2} />
          </button>

          <div className="min-w-0">
            <h1 className="truncate text-title font-semibold leading-tight text-[var(--text-primary)]">
              重复照片
            </h1>
            <p className="truncate text-caption leading-tight text-[var(--text-tertiary)]">
              {summaryLine}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={onRecheck}
            disabled={busy}
            className="flex items-center gap-1.5 h-9 px-3.5 rounded-xl text-body font-medium text-[var(--text-secondary)] border border-[var(--border-default)] bg-[var(--bg-glass)] hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] transition-all duration-200 disabled:opacity-40 disabled:cursor-not-allowed active:scale-[0.98]"
          >
            <RefreshIcon />
            重新检测
          </button>
        </div>
      </div>
    </div>
  );
}
