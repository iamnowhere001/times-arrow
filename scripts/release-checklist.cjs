#!/usr/bin/env node
'use strict';

/**
 * 发布回归清单：把 ROADMAP §9 里「机器能判定的部分」变成一次可重放的输出。
 *
 * 为什么需要它：§9 是一张人工清单，照着勾最容易漏，也最容易「上次是绿的」。
 * F68 的交付物是「可勾选清单 + 机器可判定部分」——这里就是后者。
 *
 * 设计边界（和人做的部分划清界线）：
 *   - **只读**：不写文件、不打 tag、不 push、不构建、不安装。
 *   - **不假装**：判断不了的一律标「需人工」，绝不打勾。
 *   - **可复现**：同样的仓库状态跑两次，结果相同；每一项都写清判定依据。
 *
 * 与 release.sh 的分工：
 *   - `release.sh` 会**真的跑** verify / 恢复演练 / 冒烟 / 构建，慢但完整；
 *   - 本脚本只**核对状态与产物是否就位**，秒级，可以随时跑。
 *   - 两者互补：本脚本在提交前发现「该配的东西没配」，release.sh 在发版时证明能跑。
 *
 * 退出码：0 = 所有机器项通过；1 = 有机器项失败（人工项不计入）。
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const exists = (relative) => fs.existsSync(path.join(ROOT, relative));

/** 每一项：{ id, title, kind, run }。kind = 'machine' | 'manual'。 */
const CHECKS = [];

const machine = (id, title, run) => CHECKS.push({ id, title, kind: 'machine', run });
const manual = (id, title, note) =>
  CHECKS.push({ id, title, kind: 'manual', run: () => ({ ok: null, detail: note }) });

// ------------------------------------------------------------ 版本与文档
machine('version-sync', 'README / AGENTS / ROADMAP / CHANGELOG 均含当前版本号', () => {
  const version = JSON.parse(read('package.json')).version;
  const docs = ['README.md', 'AGENTS.md', 'ROADMAP.md', 'CHANGELOG.md'];
  const missing = docs.filter((doc) => !read(doc).includes(version));
  return missing.length === 0
    ? { ok: true, detail: `v${version}` }
    : { ok: false, detail: `${missing.join(' / ')} 中没有 v${version}` };
});

machine('changelog-unreleased', 'CHANGELOG 没有遗留的 [Unreleased] 段落', () => {
  const body = read('CHANGELOG.md');
  const unreleased = /##\s*\[Unreleased\]/i.test(body);
  return unreleased
    ? { ok: false, detail: 'CHANGELOG 仍有 [Unreleased]：发版前改为版本号与日期' }
    : { ok: true, detail: '无遗留段落' };
});

machine('tag-matches', 'git tag 与版本号一致（或明确尚未创建）', () => {
  const version = JSON.parse(read('package.json')).version;
  // 发布流程允许「先提交再打 tag」，所以「尚未创建」不算失败，但要如实提示。
  // 用 --no-optional-locks 并显式清掉可能被注入的 GIT_CONFIG_* 环境变量：
  // 某些宿主（编辑器插件等）会塞进指向不存在脚本的配置，让 git 直接报错。
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.startsWith('GIT_CONFIG_')) delete env[key];
  }
  try {
    const out = execFileSync('git', ['tag', '--list', `v${version}`], {
      cwd: ROOT,
      encoding: 'utf8',
      env,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    if (out.trim() === `v${version}`) return { ok: true, detail: `tag v${version} 已存在` };
    return { ok: null, detail: `tag v${version} 尚未创建（本脚本不自动打 tag）` };
  } catch (error) {
    // 不是 git 仓库（例如解压的发布包）与 git 配置损坏要分开说，否则人不知道该修什么。
    const reason = /not a git repository/i.test(String(error.stderr ?? error.message))
      ? '当前目录不是 git 仓库'
      : `git 调用失败（${error.status ?? 'unknown'}）`;
    return { ok: null, detail: `${reason}，无法核对 tag` };
  }
});

// ------------------------------------------------------------ 依赖与构建健康
machine('no-runtime-deps-missing', 'package.json 声明了 dependencies / devDependencies', () => {
  const pkg = JSON.parse(read('package.json'));
  const deps = Object.keys(pkg.dependencies ?? {}).length;
  const devDeps = Object.keys(pkg.devDependencies ?? {}).length;
  return deps > 0 && devDeps > 0
    ? { ok: true, detail: `${deps} 个运行时依赖 · ${devDeps} 个开发依赖` }
    : { ok: false, detail: '依赖声明缺失：先跑 npm install' };
});

machine('lock-present', 'package-lock.json 存在（可复现安装的前提）', () =>
  exists('package-lock.json')
    ? { ok: true, detail: 'lock 存在' }
    : { ok: false, detail: '缺少 package-lock.json：npm ci 无法复现' }
);

machine('dependency-guard', '依赖守卫测试文件就位（运行时树无已知脆弱包）', () => {
  // 只看文件是否在，真正的断言由 verify 跑。这里放在清单里是为了让「守卫还没写」
  // 这件事在发布前可见，而不是等测试全绿了还以为覆盖了。
  return exists('tests/unit/dependencyHealth.test.ts')
    ? { ok: true, detail: 'tests/unit/dependencyHealth.test.ts' }
    : { ok: false, detail: '缺少依赖守卫测试（见 ADR-028）' };
});

machine('ci-matches-local', 'CI 与本地 verify 走同一条链路', () => {
  const ci = read('.github/workflows/ci.yml');
  const steps = ['npm ci --no-audit --no-fund', 'npm run verify', 'npm run test:recovery'];
  const missing = steps.filter((step) => !ci.includes(step));
  return missing.length === 0
    ? { ok: true, detail: 'ci.yml 与 verify:ci 的步骤一致' }
    : { ok: false, detail: `CI 缺少：${missing.join(' / ')}` };
});

machine('nvmrc', '.nvmrc 与 package.json 的 engines 一致（Node 版本可复现）', () => {
  const nvmrc = read('.nvmrc').trim();
  const majors = /(\d+)/.exec(nvmrc)?.[1];
  const engines = JSON.parse(read('package.json')).engines?.node ?? '';
  return majors && engines.includes(majors)
    ? { ok: true, detail: `.nvmrc ${nvmrc} 落在 engines ${engines}` }
    : { ok: false, detail: `.nvmrc ${nvmrc} 与 engines ${engines} 不匹配` };
});

// ------------------------------------------------------------ 体积基线
machine('baseline-recorded', 'docs/release-baseline.json 记录了当前版本', () => {
  if (!exists('docs/release-baseline.json')) {
    return { ok: false, detail: '还没有体积基线：发版后跑 npm run baseline' };
  }
  const version = JSON.parse(read('package.json')).version;
  const history = JSON.parse(read('docs/release-baseline.json'));
  const entry = history.find((item) => item.version === version);
  return entry
    ? { ok: true, detail: `v${version} 有基线条目` }
    : { ok: null, detail: `当前 v${version} 还没有基线条目（出包后由 release:build 写入）` };
});

// ------------------------------------------------------------ 恢复演练与冒烟
machine('recovery-suite', '恢复演练套件可执行（tests/recovery/run.cjs）', () =>
  exists('tests/recovery/run.cjs')
    ? { ok: true, detail: '套件存在；用 npm run test:recovery 实跑' }
    : { ok: false, detail: '找不到恢复演练入口' }
);

machine('smoke-suite', '真启动冒烟套件可执行（tests/smoke/electron-smoke.cjs）', () =>
  exists('tests/smoke/electron-smoke.cjs')
    ? { ok: true, detail: '套件存在；用 npm run verify:release 实跑' }
    : { ok: false, detail: '找不到冒烟入口' }
);

// ------------------------------------------------------------ 人工项（必须由人确认）
manual(
  'usability-scripts',
  '七个可用性脚本至少跑 6 个（ROADMAP §6.3）',
  '需要真人按脚本操作：干净下载 / 浏览 1000 张 / 清重复 100 张 / 批量重命名 / 误操作恢复 / 整理 100 张 / 换机迁移'
);
manual(
  'regression-baseline-six',
  'v0.7.3 回归基线六项（F68）',
  '500 张键盘过片 · 标记删除失败逐项可见 · 退出回原网格且选择态与滚动不变 · 深浅主题 · 960×640 窄窗口 · 含视频混合库'
);
manual(
  'first-launch',
  '干净 macOS 用户账户首启',
  '按 README 右键「打开」放行；首次向导可完成、可跳过；隐私检查无遥测、诊断包脱敏'
);
manual(
  'distribution',
  '分发完整性',
  'ad-hoc + SHA256（有账号时 Developer ID + 公证 + staple）；更新包 SHA256 通过、坏包拒绝、升级与回滚各走一遍'
);
manual(
  'release-notes',
  '发布说明只写用户能感知的变化，并上传 DMG + ZIP + SHA256SUMS',
  '对外动作由人执行：本脚本不 push、不上传'
);

// ------------------------------------------------------------ 执行与输出
const GREEN = '\u001b[32m';
const RED = '\u001b[31m';
const YELLOW = '\u001b[33m';
const DIM = '\u001b[2m';
const RESET = '\u001b[0m';
const useColor = process.stdout.isTTY;
const paint = (code, text) => (useColor ? `${code}${text}${RESET}` : text);

const version = JSON.parse(read('package.json')).version;
console.log(`发布回归清单 · v${version}`);
console.log(paint(DIM, '机器项自动判定；判不了的标「需人工」，绝不打勾。'));
console.log('');

let failed = 0;
let manualCount = 0;
for (const check of CHECKS) {
  let result;
  try {
    result = check.run();
  } catch (error) {
    result = { ok: false, detail: `判定时出错：${error.message}` };
  }
  const [mark, color] =
    result.ok === true ? ['✓', GREEN] : result.ok === false ? ['✗', RED] : ['☐', YELLOW];
  if (result.ok === false) failed += 1;
  if (result.ok === null) manualCount += 1;
  const prefix = check.kind === 'manual' ? `${paint(DIM, '[人工]')} ` : '';
  console.log(`${paint(color, mark)} ${prefix}${check.title}`);
  if (result.detail) console.log(`    ${paint(DIM, result.detail)}`);
}

console.log('');
if (failed > 0) {
  console.log(paint(RED, `✗ ${failed} 个机器项未通过 —— 发版前先修。`));
  process.exit(1);
}
if (manualCount > 0) {
  console.log(
    paint(YELLOW, `机器项全部通过；还有 ${manualCount} 项需人工确认（上面 ☐ / [人工]）。`)
  );
} else {
  console.log(paint(GREEN, '机器项与人工项都已就位。'));
}
console.log(
  paint(DIM, '完整放行判定用 npm run release:check（会真跑 verify / 恢复演练 / 冒烟）。')
);
