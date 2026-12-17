import type {
  Photo,
  DuplicateGroup,
  DuplicateKeepRule,
  DuplicateScope,
  DuplicateSortMode,
} from '@/types';
import DuplicateReportPanel from '@/components/duplicate/DuplicateReportPanel';
import { DUPLICATE_SIMILARITY_MAX, DUPLICATE_SIMILARITY_MIN } from '@/lib/duplicate/constants';
import type { DuplicateScanReport, IgnoredDuplicateGroup } from '@/lib/duplicate/ignoredGroups';
import { DUPLICATE_SORT_OPTIONS } from './duplicateModel';
import { DUPLICATE_KEEP_RULE_OPTIONS } from '@/lib/duplicate/keepRule';
import { formatThresholdPreview, type DuplicateThresholdPreview } from '@/lib/duplicate/prediction';

interface DuplicateSettingsPanelProps {
  similarity: number;
  onSimilarityChange: (value: number) => void;
  scope: DuplicateScope;
  onScopeChange: (scope: DuplicateScope) => void;
  /** 只找完全重复：不解码，只比对内容指纹 */
  exactOnly: boolean;
  onExactOnlyChange: (value: boolean) => void;
  /** 每组推荐保留哪一张 */
  keepRule: DuplicateKeepRule;
  onKeepRuleChange: (rule: DuplicateKeepRule) => void;
  /** 调阈值时的即时预测：复用指纹缓存、限时计算；超时为 null */
  similarityPreview?: DuplicateThresholdPreview | null;
  selectedCount: number;
  scanReport: DuplicateScanReport;
  ignoredGroups: IgnoredDuplicateGroup[];
  onRestoreIgnored: (key: string) => void;
  photos: Photo[];
  /** 当前分组：报告里的「重复来源」按文件夹 / 相机聚合它 */
  groups: DuplicateGroup[];
  sortMode: DuplicateSortMode;
  onSortModeChange: (mode: DuplicateSortMode) => void;
  /** sidebar = 宽窗右栏；drawer = 窄窗抽屉里嵌入（宽度与滚动由外层给） */
  variant?: 'sidebar' | 'drawer';
}

/** 右侧检测面板：与图库的详情面板同位，承载参数、排序与概况 */
export default function DuplicateSettingsPanel({
  similarity,
  onSimilarityChange,
  scope,
  onScopeChange,
  exactOnly,
  onExactOnlyChange,
  keepRule,
  onKeepRuleChange,
  similarityPreview,
  selectedCount,
  scanReport,
  ignoredGroups,
  onRestoreIgnored,
  photos,
  groups,
  sortMode,
  onSortModeChange,
  variant = 'sidebar',
}: DuplicateSettingsPanelProps) {
  const activeSortHint =
    DUPLICATE_SORT_OPTIONS.find((option) => option.value === sortMode)?.hint ?? '';

  const content = (
    <>
      <section className="px-4 py-4 border-b border-[var(--border-subtle)]">
        <h2 className="text-micro font-semibold uppercase tracking-wider text-[var(--text-quaternary)] mb-3">
          检测参数
        </h2>

        <div className="mb-4">
          <div className="flex items-baseline justify-between mb-2">
            <span
              className="text-caption font-medium text-[var(--text-secondary)]"
              title="按画面相似度换算；调低会把构图相近但不同的照片也算成一组"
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
          {!exactOnly &&
            similarityPreview &&
            similarityPreview.similarity === similarity &&
            similarityPreview.keepRule === keepRule && (
              <p
                data-testid="similarity-preview"
                className="mt-2 rounded-lg border border-[rgba(var(--accent-cyan-rgb),0.25)] bg-[rgba(var(--accent-cyan-rgb),0.08)] px-2.5 py-1.5 text-micro leading-relaxed text-[var(--text-secondary)] tabular-nums"
                title="只复用已缓存的指纹，不重新解码；松手后按新阈值正式重分组"
              >
                {formatThresholdPreview(similarityPreview)}
              </p>
            )}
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
                    ? 'bg-[var(--accent-blue)] text-[var(--accent-contrast)] shadow-xs'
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

      <section className="px-4 py-4 border-b border-[var(--border-subtle)]">
        <h2 className="text-micro font-semibold uppercase tracking-wider text-[var(--text-quaternary)] mb-3">
          保留规则
        </h2>
        <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="保留规则">
          {DUPLICATE_KEEP_RULE_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              onClick={() => onKeepRuleChange(option.value)}
              aria-pressed={keepRule === option.value}
              title={option.hint}
              className={`rounded-lg border px-2 py-1.5 text-caption font-medium text-center truncate transition-colors ${
                keepRule === option.value
                  ? 'border-[rgba(var(--accent-blue-rgb),0.35)] bg-[rgba(var(--accent-blue-rgb),0.12)] text-[var(--accent-blue)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-tertiary)] hover:text-[var(--text-secondary)] hover:bg-[var(--bg-glass-hover)]'
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
        <p className="mt-2 text-micro leading-relaxed text-[var(--text-quaternary)]">
          {DUPLICATE_KEEP_RULE_OPTIONS.find((option) => option.value === keepRule)?.hint}
          ；切换后按新规则重新推荐并重排组内照片。
        </p>
      </section>

      <section className="px-4 py-4 border-b border-[var(--border-subtle)]">
        <h2 className="text-micro font-semibold uppercase tracking-wider text-[var(--text-quaternary)] mb-3">
          结果排序
        </h2>
        <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="结果排序">
          {DUPLICATE_SORT_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              onClick={() => onSortModeChange(option.value)}
              aria-pressed={sortMode === option.value}
              title={option.hint}
              className={`rounded-lg border px-2 py-1.5 text-caption font-medium text-left truncate transition-colors ${
                sortMode === option.value
                  ? 'border-[rgba(var(--accent-blue-rgb),0.35)] bg-[rgba(var(--accent-blue-rgb),0.12)] text-[var(--accent-blue)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-tertiary)] hover:text-[var(--text-secondary)] hover:bg-[var(--bg-glass-hover)]'
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
        <p className="mt-2 text-micro leading-relaxed text-[var(--text-quaternary)]">
          {activeSortHint}；排序只改列表顺序，不影响分组与「只留每组原图」的作用范围。
        </p>
      </section>

      <DuplicateReportPanel
        report={scanReport}
        ignoredGroups={ignoredGroups}
        onRestoreIgnored={onRestoreIgnored}
        photos={photos}
        groups={groups}
      />
    </>
  );

  if (variant === 'drawer') {
    return <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar">{content}</div>;
  }

  return (
    // 低于 lg 时收起：960 宽再扣掉 288px 面板，组头会挤到组名只剩省略号、
    // 徽章互相重叠（实测）。窄窗改用顶栏「参数」按钮打开 DuplicateSettingsDrawer。
    <aside className="hidden xl:flex w-72 xl:w-80 shrink-0 flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-y-auto custom-scrollbar">
      {content}
    </aside>
  );
}
