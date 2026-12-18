import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * 侧栏信息架构护栏（P2 · 2026-11-20；2026-12-05 适配组件拆分）。
 *
 * ROADMAP §1.1 点名批评旧侧栏按「实现模块」组织（视图 / 应用 / 图库与媒体类型 /
 * 个人整理与来源），新用户难以建立心智模型。重组为按用户任务命名的四组，
 * 并按使用频率排序。这里静态锁住分组名与顺序，防止日后又滑回模块命名。
 *
 * 2026-12-05 的改动与理由：`Sidebar.tsx` 从一个 1363 行的整块拆成外壳 +
 * 四个 section 组件后，「分组名与顺序」这层语义落到两个地方——**顺序**由
 * `Sidebar.tsx` 里四个组件的使用顺序决定，**内容归属**由各 section 文件自己决定。
 * 因此断言从「读单个文件的 aria-label 出现顺序」改为「读外壳 × 四个文件」。
 * 这不是放宽：原先读源码字符串实际锁的是**文件内文本位置**，与用户看到的分组顺序
 * 只是恰好一致；现在直接锁组件顺序，反而更贴近事实。
 */
const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

const sidebar = read('src/components/layout/Sidebar.tsx');
const sections = {
  location: read('src/components/layout/sidebar/LocationSection.tsx'),
  photo: read('src/components/layout/sidebar/PhotoSection.tsx'),
  view: read('src/components/layout/sidebar/ViewSection.tsx'),
  organize: read('src/components/layout/sidebar/OrganizeSection.tsx'),
};
/** 四组内容拼起来：用于「入口不能丢」「旧组名不能再出现」这类跨组断言 */
const sectionContent = Object.values(sections).join('\n');
const allSidebar = `${sidebar}\n${sectionContent}`;

describe('侧栏信息架构（静态断言）', () => {
  it('四组按用户任务命名，且按使用频率排序', () => {
    // 2026-12-02：文件夹上移为「位置」，浏览拆成「照片」与「视图」，
    // 整理组承载挑片 / 去重 / 标签与相簿。
    // 顺序 = 外壳里四个组件的使用顺序；组名 = 各 section 自己的 aria-label。
    const order = ['LocationSection', 'PhotoSection', 'ViewSection', 'OrganizeSection'].map(
      (name) => sidebar.indexOf(`<${name}`)
    );
    expect(order.every((index) => index > 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));

    expect(sections.location).toContain('aria-label="位置"');
    expect(sections.photo).toContain('aria-label="照片"');
    expect(sections.view).toContain('aria-label="视图"');
    expect(sections.organize).toContain('aria-label="整理"');
  });

  it('不再使用按实现模块命名的旧组名', () => {
    for (const stale of ['应用', '图库与媒体类型', '个人整理与来源']) {
      expect(allSidebar).not.toContain(`aria-label="${stale}"`);
    }
  });

  it('每个分段标题都有 tooltip 说明其作用', () => {
    expect(sections.location).toContain(
      'title="打开或拖入的文件夹；点文件夹收窄范围，箭头展开子目录"'
    );
    expect(sections.photo).toContain('title="按全部、收藏或媒体类型浏览照片"');
    expect(sections.view).toContain('title="按时间线、地图或人物重新查看照片"');
    // 手动相簿与智能相簿各自说清区别：前者是「放进去才在」，后者是「符合条件就进来」
    expect(sections.organize).toContain(
      'title="手动相簿：放进去的照片才在里面，图库变化不会自动增删"'
    );
    expect(sections.organize).toContain('title="按自己的规则把照片归组：新照片符合条件会自动进来"');
  });

  it('手动相簿与智能相簿是两个并列分段，各自有自己的新建入口', () => {
    // 语义混在一起是这一批最需要避免的事：两者名字都叫「相簿」，行为却相反
    expect(sections.organize).toContain('onRequestCreateManualAlbum');
    expect(sections.organize).toContain('onRequestSaveAlbum');
    expect(sections.organize).toContain('manualAlbums.map');
    expect(sections.organize).toContain('albums.map');
  });

  it('位置是侧栏第一组：文件夹树从「整理」上移（2026-12-02）', () => {
    // 位置组的内容在 LocationSection，顺序由外壳断言（见本文件第一条）
    expect(sections.location).toContain('<FolderTree');
    expect(sections.location).toContain('onSelectFolder');
  });

  it('重复照片与挑片都属于「整理」而不是「视图」', () => {
    // 它们不让人重新看照片，而是决定哪些该删 / 该留
    expect(sections.view).not.toContain('onCheckDuplicates');
    expect(sections.view).not.toContain('onStartCulling');
    expect(sections.organize).toContain('onCheckDuplicates');
    expect(sections.organize).toContain('重复照片');
    expect(sections.organize).toContain('onStartCulling');
    expect(sections.organize).toContain('挑片');
  });

  it('应用级入口收到底栏「设置」（2026-11-30 从「帮助」组迁出）', () => {
    const footer = sidebar.slice(sidebar.lastIndexOf('</nav>'));
    expect(footer).toContain('onOpenSettings');
    expect(footer).toContain('SettingsIcon');
    // 快捷键 / 关于 / 外观都在设置模块里，主侧栏不再直接持有
    expect(footer).not.toContain('onOpenShortcuts');
    expect(footer).not.toContain('onOpenAbout');
    expect(allSidebar).not.toContain('aria-label="帮助"');
  });

  it('「清空列表」不再占侧栏行，入口留在文件菜单与右键', () => {
    expect(allSidebar).not.toContain('onRequestReset');
    expect(sections.organize).not.toContain('清空列表');
    // 底栏（</nav> 之后）只剩设置入口：破坏性操作不该出现在拇指区
    const footer = sidebar.slice(sidebar.lastIndexOf('</nav>'));
    expect(footer).not.toContain('onRequestReset');
    expect(footer).not.toContain('onOpenShortcuts');

    expect(read('electron/main/menu.cjs')).toContain("label: '清空照片列表…'");
    expect(read('electron/main/menu.cjs')).toContain("win.send('menu-command', 'clear-list')");
    expect(read('src/App.tsx')).toContain("case 'clear-list':");
    expect(read('src/lib/contextMenuActions.ts')).toContain("label: '清空照片列表'");
  });

  it('重组不删入口：整页视图、筛选分类与标签仍然可达', () => {
    // 入口是「外壳传给某个 section」的 prop，或 section 内直接使用；
    // 拆文件后不能再只看一个文件，因此断言拼接后的整体。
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
      expect(allSidebar).toContain(prop);
    }
  });
});

/**
 * 位置来源行的右侧动作（2026-12-06）：重扫 / 移除在 hover 与键盘 focus-within
 * 时都会出现，计数与不可用警告必须按同样的条件让位。此前只处理了 hover，
 * 键盘走到展开箭头时数字会被按钮压住，长文件夹名也会被盖住。
 */
/**
 * 媒体分类并入照片组（2026-12-10）：自拍 / 实况 / 截屏此前从折叠标题里放出，
 * 但仍以「智能分类」小标题与分隔线单独占一段。现在六类入口同属「照片」，
 * 不再有二级标题；选中态由行本身高亮，不需要标题旁的蓝点补方位。
 */
describe('媒体分类并入照片组（静态断言）', () => {
  const photo = sections.photo;

  it('照片分组不再持有折叠状态、二级标题、分隔线与蓝点', () => {
    expect(photo).not.toMatch(
      /useState|useEffect|DisclosureLabel|onToggle|setIsSmartOpen|GROUP_DIVIDER|智能分类|smartActive|bg-\[var\(--accent-blue\)\]/
    );
    expect(photo).not.toContain('点开查看');
  });

  it('六类照片入口同属一组，直接渲染', () => {
    expect(photo.match(/photoItems\.map/g)).toHaveLength(1);
    expect(photo.match(/<ul className="space-y-0\.5">/g)).toHaveLength(1);
    for (const id of ['all', 'favorites', 'videos', 'selfies', 'livePhotos', 'screenshots']) {
      expect(photo).toContain(`id: '${id}'`);
    }
    for (const label of ['所有照片', '收藏夹', '视频', '自拍', '实况照片', '截屏']) {
      expect(photo).toContain(`label: '${label}'`);
    }
  });
});

describe('位置来源行动作区（静态断言）', () => {
  const folderTree = read('src/components/layout/FolderTree.tsx');

  it('计数与不可用警告在按钮出现时同步隐藏', () => {
    const hide = 'group-hover/source:opacity-0 group-focus-within/source:opacity-0';
    expect(folderTree).toContain(`const SOURCE_META_HIDE = '${hide}';`);
    // 一次给不可用警告，一次给普通来源的计数；不能只修其中一条分支
    expect(folderTree.match(/\$\{SOURCE_META_HIDE\}/g)).toHaveLength(2);
  });

  it('长文件夹名在按钮出现时给操作区让位', () => {
    const reserve = 'group-hover/source:pr-14 group-focus-within/source:pr-14';
    expect(folderTree).toContain(`const SOURCE_ACTION_RESERVE = '${reserve}';`);
    expect(folderTree).toContain('${SOURCE_ACTION_RESERVE}');
  });
});

/**
 * 挑片入口收敛（2026-12-03）：原先侧栏、顶栏、情境条选中态与未选中态、
 * 菜单、C 键共 6 个通用入口，其中顶栏与情境条未选中态同一时刻重复出现。
 * 常驻入口只留侧栏 / 菜单 / C 键，情境条只在有选择时给「从这张开始」。
 */
describe('挑片入口收敛（静态断言）', () => {
  const readOther = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8');
  const toolbar = readOther('src/components/layout/Toolbar.tsx');
  const contextBar = readOther('src/components/layout/ContextBar.tsx');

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
    expect(allSidebar).toContain('onStartCulling');
    expect(readOther('electron/main/menu.cjs')).toContain("label: '挑片…'");
    expect(readOther('src/hooks/useKeyboardShortcuts.ts')).toContain('onStartCulling()');
  });
});

/** 导入入口归位（2026-12-03）：顶栏只留方位与视图设置，侧栏顶带放裸图标。 */
describe('导入入口归位（静态断言）', () => {
  const readOther = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8');

  it('导入图标在侧栏顶带的更新槽位右边，导航区不再放大按钮', () => {
    const topStrip = sidebar.slice(
      sidebar.indexOf('app-drag flex h-12'),
      sidebar.indexOf('<div className="relative min-h-0 flex-1">')
    );
    expect(topStrip).toContain('onClick={onImport}');
    expect(topStrip).toContain('app-no-drag');
    expect(topStrip.indexOf('onClick={onImport}')).toBeGreaterThan(
      topStrip.indexOf('{updatePill && <UpdatePill')
    );
    const nav = sidebar.slice(sidebar.indexOf('<nav'), sidebar.indexOf('</nav>'));
    expect(nav).not.toContain('onImport');
    expect(sidebar).toContain('aria-label="导入文件或文件夹"');
  });

  it('顶栏不再持有导入按钮及其私有组件', () => {
    const toolbar = readOther('src/components/layout/Toolbar.tsx');
    expect(toolbar).not.toContain('onImport');
    expect(toolbar).not.toContain('FolderPlusIcon');
    expect(toolbar).not.toContain('ActionButton');
  });

  it('App 只把 handleImport 接到侧栏', () => {
    const app = readOther('src/App.tsx');
    expect(app.match(/onImport=\{handleImport\}/g)).toHaveLength(1);
    expect(app).toContain('onImport={handleImport}');
  });
});

/**
 * 浏览控制归位（2026-12-14）：顶栏回到「全局入口」，
 * 排序 / 缩放 / 网格与列表切换下沉到视图条，与「在看什么」排在同一条线上。
 */
describe('浏览控制归位（静态断言）', () => {
  const readOther = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8');

  it('顶栏不再持有排序、缩放与视图切换', () => {
    const toolbar = readOther('src/components/layout/Toolbar.tsx');
    expect(toolbar).not.toContain('SortControl');
    expect(toolbar).not.toContain('网格大小');
    expect(toolbar).not.toContain('网格视图');
  });

  it('视图条通过 ViewControls 承载浏览控制', () => {
    const contextBar = readOther('src/components/layout/ContextBar.tsx');
    expect(contextBar).toContain('<ViewControls');
    expect(contextBar).toContain('sortConfig={sortConfig}');
  });
});

/**
 * 侧栏跨模块常驻（2026-12-16）：时光画廊 / 按地点 / 人像 / 连拍 / 重复照片
 * 不再隐藏侧栏；图库侧筛选高亮让位给当前模块，点击图库入口先回图库。
 */
describe('侧栏跨模块常驻（静态断言）', () => {
  const readOther = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8');

  it('App 不再按 mainView 条件隐藏侧栏，并把当前是否图库视图传给侧栏', () => {
    const app = readOther('src/App.tsx');
    expect(app).toContain('<Sidebar');
    expect(app).toContain("isLibraryView={mainView === 'library'}");
    expect(app).not.toContain("mainView === 'library' && (");
  });

  it('侧栏可见性按当前视图派生：整页视图不因详情偏好自动让位', () => {
    expect(sidebar).toContain('useEffectiveLayout(isLibraryView)');
  });

  it('重复照片入口与其它整页模块共用选中态', () => {
    expect(sections.organize).toContain('isDuplicatesActive');
    expect(sections.organize).toContain('active={isDuplicatesActive}');
  });

  it('全部整页视图顶栏共用 ViewHeader（统一高度、侧栏开关与返回）', () => {
    for (const file of [
      'src/components/timeline/TimelineHeader.tsx',
      'src/components/map/LocationMapHeader.tsx',
      'src/components/people/PeopleView.tsx',
      'src/components/culling/BurstView.tsx',
      'src/components/duplicate/DuplicateDetectorHeader.tsx',
    ]) {
      expect(readOther(file), `${file} 应使用共用 ViewHeader`).toContain('ViewHeader');
    }
    const viewHeader = readOther('src/components/layout/ViewHeader.tsx');
    expect(viewHeader).toContain('<SidebarToggleButton');
    expect(viewHeader).toContain('h-12');
    // 侧栏常驻后模块顶栏不放「返回图库」：回图库走侧栏（或 Esc），避免重复入口
    expect(viewHeader).not.toContain('onBack');
    expect(viewHeader).not.toContain('ChevronLeftIcon');
  });

  it('整页视图里的图库导航入口会先回到图库', () => {
    const app = readOther('src/App.tsx');
    for (const name of ['navSelect', 'tagSelect', 'folderSelect', 'smartAlbumSelect']) {
      const start = app.indexOf(`const ${name} = useCallback(`);
      expect(start, `${name} 未找到`).toBeGreaterThan(-1);
      // 结束边界取 useCallback 的收尾 `  );`，不能用第一个 `);` —— 那会停在函数体第一条语句的末尾
      const body = app.slice(start, app.indexOf('\n  );', start));
      expect(body, `${name} 应先调用 backToLibrary()`).toContain('backToLibrary();');
    }
  });
});
