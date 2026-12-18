/**
 * 分层依赖守卫（B1）。
 *
 * 目的：把「谁可以 import 谁」从口头约定变成可执行断言。测试**只读源码、不启动 Electron**，
 * 因此能跑在 `test:main` 里，且失败信息直接给出 `文件:行号`。
 *
 * 依赖方向由这份守卫提供机器约束（lint 只管单文件内的规则，看不到 import 方向）。
 *
 * 关于 BASELINE：`src/components` 直连 `window.electronAPI` 采用「棘轮」语义：
 * **基线内允许、基线外一律失败**，修完一处后只下调对应数字。基线不是认可，只是还款计划。
 *
 * 还款记录：
 *  - 2026-11-05（B2）：`src/hooks` → `@/components` 的 14 处反向依赖（12 个文件）已全部清零，
 *    对应规则改为硬性断言（0 处）。类型下沉到 `@/types`（toast / grid），
 *    重复检测阈值下沉到 `@/lib/duplicate/constants`。
 *  - 2026-11-05（B3）：`src/components/grid/ThumbnailImage.tsx` 的 3 处 IPC 调用（4 处直接引用）
 *    已下沉到 `@/lib/cache/thumbCache`（32 → 28 处）。剩余 28 处分布：
 *    DataAssetsModal ×10、DetailsPane ×6、ExportModal ×6、AiSettingsModal ×4、QuickLook ×2。
 *  - 2026-11-05（B5+）：`src/lib/contextMenuActions.ts` 的 `ContextMenuItem` 已迁到
 *    `@/types/contextMenu`，`src/lib → @/components` 降为 0 并改为硬性断言。
 *  - 2026-12-01（P4）：上列 5 个组件的 28 处全部收拢到按域 service（fileService /
 *    dataAssetsService / aiService），基线归零。组件直连 IPC 现在是硬性断言：新增即失败。
 *
 * 运行：npm run test:main
 */
const fs = require('fs');
const path = require('path');
const { createChecker, APP_ROOT } = require('./harness.cjs');

const { check, section, summary } = createChecker();

/** 递归收集文件（不依赖 glob 库） */
function walk(dir, ext, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, ext, acc);
    else if (ext.test(entry.name)) acc.push(full);
  }
  return acc;
}

const rel = (p) => path.relative(APP_ROOT, p).split(path.sep).join('/');

/** 扫描一组文件，返回命中 pattern 的 { file, line, text } */
function scan(files, pattern) {
  const hits = [];
  for (const file of files) {
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    lines.forEach((text, i) => {
      pattern.lastIndex = 0;
      if (pattern.test(text)) hits.push({ file: rel(file), line: i + 1, text: text.trim() });
    });
  }
  return hits;
}

// 一律收 .ts 与 .tsx：原先按固定后缀过滤，`src/lib/foo/Bar.tsx` 这类文件会被静默跳过，
// 分层规则对它们等于不存在，而空转自检只看「文件数 > 0」，查不出这种漏。
const hooksFiles = walk(path.join(APP_ROOT, 'src/hooks'), /\.tsx?$/);
const libFiles = walk(path.join(APP_ROOT, 'src/lib'), /\.tsx?$/);
const componentFiles = walk(path.join(APP_ROOT, 'src/components'), /\.tsx?$/);
const mainModuleFiles = walk(path.join(APP_ROOT, 'electron/main'), /\.cjs$/);

/**
 * 基线：文件 → 允许的出现次数。
 * 只允许下调，不允许上调；新增文件不在基线内，出现即失败。
 */
/** P4 已还清（2026-12-01）：5 个组件的 28 处调用全部收拢到按域 service，额度归零 */
const BASELINE = {
  componentsUseIpc: {},
};

/** 棘轮断言：基线内允许（且不得超过记录次数），基线外出现即失败 */
function checkRatchet(label, hits, baseline, fix) {
  const counts = new Map();
  for (const hit of hits) counts.set(hit.file, (counts.get(hit.file) || 0) + 1);
  const offenders = [];
  for (const [file, count] of counts) {
    const allowed = baseline[file] || 0;
    if (count > allowed) offenders.push(`${file} ×${count}（基线 ${allowed}）`);
  }
  check(label, offenders.length === 0, offenders.join('；'), fix);
  if (offenders.length) {
    for (const hit of hits) {
      if (!baseline[hit.file] || counts.get(hit.file) > baseline[hit.file]) {
        console.log(`        ${hit.file}:${hit.line}  ${hit.text}`);
      }
    }
  }
}

section('1. src/hooks 不得 import @/components（B2 已清零）');
const hooksToComponentsHits = scan(hooksFiles, /from ['"]@\/components/);
check(
  'hooks → components 为 0 处',
  hooksToComponentsHits.length === 0,
  hooksToComponentsHits.map((h) => `${h.file}:${h.line}`).join('；'),
  '组件只通过 props / 回调接数据；纯逻辑下沉到 @/lib'
);
for (const hit of hooksToComponentsHits)
  console.log(`        ${hit.file}:${hit.line}  ${hit.text}`);

section('2. src/lib 不得 import 上层聚合 barrel @/utils');
const libBarrelHits = scan(libFiles, /from ['"]@\/utils['"]/);
check(
  'lib → @/utils 为 0 处',
  libBarrelHits.length === 0,
  libBarrelHits.map((h) => `${h.file}:${h.line}`).join('；'),
  '从具体模块 import，不要走 @/utils barrel'
);
for (const hit of libBarrelHits) console.log(`        ${hit.file}:${hit.line}  ${hit.text}`);

section('3. src/lib 不得 import @/components（类型也应下沉到 @/types 或 @/lib）');
const libToComponentsHits = scan(libFiles, /from ['"]@\/components/);
check(
  'lib → components 为 0 处',
  libToComponentsHits.length === 0,
  libToComponentsHits.map((h) => `${h.file}:${h.line}`).join('；'),
  '类型下沉到 @/types，逻辑移到 @/lib'
);
for (const hit of libToComponentsHits) console.log(`        ${hit.file}:${hit.line}  ${hit.text}`);

section('4. src/components 不得直接调用 window.electronAPI（基线内允许，B3 清零）');
checkRatchet(
  'components 直连 IPC 无新增违规',
  scan(componentFiles, /window\.electronAPI/),
  BASELINE.componentsUseIpc,
  '走按域 service（src/services/），组件不直接调 window.electronAPI'
);

section('5. electron/main/*.cjs 不得反向 require 入口 main.cjs');
const backRefs = scan(mainModuleFiles, /require\(\s*[`'"][^`'"]*main\.cjs/);
check(
  '主进程模块无反向依赖',
  backRefs.length === 0,
  backRefs.map((h) => `${h.file}:${h.line}`).join('；'),
  '共享逻辑下沉到 electron/lib/，由 main.cjs 注入'
);
for (const hit of backRefs) console.log(`        ${hit.file}:${hit.line}  ${hit.text}`);

section('6. src/services 不得 import 组件 / hooks（用例层不反向依赖 UI）');
const servicesFiles = walk(path.join(APP_ROOT, 'src/services'), /\.ts$/);
const servicesToUiHits = scan(servicesFiles, /from ['"]@\/(components|hooks)/);
check(
  'services → components/hooks 为 0 处',
  servicesToUiHits.length === 0,
  servicesToUiHits.map((h) => `${h.file}:${h.line}`).join('；'),
  'services 只依赖 @/lib 与 @/types'
);
for (const hit of servicesToUiHits) console.log(`        ${hit.file}:${hit.line}  ${hit.text}`);

section('7. src/lib 不得 import hooks / services（领域层不依赖编排 / 用例）');
const libToUpperHits = scan(libFiles, /from ['"]@\/(hooks|services)/);
check(
  'lib → hooks/services 为 0 处',
  libToUpperHits.length === 0,
  libToUpperHits.map((h) => `${h.file}:${h.line}`).join('；'),
  '被依赖的纯逻辑下沉到 lib 内部模块'
);
for (const hit of libToUpperHits) console.log(`        ${hit.file}:${hit.line}  ${hit.text}`);

section('8. src/types 不得 import 运行时层（类型契约保持无副作用）');
const typeFiles = walk(path.join(APP_ROOT, 'src/types'), /\.ts$/);
const typeRuntimeHits = scan(typeFiles, /from ['"]@\/(components|hooks|lib|services)/);
check(
  'types → 运行时层为 0 处',
  typeRuntimeHits.length === 0,
  typeRuntimeHits.map((h) => `${h.file}:${h.line}`).join('；'),
  '类型契约文件不得 import 运行时实现'
);
for (const hit of typeRuntimeHits) console.log(`        ${hit.file}:${hit.line}  ${hit.text}`);

section('9. 主进程不得 require 渲染层 src/（进程边界不反向）');
const mainAllFiles = [path.join(APP_ROOT, 'electron/main.cjs'), ...mainModuleFiles];
const mainToRendererHits = scan(mainAllFiles, /require\(\s*[`'"][^`'"]*src\//);
check(
  'electron → src 为 0 处',
  mainToRendererHits.length === 0,
  mainToRendererHits.map((h) => `${h.file}:${h.line}`).join('；'),
  '主进程不得 require 渲染层；共用逻辑放 electron/lib'
);
for (const hit of mainToRendererHits) console.log(`        ${hit.file}:${hit.line}  ${hit.text}`);

section('10. 守卫自身有效（防止目录改名后静默通过）');
check(
  '已扫描到 hooks / lib / components / services / types / electron 模块',
  hooksFiles.length > 0 &&
    libFiles.length > 0 &&
    componentFiles.length > 0 &&
    servicesFiles.length > 0 &&
    typeFiles.length > 0 &&
    mainModuleFiles.length > 0
);

process.exit(summary() === 0 ? 0 : 1);
