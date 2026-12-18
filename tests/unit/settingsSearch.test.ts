import { describe, expect, it } from 'vitest';
import {
  SETTINGS_NAV_GROUPS,
  SETTINGS_TABS,
  SETTINGS_TAB_LABELS,
  isSettingsTab,
} from '@/lib/settings/tabs';
import { SETTINGS_SEARCH_ENTRIES, searchSettings } from '@/lib/settings/search';
import { countShortcutMatches, filterShortcutGroups } from '@/lib/settings/shortcuts';
import { resolveRadioNav } from '@/lib/settings/radioNav';

/**
 * 设置模块的纯逻辑护栏。
 *
 * 这里守三件容易静默坏掉的事：
 * 1. 页签集合、导航分组与搜索索引互相对得上（少一个页签，方向键会跳过它，
 *    搜索会把它变成「找不到」）；
 * 2. 搜索能按多词与拼音命中（整句子串匹配曾让「备份 快照」「beifen」都零结果）；
 * 3. 快捷键筛选认识符号键位的英文 / 中文别名（⌘ → cmd / command）。
 */

describe('设置页签单一事实源', () => {
  it('六个页签、显示名齐全', () => {
    expect([...SETTINGS_TABS]).toEqual([
      'general',
      'cache',
      'appearance',
      'shortcuts',
      'changelog',
      'about',
    ]);
    for (const tab of SETTINGS_TABS) {
      expect(SETTINGS_TAB_LABELS[tab]).toBeTruthy();
    }
  });

  it('导航分组覆盖全部页签，顺序与页签顺序一致', () => {
    const flat = SETTINGS_NAV_GROUPS.flatMap((group) => group.items);
    expect(flat).toEqual([...SETTINGS_TABS]);
    expect(new Set(flat).size).toBe(flat.length);
  });

  it('落点校验接受全部六个页签（含缓存管理与更新日志）并拒绝未知值', () => {
    for (const tab of SETTINGS_TABS) expect(isSettingsTab(tab)).toBe(true);
    expect(isSettingsTab('cache')).toBe(true);
    expect(isSettingsTab('changelog')).toBe(true);
    expect(isSettingsTab('unknown')).toBe(false);
    expect(isSettingsTab(null)).toBe(false);
    expect(isSettingsTab({})).toBe(false);
  });
});

describe('设置搜索索引', () => {
  it('索引里的页签都真实存在，且每个页签至少有一条可搜索项', () => {
    const tabsInIndex = new Set(SETTINGS_SEARCH_ENTRIES.map((entry) => entry.tab));
    for (const entry of SETTINGS_SEARCH_ENTRIES) {
      expect(SETTINGS_TABS).toContain(entry.tab);
      expect(entry.label.trim()).not.toBe('');
      expect(entry.keywords.trim()).not.toBe('');
    }
    for (const tab of SETTINGS_TABS) expect(tabsInIndex.has(tab)).toBe(true);
  });

  it('空查询不返回任何项', () => {
    expect(searchSettings('')).toEqual([]);
    expect(searchSettings('   ')).toEqual([]);
  });

  it('单词命中标签、说明或关键词，且不区分大小写', () => {
    expect(searchSettings('备份').map((e) => e.label)).toContain('数据与备份');
    expect(searchSettings('AI').map((e) => e.label)).toContain('AI 分析');
    expect(searchSettings('DEEPSEEK').map((e) => e.label)).toContain('AI 分析');
    expect(searchSettings('透明度').map((e) => e.label)).toContain('减少透明度');
  });

  it('多词按 AND 匹配：每个词都要命中同一条目', () => {
    const both = searchSettings('备份 快照').map((e) => e.label);
    expect(both).toContain('数据与备份');
    expect(both).not.toContain('主题模式');
    // 一个命中、一个不命中 → 无结果
    expect(searchSettings('备份 主题')).toEqual([]);
    // 词序无关
    expect(searchSettings('快照 备份')).toEqual(searchSettings('备份 快照'));
  });

  it('支持拼音全拼与首字母', () => {
    expect(searchSettings('beifen').map((e) => e.label)).toContain('数据与备份');
    expect(searchSettings('huancun').map((e) => e.label)).toContain('缓存管理');
    expect(searchSettings('ztms').map((e) => e.label)).toContain('主题模式');
    expect(searchSettings('kuaijie').map((e) => e.label)).toContain('快捷键');
  });

  it('无命中时返回空数组', () => {
    expect(searchSettings('不存在的设置项')).toEqual([]);
  });
});

describe('快捷键筛选', () => {
  it('空查询返回完整清单，count 为 0', () => {
    const all = filterShortcutGroups('');
    expect(all.length).toBeGreaterThan(0);
    expect(countShortcutMatches('')).toBe(0);
  });

  it('认识符号键位的英文 / 中文别名', () => {
    // ⌘ + A 全选：用 cmd / command 都能搜到
    expect(countShortcutMatches('cmd a')).toBeGreaterThan(0);
    expect(countShortcutMatches('command')).toBeGreaterThan(0);
    expect(countShortcutMatches('shift')).toBeGreaterThan(0);
    // Space 既认英文也认「空格」
    expect(countShortcutMatches('空格')).toBeGreaterThan(0);
  });

  it('多词 AND 过滤，结果与计数一致', () => {
    const groups = filterShortcutGroups('cmd 全选');
    const rows = groups.flatMap((group) => group.rows);
    expect(rows.some((row) => row.desc.includes('全选当前视图'))).toBe(true);
    expect(countShortcutMatches('cmd 全选')).toBe(rows.length);
    expect(filterShortcutGroups('zzzz-不存在')).toEqual([]);
    expect(countShortcutMatches('zzzz-不存在')).toBe(0);
  });
});

describe('单选卡片方向键走法', () => {
  it('左右 / 上下循环移动，Home / End 到首尾', () => {
    expect(resolveRadioNav(0, 'ArrowRight', 3)).toBe(1);
    expect(resolveRadioNav(2, 'ArrowRight', 3)).toBe(0);
    expect(resolveRadioNav(0, 'ArrowLeft', 3)).toBe(2);
    expect(resolveRadioNav(1, 'ArrowDown', 2)).toBe(0);
    expect(resolveRadioNav(1, 'ArrowUp', 2)).toBe(0);
    expect(resolveRadioNav(1, 'Home', 3)).toBe(0);
    expect(resolveRadioNav(0, 'End', 3)).toBe(2);
  });

  it('不归本组处理的键返回 -1；空组返回 -1', () => {
    expect(resolveRadioNav(0, 'Enter', 3)).toBe(-1);
    expect(resolveRadioNav(0, 'Tab', 3)).toBe(-1);
    expect(resolveRadioNav(0, 'ArrowRight', 0)).toBe(-1);
  });
});
