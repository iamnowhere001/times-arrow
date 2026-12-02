import React, { type ComponentProps } from 'react';
import ModalShell from '@/components/common/ModalShell';
import ErrorBoundary from '@/components/common/ErrorBoundary';
import ViewErrorFallback from '@/components/common/ViewErrorFallback';
import SettingsView from '@/components/settings/SettingsView';

/**
 * 设置面板（P1-7 · 2026-12-02）。
 *
 * **为什么不再是整页**：整页替换会把用户从照片上带走 —— 正在整理第 300 张时
 * 按 ⌘, 改个主题，回来时滚动位置虽然还在，选择态与视野的连续性已经断了。
 * macOS 的惯例本来就是设置面板（或独立窗口），而不是把主窗口换掉。
 *
 * **为什么是 sheet 而不是独立窗口**：独立 `BrowserWindow` 要额外处理跨窗口状态
 * 同步（主题一改两个窗口都得跟着变）、窗口位置记忆、关闭时机，收益却只是
 * 「能同时看照片和设置」。840×600 的居中面板已经够放下四页签，代价小得多。
 *
 * 尺寸按内容定：左侧 248px 导航 + 右侧 592px 内容。宽度给足让「外观」页的
 * 三张主题卡片不再挤，高度 600 让「通用」页四组设置一屏看完，不出现滚动条
 * —— 设置页一旦要滚，用户就开始找不到东西。
 */
type SettingsProps = ComponentProps<typeof SettingsView>;

interface SettingsSheetProps extends Omit<SettingsProps, 'onBack' | 'variant'> {
  isOpen: boolean;
  onClose: () => void;
  /**
   * 面板之上又开了别的弹层（AI 设置 / 数据与备份）时暂停自己的 Esc 与焦点陷阱。
   * 两个 ModalShell 同时监听捕获阶段的 Esc，先打开的那个会先执行 ——
   * 不暂停的话，在 AI 设置里按一次 Esc 会把设置面板一起关掉。
   */
  suspended?: boolean;
}

const SettingsSheet: React.FC<SettingsSheetProps> = ({
  isOpen,
  onClose,
  suspended = false,
  ...settings
}) => (
  <ModalShell
    isOpen={isOpen}
    onClose={onClose}
    /* 80：设置与数据与备份同档，都可能在别的弹窗之上打开（如设置里再开 AI 设置） */
    zIndex={80}
    a11yDisabled={suspended}
    ariaLabel="设置"
    panelClassName="bg-[var(--bg-modal)] backdrop-blur-xl rounded-2xl shadow-2xl w-[840px] max-w-[92vw] h-[600px] max-h-[86vh] overflow-hidden border border-[var(--border-default)] animate-scaleIn flex flex-col"
  >
    <ErrorBoundary
      label="设置"
      fallback={
        <ViewErrorFallback
          title="设置渲染出错"
          description="图库内容仍然完好，关闭设置即可继续整理。"
          onAction={onClose}
        />
      }
    >
      <SettingsView {...settings} onBack={onClose} variant="sheet" />
    </ErrorBoundary>
  </ModalShell>
);

export default SettingsSheet;
