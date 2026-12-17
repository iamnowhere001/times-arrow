import React from 'react';
import UpdatePill, { type UpdatePillState } from '@/components/common/UpdatePill';
import { isElectronRuntime } from '@/lib/platform/runtime';
import { useEffectiveLayout } from '@/hooks/useEffectiveLayout';
import SidebarToggleButton from './SidebarToggleButton';
import ActivityIndicator from '@/components/common/ActivityIndicator';

interface ViewHeaderProps {
  /** 侧栏收起时在左侧补位的更新胶囊，与图库工具栏同一语义 */
  updatePill?: UpdatePillState;
  /** 顶栏底边的细进度条（0–100）；不传则不渲染 */
  progress?: number | null;
  /** 侧栏开关之后的内容：标题、统计与右侧动作由各视图按自己的任务组织 */
  children: React.ReactNode;
}

/**
 * 整页视图共用顶栏：与图库 Toolbar / 侧栏顶带同高（48px）、同一套内距。
 *
 * 侧栏在整页视图里依然可见，因此顶栏从侧栏右缘自然起排；收起侧栏时
 * 左侧给红绿灯留出安全区，并保留「显示侧栏」入口 —— 进了模块也能把导航叫回来。
 * 顶栏不放「返回图库」按钮：侧栏常驻后切模块与回图库都走侧栏（或 Esc），
 * 再放一个返回箭头只是重复入口、还挤占标题与统计的宽度。
 */
export default function ViewHeader({ updatePill, progress, children }: ViewHeaderProps) {
  const { sidebarVisible, toggleSidebar } = useEffectiveLayout(false);
  const hasMacTrafficLights = isElectronRuntime();
  const paddingClass =
    !sidebarVisible && hasMacTrafficLights ? 'pl-[var(--sidebar-safe-left)] pr-3' : 'px-3';

  return (
    <header
      className={`app-drag relative z-20 shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] shadow-[var(--shadow-toolbar)] ${paddingClass}`}
    >
      <div className="app-no-drag flex h-12 items-center gap-2">
        <SidebarToggleButton isOpen={sidebarVisible} onToggle={toggleSidebar} />
        {!sidebarVisible && updatePill && <UpdatePill {...updatePill} />}
        <div className="flex min-w-0 flex-1 items-center gap-3">{children}</div>
        <ActivityIndicator />
      </div>
      {typeof progress === 'number' && (
        <div
          className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 overflow-hidden"
          aria-hidden="true"
        >
          <div
            className="h-full bg-[var(--accent-blue)] transition-[width] duration-180 ease-out"
            style={{ width: `${Math.max(2, Math.min(100, progress))}%` }}
          />
        </div>
      )}
    </header>
  );
}
