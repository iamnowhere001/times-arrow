import { describe, expect, it } from 'vitest';
import { pickActiveSection, type SectionAnchor } from '@/lib/ui/sectionScroll';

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
});
