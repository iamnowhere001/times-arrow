import React, { useState } from 'react';
import { LATEST_RELEASE, RELEASES } from '@/lib/about/changelogContent';

/**
 * 「设置 · 更新日志」页。
 *
 * 逐版记录从关于页拆出来后单独成页：版本倒序，当前版本默认展开，
 * 其余版本点开看要点。数据仍只有 `changelogContent.ts` 一份，
 * 这里只负责呈现；不直连 IPC、不读网络、不改任何应用状态。
 */

interface ChangelogViewProps {
  /** 主进程回传的当前版本；首帧可能为空，用最近一条记录兜底 */
  currentVersion: string;
  onOpenRelease: () => void;
}

const CARD = 'rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)]';

const ROW_ACTION =
  'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-[9px] border border-[var(--border-default)] bg-[var(--bg-glass)] px-3 py-1.5 text-micro font-medium text-[var(--text-primary)] transition-all duration-150 outline-hidden hover:border-[rgba(var(--accent-blue-rgb),0.35)] hover:bg-[rgba(var(--accent-blue-rgb),0.1)] hover:text-[var(--accent-blue)] active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-[rgba(var(--accent-blue-rgb),0.55)] disabled:cursor-not-allowed disabled:opacity-50';

const BADGE_CURRENT =
  'rounded-full border border-[rgba(var(--accent-green-rgb),0.3)] bg-[rgba(var(--accent-green-rgb),0.12)] px-2 py-0.5 text-caption text-[var(--accent-green)]';

const ChevronIcon: React.FC<{ open: boolean }> = ({ open }) => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={`shrink-0 transition-transform duration-150 ${open ? 'rotate-90' : ''}`}
  >
    <polyline points="9 5 16 12 9 19" />
  </svg>
);

const ChangelogView: React.FC<ChangelogViewProps> = ({ currentVersion, onOpenRelease }) => {
  const version = currentVersion || LATEST_RELEASE.version;
  // 当前版本默认展开：大多数用户只想知道「我现在用的是哪一版、改了什么」
  const [expanded, setExpanded] = useState<string[]>([LATEST_RELEASE.version]);

  const toggle = (target: string) => {
    setExpanded((current) =>
      current.includes(target) ? current.filter((item) => item !== target) : [...current, target]
    );
  };

  return (
    <div className="mx-auto w-full max-w-[760px] px-8 py-8">
      <div className="mb-6">
        <h2 className="text-display-sm font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
          更新日志
        </h2>
        <p className="mt-1.5 max-w-[58ch] text-body leading-relaxed text-[var(--text-secondary)]">
          每个版本做了什么，按时间倒序记在这里。内容随应用打包，查看时不用联网。
        </p>
      </div>

      <div className={`${CARD} mb-6 flex flex-wrap items-center justify-between gap-3 px-4 py-3.5`}>
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="text-body font-semibold text-[var(--text-primary)]">
              当前版本 v{version}
            </span>
            <span className="text-body font-numeric tabular-nums text-[var(--text-tertiary)]">
              {LATEST_RELEASE.date}
            </span>
          </div>
          <p className="mt-1 text-micro text-[var(--text-tertiary)]">
            共 {RELEASES.length} 个版本 · 展开查看每版的完整变化
          </p>
        </div>
        <button type="button" onClick={onOpenRelease} className={ROW_ACTION}>
          打开发布页
        </button>
      </div>

      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h3 className="text-title font-semibold text-[var(--text-primary)]">所有版本</h3>
        <span className="text-micro text-[var(--text-tertiary)]">点击版本展开或收起</span>
      </div>

      <ul className={`${CARD} divide-y divide-[var(--border-subtle)] overflow-hidden`}>
        {RELEASES.map((release) => {
          const current = release.version === version;
          const open = expanded.includes(release.version);
          const panelId = `changelog-panel-${release.version}`;
          return (
            <li key={release.version}>
              <button
                type="button"
                aria-expanded={open}
                aria-controls={panelId}
                onClick={() => toggle(release.version)}
                className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-left transition-colors duration-150 outline-hidden hover:bg-[var(--bg-glass-hover)] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[rgba(var(--accent-blue-rgb),0.55)]"
              >
                <span className="text-[var(--text-tertiary)]">
                  <ChevronIcon open={open} />
                </span>
                <span className="text-body font-semibold font-numeric tabular-nums text-[var(--text-primary)]">
                  v{release.version}
                </span>
                <span className="text-body font-numeric tabular-nums text-[var(--text-quaternary)]">
                  {release.date}
                </span>
                {current && <span className={BADGE_CURRENT}>当前版本</span>}
                <span className="ml-auto text-micro text-[var(--text-quaternary)]">
                  {release.highlights.length} 项变化
                </span>
              </button>

              <div id={panelId} hidden={!open} className="px-5 pb-4 pl-11">
                <ul className="space-y-1.5">
                  {release.highlights.map((line) => (
                    <li
                      key={line}
                      className="flex gap-2 text-caption leading-relaxed text-[var(--text-secondary)]"
                    >
                      <span
                        aria-hidden="true"
                        className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-[var(--accent-blue)]"
                      />
                      <span>{line}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
};

export default ChangelogView;
