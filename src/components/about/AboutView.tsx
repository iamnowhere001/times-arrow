import React from 'react';
import { ChevronLeftIcon } from '@/components/icons';
import UpdatePill, { type UpdatePillState } from '@/components/common/UpdatePill';
import { ABOUT_CONTENT, LATEST_RELEASE } from '@/lib/about/aboutContent';
import {
  formatBytes,
  formatCheckedAt,
  formatPublishedAt,
  getUpdateStatusText,
} from '@/lib/about/updateFormat';
import type { UpdateCheckResult, UpdateDownloadState } from '@/types';

/**
 * 「关于与更新」整页视图（v0.6.5，2026-11-30 重排）。
 *
 * 只消费注入的 props，不直接调用 Electron 暴露的接口：
 * 更新能力全部来自 App 里的 useUpdateChecker，这里只负责呈现与转发。
 * 左栏在此视图不渲染（与时光画廊 / 相似照片一致），所以顶栏固定为红绿灯留 78px。
 *
 * 2026-11-30 重排：版本与更新从页尾提到第二屏 —— 它才是这个页面唯一的「可操作」内容，
 * 其余（功能、特色、技巧、计划、记录）都是说明性材料。品牌区收成一张带承诺的卡，
 * 后面按「能做什么 → 怎么用 → 往哪去 → 发生过什么」的顺序展开。
 */

interface AboutViewProps {
  /** 主进程回传的当前版本；首帧可能为空，用最近一条更新记录兜底 */
  currentVersion: string;
  autoCheck: boolean;
  isChecking: boolean;
  checkResult: UpdateCheckResult | null;
  /** 本次会话最近一次成功检查的时间；缺省表示结果来自上次启动的恢复 */
  lastCheckedAt?: number | null;
  error: string | null;
  download: UpdateDownloadState;
  onBack: () => void;
  /** 就地检查更新（不再打开面板） */
  onCheckUpdate: () => void;
  onToggleAutoCheck: (enabled: boolean) => void;
  onOpenRelease: () => void;
  onStartDownload: () => void;
  onCancelDownload: () => void;
  onInstall: () => void;
  onOpenDownload: () => void;
  onRevealDownload: () => void;
  /** 顶栏常驻更新胶囊；弹出式更新面板已移除 */
  updatePill?: UpdatePillState;
  /** 嵌入「设置 · 关于」时隐藏自己的顶栏（返回按钮由设置页统一提供） */
  embedded?: boolean;
}

const CARD = 'rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-4 py-3.5';

/** 品牌图标：直接引用唯一的图标源文件，不在渲染层复制一份 SVG */
const APP_ICON = new URL('../../../build/icon-source.svg', import.meta.url).href;

/** 行卡片：左侧标题 + 说明，右侧一个动作，参照「关于」页的更新列表样式 */
const ROW_CARD = 'rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-4 py-3.5';
const ROW_ACTION =
  'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-[9px] border border-[var(--border-default)] bg-[var(--bg-glass)] px-3 py-1.5 text-[11px] font-medium text-[var(--text-primary)] transition-all duration-150 outline-hidden hover:border-[rgba(var(--accent-blue-rgb),0.35)] hover:bg-[rgba(var(--accent-blue-rgb),0.1)] hover:text-[var(--accent-blue)] active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-[rgba(var(--accent-blue-rgb),0.55)] disabled:cursor-not-allowed disabled:opacity-50';

/** 更新记录里标出当前版本 */
const BADGE_SUCCESS =
  'rounded-full border border-[rgba(var(--accent-green-rgb),0.3)] bg-[rgba(var(--accent-green-rgb),0.12)] px-2 py-0.5 text-xs text-[var(--accent-green)]';

const Section: React.FC<{ title: string; hint?: string; children: React.ReactNode }> = ({
  title,
  hint,
  children,
}) => (
  <section className="space-y-3">
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">{title}</h2>
      {hint && <span className="text-[11px] text-[var(--text-tertiary)]">{hint}</span>}
    </div>
    {children}
  </section>
);

const STATUS_CLASS: Record<string, string> = {
  进行中:
    'border-[rgba(var(--accent-blue-rgb),0.32)] bg-[rgba(var(--accent-blue-rgb),0.12)] text-[var(--accent-blue)]',
  已完成:
    'border-[rgba(var(--accent-green-rgb),0.3)] bg-[rgba(var(--accent-green-rgb),0.12)] text-[var(--accent-green)]',
  计划中: 'border-[var(--border-default)] text-[var(--text-tertiary)]',
};

/** 自动检查开关：设置页里的开关语义，点击切换整块而不是勾选一个方块 */
const AutoCheckSwitch: React.FC<{ checked: boolean; onChange: (next: boolean) => void }> = ({
  checked,
  onChange,
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label="启动后自动检查更新"
    onClick={() => onChange(!checked)}
    className={`relative inline-flex h-[19px] w-[33px] shrink-0 items-center rounded-full border transition-colors duration-150 outline-hidden focus-visible:ring-2 focus-visible:ring-[rgba(var(--accent-blue-rgb),0.55)] ${
      checked
        ? 'border-transparent bg-[var(--accent-blue)]'
        : 'border-[var(--border-default)] bg-[var(--bg-input)] hover:border-[var(--border-hover)]'
    }`}
  >
    <span
      className={`h-[15px] w-[15px] rounded-full bg-[var(--color-paper)] shadow-sm transition-transform duration-200 ease-entrance ${
        checked ? 'translate-x-[16px]' : 'translate-x-[1px]'
      }`}
    />
  </button>
);

const AboutView: React.FC<AboutViewProps> = ({
  currentVersion,
  autoCheck,
  isChecking,
  checkResult,
  lastCheckedAt = null,
  error,
  download,
  onBack,
  onCheckUpdate,
  onToggleAutoCheck,
  onOpenRelease,
  onStartDownload,
  onCancelDownload,
  onInstall,
  onOpenDownload,
  onRevealDownload,
  updatePill,
  embedded = false,
}) => {
  const version = currentVersion || LATEST_RELEASE.version;
  const isDownloading = download.state === 'downloading';
  const isDownloaded = download.state === 'done';
  const hasUpdate = checkResult?.status === 'available';
  const canInstall = isDownloaded && (download.kind ?? checkResult?.asset?.kind) === 'zip';
  const assetSize = formatBytes(checkResult?.asset?.size ?? 0);
  const isUpToDate = checkResult?.status === 'up-to-date';

  // 一句话说清当前处在更新流程的哪一步，状态文案全应用只此一份
  const statusText = getUpdateStatusText({
    isChecking,
    isDownloading,
    isDownloaded,
    canInstall,
    hasUpdate,
    isUpToDate,
    isNoRelease: checkResult?.status === 'no-release',
    latestVersion: checkResult?.latestVersion ?? download.version ?? undefined,
  });
  // 恢复的结果不冒充「刚检查过」：没有本次会话的时间戳就直说来自上次启动
  const checkedHint =
    checkResult && !isChecking
      ? lastCheckedAt
        ? `最近检查：${formatCheckedAt(lastCheckedAt)}`
        : '当前结果来自上次启动，本次尚未重新检查'
      : '';

  // 更新卡片的标题与说明：状态机只在这里收口一次，胶囊与下面各行共用同一份判断
  const updateVersion = checkResult?.latestVersion ?? download.version ?? '';
  const updateTitle = isChecking
    ? '正在检查更新…'
    : isDownloading
      ? `正在下载 ${updateVersion}`
      : isDownloaded
        ? `${updateVersion || '新版本'} 已准备好`
        : hasUpdate
          ? `新版本 ${updateVersion} 可用`
          : isUpToDate
            ? '已是最新版本'
            : checkResult?.status === 'no-release'
              ? '暂无可用版本'
              : '检查更新';
  const updateDetail = isDownloading
    ? `${download.percent}% · ${formatBytes(download.received)} / ${formatBytes(download.total)} · 下载后可取消`
    : isDownloaded
      ? canInstall
        ? '重启后完成更新，打开的照片库会先保存。'
        : '更新包已下载完成，请打开安装包手动完成安装。'
      : hasUpdate
        ? [formatPublishedAt(checkResult?.publishedAt), assetSize].filter(Boolean).join(' · ') ||
          '点击查看发布说明'
        : statusText;

  const releases = ABOUT_CONTENT.releases;
  // 已发布版本由下方「更新记录」呈现，这里只回答「往哪去」
  const roadmap = ABOUT_CONTENT.roadmap.filter((item) => item.status !== '已完成');

  return (
    <div className="flex h-full min-h-0 flex-col">
      {!embedded && (
        <header
          className="app-drag z-20 shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] pl-[78px] pr-4 backdrop-blur-xl"
          aria-label="关于与更新"
        >
          <div className="app-no-drag flex h-[52px] items-center gap-3">
            <button
              type="button"
              onClick={onBack}
              title="返回图库（Esc）"
              aria-label="返回图库"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[var(--text-secondary)] transition-all duration-200 hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] active:scale-[0.98]"
            >
              <ChevronLeftIcon />
            </button>
            <h1 className="truncate text-[17px] font-semibold text-[var(--text-primary)]">
              关于与更新
            </h1>
            <span className="text-xs font-numeric tabular-nums text-[var(--text-tertiary)]">
              v{version}
            </span>
            {updatePill && <UpdatePill {...updatePill} className="ml-auto" />}
          </div>
        </header>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto custom-scrollbar">
        <div className="mx-auto w-full max-w-[720px] space-y-8 px-8 py-8">
          {/* 品牌：图标 + 名称 + 版本 + 一句话，居中，与参考的「关于」页同一视线 */}
          <section className="flex flex-col items-center px-6 text-center">
            <img
              src={APP_ICON}
              alt=""
              className="h-[72px] w-[72px] rounded-[18px] shadow-[0_6px_22px_-8px_rgba(0,0,0,0.5)]"
            />
            <h2 className="mt-3 text-[19px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
              {ABOUT_CONTENT.appName}
            </h2>
            <p className="mt-0.5 text-[12px] text-[var(--text-tertiary)]">版本 {version}</p>
            <p className="mt-3 max-w-[56ch] text-xs leading-relaxed text-[var(--text-secondary)]">
              {ABOUT_CONTENT.subtitle} · {ABOUT_CONTENT.tagline}
            </p>
          </section>

          {/* 版本与更新：一行一张卡，左侧说明、右侧动作，检查 / 下载 / 安装都在此处完成 */}
          <section aria-label="版本与更新" className="space-y-2.5">
            <div className={ROW_CARD}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[13px] font-medium text-[var(--text-primary)]">
                    {updateTitle}
                  </p>
                  <p
                    role="status"
                    aria-live="polite"
                    className="mt-1 max-w-[56ch] text-[11px] leading-relaxed text-[var(--text-tertiary)]"
                  >
                    {error || updateDetail}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {isDownloading ? (
                    <button type="button" onClick={onCancelDownload} className={ROW_ACTION}>
                      取消下载
                    </button>
                  ) : isDownloaded ? (
                    <>
                      {canInstall ? (
                        <button type="button" onClick={onInstall} className={ROW_ACTION}>
                          重启以更新
                        </button>
                      ) : (
                        <button type="button" onClick={onOpenDownload} className={ROW_ACTION}>
                          打开安装包
                        </button>
                      )}
                      <button type="button" onClick={onRevealDownload} className={ROW_ACTION}>
                        在访达中显示
                      </button>
                    </>
                  ) : hasUpdate && checkResult?.asset ? (
                    <button type="button" onClick={onStartDownload} className={ROW_ACTION}>
                      {download.state === 'error' ? '重试下载' : '下载更新'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={onCheckUpdate}
                      disabled={isChecking}
                      className={ROW_ACTION}
                    >
                      {isChecking ? '检查中…' : '检查更新'}
                    </button>
                  )}
                </div>
              </div>

              {isDownloading && download.total > 0 && (
                <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-[var(--bg-input)]">
                  <div
                    className="h-full rounded-full bg-[var(--accent-blue)] transition-[width] duration-200"
                    style={{ width: `${Math.max(download.percent, 2)}%` }}
                  />
                </div>
              )}
              {isDownloaded && download.filePath && (
                <p className="mt-2 break-all font-mono text-xs leading-relaxed text-[var(--text-quaternary)]">
                  {download.filePath}
                </p>
              )}
              {hasUpdate && checkResult?.releaseNotes && !isDownloading && !isDownloaded && (
                <pre className="m-0 mt-3 max-h-36 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 font-sans text-[11px] leading-relaxed text-[var(--text-secondary)]">
                  {checkResult.releaseNotes}
                </pre>
              )}
            </div>

            {/* 自动检查开关与发布页：同一组行卡片里，不再另起大面板 */}
            <div className={`${ROW_CARD} flex items-center justify-between gap-4`}>
              <div className="min-w-0">
                <p className="text-[13px] font-medium text-[var(--text-primary)]">
                  启动后自动检查更新
                </p>
                <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-tertiary)]">
                  静默进行，只有发现新版本才更新胶囊；关掉后只有手动检查。
                </p>
              </div>
              <AutoCheckSwitch checked={autoCheck} onChange={onToggleAutoCheck} />
            </div>
            <div className={`${ROW_CARD} flex items-center justify-between gap-4`}>
              <div className="min-w-0">
                <p className="text-[13px] font-medium text-[var(--text-primary)]">发布说明</p>
                <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-tertiary)]">
                  在 GitHub Releases 查看完整更新记录与安装包。
                </p>
              </div>
              <button type="button" onClick={onOpenRelease} className={ROW_ACTION}>
                打开发布页
              </button>
            </div>

            <p className="px-1 text-[11px] leading-relaxed text-[var(--text-quaternary)]">
              {checkedHint ? `${checkedHint} · ` : ''}
              更新包未签名、未公证：zip 下载后校验 SHA256 再自动替换，首次启动如被 Gatekeeper
              拦截，请在应用上右键选择「打开」。
            </p>
          </section>

          {/* 三条承诺收进一句小字，保持「关于」页以更新为唯一操作 */}
          <ul className="grid gap-2.5 sm:grid-cols-3">
            {ABOUT_CONTENT.promises.map((item) => (
              <li
                key={item.title}
                className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3.5 py-3"
              >
                <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--text-primary)]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent-blue)]" />
                  {item.title}
                </div>
                <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--text-tertiary)]">
                  {item.description}
                </p>
              </li>
            ))}
          </ul>

          {/* 能做什么 */}
          <Section title="主要功能" hint={`${ABOUT_CONTENT.features.length} 项`}>
            <div className="grid gap-2.5 sm:grid-cols-2">
              {ABOUT_CONTENT.features.map((item, index) => (
                <div key={item.title} className={CARD}>
                  <div className="flex items-baseline gap-2">
                    <span className="text-[12px] font-numeric tabular-nums text-[var(--text-quaternary)]">
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                      {item.title}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-tertiary)]">
                    {item.description}
                  </p>
                </div>
              ))}
            </div>
          </Section>

          {/* 守住什么：与功能区分开，用点而不是序号 */}
          <Section title="特色">
            <div className="grid gap-2.5 sm:grid-cols-2">
              {ABOUT_CONTENT.highlights.map((item) => (
                <div key={item.title} className={`${CARD} flex gap-3`}>
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent-blue)]" />
                  <div className="min-w-0">
                    <div className="text-[13px] font-semibold text-[var(--text-primary)]">
                      {item.title}
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-[var(--text-tertiary)]">
                      {item.description}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </Section>

          {/* 怎么用 */}
          <Section title="操作技巧">
            <ul className="grid gap-2.5 sm:grid-cols-2">
              {ABOUT_CONTENT.tips.map((item) => (
                <li key={item.title} className={CARD}>
                  <div className="text-[12.5px] font-medium text-[var(--text-primary)]">
                    {item.title}
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--text-tertiary)]">
                    {item.description}
                  </p>
                </li>
              ))}
            </ul>
          </Section>

          {/* 往哪去 */}
          <Section title="迭代计划" hint="方向以 ROADMAP 为准">
            <div className="grid gap-2.5 sm:grid-cols-2">
              {roadmap.map((item) => (
                <div key={item.version} className={CARD}>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                      {item.version} · {item.theme}
                    </span>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[11px] ${STATUS_CLASS[item.status] ?? STATUS_CLASS['计划中']}`}
                    >
                      {item.status}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-tertiary)]">
                    {item.summary}
                  </p>
                </div>
              ))}
            </div>
          </Section>

          {/* 发生过什么：时间线比卡片列表更容易看出先后的密度 */}
          <Section title="更新记录" hint={`全部 ${releases.length} 个版本`}>
            <ol className="space-y-4 border-l border-[var(--border-subtle)] pl-5">
              {releases.map((release) => {
                const current = release.version === version;
                return (
                  <li key={release.version} className="relative">
                    <span
                      aria-hidden="true"
                      className={`absolute -left-[25px] top-1.5 h-2.5 w-2.5 rounded-full border-2 ${
                        current
                          ? 'border-[var(--accent-blue)] bg-[var(--accent-blue)]'
                          : 'border-[var(--border-default)] bg-[var(--bg-secondary)]'
                      }`}
                    />
                    <div className="flex flex-wrap items-baseline gap-2">
                      <span className="text-[13px] font-semibold font-numeric tabular-nums text-[var(--text-primary)]">
                        v{release.version}
                      </span>
                      <span className="text-[12px] font-numeric tabular-nums text-[var(--text-quaternary)]">
                        {release.date}
                      </span>
                      {current && <span className={BADGE_SUCCESS}>当前版本</span>}
                    </div>
                    <ul className="mt-1.5 space-y-1">
                      {release.highlights.map((line) => (
                        <li
                          key={line}
                          className="text-xs leading-relaxed text-[var(--text-tertiary)]"
                        >
                          {line}
                        </li>
                      ))}
                    </ul>
                  </li>
                );
              })}
            </ol>
          </Section>
        </div>
      </div>
    </div>
  );
};

export default AboutView;
