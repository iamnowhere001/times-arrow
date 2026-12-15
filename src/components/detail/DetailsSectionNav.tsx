import React, { useCallback, useEffect, useState } from 'react';
import { isScrolledToBottom, pickActiveSection, type SectionAnchor } from '@/lib/ui/sectionScroll';

/** 详情正文里的一个分区：`key` 必须与正文节点的 `data-details-section` 一致 */
export interface DetailSection {
  key: string;
  label: string;
}

interface DetailsSectionNavProps {
  sections: DetailSection[];
  /** 正文的滚动容器：导航只观察它，不接管页面滚动 */
  scrollRef: React.RefObject<HTMLDivElement | null>;
  /** 切图后把高亮复位到第一段（正文同时滚回顶部） */
  resetKey: string;
}

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * 详情面板的分区导航。
 *
 * 预览固定以后，正文只剩一个很矮的滚动窗口，「标签」「AI 分析」很容易被推到
 * 视线之外。这里给一条常驻的分区索引：点击跳到对应段落，滚动时反向同步高亮。
 *
 * 它只是同一份内容的第二个入口 —— 不切换内容、不隐藏段落，所以不用 tab 语义，
 * 而用 `aria-current` 表示「正在看这一段」：屏幕阅读器读到的是「标签，当前」，
 * 而不是「标签，第 2 个标签页」。
 */
export const DetailsSectionNav: React.FC<DetailsSectionNavProps> = ({
  sections,
  scrollRef,
  resetKey,
}) => {
  const [activeKey, setActiveKey] = useState(sections[0]?.key ?? '');

  useEffect(() => {
    setActiveKey(sections[0]?.key ?? '');
  }, [resetKey, sections]);

  useEffect(() => {
    const container = scrollRef.current;
    if (!container) return;

    // 滚动事件按帧合并：一帧内多次滚动只量一次布局，避免读写交替触发重排
    let frame = 0;
    const measure = () => {
      frame = 0;
      const nodes = Array.from(container.querySelectorAll<HTMLElement>('[data-details-section]'));
      if (nodes.length === 0) return;
      const line = container.getBoundingClientRect().top + 12;
      const anchors: SectionAnchor[] = nodes.map((node) => ({
        key: node.dataset.detailsSection ?? '',
        top: node.getBoundingClientRect().top,
      }));
      const atBottom = isScrolledToBottom(
        container.scrollTop,
        container.clientHeight,
        container.scrollHeight
      );
      setActiveKey(pickActiveSection(anchors, line, atBottom));
    };
    const onScroll = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(measure);
    };

    measure();
    container.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      container.removeEventListener('scroll', onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [scrollRef, sections]);

  const jumpTo = useCallback(
    (key: string) => {
      const target = scrollRef.current?.querySelector<HTMLElement>(
        `[data-details-section="${key}"]`
      );
      if (!target) return;
      // 平滑滚动由 JS 发起，CSS 里的 reduced-motion 覆盖管不到 behavior，得在这里让一步
      target.scrollIntoView({
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
        block: 'start',
      });
      // 先点亮再滚：点击与反馈之间不留那一段滚动时间
      setActiveKey(key);
    },
    [scrollRef]
  );

  return (
    // 左右内距与按钮内距相加等于正文的 p-5（20px）：标题、分区、正文条目左缘对齐
    <nav
      aria-label="详情分区"
      className="relative flex h-10 shrink-0 items-stretch gap-0.5 border-b border-[var(--border-subtle)] px-2.5"
    >
      {sections.map((section) => {
        const isActive = section.key === activeKey;
        return (
          <button
            key={section.key}
            type="button"
            onClick={() => jumpTo(section.key)}
            aria-current={isActive ? 'true' : undefined}
            className={`relative flex items-center px-2.5 text-caption font-medium transition-colors duration-150 ${
              isActive
                ? 'text-[var(--text-primary)]'
                : 'text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]'
            }`}
          >
            {section.label}
            {/* 指示线贴在与导航同一条发丝线上，切换只做透明度过渡，不做滑动。
                左右各让 10px，正好等于按钮的 px-2.5 —— 线宽因此严格等于文字宽度，
                否则两字分区会拖着一条比字宽出去一圈的下划线，看着像没对齐 */}
            <span
              aria-hidden="true"
              className={`absolute inset-x-2.5 bottom-0 h-[2px] rounded-full bg-[var(--accent-blue)] transition-opacity duration-200 ${
                isActive ? 'opacity-100' : 'opacity-0'
              }`}
            />
          </button>
        );
      })}
    </nav>
  );
};
