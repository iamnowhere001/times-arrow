import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, extname, isAbsolute, resolve } from 'node:path';

/**
 * 文档一致性守卫。
 *
 * agent coding 最容易出的问题不是代码写错，而是「文档说的和代码不一样」：
 * 版本号四处漂移、链接指向已移动的文件、新增模块没进架构图。
 * 这组用例只做机器能可靠判断的事，不评价文风：
 *   1. `package.json` 的版本号与 README / AGENTS / ROADMAP / CHANGELOG 一致；
 *   2. 所有本地 Markdown 链接都能解析到真实文件；
 *   3. 架构文档覆盖 `electron/main` 与 `electron/lib` 的全部模块；
 *   4. 验证入口（`npm run verify`）真实存在。
 *
 * 不检查锚点：中文标题的 slug 规则随渲染器变化，强行校验会制造假失败。
 */
const ROOT = resolve(import.meta.dirname, '../..');
const read = (relative: string) => readFileSync(resolve(ROOT, relative), 'utf8');
const pkg = JSON.parse(read('package.json')) as {
  version: string;
  scripts: Record<string, string>;
};

const ROOT_DOCS = ['README.md', 'AGENTS.md', 'ROADMAP.md', 'CHANGELOG.md'];

function walkMarkdown(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) walkMarkdown(full, acc);
    else if (extname(entry.name) === '.md') acc.push(full);
  }
  return acc;
}

/** 递归收集 .cjs 的 basename：架构文档是按模块名引用的，不带目录前缀 */
function walkCjsNames(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) walkCjsNames(full, acc);
    else if (extname(entry.name) === '.cjs') acc.push(entry.name);
  }
  return acc;
}

/** 由近到远：文档所在目录 → 各级上级 → 仓库根。裸文件名靠这个顺序解析 */
function ancestorDirs(dir: string): string[] {
  const dirs: string[] = [];
  let current = dir;
  for (;;) {
    dirs.push(current);
    if (current === ROOT) break;
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return dirs;
}

/** 去掉围栏代码块，避免把示例里的链接当成真链接 */
function stripCodeFences(source: string): string {
  return source.replace(/```[\s\S]*?```/g, '');
}

function localLinks(markdown: string): string[] {
  const links = [...markdown.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)].map((match) => match[1].trim());
  return links.filter((href) => {
    if (!href || href.startsWith('#')) return false;
    if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return false;
    return true;
  });
}

describe('文档一致性', () => {
  it('版本号在 README / AGENTS / ROADMAP / CHANGELOG 中一致', () => {
    const currentVersion = pkg.version;
    for (const doc of ['README.md', 'AGENTS.md', 'ROADMAP.md']) {
      const line = read(doc)
        .split('\n')
        .find((text) => text.includes('当前版本') && /\d+\.\d+\.\d+/.test(text));
      expect(line, `${doc} 缺少带版本号的「当前版本」`).toBeTruthy();
      expect(line, `${doc} 的当前版本与 package.json 不一致`).toContain(currentVersion);
    }

    const changelogVersion = read('CHANGELOG.md').match(/^## \[(\d+\.\d+\.\d+)\]/m)?.[1];
    expect(changelogVersion, 'CHANGELOG 缺少首个数字版本节').toBeTruthy();
    expect(changelogVersion, 'CHANGELOG 首个版本节与 package.json 不一致').toBe(currentVersion);
  });

  /**
   * CHANGELOG 归档策略（ADR-036）：
   * 根文件只保留当前主线系列（0.7.x 及以后），更早版本进 docs/archive/。
   * 没有这条守卫，历史只会越积越长，最后没人愿意读它；归档则保证
   * 「当前版本看根文件、历史版本查归档」的入口稳定存在。
   */
  it('根 CHANGELOG 只保留当前主线系列，更早版本归档且不重复维护', () => {
    const root = read('CHANGELOG.md');
    const versions = [...root.matchAll(/^## \[(\d+\.\d+\.\d+)\]/gm)].map((match) => match[1]);
    expect(versions.length, '根 CHANGELOG 没有版本节，守卫已空转').toBeGreaterThan(0);
    for (const version of versions) {
      const [major, minor] = version.split('.').map(Number);
      expect(major > 0 || minor >= 7, `根 CHANGELOG 只应保留 0.7.x 及以后：${version}`).toBe(true);
    }

    const archivePath = 'docs/archive/CHANGELOG-0.4-0.6.md';
    expect(existsSync(resolve(ROOT, archivePath)), '旧版本归档文件不存在').toBe(true);
    const archive = read(archivePath);
    expect(archive).toContain('## [0.6.9]');
    expect(archive).toContain('## [0.4.0]');
    for (const version of ['0.6.9', '0.4.0']) {
      expect(root, `根 CHANGELOG 不应重复维护已归档版本 ${version}`).not.toContain(
        `## [${version}]`
      );
    }
    expect(root, '根 CHANGELOG 缺少归档入口').toContain('CHANGELOG-0.4-0.6.md');
  });

  it('所有本地 Markdown 链接都指向存在的文件', () => {
    const docs = [...ROOT_DOCS, ...walkMarkdown(resolve(ROOT, 'docs'))];
    const broken: string[] = [];

    for (const doc of docs) {
      const relativeDoc = isAbsolute(doc) ? doc.slice(ROOT.length + 1) : doc;
      const source = stripCodeFences(read(relativeDoc));
      for (const href of localLinks(source)) {
        const clean = href.split('#')[0].split('?')[0];
        if (!clean) continue;
        const target = resolve(dirname(doc), decodeURI(clean));
        if (!existsSync(target)) broken.push(`${relativeDoc} → ${href}`);
      }
    }

    expect(
      broken,
      `断链（fix: 更新链接指向的真实文件，或删掉失效引用）：\n${broken.join('\n')}`
    ).toEqual([]);
  });

  it('架构文档覆盖 electron/main 与 electron/lib 的全部模块', () => {
    const architecture = read('docs/architecture.md');
    // 递归收集：`electron/main/face/`、`electron/main/ipc/`、`electron/main/media/`
    // 里的模块原先被非递归 readdir 漏掉，新增子目录模块不会触发这条守卫。
    const modules = [
      ...walkCjsNames(resolve(ROOT, 'electron/main')),
      ...walkCjsNames(resolve(ROOT, 'electron/lib')),
    ];
    expect(modules.length, '模块扫描为空，守卫已空转').toBeGreaterThan(10);

    const missing = modules.filter((name) => !architecture.includes(name));
    expect(
      missing,
      `docs/architecture.md 未覆盖（fix: 在 §3 目录地图给该模块补一行）：${missing.join(', ')}`
    ).toEqual([]);
  });

  it('文档地图覆盖关键文档，且验证入口真实存在', () => {
    const map = read('docs/README.md');
    for (const doc of [
      'architecture.md',
      'quality.md',
      'decisions.md',
      'data-model.md',
      'ipc.md',
      'external.md',
    ]) {
      expect(map, `docs/README.md 未引用 ${doc}`).toContain(doc);
    }

    expect(pkg.scripts.verify, 'package.json 缺少 verify 脚本').toBeTruthy();
    expect(pkg.scripts.check, 'package.json 缺少 check 脚本（agent 静默入口）').toContain(
      'check-agent.sh'
    );
    expect(existsSync(resolve(ROOT, 'scripts/check-agent.sh'))).toBe(true);
    expect(pkg.scripts['test:main'], 'package.json 缺少 test:main 脚本').toContain(
      'tests/main-process/run.cjs'
    );
    expect(existsSync(resolve(ROOT, 'tests/main-process/run.cjs'))).toBe(true);
  });

  /**
   * git hook 里 `npm run <name>` 引用的脚本必须真实存在。
   *
   * 钩子是提交前唯一的自动闸门；脚本一旦改名 / 删除，钩子要么直接报
   * 「Missing script」把提交全拦下，要么（更糟）被改成一条不跑验证的命令。
   * 这类漂移没有守卫就只能靠人记得，所以在这里钉死。
   */
  it('git hooks 引用的 npm 脚本都真实存在', () => {
    const hooksDir = resolve(ROOT, '.githooks');
    if (!existsSync(hooksDir)) return;

    const missing: string[] = [];
    for (const hook of readdirSync(hooksDir)) {
      if (hook.startsWith('.')) continue;
      for (const match of read(`.githooks/${hook}`).matchAll(/npm run ([\w:.-]+)/g)) {
        if (!pkg.scripts[match[1]]) missing.push(`${hook} → npm run ${match[1]}`);
      }
    }
    expect(missing, `hook 引用了不存在的脚本：\n${missing.join('\n')}`).toEqual([]);
  });

  /**
   * 分层文档必须自报「最后更新 / 适用版本」。
   * 没有这一行，读者无法判断手上这份文档是描述现在的代码，还是半年前的。
   */
  it('docs/ 每篇分层文档都标注了最后更新与适用版本', () => {
    const layered = [
      'docs/README.md',
      'docs/architecture.md',
      'docs/data-model.md',
      'docs/ipc.md',
      'docs/external.md',
      'docs/quality.md',
      'docs/decisions.md',
      'docs/design-baseline.md',
      'docs/motion.md',
    ];
    const missing = layered.filter((doc) => {
      const head = read(doc).slice(0, 600);
      return (
        !/最后更新\*\*：\d{4}-\d{2}-\d{2}/.test(head) || !/适用版本\*\*：\d+\.\d+\.\d+/.test(head)
      );
    });
    expect(missing, `缺少「最后更新 / 适用版本」头：${missing.join(', ')}`).toEqual([]);
  });

  /**
   * 反引号里的仓库内路径必须存在。
   *
   * agent 的导航几乎全靠这类内联路径（`src/lib/fs/pathUtils.ts` 之类），
   * 而原来的守卫只校验 Markdown 链接——文件被移动 / 拆分后此处会静默失效，
   * 表现为「文档指向一个不存在的文件」，比断链更隐蔽。
   *
   * 只检查相对仓库根的写法（白名单首段），跳过通配、目录、命令与别名。
   */
  it('文档中反引号引用的仓库路径都存在', () => {
    const PREFIXES = ['src', 'electron', 'tests', 'docs', 'build'];
    const docs = [...ROOT_DOCS, ...walkMarkdown(resolve(ROOT, 'docs'))];
    const broken: string[] = [];

    for (const doc of docs) {
      const relativeDoc = isAbsolute(doc) ? doc.slice(ROOT.length + 1) : doc;
      const source = stripCodeFences(read(relativeDoc));
      for (const match of source.matchAll(/`([^`\n]+)`/g)) {
        const span = match[1].trim();
        // 通配、占位符、目录、命令、含空格的说明性文字一律跳过
        if (/[*(){}$<>|?=:,#\s]/.test(span) || span.endsWith('/')) continue;
        if (!span.includes('/')) {
          // 裸文件名原先被 `if (!span.includes('/')) continue` 整条跳过，
          // 于是「引用一个已从仓库删除的根目录文档」永远不会失败。
          // 只对 .md 生效：`main.cjs` / `config.json` 在正文里指的是模块或落盘文件名，
          // 不是仓库根文件，强行校验会满屏假失败。CHANGELOG 与 archive/ 是历史快照，
          // 可能提到已删除的根文档（TODO.md / CODE_REVIEW.md），保留当时措辞、不参与检查。
          if (
            !span.endsWith('.md') ||
            relativeDoc === 'CHANGELOG.md' ||
            relativeDoc.startsWith('docs/archive/')
          )
            continue;
          if (!ancestorDirs(dirname(doc)).some((dir) => existsSync(resolve(dir, span)))) {
            broken.push(`${relativeDoc} → ${span}`);
          }
          continue;
        }
        if (!PREFIXES.includes(span.split('/')[0])) continue;
        if (!existsSync(resolve(ROOT, span))) broken.push(`${relativeDoc} → ${span}`);
      }
    }

    expect(
      [...new Set(broken)],
      `反引号路径不存在（fix: 改成真实路径，或去掉不该当路径的反引号）：\n${[...new Set(broken)].join('\n')}`
    ).toEqual([]);
  });

  /**
   * TODO.md 已于 2026-11-30 并入 ROADMAP §10 并删除。
   * 仍写「TODO X1 / TODO F4」这类编号引用会让读者扑空——编号现在都在 ROADMAP §10。
   * CHANGELOG 的版本节与 archive/ 是历史快照，保留当时措辞，不在此检查。
   */
  it('当前文档不引用已删除的 TODO 编号', () => {
    const current = [
      ...ROOT_DOCS.filter((doc) => doc !== 'CHANGELOG.md'),
      ...walkMarkdown(resolve(ROOT, 'docs'))
        .filter((doc) => !doc.includes('/archive/'))
        .map((doc) => doc.slice(ROOT.length + 1)),
    ];
    const stale: string[] = [];
    for (const doc of current) {
      for (const [index, line] of read(doc).split('\n').entries()) {
        if (/TODO\s+[XFKN]\d+/.test(line)) stale.push(`${doc}:${index + 1}: ${line.trim()}`);
      }
    }
    expect(stale, `指向已删除 TODO.md 的编号引用：\n${stale.join('\n')}`).toEqual([]);
  });

  /**
   * 文档地图覆盖全部顶层文档（治理，2026-12-17）。
   *
   * `docs/` 下新增一篇文档却忘了登记到地图，读者与 agent 都找不到它 ——
   * 这比断链更隐蔽，因为文件确实存在。根文档同理：入口文档必须能从地图走进去。
   */
  it('docs/ 顶层文档与根入口文档全部登记在文档地图', () => {
    const map = read('docs/README.md');
    const topLevel = readdirSync(resolve(ROOT, 'docs'), { withFileTypes: true })
      .filter((entry) => entry.isFile() && extname(entry.name) === '.md')
      .map((entry) => entry.name);
    expect(topLevel.length, 'docs/ 顶层文档扫描为空，守卫已空转').toBeGreaterThan(5);

    const missing = topLevel.filter((name) => !map.includes(name));
    expect(
      missing,
      `docs/README.md 未登记（fix: 在该文档的文档清单表格里加一行）：${missing.join(', ')}`
    ).toEqual([]);
    for (const rootDoc of ROOT_DOCS) {
      expect(map, `docs/README.md 未引用根文档 ${rootDoc}`).toContain(rootDoc);
    }
  });

  /**
   * README 必备章节（治理，2026-12-17）。
   *
   * 「项目状态」被 docs/README 与 ROADMAP §11.2 按标题引用，其余章节是用户手册的
   * 固定导航。重排 README 时允许改内容与顺序，但不允许悄悄删掉这些标题。
   */
  it('README 保留必备章节标题', () => {
    const readme = read('README.md');
    const required = [
      '项目状态',
      '快速开始',
      '功能',
      '快捷键',
      '配置与数据',
      '隐私与安全',
      '技术架构',
      '已知限制',
      '常见问题',
      '许可证',
    ];
    const missing = required.filter((title) => !new RegExp(`^## ${title}$`, 'm').test(readme));
    expect(missing, `README 缺少章节：${missing.join(', ')}`).toEqual([]);
  });

  /** 新增 `src/lib/<domain>` 目录却没进架构文档，是 agent 最容易踩的导航空洞。 */
  it('架构文档覆盖 src/lib 的领域目录', () => {
    const architecture = read('docs/architecture.md');
    const domains = readdirSync(resolve(ROOT, 'src/lib'), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
    const missing = domains.filter((name) => !architecture.includes(`${name}/`));
    expect(
      missing,
      `docs/architecture.md 未覆盖 src/lib 领域目录（fix: 在 §3 目录地图补一行）：${missing.join(', ')}`
    ).toEqual([]);
  });

  /**
   * 需求准入口径（ADR-030 → ADR-039 的开源修订）。
   *
   * 条款只写在 ROADMAP 里会「被下一轮改文档时悄悄删掉」——它影响的不是一处文案，
   * 而是后续所有功能取舍。第七版把「可教（训练价值）」换成「可维护」，
   * 用户价值优先的裁决句保留；ADR 必须能在决策库里被找到。
   */
  it('ROADMAP 保留「用户价值优先、可维护」的准入口径', () => {
    const roadmap = read('ROADMAP.md');
    const section = roadmap.slice(roadmap.indexOf('### 3.1 解冻标准'), roadmap.indexOf('### 3.2'));
    expect(section, 'ROADMAP §3.1 已不存在').not.toBe('');
    expect(section, '缺少「可维护」这条开源准入判据').toContain('可维护');
    expect(section, '缺少冲突裁决：以用户价值优先').toContain('以用户价值优先');
    expect(section, '不再以「可教」作为准入判据').not.toContain('可教');
    const decisions = read('docs/decisions.md');
    expect(decisions).toContain('ADR-030');
    expect(decisions).toContain('ADR-039');
  });

  /**
   * 任务卡结构守卫。
   *
   * 「唯一入口 / 验证阶梯 / 停止升级」是防返工的三栏：少了它们，agent 只能
   * 通读文档自己拼方案，或者另写一套并行实现。卡交付后可按 §2 删除或缩成一行，
   * 所以这里只约束「当前仓库里还在的卡」。
   */
  it('任务卡模板与在用卡片都包含防返工章节', () => {
    const required = [
      '## 目标',
      '## 改动面（白名单）',
      '## 唯一入口（禁止另写）',
      '## 验证阶梯',
      '## 停止 / 升级条件',
      '## 验收信号',
      '## 收尾',
    ];
    const template = read('docs/tasks/README.md');
    const templateMissing = required.filter((heading) => !template.includes(heading));
    expect(templateMissing, `任务卡模板缺少：${templateMissing.join('、')}`).toEqual([]);

    // F69 是 Agent 接手审计记录，不是工作卡
    const EXEMPT = new Set(['README.md', 'F69.md']);
    const cards = readdirSync(resolve(ROOT, 'docs/tasks')).filter(
      (name) => name.endsWith('.md') && !EXEMPT.has(name)
    );
    expect(cards.length, 'docs/tasks 下没有可检查的任务卡').toBeGreaterThan(0);

    const broken: string[] = [];
    for (const name of cards) {
      const source = read(`docs/tasks/${name}`);
      const missing = required.filter((heading) => !source.includes(heading));
      if (missing.length > 0) broken.push(`${name}: ${missing.join('、')}`);
    }
    expect(broken, `任务卡缺少必需章节：\n${broken.join('\n')}`).toEqual([]);
  });

  /**
   * 文档 / 约定守卫的预算（棘轮）。
   *
   * 这类测试拦的是真实漂移（版本号、链接、品牌口径），但成本是「改一处代码要同步五处」。
   * 预算按条数卡而不是按比例：比例会被「多写几个算法测试」稀释。
   * 清单只降不升——删掉一条不需要理由，加一条要说明它拦住了什么。
   */
  it('文档 / 约定守卫不超过预算（棘轮）', () => {
    const GUARD_FILES = [
      'docsConsistency.test.ts',
      'branding.test.ts',
      'designTokens.test.ts',
      'sidebarIA.test.ts',
      'dependencyHealth.test.ts',
      'nodeEngines.test.ts',
      'lintDisables.test.ts',
      'releaseChecklist.test.ts',
      'devServerConfig.test.ts',
    ];
    const BUDGET = 12;

    const unitFiles = readdirSync(resolve(ROOT, 'tests/unit'));
    const mainFiles = readdirSync(resolve(ROOT, 'tests/main-process'));
    const missing = GUARD_FILES.filter(
      (name) => !unitFiles.includes(name) && !mainFiles.includes(name)
    );
    expect(missing, `清单里的守卫文件不存在（删守卫不能算达标）：${missing.join(', ')}`).toEqual(
      []
    );
    expect(
      GUARD_FILES.length,
      '文档 / 约定守卫超过预算：先问「这条漂移会造成损失吗」'
    ).toBeLessThanOrEqual(BUDGET);
  });
});
