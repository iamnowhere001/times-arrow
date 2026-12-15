import { type DuplicateScanProgress } from '@/utils';
import { scanCounterTextOf, scanOverallPercentOf, scanStageOf } from '@/lib/duplicate/scanProgress';
import { formatDuration } from './duplicateModel';

interface DuplicateScanProgressViewProps {
  progress: DuplicateScanProgress | null;
  onCancel: () => void;
}

/** 检测中的整块进度：阶段、两段式总进度、已用时与剩余估计 */
export default function DuplicateScanProgressView({
  progress,
  onCancel,
}: DuplicateScanProgressViewProps) {
  /**
   * 进度按阶段各自算，再合成两段式整体进度：指纹占前一半、比对占后一半。
   * 直接用 processed / total 会让比对阶段停在 100%（那里 processed 已等于 total）；
   * 只用阶段内百分比又会在切阶段时从 100% 跳回 0%。
   * 详见 lib/duplicate/scanProgress。
   */
  const percent = scanOverallPercentOf(progress);
  const stageIndex = scanStageOf(progress);
  const stageLabel =
    progress?.phase === 'exact'
      ? '正在找出完全重复的照片…'
      : progress?.phase === 'comparing'
        ? '正在比对分组…'
        : '正在计算图片指纹（dHash）…';
  const compareDone = progress?.compareDone ?? 0;
  const compareTotal = progress?.compareTotal ?? 0;

  /** 右侧的剩余时间；比对阶段没有可靠的线性估计，只说「在做什么」 */
  const etaText = (() => {
    if (!progress) return '正在估算剩余时间…';
    if (progress.phase === 'comparing') {
      return compareTotal > 0 && compareDone >= compareTotal ? '即将完成' : '正在归并重复照片…';
    }
    if (progress.processed >= progress.total) return '即将完成';
    if (progress.etaMs && progress.etaMs > 1000)
      return `预计剩余 ${formatDuration(progress.etaMs)}`;
    return '正在估算剩余时间…';
  })();

  return (
    <div className="h-full flex items-center justify-center p-8">
      <div className="w-full max-w-md">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-5 h-5 rounded-full border-2 border-[var(--border-subtle)] border-t-[var(--accent-blue)] animate-spin shrink-0" />
          <div className="min-w-0">
            <div className="text-body-lg font-medium text-[var(--text-primary)] truncate">
              {stageLabel}
            </div>
            <div className="text-caption text-[var(--text-tertiary)]">
              第 {stageIndex} 步 / 共 2 步 · 可以离开这一页，检测会在后台继续
            </div>
          </div>
        </div>

        <div className="flex items-end justify-between mb-2">
          <span className="text-caption text-[var(--text-secondary)] tabular-nums">
            {scanCounterTextOf(progress)}
          </span>
          <span className="text-xl font-semibold text-[var(--accent-blue)] tabular-nums leading-none">
            {percent}%
          </span>
        </div>

        {/* 进度条带 progressbar 语义：读屏能读到当前阶段的完成度，
            而不只是「转圈中」 */}
        <div
          role="progressbar"
          aria-label={`检测进度，第 ${stageIndex} 步 / 共 2 步`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-valuetext={scanCounterTextOf(progress)}
          className="h-2 rounded-full bg-[var(--bg-glass-hover)] overflow-hidden"
        >
          <div
            className="h-full rounded-full bg-[linear-gradient(90deg,var(--accent-blue),var(--accent-blue-hover))] transition-[width] duration-200 ease-out"
            style={{ width: `${percent}%` }}
          />
        </div>

        <div className="flex items-center justify-between mt-3 text-caption text-[var(--text-tertiary)]">
          <span className="tabular-nums">已用时 {formatDuration(progress?.elapsedMs ?? 0)}</span>
          <span className="tabular-nums">{etaText}</span>
        </div>

        {(progress?.identicalGroups ?? 0) > 0 && (
          <p className="mt-4 text-caption text-[var(--text-quaternary)]">
            已按内容指纹找到 {progress?.identicalGroups} 组指纹一致的照片
          </p>
        )}
        {(progress?.skipped ?? 0) > 0 && (
          <p className="mt-1 text-caption text-[var(--text-quaternary)]">
            已跳过 {progress?.skipped} 张：体积与宽高比都不具备可比对象
          </p>
        )}
        {(progress?.cached ?? 0) > 0 && (
          <p className="mt-1 text-caption text-[var(--text-quaternary)]">
            复用上次检测的指纹 {progress?.cached} 张
          </p>
        )}

        <div className="mt-5 flex justify-center">
          <button
            onClick={onCancel}
            className="px-4 py-1.5 text-caption font-medium text-[var(--text-secondary)] border border-[var(--border-default)] rounded-lg hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] transition-all duration-200 active:scale-[0.98]"
          >
            取消检测
          </button>
        </div>
      </div>
    </div>
  );
}
