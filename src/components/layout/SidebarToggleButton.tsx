import Glyph from '@/components/common/Glyph';

/** macOS 标准「侧栏」图标：圆角矩形 + 实心左侧面板（SF Symbol sidebar.left），
    收起 / 展开共用同一图标，状态由侧栏本身表达 */
const SidebarIcon = () => (
  <Glyph size={17} strokeWidth={1.7}>
    <path d="M5 4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4V4H5Z" fill="currentColor" stroke="none"></path>
    <rect x="3" y="4" width="18" height="16" rx="2"></rect>
  </Glyph>
);

interface SidebarToggleButtonProps {
  isOpen: boolean;
  onToggle: () => void;
}

/**
 * 侧栏开关：图库工具栏与全部整页视图顶栏共用同一个按钮。
 *
 * 侧栏是跨模块导航，顶栏必须始终能收起 / 重新展开它；图标与文案只在这里定义一次，
 * 避免各视图各画一套导致语义或尺寸漂移。
 */
export default function SidebarToggleButton({ isOpen, onToggle }: SidebarToggleButtonProps) {
  return (
    <button
      type="button"
      onClick={onToggle}
      title={isOpen ? '隐藏侧栏' : '显示侧栏'}
      aria-label={isOpen ? '隐藏侧栏' : '显示侧栏'}
      aria-expanded={isOpen}
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--text-secondary)] transition-[color,background-color,transform] duration-180 hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] active:scale-[0.97] active:bg-[var(--bg-glass-active)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgba(var(--accent-blue-rgb),0.45)]"
    >
      <SidebarIcon />
    </button>
  );
}
