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

  it('四组按用户任务命名，且按使用频率排序', () => {
    // 2026-12-02：文件夹上移为「位置」，浏览拆成「照片」与「视图」，
    // 整理组承载挑片 / 去重 / 标签与相簿。
    expect(groups).toEqual(['位置', '照片', '视图', '整理']);
  });

  it('不再使用按实现模块命名的旧组名', () => {
    for (const stale of ['应用', '图库与媒体类型', '个人整理与来源']) {
      expect(source).not.toContain(`aria-label="${stale}"`);
    }
  });

  it('每个分段标题都有 tooltip 说明其作用', () => {
    expect(source).toContain('title="打开或拖入的文件夹；点文件夹收窄范围，箭头展开子目录"');
    expect(source).toContain('title="按全部、收藏或媒体类型浏览照片"');
    expect(source).toContain('title="按时间线、地图或人物重新查看照片"');
    // 手动相簿与智能相簿各自说清区别：前者是「放进去才在」，后者是「符合条件就进来」
    expect(source).toContain('title="手动相簿：放进去的照片才在里面，图库变化不会自动增删"');
    expect(source).toContain('title="按自己的规则把照片归组：新照片符合条件会自动进来"');
  });

  it('手动相簿与智能相簿是两个并列分段，各自有自己的新建入口', () => {
    // 语义混在一起是这一批最需要避免的事：两者名字都叫「相簿」，行为却相反
    expect(source).toContain('onRequestCreateManualAlbum');
    expect(source).toContain('onRequestSaveAlbum');
    expect(source).toContain('manualAlbums.map');
    expect(source).toContain('albums.map');
  });

  it('位置是侧栏第一组：文件夹树从「整理」上移（2026-12-02）', () => {
    const position = source.slice(
      source.indexOf('aria-label="位置"'),
      source.indexOf('aria-label="照片"')
    );
    expect(position).toContain('<FolderTree');
    expect(position).toContain('onSelectFolder');
  });

  it('重复照片与挑片都属于「整理」而不是「视图」', () => {
    // 它们不让人重新看照片，而是决定哪些该删 / 该留
    const views = source.slice(
      source.indexOf('aria-label="视图"'),
      source.indexOf('aria-label="整理"')
    );
    const organize = source.slice(source.indexOf('aria-label="整理"'), source.indexOf('</nav>'));
    expect(views).not.toContain('onCheckDuplicates');
    expect(views).not.toContain('onStartCulling');
    expect(organize).toContain('onCheckDuplicates');
    expect(organize).toContain('重复照片');
    expect(organize).toContain('onStartCulling');
    expect(organize).toContain('挑片');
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
      'onStartCulling',
      'onSelectFolder',
      'onOpenSettings',
      'onSelectNav',
      'onSelectTag',
    ]) {
      expect(source).toContain(prop);
    }
  });
});

/**
 * 挑片入口收敛（2026-12-03）：原先侧栏、顶栏、情境条选中态与未选中态、
 * 菜单、C 键共 6 个通用入口，其中顶栏与情境条未选中态同一时刻重复出现。
 * 常驻入口只留侧栏 / 菜单 / C 键，情境条只在有选择时给「从这张开始」。
 */
describe('挑片入口收敛（静态断言）', () => {
  const read = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8');
  const toolbar = read('src/components/layout/Toolbar.tsx');
  const contextBar = read('src/components/layout/ContextBar.tsx');

  it('顶栏不再常驻挑片按钮', () => {
    expect(toolbar).not.toContain('onStartCulling');
    expect(toolbar).not.toContain('aria-label="挑片"');
  });

  it('情境条只在选中态保留一个挑片入口', () => {
    expect(contextBar.match(/onClick=\{onStartCulling\}/g)).toHaveLength(1);
    expect(contextBar.indexOf('onClick={onStartCulling}')).toBeGreaterThan(
      contextBar.indexOf('inSelectMode')
    );
  });

  it('侧栏、菜单与 C 键入口仍在', () => {
    expect(source).toContain('onStartCulling');
    expect(read('electron/main/menu.cjs')).toContain("label: '挑片…'");
    expect(read('src/hooks/useKeyboardShortcuts.ts')).toContain('onStartCulling()');
  });
});

/** 导入入口归位（2026-12-03）：顶栏只留方位与视图设置，侧栏顶带放裸图标。 */
describe('导入入口归位（静态断言）', () => {
  const read = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8');

  it('导入图标在侧栏顶带的更新槽位右边，导航区不再放大按钮', () => {
    const topStrip = source.slice(
      source.indexOf('app-drag flex h-10'),
      source.indexOf('<div className="relative min-h-0 flex-1">')
    );
    expect(topStrip).toContain('onClick={onImport}');
    expect(topStrip).toContain('app-no-drag');
    expect(topStrip.indexOf('onClick={onImport}')).toBeGreaterThan(
      topStrip.indexOf('{updatePill && <UpdatePill')
    );
    const nav = source.slice(source.indexOf('<nav'), source.indexOf('</nav>'));
    expect(nav).not.toContain('onImport');
    expect(source).toContain('aria-label="导入图片或文件夹"');
  });

  it('顶栏不再持有导入按钮及其私有组件', () => {
    const toolbar = read('src/components/layout/Toolbar.tsx');
    expect(toolbar).not.toContain('onImport');
    expect(toolbar).not.toContain('FolderPlusIcon');
    expect(toolbar).not.toContain('ActionButton');
  });

  it('App 只把 handleImport 接到侧栏', () => {
    const app = read('src/App.tsx');
    expect(app.match(/onImport=\{handleImport\}/g)).toHaveLength(1);
    expect(app).toContain('onImport={handleImport}');
  });
});
