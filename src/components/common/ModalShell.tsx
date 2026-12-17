import React, { useRef } from 'react';
import { useModalA11y } from '@/hooks/useModalA11y';

interface ModalShellProps {
  isOpen: boolean;
  onClose: () => void;
  /** 面板完整样式：长相由各弹窗自定，基座只统一结构与行为 */
  panelClassName: string;
  /** 遮罩层级：确认类 60 / 功能类 70 / 设置与资产 80 */
  zIndex?: 60 | 70 | 80;
  /** 面板落位：默认居中弹窗；right 为贴右侧的抽屉（参数 / 报告等窄窗面板） */
  placement?: 'center' | 'right';
  ariaLabel?: string;
  /** 批量操作进行中：Esc 不关闭 */
  a11yDisabled?: boolean;
  /**
   * 打开时的初始焦点：`first`（默认）聚焦第一个可聚焦控件；
   * `container` 只把焦点交给对话框本身 —— 大面板（如设置）打开时若直接聚焦
   * 搜索框，键盘焦点环会在用户还没操作前就画出一圈强调色。
   */
  initialFocus?: 'first' | 'container';
  /** 点击遮罩关闭（默认不关，避免误触丢下填到一半的表单） */
  closeOnOverlayClick?: boolean;
  children: React.ReactNode;
}

/* Tailwind 只静态扫描字面类名，动态拼接的 z-[${n}] 不会生成，必须整串写明 */
/**
 * 遮罩只做压暗，不做模糊。
 *
 * 全屏 backdrop-filter 是这套界面里最贵的一次采样（1360×820 每帧重算），
 * 而面板自己已经带玻璃模糊 —— 两层模糊叠起来既看不出差别，又把网格糊成一片灰。
 * macOS 的 sheet 也是这个做法：背后压暗，玻璃只属于面板本身。
 */
const OVERLAY_Z: Record<60 | 70 | 80, string> = {
  60: 'z-[60]',
  70: 'z-[70]',
  80: 'z-[80]',
};

const OVERLAY_LAYOUT: Record<'center' | 'right', string> = {
  center: 'items-center justify-center',
  right: 'justify-end',
};

/**
 * 弹窗结构基座：遮罩 + role="dialog" 面板 + 无障碍接线（焦点陷阱 / Esc / 焦点归还）。
 * 收敛的是 9 个弹窗逐字重复的外壳结构与 useModalA11y 接线；
 * 面板视觉（宽度 / 圆角 / 背景 / 动画）仍由 panelClassName 原样传入，长相零变化。
 */
const ModalShell: React.FC<ModalShellProps> = ({
  isOpen,
  onClose,
  panelClassName,
  zIndex = 60,
  placement = 'center',
  ariaLabel,
  a11yDisabled = false,
  initialFocus = 'first',
  closeOnOverlayClick = false,
  children,
}) => {
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalA11y({
    isOpen,
    onClose,
    containerRef: dialogRef,
    disabled: a11yDisabled,
    initialFocus,
  });

  if (!isOpen) return null;

  return (
    <div
      className={`fixed inset-0 ${OVERLAY_Z[zIndex]} flex ${OVERLAY_LAYOUT[placement]} bg-[var(--bg-overlay)] animate-overlayIn`}
      onClick={closeOnOverlayClick ? onClose : undefined}
    >
      <div
        className={panelClassName}
        role="dialog"
        aria-modal="true"
        ref={dialogRef}
        aria-label={ariaLabel}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
};

export default ModalShell;
