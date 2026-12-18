import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * AGENTS.md §4 的静态守卫补集。
 *
 * 这一组只守「文档写了、但原本没有任何自动化检查」的约束：网络出口、持久化身份、
 * 唯一入口、设计资产。全部是源码静态断言，不启动 Electron、不依赖运行时。
 *
 * 采用**白名单而不是黑名单**：命中集合必须与清单完全一致。新增命中文件即失败，
 * 强迫改动者回答一次「这是否真的属于允许通道」——这正是文字约定做不到的事。
 * 每组断言都额外检查扫描确实扫到了文件 / 命中，避免目录结构调整后守卫静默空转。
 */

const ROOT = resolve(process.cwd());

type SourceFile = { path: string; source: string };

function walk(dir: string, pattern: RegExp, acc: SourceFile[] = []): SourceFile[] {
  for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) walk(rel, pattern, acc);
    else if (pattern.test(entry.name)) {
      acc.push({ path: rel, source: readFileSync(join(ROOT, rel), 'utf8') });
    }
  }
  return acc;
}

/** 与 ipc-contract.test.cjs 一致：注释里的示例不是调用，扫进来只会制造假失败 */
const stripComments = (source: string): string =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');

const srcFiles = walk('src', /\.(ts|tsx)$/);
const mainFiles = walk('electron', /\.cjs$/);

describe('网络出口白名单（AGENTS.md §4.1）', () => {
  // 不带 g：这里反复用 test()，带 g 会让 lastIndex 漂移导致漏匹配。
  // fetchImpl 是 updater.cjs 刻意留的注入点，同属网络出口，一并纳入白名单。
  const NETWORK_PRIMITIVE =
    /\b(?:fetch|fetchImpl|sendBeacon)\s*\(|new\s+(?:XMLHttpRequest|WebSocket|EventSource)\b/;

  const hits = (files: SourceFile[]): string[] =>
    [
      ...new Set(
        files.filter((f) => NETWORK_PRIMITIVE.test(stripComments(f.source))).map((f) => f.path)
      ),
    ].sort();

  it('渲染层只有 pm:// 取图的三处可以用 fetch', () => {
    expect(srcFiles.length, 'src 扫描为空，守卫已空转').toBeGreaterThan(30);
    const actual = hits(srcFiles);
    expect(actual.length, '未扫到任何已知 fetch，守卫已空转').toBeGreaterThan(0);
    expect(
      actual,
      '渲染层出现新的 fetch：fix: 走主进程 IPC，仅本地 pm:// 取图例外；确需新增先看 docs/privacy.md'
    ).toEqual([
      // 导出转换时 fetch 的是 pm:// 本地地址，只为取源文件的 EXIF 字节，不涉及网络
      'src/components/modal/ExportModal.tsx',
      'src/lib/heic/heicDisplay.ts',
      'src/lib/heic/heicThumbnail.ts',
      'src/lib/media/photoHash.ts',
    ]);
  });

  it('主进程只有 AI / 更新 / 人脸模型三个网络模块', () => {
    expect(mainFiles.length, 'electron 扫描为空，守卫已空转').toBeGreaterThan(10);
    const requireHttp = /require\(['"](?:https?|node:https?)['"]\)/;
    const actual = [
      ...new Set(
        mainFiles
          .filter(
            (f) =>
              NETWORK_PRIMITIVE.test(stripComments(f.source)) ||
              requireHttp.test(stripComments(f.source))
          )
          .map((f) => f.path)
      ),
    ].sort();
    expect(actual.length, '未扫到任何已知网络调用，守卫已空转').toBeGreaterThan(0);
    expect(
      actual,
      '主进程出现新的网络模块：fix: 只能走已有三条通道；新增第四条先按 AGENTS.md §9 确认并在白名单登记'
    ).toEqual([
      'electron/main/ai.cjs',
      'electron/main/face/model-store.cjs',
      'electron/main/updater.cjs',
    ]);
  });

  it('渲染层源码不出现 GitHub 域名（发布页由主进程打开）', () => {
    const github = /github\.com|githubusercontent\.com/i;
    const offenders = srcFiles
      .filter((f) => github.test(stripComments(f.source)))
      .map((f) => f.path);
    expect(offenders, `渲染层出现 GitHub 域名：${offenders.join(', ')}`).toEqual([]);
  });
});

describe('持久化身份（AGENTS.md §4.3）', () => {
  it('不重新引入按路径重键的补丁链', () => {
    const forbidden = /rekeyPathData|dropPathData/;
    const offenders = [...srcFiles, ...mainFiles]
      .filter((f) => forbidden.test(stripComments(f.source)))
      .map((f) => f.path);
    expect(offenders, `按路径重键的实现重新出现：${offenders.join(', ')}`).toEqual([]);
  });

  /**
   * `fileId` 只能是内容指纹。
   *
   * 曾经的降级写法是 `fileIds[path] || `path:${path}``：指纹算不出来时用路径冒充身份。
   * 后果不是报错，而是「同一张照片日后指纹算成功 → 之前按路径记的收藏 / 标签全部失联」，
   * 迁移器还会把它们当孤儿塞进 `orphans`。守卫旧行为（禁止 rekeyPathData）拦不住它，
   * 所以这里直接钉住「标注命名空间里不得出现 path: 前缀的键」。
   */
  it('标注命名空间不出现 path: 前缀的键（fileId 只认内容指纹）', () => {
    const pathKey = /`path:\$\{/;
    expect(srcFiles.length, 'src 扫描为空，守卫已空转').toBeGreaterThan(30);
    const offenders = srcFiles
      .filter((f) => pathKey.test(stripComments(f.source)))
      .map((f) => f.path);
    expect(offenders, `fileId 又退化成路径键：${offenders.join(', ')}`).toEqual([]);
  });

  it('PhotoFilters 不含位置字段（ADR-018：位置回答「我在哪」，筛选回答「我要什么」）', () => {
    const types = readFileSync(join(ROOT, 'src/types/index.ts'), 'utf8');
    const start = types.indexOf('export interface PhotoFilters {');
    expect(start, 'PhotoFilters 接口未找到，守卫已空转').toBeGreaterThan(-1);
    const body = types.slice(start, types.indexOf('\n}', start));
    expect(body).toContain('favoritesOnly');
    expect(body).not.toMatch(/\blocation\b|sourcePath|folderPath/);
  });
});

describe('唯一入口（AGENTS.md §4.4 / §4.5 / §4.7 / §4.8）', () => {
  const OWNERS: Record<string, string> = {
    validateFilename: 'src/lib/fs/pathUtils.ts',
    sanitizeFilename: 'src/lib/fs/pathUtils.ts',
    validateRenameTarget: 'src/lib/fs/pathUtils.ts',
    buildRenamePlan: 'src/lib/fs/renamePlan.ts',
    transformTags: 'src/lib/tags/tagAdmin.ts',
    planTagTransform: 'src/lib/tags/tagAdmin.ts',
    commitTagChanges: 'src/lib/tags/applyTagChanges.ts',
    revertTagChanges: 'src/lib/tags/applyTagChanges.ts',
    buildLivePairs: 'src/lib/media/mediaTypes.ts',
    assetKeyOf: 'src/lib/media/photoIdentity.ts',
    isSameOrInsideDir: 'src/lib/persistence/sources.ts',
    matchesSearch: 'src/lib/filter/filters.ts',
    createLruCache: 'src/lib/cache/cacheManager.ts',
  };

  // 从 OWNERS 派生，避免「清单加了条目、正则忘了加」导致新条目静默不受检
  const definition = new RegExp(
    `\\b(?:export\\s+)?(?:function|const)\\s+(${Object.keys(OWNERS).join('|')})\\b`,
    'g'
  );

  it('文件名、重命名计划、标签、身份、搜索、LRU 各只有一个定义点', () => {
    const found = new Map<string, string[]>();
    for (const file of srcFiles) {
      for (const match of stripComments(file.source).matchAll(definition)) {
        const owners = found.get(match[1]) ?? [];
        owners.push(file.path);
        found.set(match[1], owners);
      }
    }
    expect(found.size, '未扫到任何定义，守卫已空转').toBe(Object.keys(OWNERS).length);
    for (const [symbol, owner] of Object.entries(OWNERS)) {
      expect(found.get(symbol), `${symbol} 的定义点漂移了`).toEqual([owner]);
    }
  });

  it('K27–K30 预留设计组件仍在', () => {
    const assets = [
      'src/components/grid/EmptyStates.tsx',
      'src/components/common/Stat.tsx',
      'src/components/common/DotField.tsx',
      'src/components/common/ImmersiveView.tsx',
    ];
    for (const asset of assets) {
      expect(
        readFileSync(join(ROOT, asset), 'utf8').length,
        `${asset} 不应被删除（预留设计资产）`
      ).toBeGreaterThan(0);
    }
  });

  it('src 里不写十六进制色值；canvas 读不到 CSS 变量的两处除外', () => {
    const hex = /#[0-9a-fA-F]{6}\b/;
    expect(srcFiles.length, 'src 扫描为空，守卫已空转').toBeGreaterThan(30);
    // 逐行白名单而不是整文件放行：新增色值仍会失败，强迫改动者先回答「能不能用语义变量」。
    // canvas 2D 读不到 CSS 变量，这三行只能给字面量（地图调色板的说明见 mapModel.ts PALETTE）。
    const canvasColors = [
      /^\s*ctx\.fillStyle = '#FFFFFF';\s*$/,
      /^\s*dotText: '#1a1409',$/,
      /^\s*dotText: '#ffffff',$/,
    ];
    const offenders: string[] = [];
    for (const file of srcFiles) {
      for (const line of stripComments(file.source).split('\n')) {
        if (!hex.test(line)) continue;
        if (canvasColors.some((allowed) => allowed.test(line))) continue;
        offenders.push(`${file.path}: ${line.trim()}`);
      }
    }
    expect(offenders, '颜色应复用主题令牌，不要在源码里写色值').toEqual([]);
  });
});

describe('详情面板只取中间档（§3.2：看与放大解耦）', () => {
  /**
   * 详情面板通栏只有 380px，按 2x 也只需要 ~760px 像素。
   * 曾经它在缩略图之后又解码一张全尺寸原图：一张 4000×3000 的图要占约 46MB 位图，
   * 连续翻看就是几十上百 MB 的瞬时分配。全尺寸解码只应发生在 QuickLook 里。
   */
  it('DetailsPreview 不直接使用原图 / 整图预览', () => {
    const source = stripComments(
      readFileSync(join(ROOT, 'src/components/detail/DetailsPreview.tsx'), 'utf8')
    );
    expect(source, '详情面板应走缩略图中间档').toContain('useThumbnailSrc');
    expect(source, '详情面板不应再解码全尺寸原图').not.toMatch(
      /usePhotoFullSrc|photo\.url|fullSrc/
    );
  });

  it('QuickLook 仍然保留整图预览（放大 / 100% 查看需要）', () => {
    const source = readFileSync(join(ROOT, 'src/components/detail/QuickLook.tsx'), 'utf8');
    expect(source).toContain('usePhotoFullSrc');
  });
});
