import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * 侧栏信息架构护栏（P2 · 2026-11-20）。
 *
 * ROADMAP §1.1 点名批评旧侧栏按「实现模块」组织（视图 / 应用 / 图库与媒体类型 /
 * 个人整理与来源），新用户难以建立心智模型。重组为按用户任务命名的四组，
 * 并按使用频率排序。这里静态锁住分组名与顺序，防止日后又滑回模块命名。
 */
const source = readFileSync(resolve(process.cwd(), 'src/components/layout/Sidebar.tsx'), 'utf8');

describe('侧栏信息架构（静态断言）', () => {
  const groups = [...source.matchAll(/<section aria-label="([^"]+)"/g)].map((m) => m[1]);

  it('三组按用户任务命名，且按使用频率排序', () => {
    // 2026-11-30：快捷键 / 关于与更新收进「设置」模块，主侧栏不再有「帮助」组
    expect(groups).toEqual(['浏览', '回顾', '整理']);
  });

  it('不再使用按实现模块命名的旧组名', () => {
    for (const stale of ['视图', '应用', '图库与媒体类型', '个人整理与来源']) {
      expect(source).not.toContain(`aria-label="${stale}"`);
    }
  });

  it('每个分段标题都有 tooltip 说明其作用', () => {
    expect(source).toContain('title="按全部 / 收藏浏览照片"');
    expect(source).toContain('title="按时间线、地图或人物重新查看照片"');
    expect(source).toContain('title="按自己的规则把照片归组"');
  });

  it('重复照片属于「整理」而不是「回顾」（2026-12-02）', () => {
    // 它不让人重新看照片，而是决定哪些该删 —— 归在清理动作那一组
    const review = source.slice(
      source.indexOf('aria-label="回顾"'),
      source.indexOf('aria-label="整理"')
    );
    const organize = source.slice(source.indexOf('aria-label="整理"'), source.indexOf('</nav>'));
    expect(review).not.toContain('onCheckDuplicates');
    expect(organize).toContain('onCheckDuplicates');
    expect(organize).toContain('重复照片');
  });

  it('应用级入口收到底栏「设置」（2026-11-30 从「帮助」组迁出）', () => {
    const footer = source.slice(source.lastIndexOf('</nav>'));
    expect(footer).toContain('onOpenSettings');
    expect(footer).toContain('SettingsIcon');
    // 快捷键 / 关于 / 外观都在设置模块里，主侧栏不再直接持有
    expect(footer).not.toContain('onOpenShortcuts');
    expect(footer).not.toContain('onOpenAbout');
    expect(source).not.toContain('aria-label="帮助"');
  });

  it('「清空列表」是带文字的入口，落在「整理」组而不是底栏图标', () => {
    const organize = source.slice(source.indexOf('aria-label="整理"'), source.indexOf('</nav>'));
    expect(organize).toContain('onRequestReset');
    expect(organize).toContain('清空列表');
    // 底栏（</nav> 之后）只剩设置入口：破坏性操作不该出现在拇指区
    const footer = source.slice(source.lastIndexOf('</nav>'));
    expect(footer).not.toContain('onRequestReset');
    expect(footer).not.toContain('onOpenShortcuts');
  });

  it('重组不删入口：整页视图、筛选分类与标签仍然可达', () => {
    for (const prop of [
      'onSelectTimeline',
      'onSelectMap',
      'onCheckDuplicates',
      'onOpenSettings',
      'onSelectNav',
      'onSelectTag',
    ]) {
      expect(source).toContain(prop);
    }
  });
});
