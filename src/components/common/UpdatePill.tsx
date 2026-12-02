import React from 'react';

/**
 * 更新入口胶囊：常驻在顶带 / 侧栏顶带，取代原先「点一下弹面板」的提示框。
 *
 * 三种状态共用一个入口：
 * - 未下载：蓝底「更新」，点开设置里的「关于」页就地查看；
 * - 检查中：同一个位置转圈，不弹 Toast；
 * - 已就绪：仍是这颗胶囊，文案变「重启更新」，点击直接安装。
 *
 * 样式刻意做成实心主色小胶囊（截图里的参考样式），与顶栏中性图标区分开：
 * 更新是需要用户注意的少数事件，不该藏在一排灰色图标里。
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
    className={`app-no-drag inline-flex h-[26px] shrink-0 items-center justify-center gap-1.5 rounded-full bg-[linear-gradient(135deg,var(--accent-blue),var(--accent-blue-deep))] px-3.5 text-[11px] font-semibold text-[var(--accent-contrast)] shadow-[0_3px_10px_-5px_rgba(var(--accent-blue-rgb),0.85)] transition-[opacity,transform,box-shadow] duration-150 outline-hidden hover:shadow-[0_5px_14px_-5px_rgba(var(--accent-blue-rgb),0.95)] active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-[rgba(var(--accent-blue-rgb),0.55)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-elevated)] ${ready ? 'ring-1 ring-inset ring-[rgba(var(--accent-blue-rgb),0.5)]' : ''} ${className}`}
  >
    {busy && (
      <span className="h-2.5 w-2.5 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent" />
    )}
    {label}
  </button>
);

export default UpdatePill;
