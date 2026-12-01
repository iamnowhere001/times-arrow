import React from 'react';

/**
 * 大文件导入 / 扫描的进度遮罩（纯展示组件）。
 *
 * 只保留解释进度的最小信息：标题、一条细进度条、当前文件与计数、取消。
 * 不做转圈动画 —— 真正的进度由进度条表达，再叠一个环形加载只会让人以为
 * 「还在等一个不知道要多久的东西」。`total` 为 0 时（总数未知）进度条走不确定态。
 */
interface LoadingOverlayProps {
  /** 总条目数；0 表示无法预知总数（不确定态动画） */
  total: number;
  /** 已处理条目数 */
  progress: number;
  /** 当前正在处理的文件名 / 阶段说明 */
  currentFile: string;
  /** 取消操作；不传则不显示取消按钮（如重命名 / 移动这类不可中断的批量操作） */
  onCancel?: () => void;
  /** 主标题；默认按 total 区分「正在导入 / 正在扫描文件夹」 */
  title?: string;
}

const LoadingOverlay: React.FC<LoadingOverlayProps> = ({
  total,
  progress,
  currentFile,
  onCancel,
  title,
}) => {
  const hasTotal = total > 0;
  const percent = hasTotal ? Math.min(100, Math.round((progress / total) * 100)) : 0;
  const label = title ?? (hasTotal ? '正在导入' : '正在扫描文件夹');

  return (
    <div className="animate-overlayIn fixed inset-0 z-[100] flex items-center justify-center bg-[var(--bg-overlay)] backdrop-blur-xl">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className="animate-scaleIn w-[300px] rounded-2xl border border-[var(--border-default)] bg-[var(--bg-modal)] p-5 shadow-[var(--shadow-lg)]"
      >
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="truncate text-[13px] font-semibold tracking-wide text-[var(--text-primary)]">
            {label}
          </h3>
          {hasTotal && (
            <span className="shrink-0 font-mono text-xs tabular-nums text-[var(--text-tertiary)]">
              {percent}%
            </span>
          )}
        </div>

        <div className="mt-3 h-1 overflow-hidden rounded-full bg-[var(--bg-glass-hover)]">
          {hasTotal ? (
            <div
              className="h-full rounded-full bg-[linear-gradient(90deg,var(--accent-blue),var(--accent-cyan))] transition-[width] duration-500 ease-out"
              style={{ width: `${Math.max(2, percent)}%` }}
            />
          ) : (
            // 总数未知：一条滑动的光带，只说明「在处理」，不给假的百分比
            <div
              className="h-full rounded-full bg-[linear-gradient(90deg,transparent,var(--accent-cyan),transparent)]"
              style={{ width: '33%', animation: 'loadingSlide 1.4s ease-in-out infinite' }}
            />
          )}
        </div>

        {(currentFile || hasTotal) && (
          <div className="mt-2.5 flex items-center justify-between gap-3 text-[11px] text-[var(--text-quaternary)]">
            <p className="min-w-0 flex-1 truncate">{currentFile}</p>
            {hasTotal && (
              <span className="shrink-0 font-mono tabular-nums">
                {progress} / {total}
              </span>
            )}
          </div>
        )}

        {onCancel && (
          <button
            onClick={onCancel}
            className="mt-4 h-8 w-full rounded-lg border border-[var(--border-default)] text-xs font-medium text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] active:scale-[0.99]"
          >
            取消
          </button>
        )}
      </div>
    </div>
  );
};

export default LoadingOverlay;
