import ModalShell from '@/components/common/ModalShell';
import DuplicateSettingsPanel from './DuplicateSettingsPanel';
import type { ComponentProps } from 'react';

type SettingsPanelProps = ComponentProps<typeof DuplicateSettingsPanel>;

interface DuplicateSettingsDrawerProps extends Omit<SettingsPanelProps, 'variant'> {
  isOpen: boolean;
  onClose: () => void;
}

/**
 * 较窄窗口（xl 以下）的检测参数 / 排序 / 报告抽屉。
 *
 * 侧栏常驻后主区宽度减少，宽窗右栏的阈值改在 xl 才展开；xl 以下右栏让位给列表可读性，
 * 由顶栏「参数」按钮打开抽屉。抽屉复用同一份 DuplicateSettingsPanel，
 * 数据与文案只有一处，不另写一套窄窗控件。
 */
export default function DuplicateSettingsDrawer({
  isOpen,
  onClose,
  ...panelProps
}: DuplicateSettingsDrawerProps) {
  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      zIndex={70}
      placement="right"
      ariaLabel="检测参数与报告"
      closeOnOverlayClick
      panelClassName="glass-surface glass-surface--strong h-full w-[min(360px,92vw)] animate-drawerIn flex flex-col overflow-hidden rounded-l-2xl"
    >
      <header className="flex items-center justify-between gap-3 px-4 h-[52px] border-b border-[var(--border-subtle)] shrink-0">
        <h2 className="text-body-lg font-semibold text-[var(--text-primary)] truncate">
          检测参数与报告
        </h2>
        <button
          type="button"
          onClick={onClose}
          className="px-2.5 py-1.5 text-caption rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-glass-hover)] transition-colors"
        >
          关闭
        </button>
      </header>
      <DuplicateSettingsPanel {...panelProps} variant="drawer" />
    </ModalShell>
  );
}
