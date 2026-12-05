import React from 'react';

/** 右缘拖拽条：默认透明，悬停 / 聚焦时亮成一条细线；双击复位到 244px。 */
interface SidebarResizerProps {
  width: number;
  onWidthChange: (width: number) => void;
  beginResize: (event: React.PointerEvent<HTMLDivElement>) => void;
  resizeByKeyboard: (event: React.KeyboardEvent<HTMLDivElement>) => void;
}

const SidebarResizer: React.FC<SidebarResizerProps> = ({
  width,
  onWidthChange,
  beginResize,
  resizeByKeyboard,
}) => (
  <div
    role="separator"
    aria-orientation="vertical"
    aria-label="调整侧栏宽度"
    aria-valuenow={width}
    aria-valuemin={220}
    aria-valuemax={300}
    tabIndex={0}
    onPointerDown={beginResize}
    onDoubleClick={() => onWidthChange(244)}
    onKeyDown={resizeByKeyboard}
    title="拖拽调整侧栏宽度（双击复位）"
    className="absolute right-0 top-0 z-30 h-full w-1.5 cursor-col-resize bg-transparent transition-colors duration-150 hover:bg-[rgba(var(--accent-blue-rgb),0.2)] focus-visible:bg-[rgba(var(--accent-blue-rgb),0.24)] focus-visible:outline-none"
  />
);

export default React.memo(SidebarResizer);
