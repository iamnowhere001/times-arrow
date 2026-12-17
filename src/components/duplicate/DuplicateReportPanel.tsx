/**
 * 重复检测右栏的「本次检测」报告与「已忽略组」管理（v0.6.2 批次 3）。
 *
 * 从 DuplicateDetector 抽出来，不是为了少几行，而是因为这块有独立的状态（展开 / 收起）
 * 和独立的数据来源（报告 + 忽略集），留在主组件里会继续把那个 1100 行文件往上涨。
 * 数字一律来自 `buildScanReport()`，组件不做第二套统计。
 */

import { useMemo, useState } from 'react';
import type { DuplicateGroup, Photo } from '@/types';
import { formatBytes } from '@/lib/format/format';
import { useThumbnailSrc } from '@/hooks/useThumbnailSrc';
import { Stat, StatPill } from '@/components/common/Stat';
import type { DuplicateScanReport, IgnoredDuplicateGroup } from '@/lib/duplicate/ignoredGroups';
import { buildDuplicateInsights, type DuplicateSourceInsight } from '@/lib/duplicate/insights';

interface DuplicateReportPanelProps {
  report: DuplicateScanReport;
  ignoredGroups: IgnoredDuplicateGroup[];
  onRestoreIgnored: (key: string) => void;
  /**
   * 图库照片：仅用于给「已忽略」条目找回封面（按 fileId 匹配）。
   * 忽略记录只存了 fileId 与文件名，不存图片本身 —— 照片被删掉时封面就该消失。
   */
  photos: Photo[];
  /** 当前分组：按文件夹 / 相机聚合出「重复来源」 */
  groups: DuplicateGroup[];
}

/** 忽略时间只精确到日：这里要认出「哪次标记的」，不需要时分秒 */
const formatIgnoredDate = (ts: number): string => {
  if (!ts) return '时间未知';
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return '时间未知';
  return date.toLocaleDateString('zh-CN');
};

/**
 * 已忽略组的封面缩略图。
 *
 * 单独成组件的唯一原因：`useThumbnailSrc` 是 Hook，不能写在 `cover ?` 分支里；
 * 照片找不到时渲染占位块，而不是把整条记录藏起来 —— 用户仍需要「恢复」这个出口。
 */
const IgnoredCover = ({ photo }: { photo: Photo }) => {
  const src = useThumbnailSrc(photo, 72);
  return src ? (
    <img
      src={src}
      alt=""
      aria-hidden="true"
      loading="lazy"
      decoding="async"
      className="w-9 h-9 shrink-0 rounded-md object-cover border border-[var(--border-subtle)] bg-[var(--bg-card)]"
    />
  ) : (
    <span className="w-9 h-9 shrink-0 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-glass-active)]" />
  );
};

const MissingCover = () => (
  <span
    aria-hidden="true"
    className="w-9 h-9 shrink-0 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-glass-active)] flex items-center justify-center text-[var(--text-quaternary)]"
  >
    <svg
      className="w-4 h-4"
      fill="none"
      stroke="currentColor"
      viewBox="0 0 24 24"
      strokeWidth="1.6"
    >
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <circle cx="8.5" cy="10" r="1.5" />
      <path d="M21 16l-5-5-5 5-2-2-3 3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  </span>
);

const SourceInsightList = ({
  title,
  items,
}: {
  title: string;
  items: DuplicateSourceInsight[];
}) => {
  if (items.length === 0) return null;
  return (
    <div className="mt-3">
      <p className="text-micro font-medium text-[var(--text-tertiary)]">{title}</p>
      <ul className="mt-1.5 space-y-1.5">
        {items.map((item) => (
          <li
            key={item.label}
            className="flex items-baseline justify-between gap-2 text-caption"
            title={`${item.label}：${item.groupCount} 组 · ${item.photoCount} 张 · 可清理 ${item.releasableCount} 张`}
          >
            <span className="min-w-0 truncate text-[var(--text-secondary)]">{item.label}</span>
            <span className="shrink-0 tabular-nums text-[var(--text-quaternary)]">
              {item.groupCount} 组 · 可清理 {item.releasableCount} 张
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
};

export const DuplicateReportPanel = ({
  report,
  ignoredGroups,
  onRestoreIgnored,
  photos,
  groups,
}: DuplicateReportPanelProps) => {
  const [isIgnoredListOpen, setIsIgnoredListOpen] = useState(false);
  const insights = useMemo(() => buildDuplicateInsights(groups), [groups]);
  const hasInsights = insights.byFolder.length > 0 || insights.byCamera.length > 0;

  /**
   * 只有真的展开「已忽略」列表时才建索引：上万张照片建一次 Map 不贵，
   * 但没必要在用户只是看报告时白跑一遍。
   */
  const coverById = useMemo(() => {
    if (!isIgnoredListOpen || ignoredGroups.length === 0) return null;
    const index = new Map<string, Photo>();
    photos.forEach((photo) => {
      if (photo.fileId) index.set(photo.fileId, photo);
    });
    return index;
  }, [isIgnoredListOpen, ignoredGroups.length, photos]);

  return (
    <>
      <section className="px-4 py-4">
        <h2 className="text-micro font-semibold uppercase tracking-wider text-[var(--text-quaternary)] mb-3">
          本次检测
        </h2>
        {/* 「可释放」仍是本页唯一的 hero：它是最能推动「按下删除」的那个结论 */}
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-caption text-[var(--text-tertiary)]">可释放</span>
          <Stat value={formatBytes(report.releasableBytes)} emphasis="hero" />
        </div>
        <div className="mt-2.5 flex flex-wrap items-baseline gap-x-3 gap-y-1.5">
          <Stat value={report.scanned} unit="张" label="扫描" emphasis="micro" />
          <Stat value={report.groupsFound} unit="组" label="成组" emphasis="micro" />
          <Stat value={report.releasableCount} unit="张" label="可清理" emphasis="micro" />
        </div>

        {report.ignoredGroups > 0 && (
          <p className="mt-2.5 text-micro leading-relaxed text-[var(--text-quaternary)]">
            已标记 {report.ignoredGroups} 组「不是重复」，当前显示 {report.visibleGroups} 组。
          </p>
        )}

        {/* 跳过必须能说出原因。以前只写「已跳过不可能相似的图片」，等于什么都没解释 */}
        {(report.identical > 0 || report.skipped > 0 || report.undecodable > 0) && (
          <div className="mt-2.5 space-y-1 text-micro leading-relaxed text-[var(--text-quaternary)]">
            {report.identical > 0 && (
              <p>{report.identical} 张内容指纹一致，直接归为「指纹一致」组（无需解码）。</p>
            )}
            {report.skipped > 0 && (
              <p>
                {report.skipped}{' '}
                张的体积与宽高比都不具备可比对象，未计算指纹。把阈值放宽或调整筛选范围可再看一遍。
              </p>
            )}
            {report.undecodable > 0 && <p>{report.undecodable} 张无法解码，未参与比对。</p>}
          </div>
        )}

        {report.deletedCount > 0 && (
          <div className="mt-3 rounded-lg border border-[rgba(var(--accent-green-rgb),0.28)] bg-[rgba(var(--accent-green-rgb),0.08)] px-2.5 py-2">
            <p className="text-micro text-[var(--text-secondary)]">本次已清理</p>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <Stat value={report.deletedCount} unit="张" emphasis="micro" />
              <Stat value={formatBytes(report.deletedBytes)} emphasis="micro" />
            </div>
          </div>
        )}

        <p className="mt-4 text-micro leading-relaxed text-[var(--text-quaternary)]">
          推荐保留项按当前「保留规则」排出（默认拍摄 → 创建 → 修改时间 → 尺寸 → 体积 →
          文件名），与地图和详情页用同一套判断。 删除只会移入废纸篓，随时可以还原。
        </p>
      </section>

      {hasInsights && (
        <section className="px-4 py-4 border-t border-[var(--border-subtle)]">
          <h2 className="text-micro font-semibold uppercase tracking-wider text-[var(--text-quaternary)] mb-1">
            重复来源
          </h2>
          <p className="text-micro leading-relaxed text-[var(--text-quaternary)]">
            按可清理张数取前 3 名，回答「重复是从哪儿来的」。
          </p>
          <SourceInsightList title="按文件夹" items={insights.byFolder} />
          <SourceInsightList title="按相机" items={insights.byCamera} />
        </section>
      )}

      {ignoredGroups.length > 0 && (
        <section className="px-4 py-4 border-t border-[var(--border-subtle)]">
          <div className="flex items-center justify-between gap-2 mb-2">
            <h2 className="text-micro font-semibold uppercase tracking-wider text-[var(--text-quaternary)]">
              已忽略
            </h2>
            <StatPill value={ignoredGroups.length} unit="组" />
          </div>
          <button
            onClick={() => setIsIgnoredListOpen((open) => !open)}
            aria-expanded={isIgnoredListOpen}
            className="w-full text-left text-caption text-[var(--text-secondary)] hover:text-[var(--text-primary)] px-2 py-1.5 rounded-lg hover:bg-[var(--bg-glass-hover)] transition-colors"
          >
            {isIgnoredListOpen ? '收起列表' : '管理已忽略的组'}
          </button>

          {isIgnoredListOpen && (
            <>
              <ul className="mt-2 max-h-64 overflow-y-auto custom-scrollbar space-y-1.5">
                {ignoredGroups.map((item) => {
                  const cover = item.coverFileId ? coverById?.get(item.coverFileId) : undefined;
                  // 名字是认组的唯一线索，把当时的前几个成员名摊在悬浮说明里
                  const namesHint =
                    item.memberNames && item.memberNames.length > 0
                      ? item.memberNames.join('、')
                      : item.label;
                  return (
                    <li
                      key={item.key}
                      className="flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-glass)] px-2 py-2"
                    >
                      {cover ? <IgnoredCover photo={cover} /> : <MissingCover />}
                      <div className="min-w-0 flex-1">
                        <p
                          className="text-caption text-[var(--text-primary)] truncate"
                          title={namesHint}
                        >
                          {item.label}
                        </p>
                        <p className="text-caption text-[var(--text-quaternary)] tabular-nums">
                          {item.memberCount} 张 · {formatIgnoredDate(item.ignoredAt)}
                        </p>
                      </div>
                      <button
                        onClick={() => onRestoreIgnored(item.key)}
                        className="shrink-0 text-caption text-[var(--accent-blue)] hover:opacity-80 px-2 py-1 rounded-lg hover:bg-[var(--bg-glass-active)]"
                        title="取消忽略，下次检测重新显示这一组"
                      >
                        恢复
                      </button>
                    </li>
                  );
                })}
              </ul>
              <p className="mt-2.5 text-micro leading-relaxed text-[var(--text-quaternary)]">
                按组内成员的内容指纹记录。增删照片或调整阈值让成员变化后，这组会重新出现。
              </p>
            </>
          )}
        </section>
      )}
    </>
  );
};

export default DuplicateReportPanel;
