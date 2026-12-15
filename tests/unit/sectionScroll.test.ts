import { describe, expect, it } from 'vitest';
import { isScrolledToBottom, pickActiveSection, type SectionAnchor } from '@/lib/ui/sectionScroll';

/**
 * 详情面板分区联动：滚动位置 → 当前分区。
 *
 * 断言的是规则本身，不是像素：判定线以上（top 更小）的分区里取最后一个。
 */
describe('详情面板分区联动', () => {
  const anchors: SectionAnchor[] = [
    { key: 'info', top: -180 },
    { key: 'tags', top: -20 },
    { key: 'ai', top: 240 },
  ];

  it('取最后一个越过判定线的分区', () => {
    expect(pickActiveSection(anchors, 12, false)).toBe('tags');
    expect(pickActiveSection(anchors, -60, false)).toBe('info');
    expect(pickActiveSection(anchors, 400, false)).toBe('ai');
  });

  it('一个都没越过时点亮第一项，不返回空串', () => {
    const untouched: SectionAnchor[] = [
      { key: 'info', top: 40 },
      { key: 'tags', top: 300 },
    ];
    expect(pickActiveSection(untouched, 12, false)).toBe('info');
  });

  it('滚到底时点亮末段（末段常常不足一屏）', () => {
    expect(pickActiveSection(anchors, 12, true)).toBe('ai');
  });

  it('没有分区时返回空串', () => {
    expect(pickActiveSection([], 12, false)).toBe('');
    expect(pickActiveSection([], 12, true)).toBe('');
  });

  it('内容不足一屏不算「滚到底」：不滚也点亮第一段，而不是末段', () => {
    // 详情面板打开一张信息很少的照片时，正文往往整屏放得下。
    // 此前 atBottom 的算式 0 + 500 >= 500 恒真，导航一打开就亮「AI 分析」。
    const untouched: SectionAnchor[] = [
      { key: 'info', top: 44 },
      { key: 'tags', top: 320 },
      { key: 'ai', top: 460 },
    ];
    const atBottom = isScrolledToBottom(0, 500, 500);
    expect(atBottom).toBe(false);
    expect(pickActiveSection(untouched, 56, atBottom)).toBe('info');
  });

  it('「是否到底」只在真的可滚动时成立', () => {
    // 不可滚动：没有底部可言
    expect(isScrolledToBottom(0, 500, 500)).toBe(false);
    expect(isScrolledToBottom(0, 500, 501)).toBe(false);
    // 可滚动：未到底 / 到底
    expect(isScrolledToBottom(0, 500, 1200)).toBe(false);
    expect(isScrolledToBottom(600, 500, 1200)).toBe(false);
    expect(isScrolledToBottom(700, 500, 1200)).toBe(true);
    expect(isScrolledToBottom(712, 500, 1200)).toBe(true);
  });
});
