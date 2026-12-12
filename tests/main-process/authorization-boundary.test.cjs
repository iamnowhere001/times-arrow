/**
 * 授权边界静态守卫（AGENTS.md §4.2）。
 *
 * 运行时测试只能证明「当前这些通道拒了未授权路径」，证明不了「授权写入点没有被
 * 偷偷加到一个新的 handler 里」。这里改为扫源码形状并钉住白名单：任何新增的
 * authorize* 调用点或渲染层入口都必须先改这份清单，改动就会被看见。
 *
 * 静态解析、不启动 Electron。新增授权入口时同步 ALLOWED_*，并在提交说明里写理由。
 *
 * 运行：npm run test:main -- authorization-boundary
 */
const fs = require('fs');
const path = require('path');
const { createChecker, APP_ROOT } = require('./harness.cjs');

const { check, section, summary } = createChecker();
const read = (p) => fs.readFileSync(path.join(APP_ROOT, p), 'utf8');

/** 注释里大量出现 authorizeRoot / isPathAuthorized 的说明，扫之前必须去掉 */
const stripComments = (source) =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');

function walk(dir, ext, acc = []) {
  for (const entry of fs.readdirSync(path.join(APP_ROOT, dir), { withFileTypes: true })) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) walk(rel, ext, acc);
    else if (ext.test(entry.name)) acc.push(rel);
  }
  return acc;
}

const describeHits = (hits) => hits.join(', ') || '（无）';

section('授权写入点：只有用户主动选择的五个入口');
{
  // authorization.cjs 自己定义 authorizeRoot / authorizeFile，也内部调用它们，不算外部入口
  const files = walk('electron/main', /\.cjs$/).filter((p) => !p.endsWith('authorization.cjs'));
  const call = /(?:\b|\.)(authorizeRoot|authorizeFile|authorizePaths)\s*\(/;
  const hits = [...new Set(files.filter((p) => call.test(stripComments(read(p)))))].sort();
  const allowed = [
    'electron/main/ipc/dialog.cjs', // 导入对话框 / 选择目录 / 拖放授权 / 启动恢复
    'electron/main/media-pipeline.cjs', // 扫描目录
    'electron/main/watch.cjs', // 监听目录
  ];
  check('确实扫到了授权调用', hits.length > 0, describeHits(hits));
  check(
    '主进程授权写入点没有新增文件',
    JSON.stringify(hits) === JSON.stringify(allowed),
    `实际 ${describeHits(hits)} / 允许 ${describeHits(allowed)}`
  );
}

section('渲染层授权入口：只有导入恢复与拖放');
{
  const files = walk('src', /\.(ts|tsx)$/);
  const hits = [
    // 不限定 `.`：解构出 `const { authorizePaths } = window.electronAPI` 再调用，
    // 在旧口径下等于一个不存在的授权入口。
    ...new Set(files.filter((p) => /(?:\.|\b)authorizePaths\s*\(/.test(stripComments(read(p))))),
  ].sort();
  const allowed = ['src/hooks/useDragAndDrop.ts', 'src/hooks/useLibraryImport.ts'];
  check('确实扫到了渲染层授权入口', hits.length > 0, describeHits(hits));
  check(
    'check-paths 之类的探测没有顺手写白名单',
    JSON.stringify(hits) === JSON.stringify(allowed),
    `实际 ${describeHits(hits)} / 允许 ${describeHits(allowed)}`
  );
}

section('更新类 IPC：渲染层不传路径');
{
  const preload = read('electron/preload.cjs');
  const invokes = [...preload.matchAll(/ipcRenderer\.invoke\(['"](update-[^'"]+)['"](.*)\)/g)];
  check('preload 中扫到了更新通道', invokes.length >= 8, `实际 ${invokes.length} 条`);
  const withArgs = invokes
    .filter((m) => m[1] !== 'update-menu-state' && m[2].trim())
    .map((m) => `${m[1]}(${m[2].trim()})`);
  check('update-* 的 invoke 不传任何参数', withArgs.length === 0, describeHits(withArgs));

  const dts = read('src/types/ipc-api.generated.d.ts');
  // 不钉死 6 空格缩进：Prettier 或手工调整后旧口径会一条都扫不到，
  // 而这条断言的失败信息是「实际 0 个」，很容易被当成空转而不是失守。
  const declarations = [...dts.matchAll(/^\s*(update[A-Z]\w*)\s*:\s*\(([^)]*)\)/gm)];
  check('d.ts 中扫到了更新方法', declarations.length >= 8, `实际 ${declarations.length} 个`);
  const withParams = declarations
    .filter((m) => m[1] !== 'updateMenuState' && m[2].trim())
    .map((m) => `${m[1]}(${m[2].trim()})`);
  check('d.ts 的 update 方法不声明路径参数', withParams.length === 0, describeHits(withParams));
}

section('更新下载 host 白名单');
{
  const updater = read('electron/main/updater.cjs');
  const hosts = [
    'github.com',
    'objects.githubusercontent.com',
    'release-assets.githubusercontent.com',
  ];
  const missing = hosts.filter((host) => !updater.includes(host));
  check('三个允许 host 都还在白名单里', missing.length === 0, `缺失 ${describeHits(missing)}`);
  check('发布页只指向 GitHub', /https:\/\/github\.com\//.test(updater), '发布页地址被改写');
}

process.exit(summary());
