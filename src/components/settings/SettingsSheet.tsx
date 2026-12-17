import React, { type ComponentProps } from 'react';
import ModalShell from '@/components/common/ModalShell';
import ErrorBoundary from '@/components/common/ErrorBoundary';
import ViewErrorFallback from '@/components/common/ViewErrorFallback';
import SettingsView from '@/components/settings/SettingsView';

/**
 * 设置面板（2026-12-02）。
 *
 * **为什么不再是整页**：整页替换会把用户从照片上带走 —— 正在整理第 300 张时
 * 按 ⌘, 改个主题，回来时滚动位置虽然还在，选择态与视野的连续性已经断了。
 * macOS 的惯例本来就是设置面板（或独立窗口），而不是把主窗口换掉。
 *
 * **为什么是 sheet 而不是独立窗口**：独立 `BrowserWindow` 要额外处理跨窗口状态
 * 同步（主题一改两个窗口都得跟着变）、窗口位置记忆、关闭时机，收益却只是
 * 「能同时看照片和设置」。860×640 的居中面板已经够放下五页签，代价小得多。
 *
 * 尺寸按内容定（2026-12-14 上调）：左侧 236px 导航 + 右侧 624px 内容。
 * 600 高是 v0.7.0 的估算，那时「通用」只有三行入口；现在每行多了本机事实、
 * 「外观」多了第三组（减少透明度），600 会让外观页最后一组压在面板边缘上。
 * 640 是「五页签里最长的一页也能整屏读完」的最小值 —— 再加就只是把空白放大。
 */
type SettingsProps = ComponentProps<typeof SettingsView>;

interface SettingsSheetProps extends Omit<SettingsProps, 'onBack' | 'variant' | 'suspended'> {
  isOpen: boolean;
  onClose: () => void;
  /**
   * 面板之上又开了别的弹层（AI 设置 / 数据与备份）时暂停自己的 Esc、焦点陷阱与 ⌘F。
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
    /* 打开时焦点交给对话框本身，而不是自动聚焦搜索框：用户还没操作，不该先亮一圈焦点环。
       Tab 第一下仍会进搜索框，⌘F 也直接聚焦它 */
    initialFocus="container"
    ariaLabel="设置"
    panelClassName="glass-surface glass-surface--strong rounded-2xl w-[860px] max-w-[92vw] h-[640px] max-h-[88vh] overflow-hidden animate-scaleIn flex flex-col"
  >
    <ErrorBoundary
      label="设置"
      fallback={
        <ViewErrorFallback
          title="设置暂时无法显示"
          description="图库内容仍然完好，关闭设置即可继续整理。"
          onAction={onClose}
        />
      }
    >
      <SettingsView {...settings} onBack={onClose} variant="sheet" suspended={suspended} />
    </ErrorBoundary>
  </ModalShell>
);

export default SettingsSheet;
