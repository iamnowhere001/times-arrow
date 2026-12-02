import React from 'react';

/**
 * 更新入口胶囊：只在检查到新版本时出现（组件本身不判断，显隐由调用方决定）。
 *
 * 状态共用一个入口：
 * - 有新版本：琥珀描边「更新」，点击直接开始下载；
 * - 下载中：同一个位置显示「下载中 42%」，胶囊底部有一条进度填充；
 * - 已就绪：文案变「重启更新」，点击直接安装。
 *
 * 视觉剂量分两档（P1-6 · 2026-12-02）：
 * - 有新版本 / 下载中：琥珀描边 + 8% 底 + 琥珀文字。位置仍然显眼，但不再比「导入」更抢；
 * - 已就绪（点一下就安装）：才升到实心主色，让「需要动作」与「知道一下」在视觉上分开。
 *
 * 圆角保留胶囊：它是状态标记，不是普通控件，P2-2 的 4/8/12/16 阶梯不适用。
 */
export interface UpdatePillState {
  label: string;
  title: string;
  busy: boolean;
  ready: boolean;
  /** 0–100；下载中时渲染成胶囊底部的进度填充 */
  progress?: number;
  onClick: () => void;
}

interface UpdatePillProps extends UpdatePillState {
  className?: string;
}

const UpdatePill: React.FC<UpdatePillProps> = ({
  label,
  title,
  busy,
  ready,
  progress,
  onClick,
  className = '',
}) => (
  <button
    type="button"
    onClick={onClick}
    title={title}
    aria-label={title}
    aria-busy={busy}
    className={`app-no-drag relative overflow-hidden inline-flex h-[26px] shrink-0 items-center justify-center gap-1.5 rounded-full border px-3.5 text-micro font-semibold transition-[opacity,transform,box-shadow,background-color,border-color] duration-150 outline-hidden active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-[rgba(var(--accent-blue-rgb),0.55)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-elevated)] ${
      ready
        ? 'border-transparent bg-[linear-gradient(135deg,var(--accent-blue),var(--accent-blue-deep))] text-[var(--accent-contrast)] shadow-[0_3px_10px_-5px_rgba(var(--accent-blue-rgb),0.85)] hover:shadow-[0_5px_14px_-5px_rgba(var(--accent-blue-rgb),0.95)]'
        : 'border-[rgba(var(--accent-blue-rgb),0.45)] bg-[rgba(var(--accent-blue-rgb),0.08)] text-[var(--accent-blue)] hover:bg-[rgba(var(--accent-blue-rgb),0.14)]'
    } ${className}`}
  >
    {/* 下载进度：垫在文字之下的一条填充，percentage 同时写在 label 里，
        不依赖颜色也能读出进度（色弱 / 高对比模式下仍可读）。 */}
    {typeof progress === 'number' && progress > 0 && !ready && (
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-0 bg-[rgba(var(--accent-blue-rgb),0.2)] transition-[width] duration-200"
        style={{ width: `${Math.min(100, Math.max(0, progress))}%` }}
      />
    )}
    <span className="relative flex items-center gap-1.5">
      {busy && (
        <span className="h-2.5 w-2.5 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent" />
      )}
      {label}
    </span>
  </button>
);

export default UpdatePill;
