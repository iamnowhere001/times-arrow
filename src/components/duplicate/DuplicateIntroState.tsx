import { DotGrid } from '@/components/common/DotField';
import { DuplicateGlyph } from './duplicateIcons';

interface DuplicateIntroStateProps {
  onRecheck: () => void;
  /** 上次检测摘要（重启后仍在）：有它才谈得上「接着上次看」 */
  lastScanDescription?: string | null;
  /** 把上次结果按内容指纹接回当前图库 */
  onRestoreLastScan?: () => void;
}

/** 从未检测：引导首扫 —— 与「扫完很干净」是两种心境，不能共用一张绿色对勾脸 */
export default function DuplicateIntroState({
  onRecheck,
  lastScanDescription,
  onRestoreLastScan,
}: DuplicateIntroStateProps) {
  const canRestore = Boolean(lastScanDescription && onRestoreLastScan);
  return (
    <div className="relative flex h-full items-center justify-center overflow-hidden p-8 text-center">
      <DotGrid
        cols={36}
        rows={9}
        className="pointer-events-none absolute left-1/2 top-1/2 w-[min(520px,78%)] -translate-x-1/2 -translate-y-1/2 text-[var(--text-quaternary)] opacity-[0.12]"
      />
      <div className="relative max-w-sm animate-fadeInUp">
        <div className="w-20 h-20 mx-auto mb-5 rounded-3xl bg-[rgba(var(--accent-blue-rgb),0.1)] border border-[rgba(var(--accent-blue-rgb),0.22)] text-[var(--accent-blue)] flex items-center justify-center">
          <DuplicateGlyph />
        </div>
        <h3 className="text-lg font-semibold text-[var(--text-primary)] mb-2">
          找出图库里的重复照片
        </h3>
        <p className="text-body-lg leading-relaxed text-[var(--text-secondary)] mb-6">
          先按内容指纹抓出完全重复的副本，再用感知哈希比对近似照片。全部在本机完成，照片不会离开这台电脑。
        </p>

        {canRestore && (
          <div className="mb-5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-glass)] px-3.5 py-3 text-left">
            <p className="text-caption text-[var(--text-secondary)] leading-relaxed">
              {lastScanDescription}
            </p>
            <p className="mt-1 text-micro text-[var(--text-quaternary)]">
              结果按内容指纹保存，重启后也能接回；照片被删或改名会影响对应组。
            </p>
          </div>
        )}

        <div className="flex items-center justify-center gap-2">
          {canRestore && (
            <button
              onClick={onRestoreLastScan}
              className="px-4 py-2 text-body-lg font-semibold rounded-xl text-[var(--accent-contrast)] bg-[linear-gradient(135deg,var(--accent-blue),var(--accent-blue-hover))] shadow-lg shadow-[rgba(var(--accent-blue-rgb),0.25)] transition-all duration-200 hover:brightness-110 active:scale-[0.98]"
            >
              接着上次看
            </button>
          )}
          <button
            onClick={onRecheck}
            className={`px-5 py-2 text-body-lg rounded-xl transition-all duration-200 active:scale-[0.98] ${
              canRestore
                ? 'font-medium text-[var(--text-secondary)] border border-[var(--border-default)] bg-[var(--bg-glass)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-glass-hover)]'
                : 'font-semibold text-[var(--accent-contrast)] bg-[linear-gradient(135deg,var(--accent-blue),var(--accent-blue-hover))] shadow-lg shadow-[rgba(var(--accent-blue-rgb),0.25)] hover:brightness-110'
            }`}
          >
            {canRestore ? '重新检测' : '开始检测'}
          </button>
        </div>
      </div>
    </div>
  );
}
