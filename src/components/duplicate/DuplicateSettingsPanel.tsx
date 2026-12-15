import type { Photo, DuplicateScope } from '@/types';
import DuplicateReportPanel from '@/components/duplicate/DuplicateReportPanel';
import { DUPLICATE_SIMILARITY_MAX, DUPLICATE_SIMILARITY_MIN } from '@/lib/duplicate/constants';
import type { DuplicateScanReport, IgnoredDuplicateGroup } from '@/lib/duplicate/ignoredGroups';

interface DuplicateSettingsPanelProps {
  similarity: number;
  onSimilarityChange: (value: number) => void;
  scope: DuplicateScope;
  onScopeChange: (scope: DuplicateScope) => void;
  /** 只找完全重复：不解码，只比对内容指纹 */
  exactOnly: boolean;
  onExactOnlyChange: (value: boolean) => void;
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
  exactOnly,
  onExactOnlyChange,
  selectedCount,
  scanReport,
  ignoredGroups,
  onRestoreIgnored,
  photos,
}: DuplicateSettingsPanelProps) {
  return (
    // 低于 lg 时收起：960 宽再扣掉 288px 面板，组头会挤到组名只剩省略号、
    // 徽章互相重叠（实测）。参数入口让位给内容可读性 —— 这是已知取舍；
    // 若要在窄窗调阈值，应另做一个参数 sheet，而不是把面板硬塞回来。
    <aside className="hidden lg:flex w-72 xl:w-80 shrink-0 flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-y-auto custom-scrollbar">
      <section className="px-4 py-4 border-b border-[var(--border-subtle)]">
        <h2 className="text-micro font-semibold uppercase tracking-wider text-[var(--text-quaternary)] mb-3">
          检测参数
        </h2>

        <div className="mb-4">
          <div className="flex items-baseline justify-between mb-2">
            <span
              className="text-caption font-medium text-[var(--text-secondary)]"
              title="以 64 位感知哈希换算；调低会把构图相近但不同的照片也算成一组"
            >
              相似度阈值
            </span>
            <span
              className={`text-caption tabular-nums ${exactOnly ? 'text-[var(--text-quaternary)]' : 'text-[var(--accent-cyan)]'}`}
            >
              {exactOnly ? '不适用' : `≥ ${similarity}%`}
            </span>
          </div>
          <input
            type="range"
            min={DUPLICATE_SIMILARITY_MIN}
            max={DUPLICATE_SIMILARITY_MAX}
            step={2}
            value={similarity}
            onChange={(e) => onSimilarityChange(parseInt(e.target.value, 10))}
            disabled={exactOnly}
            className="w-full accent-[var(--accent-blue)] disabled:opacity-40"
            aria-label="相似度阈值"
          />
          {/* 百分比本身就是刻度：右端越严越准，左端越松越多 */}
          <div className="flex items-center justify-between mt-1 text-caption text-[var(--text-quaternary)]">
            <span>更宽松 · 找得多</span>
            <span>更严格 · 找得准</span>
          </div>
        </div>

        {/* 完全重复是「零风险」的那一档：内容指纹一致，连解码都不需要，秒级出结果 */}
        <label className="mb-4 flex items-start gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2.5 cursor-pointer">
          <input
            type="checkbox"
            checked={exactOnly}
            onChange={(e) => onExactOnlyChange(e.target.checked)}
            className="mt-0.5 accent-[var(--accent-blue)]"
          />
          <span className="min-w-0">
            <span className="block text-caption font-medium text-[var(--text-secondary)]">
              只找完全重复
            </span>
            <span className="block mt-0.5 text-micro leading-relaxed text-[var(--text-quaternary)]">
              不解码图片，只比对内容指纹：同一份文件的不同副本，秒级出结果。
            </span>
          </span>
        </label>

        <div>
          <span className="block text-caption font-medium text-[var(--text-secondary)] mb-2">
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
                className={`flex-1 px-3 py-1.5 text-caption font-medium rounded-lg transition-all ${
                  scope === value
                    ? 'bg-[linear-gradient(135deg,var(--accent-blue),var(--accent-blue-hover))] text-[var(--accent-contrast)] shadow-xs'
                    : 'text-[var(--text-tertiary)] hover:text-[var(--text-secondary)] hover:bg-[var(--bg-glass)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <p className="mt-2 text-micro leading-relaxed text-[var(--text-quaternary)]">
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
