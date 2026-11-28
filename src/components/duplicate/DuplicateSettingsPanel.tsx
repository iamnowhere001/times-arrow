import type { Photo, DuplicateScope } from '@/types';
import DuplicateReportPanel from '@/components/duplicate/DuplicateReportPanel';
import { DUPLICATE_SIMILARITY_MAX, DUPLICATE_SIMILARITY_MIN } from '@/lib/duplicate/constants';
import type { DuplicateScanReport, IgnoredDuplicateGroup } from '@/lib/duplicate/ignoredGroups';

interface DuplicateSettingsPanelProps {
  similarity: number;
  onSimilarityChange: (value: number) => void;
  scope: DuplicateScope;
  onScopeChange: (scope: DuplicateScope) => void;
  selectedCount: number;
  scanReport: DuplicateScanReport;
  ignoredGroups: IgnoredDuplicateGroup[];
  onRestoreIgnored: (key: string) => void;
  photos: Photo[];
}

/** 右侧检测面板：与图库的详情面板同位，承载参数与概况 */
export default function DuplicateSettingsPanel({
  similarity,
  onSimilarityChange,
  scope,
  onScopeChange,
  selectedCount,
  scanReport,
  ignoredGroups,
  onRestoreIgnored,
  photos,
}: DuplicateSettingsPanelProps) {
  return (
    <aside className="hidden lg:flex w-72 xl:w-80 shrink-0 flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-elevated)] backdrop-blur-xl overflow-y-auto custom-scrollbar">
      <section className="px-4 py-4 border-b border-[var(--border-subtle)]">
        <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-quaternary)] mb-3">
          检测参数
        </h2>

        <div className="mb-4">
          <div className="flex items-baseline justify-between mb-2">
            <span
              className="text-xs font-medium text-[var(--text-secondary)]"
              title="以 64 位感知哈希换算；调低会把构图相近但不同的照片也算成一组"
            >
              相似度阈值
            </span>
            <span className="text-xs tabular-nums text-[var(--accent-cyan)]">≥ {similarity}%</span>
          </div>
          <input
            type="range"
            min={DUPLICATE_SIMILARITY_MIN}
            max={DUPLICATE_SIMILARITY_MAX}
            step={2}
            value={similarity}
            onChange={(e) => onSimilarityChange(parseInt(e.target.value, 10))}
            className="w-full accent-[var(--accent-blue)]"
            aria-label="相似度阈值"
          />
          {/* 百分比本身就是刻度：右端越严越准，左端越松越多 */}
          <div className="flex items-center justify-between mt-1 text-xs text-[var(--text-quaternary)]">
            <span>更宽松 · 找得多</span>
            <span>更严格 · 找得准</span>
          </div>
        </div>

        <div>
          <span className="block text-xs font-medium text-[var(--text-secondary)] mb-2">
            比对范围
          </span>
          <div className="bg-[var(--bg-input)] p-0.5 rounded-xl flex items-center border border-[var(--border-subtle)]">
            {(
              [
                ['all', '全库跨目录'],
                ['sameFolder', '仅同目录'],
                ['selected', '仅选中'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                onClick={() => onScopeChange(value)}
                className={`flex-1 px-3 py-1.5 text-xs font-medium rounded-lg transition-all ${
                  scope === value
                    ? 'bg-[linear-gradient(135deg,var(--accent-blue),var(--accent-blue-hover))] text-[var(--accent-contrast)] shadow-xs'
                    : 'text-[var(--text-tertiary)] hover:text-[var(--text-secondary)] hover:bg-[var(--bg-glass)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-[var(--text-quaternary)]">
            {scope === 'selected'
              ? selectedCount >= 2
                ? `当前选中 ${selectedCount} 项，回到图库可改选；视频与隐藏项不参与检测。`
                : '请先回到图库选中至少 2 张图片，再切到这个范围。'
              : '调整后会自动重新分组，指纹已缓存，因此重跑很快。'}
          </p>
        </div>
      </section>

      <DuplicateReportPanel
        report={scanReport}
        ignoredGroups={ignoredGroups}
        onRestoreIgnored={onRestoreIgnored}
        photos={photos}
      />
    </aside>
  );
}
