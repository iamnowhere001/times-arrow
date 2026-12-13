import { beforeEach, describe, expect, it } from 'vitest';
import {
  analyzeSearchDraft,
  applySearchSuggestion,
  recentSearchTerms,
  recordSearchTerm,
  resetSearchHistory,
} from '@/lib/filter/searchSuggest';

/**
 * 搜索建议层：语法教学、值补全、未知前缀暴露。
 *
 * 这里只测纯函数。下拉怎么画、键盘怎么走属于组件行为，
 * 但「补全后输入框变成什么」必须在这一层钉住 —— 否则用户按 Enter 得到一个拼错的词。
 */

const CAMERAS = ['Apple iPhone 15 Pro', 'Canon EOS R6', 'FUJIFILM X-T5'];

const labels = (draft: string, options = {}) =>
  analyzeSearchDraft(draft, { cameras: CAMERAS, history: [], ...options }).suggestions.map(
    (item) => item.label
  );

describe('搜索建议（analyzeSearchDraft）', () => {
  beforeEach(() => resetSearchHistory());

  it('空输入就教两个条件，且都填了可应用的目标', () => {
    const { suggestions } = analyzeSearchDraft('', { cameras: CAMERAS, history: [] });
    expect(labels('')).toContain('camera:');
    expect(labels('')).toContain('2024-06');
    const cameraPrefix = suggestions.find((item) => item.id === 'camera-prefix');
    expect(cameraPrefix?.insert).toBe('camera:');
    // 日期只是说明：点了不该往输入框里塞一个假日期
    expect(suggestions.find((item) => item.id === 'date-teaching')?.insert).toBeUndefined();
  });

  it('冒号后按库里的机型补全，含空格的机型加引号', () => {
    const { suggestions } = analyzeSearchDraft('camera:', { cameras: CAMERAS, history: [] });
    expect(suggestions.map((item) => item.label)).toEqual(CAMERAS);
    expect(suggestions.find((item) => item.label === 'Canon EOS R6')?.insert).toBe(
      'camera:"Canon EOS R6"'
    );
    expect(suggestions.find((item) => item.label === 'FUJIFILM X-T5')?.insert).toBe(
      'camera:"FUJIFILM X-T5"'
    );
  });

  it('已输入的值用来过滤机型，且不区分大小写', () => {
    const result = analyzeSearchDraft('camera:iph', { cameras: CAMERAS, history: [] });
    expect(result.suggestions.map((item) => item.label)).toEqual(['Apple iPhone 15 Pro']);
  });

  it('机型一个都没匹配时不留空面板，而是说明这里要填什么', () => {
    const result = analyzeSearchDraft('camera:sony', { cameras: CAMERAS, history: [] });
    expect(result.suggestions).toHaveLength(1);
    expect(result.suggestions[0].id).toBe('camera-prefix-hint');
    expect(result.suggestions[0].insert).toBe('camera:');
  });

  it('未知前缀被显式暴露，而不是悄悄当成关键词', () => {
    const result = analyzeSearchDraft('tag:海边', { cameras: CAMERAS, history: [] });
    expect(result.unknownPrefix).toBe('tag');
    expect(result.suggestions[0].label).toContain('不是搜索条件');
    expect(result.suggestions[0].insert).toBeUndefined();
  });

  it('四位数年份提示补月份', () => {
    const result = analyzeSearchDraft('2024', { cameras: CAMERAS, history: [] });
    expect(result.suggestions.map((item) => item.label)).toContain('2024-06');
  });

  it('半截前缀补全成 camera:', () => {
    const result = analyzeSearchDraft('cam', { cameras: CAMERAS, history: [] });
    expect(result.suggestions.some((item) => item.id === 'camera-prefix')).toBe(true);
  });

  it('历史只在词的开头出现，且排在条件提示之后', () => {
    const result = analyzeSearchDraft('', { cameras: CAMERAS, history: ['海边', '2024-06'] });
    const kinds = result.suggestions.map((item) => item.kind);
    expect(kinds.indexOf('prefix')).toBeLessThan(kinds.indexOf('history'));
    expect(result.suggestions.map((item) => item.label)).toContain('海边');
  });

  it('limit 截断候选数量', () => {
    const result = analyzeSearchDraft('camera:', { cameras: CAMERAS, history: [], limit: 2 });
    expect(result.suggestions).toHaveLength(2);
  });
});

describe('应用候选（applySearchSuggestion）', () => {
  it('只替换正在输入的那个词，前面的条件原样保留', () => {
    const suggestion = analyzeSearchDraft('camera:', { cameras: CAMERAS, history: [] })
      .suggestions[0];
    const next = applySearchSuggestion('2024-06 camera:', suggestion);
    expect(next).toBe('2024-06 camera:"Apple iPhone 15 Pro" ');
  });

  it('前缀补全不补空格，用户还要继续填值', () => {
    const suggestion = { id: 'p', kind: 'prefix' as const, label: 'camera:', insert: 'camera:' };
    expect(applySearchSuggestion('', suggestion)).toBe('camera:');
  });

  it('历史项替换整段输入，而不是只换最后一个词', () => {
    const suggestion = { id: 'h', kind: 'history' as const, label: '海边', insert: '海边' };
    expect(applySearchSuggestion('随手打的一半', suggestion)).toBe('海边');
  });

  it('不可应用的说明项原样返回', () => {
    const suggestion = { id: 'd', kind: 'date' as const, label: '2024-06' };
    expect(applySearchSuggestion('2024', suggestion)).toBe('2024');
  });
});

describe('会话内搜索历史', () => {
  beforeEach(() => resetSearchHistory());

  it('最新在前、去重、忽略空白', () => {
    recordSearchTerm('海边');
    recordSearchTerm('   ');
    recordSearchTerm('2024-06');
    recordSearchTerm('海边');
    expect(recentSearchTerms()).toEqual(['海边', '2024-06']);
  });

  it('上限 8 条，超出的从尾部淘汰', () => {
    for (let index = 0; index < 12; index += 1) recordSearchTerm(`词${index}`);
    const terms = recentSearchTerms();
    expect(terms).toHaveLength(8);
    expect(terms[0]).toBe('词11');
  });
});
