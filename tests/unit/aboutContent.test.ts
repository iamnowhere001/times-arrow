import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ABOUT_CONTENT } from '@/lib/about/aboutContent';
import { LATEST_RELEASE, RELEASES } from '@/lib/about/changelogContent';

/**
 * 「关于与更新」页的内容护栏（v0.6.7）。
 *
 * 内容是以静态 TS 打包进 dist 的摘要（md 不在 build.files 白名单里，运行时读不到），
 * 所以最容易出的事故是「发了新版但忘了补更新记录」——这里用 package.json 的版本号守住。
 */
const ROOT = resolve(import.meta.dirname, '../..');
const read = (relative: string) => readFileSync(resolve(ROOT, relative), 'utf8');
const pkg = JSON.parse(read('package.json')) as { version: string };

const compare = (a: string, b: string): number => {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
};

describe('关于与更新日志内容', () => {
  it('更新日志第一条与 package.json 版本一致', () => {
    expect(LATEST_RELEASE.version).toBe(pkg.version);
  });

  it('更新日志按版本降序且不重复', () => {
    const versions = RELEASES.map((item) => item.version);
    expect(new Set(versions).size).toBe(versions.length);
    for (let i = 1; i < versions.length; i += 1) {
      expect(compare(versions[i - 1], versions[i])).toBeGreaterThan(0);
    }
  });

  it('每条更新记录都有日期与至少一条要点', () => {
    for (const release of RELEASES) {
      expect(release.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(release.highlights.length).toBeGreaterThan(0);
      for (const line of release.highlights) expect(line.trim().length).toBeGreaterThan(0);
    }
  });

  it('关于页不重复更新日志入口，逐版列表归左栏独立页签', () => {
    expect(ABOUT_CONTENT).not.toHaveProperty('releases');
    const about = read('src/components/about/AboutView.tsx');
    expect(about).not.toContain('<Section title="更新记录"');
    expect(about).not.toContain('查看更新日志');
    const changelog = read('src/components/about/ChangelogView.tsx');
    expect(changelog).toContain('RELEASES.map(');
    expect(changelog).not.toContain('window.electronAPI');
  });

  it('关于页不再展示迭代计划', () => {
    expect(ABOUT_CONTENT).not.toHaveProperty('roadmap');
    expect(read('src/components/about/AboutView.tsx')).not.toContain('迭代计划');
  });

  it('功能 / 特色 / 技巧 / 承诺都有标题与说明', () => {
    for (const group of [
      ABOUT_CONTENT.promises,
      ABOUT_CONTENT.features,
      ABOUT_CONTENT.highlights,
      ABOUT_CONTENT.tips,
    ]) {
      expect(group.length).toBeGreaterThan(0);
      for (const entry of group) {
        expect(entry.title.trim().length).toBeGreaterThan(0);
        expect(entry.description.trim().length).toBeGreaterThan(0);
      }
    }
  });

  it('关于页不直连 IPC，颜色只用语义令牌', () => {
    const source = read('src/components/about/AboutView.tsx');
    expect(source).not.toContain('window.electronAPI');
    // 十六进制色值会绕开主题令牌，深浅主题切换时必然穿帮
    expect(source).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
});
