import { ChevronLeftIcon, RefreshIcon } from '@/components/icons';
import { DuplicateGlyph } from './duplicateIcons';

interface DuplicateDetectorHeaderProps {
  onBack: () => void;
  onRecheck: () => void;
  isLeftPaneOpen: boolean;
  /** 这一页在做什么：由阶段 / 范围推导，具体数量留给情境条 */
  summaryLine: string;
  /** 检测或重新分组中：禁用「重新检测」 */
  busy: boolean;
}

/** 顶栏：与时光画廊 / 按地点两个整页视图同高（52px），形成同一套外壳 */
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
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={onBack}
            className="flex items-center gap-1 h-9 pl-2 pr-3 rounded-xl text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-glass-hover)] active:bg-[var(--bg-glass-active)] transition-all duration-200 shrink-0"
            title="返回图库（Esc）"
          >
            <ChevronLeftIcon size={16} strokeWidth={2.2} />
            <span className="text-[13px] font-medium">图库</span>
          </button>

          <div className="w-px h-6 bg-[var(--border-default)] shrink-0" />

          <div className="w-9 h-9 rounded-xl bg-[rgba(var(--accent-blue-rgb),0.14)] border border-[rgba(var(--accent-blue-rgb),0.3)] text-[var(--accent-blue)] flex items-center justify-center shrink-0">
            <DuplicateGlyph />
          </div>

          <div className="min-w-0">
            <h1 className="text-[15px] font-semibold text-[var(--text-primary)] leading-tight truncate">
              相似图片检测
            </h1>
            <p className="text-xs text-[var(--text-tertiary)] leading-tight truncate">
              {summaryLine}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* 操作提示：xl 才显示会让 1024–1279 的窗口完全没有提示，
              而这页的单击语义与图库不同（标记删除），必须更早可见 */}
          <div className="hidden md:flex items-center gap-1.5 text-[var(--text-tertiary)] mr-1 text-xs">
            <span className="kbd">单击</span>标记
            <span className="w-px h-3 bg-[var(--border-subtle)] mx-1" />
            <span className="kbd">双击</span>预览
          </div>
          <button
            onClick={onRecheck}
            disabled={busy}
            className="flex items-center gap-1.5 h-9 px-3.5 rounded-xl text-[13px] font-medium text-[var(--text-secondary)] border border-[var(--border-default)] bg-[var(--bg-glass)] hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] transition-all duration-200 disabled:opacity-40 disabled:cursor-not-allowed active:scale-[0.98]"
          >
            <RefreshIcon />
            重新检测
          </button>
        </div>
      </div>
    </div>
  );
}
