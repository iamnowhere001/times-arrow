import React from 'react';

/**
 * 更新入口胶囊：常驻在顶带 / 侧栏顶带，取代原先「点一下弹面板」的提示框。
 *
 * 三种状态共用一个入口：
 * - 未下载：琥珀描边「更新」，点开设置里的「关于」页就地查看；
 * - 检查中：同一个位置转圈，不弹 Toast；
 * - 已就绪：仍是这颗胶囊，文案变「重启更新」，点击直接安装。
 *
 * 视觉剂量分两档（P1-6 · 2026-12-02）：
 * - 有更新 / 检查中：琥珀描边 + 8% 底 + 琥珀文字。位置仍然显眼，但不再比「导入」更抢；
 * - 已就绪（点一下就安装）：才升到实心主色，让「需要动作」与「知道一下」在视觉上分开。
 *
 * 圆角保留胶囊：它是状态标记，不是普通控件，P2-2 的 4/8/12/16 阶梯不适用。
 */
export interface UpdatePillState {
  label: string;
  title: string;
  busy: boolean;
  ready: boolean;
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
  onClick,
  className = '',
}) => (
  <button
    type="button"
    onClick={onClick}
    title={title}
    aria-label={title}
    aria-busy={busy}
    className={`app-no-drag inline-flex h-[26px] shrink-0 items-center justify-center gap-1.5 rounded-full border px-3.5 text-micro font-semibold transition-[opacity,transform,box-shadow,background-color,border-color] duration-150 outline-hidden active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-[rgba(var(--accent-blue-rgb),0.55)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-elevated)] ${
      ready
        ? 'border-transparent bg-[linear-gradient(135deg,var(--accent-blue),var(--accent-blue-deep))] text-[var(--accent-contrast)] shadow-[0_3px_10px_-5px_rgba(var(--accent-blue-rgb),0.85)] hover:shadow-[0_5px_14px_-5px_rgba(var(--accent-blue-rgb),0.95)]'
        : 'border-[rgba(var(--accent-blue-rgb),0.45)] bg-[rgba(var(--accent-blue-rgb),0.08)] text-[var(--accent-blue)] hover:bg-[rgba(var(--accent-blue-rgb),0.14)]'
    } ${className}`}
  >
    {busy && (
      <span className="h-2.5 w-2.5 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent" />
    )}
    {label}
  </button>
);

export default UpdatePill;
