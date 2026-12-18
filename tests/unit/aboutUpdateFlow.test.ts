import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  formatBytes,
  formatCheckedAt,
  formatPublishedAt,
  getUpdateStatusText,
} from '@/lib/about/updateFormat';

/**
 * 「关于与更新」交互护栏（v0.6.5 优化）。
 *
 * 交互决策不能被无声回退：整页必须自己完成更新全流程，不能悄悄退回
 * 「点按钮 → 弹面板」；自动检查开关也只能有一处，否则两处 UI 表达同一份状态。
 */
const ROOT = resolve(import.meta.dirname, '../..');
const read = (relative: string) => readFileSync(resolve(ROOT, relative), 'utf8');

describe('更新信息格式化', () => {
  it('无效体积返回空串', () => {
    for (const value of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(formatBytes(value)).toBe('');
    }
  });

  it('小于 100MB 保留一位，其余取整', () => {
    expect(formatBytes(1024 * 1024)).toBe('1.0 MB');
    expect(formatBytes(1.5 * 1024 * 1024)).toBe('1.5 MB');
    expect(formatBytes(150 * 1024 * 1024)).toBe('150 MB');
  });

  it('缺失或非法的发布时间返回空串', () => {
    expect(formatPublishedAt()).toBe('');
    expect(formatPublishedAt('')).toBe('');
    expect(formatPublishedAt('not-a-date')).toBe('');
  });

  it('合法发布时间按本地日期展示', () => {
    expect(formatPublishedAt('2026-11-20T00:00:00Z')).toBe(
      new Date('2026-11-20T00:00:00Z').toLocaleDateString('zh-CN')
    );
  });
});

describe('更新状态文案', () => {
  const base = {
    isChecking: false,
    isDownloading: false,
    isInstalling: false,
    hasUpdate: false,
    canAutoUpdate: true,
    isUpToDate: false,
    isNoRelease: false,
  };

  it('优先级跟随流程：检查中 > 下载中 > 安装中 > 有新版本', () => {
    expect(getUpdateStatusText({ ...base, isChecking: true, isDownloading: true })).toContain(
      '正在从 GitHub Releases 获取'
    );
    expect(
      getUpdateStatusText({
        ...base,
        hasUpdate: true,
        isDownloading: true,
        latestVersion: 'v0.7.1',
      })
    ).toContain('正在下载更新 v0.7.1');
    expect(getUpdateStatusText({ ...base, hasUpdate: true, isInstalling: true })).toContain(
      '正在重启应用完成更新'
    );
    expect(getUpdateStatusText({ ...base, hasUpdate: true, latestVersion: 'v0.7.1' })).toContain(
      '立即更新'
    );
    expect(getUpdateStatusText({ ...base, hasUpdate: true, canAutoUpdate: false })).toContain(
      '发布页'
    );
  });

  it('静态状态各自说清含义', () => {
    expect(getUpdateStatusText({ ...base, isUpToDate: true })).toContain('已是最新版本');
    expect(getUpdateStatusText({ ...base, isNoRelease: true })).toContain('还没有发布');
    expect(getUpdateStatusText(base)).toContain('尚未检查更新');
  });

  it('关于页用同一份状态文案', () => {
    expect(read('src/components/about/AboutView.tsx')).toContain('getUpdateStatusText(');
  });
});

describe('检查时间', () => {
  const now = new Date(2026, 10, 30, 14, 30).getTime();

  it('没有时间戳或时间戳非法时返回空串', () => {
    expect(formatCheckedAt(null, now)).toBe('');
    expect(formatCheckedAt(undefined, now)).toBe('');
    expect(formatCheckedAt(Number.NaN, now)).toBe('');
    expect(formatCheckedAt(0, now)).toBe('');
  });

  it('同一天只显示时刻，跨天补日期', () => {
    const sameDay = new Date(2026, 10, 30, 9, 5).getTime();
    expect(formatCheckedAt(sameDay, now)).toMatch(/^今天\s*\d{1,2}:\d{2}$/);
    const earlier = new Date(2026, 9, 29, 9, 5).getTime();
    expect(formatCheckedAt(earlier, now)).toMatch(/^10月29日\s*\d{1,2}:\d{2}$/);
  });
});

describe('关于页更新流程护栏', () => {
  it('关于页的「检查更新」就地检查，不再中转弹窗', () => {
    // 「关于」只保留设置页一个入口，props 由 App 装配给 SettingsSheet。
    // 写法容忍两种：JSX 属性 `onCheckUpdate={...}` 与对象字面量 `onCheckUpdate: ...`。
    const wiring = read('src/App.tsx');
    expect(wiring).toMatch(/onCheckUpdate\s*[:=]\s*\{?\s*updateChecker\.checkNow/);
    expect(wiring).not.toMatch(/onCheckUpdate\s*[:=]\s*\{?\s*updateChecker\.openPanel/);
  });

  it('关于页只暴露一键更新所需的动作，不再引导处理本地安装包', () => {
    const about = read('src/components/about/AboutView.tsx');
    for (const action of ['onStartDownload', 'onCancelDownload', 'onOpenRelease']) {
      expect(about).toContain(action);
    }
    for (const removed of ['onInstall', 'onOpenDownload', 'onRevealDownload', 'filePath']) {
      expect(about).not.toContain(removed);
    }
  });

  it('自动检查开关只在关于页出现', () => {
    expect(read('src/components/about/AboutView.tsx')).toContain('onToggleAutoCheck');
  });

  it('设置面板打开时抑制重复 Toast', () => {
    const app = read('src/App.tsx');
    // 「关于」是设置面板里的一个页签；面板打开时更新结果就地可见，不再叠一条 Toast。
    expect(app).toContain('isAboutActive: settingsEntry.open');
  });

  it('关于与更新只保留「设置 · 关于」一个表面', () => {
    // 2026-12-02 收口：删除整页 AboutView 分支与无引用的 UpdateModal。
    expect(read('src/components/layout/AppViews.tsx')).not.toContain('AboutView');
    expect(read('src/hooks/useMainViewNavigation.ts')).not.toContain("'about'");
    expect(read('src/App.tsx')).not.toContain("mainView === 'about'");
    expect(read('src/components/settings/SettingsView.tsx')).toContain('<AboutView {...about}');
  });

  it('更新日志是左栏独立页签，关于页不留入口也不重复时间线', () => {
    const settings = read('src/components/settings/SettingsView.tsx');
    // 页签集合已收口到 lib/settings/tabs 的单一事实源（useAppSetup 的落点校验也读它）
    const tabs = read('src/lib/settings/tabs.ts');
    expect(tabs).toMatch(
      /SETTINGS_TABS\s*=\s*\[\s*'general',\s*'cache',\s*'appearance',\s*'shortcuts',\s*'changelog',\s*'about',\s*\]\s*as const/
    );
    expect(settings).toContain("from '@/lib/settings/tabs'");
    expect(settings).toContain('<ChangelogView currentVersion={version}');
    expect(settings).toContain('<AboutView {...about} />');
    expect(settings).not.toContain('onOpenChangelog');
    expect(read('src/types/global.d.ts')).toMatch(
      /type SettingsTabPayload\s*=\s*'general'\s*\|\s*'cache'\s*\|\s*'appearance'\s*\|\s*'shortcuts'\s*\|\s*'changelog'\s*\|\s*'about'/
    );
    const about = read('src/components/about/AboutView.tsx');
    expect(about).not.toContain('onOpenChangelog');
    expect(about).not.toContain('查看更新日志');
    expect(about).not.toContain('<Section title="更新记录"');
  });
});

describe('常驻更新入口（替代提示框）', () => {
  it('只在检查到新版本时出现，点击直接一键更新，安装阶段显示「正在更新」', () => {
    const app = read('src/App.tsx');
    expect(app).toMatch(/\? '正在更新'/);
    // 没有新版本时返回 undefined，顶部不出现入口
    expect(app).toMatch(/if \(!hasUpdate && !isDownloading && !isFinalizing\) return undefined/);
    expect(app).toMatch(/checkResult\?\.status === 'available'/);
    // 有新版本时点击直接开始下载；下载中展示百分比与进度填充
    expect(app).toContain('updateChecker.startDownload');
    expect(app).toMatch(/progress: isDownloading \? download\.percent : undefined/);
    const hook = read('src/hooks/useUpdateChecker.ts');
    expect(hook).not.toContain('openDownloaded');
    expect(hook).not.toContain('revealDownloaded');
  });

  it('菜单「检查更新…」跳到设置 · 关于，而不是打开弹窗', () => {
    const menuEvents = read('src/hooks/useAppMenuEvents.ts');
    expect(menuEvents).toContain('onOpenUpdatePanel?.(onOpenUpdate)');
    expect(read('src/App.tsx')).toContain('onOpenUpdate: openUpdatePage');
    expect(read('src/components/layout/AppOverlays.tsx')).not.toContain('UpdateModal');
  });

  it('更新卡片包含一键更新、取消与发布页出口，不再有本地安装包步骤', () => {
    const about = read('src/components/about/AboutView.tsx');
    for (const label of ['立即更新', '取消下载', '前往发布页', '打开发布页']) {
      expect(about).toContain(label);
    }
    for (const removed of ['打开安装包', '在访达中显示', '重启以更新']) {
      expect(about).not.toContain(removed);
    }
    expect(about).toContain("new URL('../../../build/icon-source.svg', import.meta.url)");
  });
});

describe('设置以面板打开（P1-7）', () => {
  it('设置不再是整页视图，由 SettingsSheet 盖在图库上', () => {
    const app = read('src/App.tsx');
    expect(app).toContain('<SettingsSheet');
    expect(app).toContain('isOpen={settingsEntry.open}');
    expect(read('src/components/layout/AppViews.tsx')).not.toContain('SettingsView');
    expect(read('src/hooks/useMainViewNavigation.ts')).not.toContain("'settings'");
  });

  it('Esc 只收起面板，不把用户从当前整页视图带回图库', () => {
    const app = read('src/App.tsx');
    expect(app).toContain('onExitToLibrary: handleExitToLibrary');
    expect(app).toContain('if (settingsEntry.open) {');
  });
});
