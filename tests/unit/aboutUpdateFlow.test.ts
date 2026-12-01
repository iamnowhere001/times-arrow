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
    isDownloaded: false,
    canInstall: false,
    hasUpdate: false,
    isUpToDate: false,
    isNoRelease: false,
  };

  it('优先级跟随流程：检查中 > 下载中 > 已下载 > 有新版本', () => {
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
    ).toContain('正在下载更新包 v0.7.1');
    expect(
      getUpdateStatusText({ ...base, hasUpdate: true, isDownloaded: true, canInstall: true })
    ).toContain('安装并重启');
    expect(
      getUpdateStatusText({ ...base, hasUpdate: true, isDownloaded: true, canInstall: false })
    ).toContain('手动完成安装');
    expect(getUpdateStatusText({ ...base, hasUpdate: true })).toContain('发现新版本');
  });

  it('静态状态各自说清含义', () => {
    expect(getUpdateStatusText({ ...base, isUpToDate: true })).toContain('已是最新版本');
    expect(getUpdateStatusText({ ...base, isNoRelease: true })).toContain('还没有发布');
    expect(getUpdateStatusText(base)).toContain('尚未检查更新');
  });

  it('整页与弹窗共用同一份状态文案', () => {
    for (const file of [
      'src/components/about/AboutView.tsx',
      'src/components/modal/UpdateModal.tsx',
    ]) {
      expect(read(file)).toContain('getUpdateStatusText(');
    }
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
  it('整页的「检查更新」就地检查，不再中转弹窗', () => {
    // about 的 props 装配已抽到 AppViews（App 只做状态装配），因此扫这两个文件；
    // 写法也容忍两种：JSX 属性 `onCheckUpdate={...}` 与对象字面量 `onCheckUpdate: ...`。
    const wiring = [read('src/App.tsx'), read('src/components/layout/AppViews.tsx')].join('\n');
    expect(wiring).toMatch(/onCheckUpdate\s*[:=]\s*\{?\s*updateChecker\.checkNow/);
    expect(wiring).not.toMatch(/onCheckUpdate\s*[:=]\s*\{?\s*updateChecker\.openPanel/);
  });

  it('整页具备完整的下载与安装操作', () => {
    const about = read('src/components/about/AboutView.tsx');
    for (const action of [
      'onStartDownload',
      'onCancelDownload',
      'onOpenDownload',
      'onRevealDownload',
    ]) {
      expect(about).toContain(action);
    }
  });

  it('迭代计划只展示未发布版本，已发布内容交给更新记录', () => {
    const about = read('src/components/about/AboutView.tsx');
    expect(about).toMatch(/roadmap\.filter\(\(item\) => item\.status !== '已完成'\)/);
    expect(about).not.toContain('ABOUT_CONTENT.roadmap.map');
  });

  it('自动检查开关只在整页出现，菜单面板不重复', () => {
    const modal = read('src/components/modal/UpdateModal.tsx');
    expect(modal).not.toContain('onToggleAutoCheck');
    expect(modal).not.toContain('type="checkbox"');
    expect(read('src/components/about/AboutView.tsx')).toContain('onToggleAutoCheck');
  });

  it('关于页或设置模块在前台时抑制重复 Toast', () => {
    const app = read('src/App.tsx');
    // 设置模块内含「关于」子页，更新检查在那里同样就地可见
    expect(app).toContain("isAboutActive: mainView === 'about' || mainView === 'settings'");
  });
});

describe('下载完成后的重启提示', () => {
  it('校验通过的 zip 弹出常驻「重启」主操作，点击直接安装', () => {
    const hook = read('src/hooks/useUpdateChecker.ts');
    expect(hook).toContain("showToast('新版本就绪，重启打开', 'success', {");
    expect(hook).toMatch(/label: '重启',[\s\S]*?onClick: install,[\s\S]*?prominent: true/);
  });

  it('Toast 主操作按钮有独立强调样式，次级操作保持原样', () => {
    const toast = read('src/components/common/Toast.tsx');
    expect(toast).toContain('action.prominent');
    expect(toast).toContain('var(--accent-contrast)');
    expect(read('src/types/toast.ts')).toContain('prominent?: boolean');
  });
});
