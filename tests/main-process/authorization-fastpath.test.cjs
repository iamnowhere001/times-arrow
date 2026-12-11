/**
 * 授权热路径：重复 realpath 只在第一次发生（2026-12 审查 4.1）。
 *
 * 背景：`isPathAuthorized` 位于看图热路径上 —— 每一次 `pm://file` 请求（含视频的
 * 每一段 Range 请求、同一张大图的重复加载）都会走 `canonicalize`，而它是
 * `fs.realpathSync.native` 的同步文件系统调用。路径在授权时已经 canonical 过，
 * 请求时再 realpath 一次纯属重复成本。
 *
 * 现在：同一路径在一次会话内只 realpath 一次，之后只做字符串比较；
 * 授权集合变化时缓存整表失效。
 *
 * 这个测试同时钉住**语义没有放松**：`..` 逃逸与指向根目录之外的符号链接仍然拒绝，
 * 负结果不进缓存（授权集合只增不减，缓存拒绝会在新增授权后变成错误拒绝）。
 *
 * 运行：npm run test:main -- authorization-fastpath
 */
const fs = require('fs');
const path = require('path');
const { createChecker, tempDir } = require('./harness.cjs');
const { createAuthorization } = require('../../electron/main/authorization.cjs');

const { check, section, summary } = createChecker();

/**
 * realpath 计数器。
 *
 * authorization.cjs 里 `const fs = require('fs')` 拿到的是同一个模块对象，
 * 所以在测试侧改写 `fs.realpathSync.native` 就能插桩，不必给实现加钩子。
 */
const realNative = fs.realpathSync.native;
let realpathCalls = 0;
fs.realpathSync.native = (...args) => {
  realpathCalls += 1;
  return realNative.apply(fs.realpathSync, args);
};

const resetCalls = () => {
  realpathCalls = 0;
};

(async () => {
  const root = tempDir('pm-authz-fast-');
  const outside = tempDir('pm-authz-outside-');
  const other = tempDir('pm-authz-other-');
  const authz = createAuthorization();

  const write = (filePath, content = 'x') => {
    fs.writeFileSync(filePath, content);
    return filePath;
  };

  const inner = write(path.join(root, 'a.jpg'));
  const inner2 = write(path.join(root, 'b.jpg'));
  const outsider = write(path.join(outside, 'secret.jpg'));
  const otherFile = write(path.join(other, 'c.jpg'));

  section('1. 未授权时不缓存拒绝，也不放行');
  resetCalls();
  check('未授权目录内的文件被拒', authz.isPathAuthorized(inner) === false);
  check(
    '空路径 / 非字符串被拒',
    authz.isPathAuthorized('') === false && authz.isPathAuthorized(null) === false
  );

  section('2. 授权的第一次访问做 realpath，之后不再做');
  authz.authorizeRoot(root);
  resetCalls();
  check('第一次访问放行', authz.isPathAuthorized(inner) === true);
  check('第一次访问确实做了 realpath', realpathCalls > 0, `realpath ${realpathCalls} 次`);

  resetCalls();
  for (let i = 0; i < 200; i += 1) {
    if (!authz.isPathAuthorized(inner)) throw new Error('缓存命中后仍应放行');
  }
  check(
    '同一路径 200 次重复访问，0 次 realpath',
    realpathCalls === 0,
    `realpath ${realpathCalls} 次`
  );

  // 同目录的另一个文件第一次仍要做一次（缓存键是完整路径，不是目录）
  resetCalls();
  authz.isPathAuthorized(inner2);
  check(
    '同目录的另一个文件第一次仍 realpath 一次',
    realpathCalls > 0,
    `realpath ${realpathCalls} 次`
  );

  section('3. 语义没有放松：逃逸与越界符号链接仍然拒绝');
  // 负结果不缓存：重复查仍然拒绝，且不会因为缓存变成放行
  for (let i = 0; i < 3; i += 1) {
    check(`第 ${i + 1} 次检查仍然拒绝越界路径`, authz.isPathAuthorized(outsider) === false);
  }
  check(
    '`..` 逃逸被拒绝',
    authz.isPathAuthorized(path.join(root, '..', path.basename(outside), 'secret.jpg')) === false
  );
  check('非规范形式但落在根内的路径放行', authz.isPathAuthorized(`${root}/./a.jpg`) === true);

  const linkPath = path.join(root, 'link-to-secret.jpg');
  fs.symlinkSync(outsider, linkPath);
  check('指向根外的符号链接文件被拒绝', authz.isPathAuthorized(linkPath) === false);
  check('同一符号链接重复检查仍然拒绝', authz.isPathAuthorized(linkPath) === false);

  const linkDir = path.join(root, 'outside-dir');
  fs.symlinkSync(outside, linkDir, 'dir');
  check(
    '经由符号链接目录访问根外文件被拒绝',
    authz.isPathAuthorized(path.join(linkDir, 'secret.jpg')) === false
  );

  // 尚不存在的目标（重命名 / 导出新文件）必须仍然放行 —— 这是 canonicalize 向上找祖先的原因
  const pending = path.join(root, 'not-created-yet.jpg');
  check('根内尚不存在的目标放行', authz.isPathAuthorized(pending) === true);
  check('根内尚不存在的目标再次放行（命中缓存）', authz.isPathAuthorized(pending) === true);

  section('4. 授权集合变化使缓存失效，新增目录立即可用');
  check('未授权的新目录一开始被拒', authz.isPathAuthorized(otherFile) === false);
  authz.authorizePaths([other]);
  check('授权后立即放行', authz.isPathAuthorized(otherFile) === true);
  check('原有的根不受影响', authz.isPathAuthorized(inner) === true);

  section('5. 单文件授权同样命中缓存');
  const single = write(path.join(outside, 'only.jpg'));
  authz.authorizeFile(single);
  resetCalls();
  check('单文件授权放行', authz.isPathAuthorized(single) === true);
  check('相邻的未授权文件仍拒绝', authz.isPathAuthorized(outsider) === false);
  resetCalls();
  authz.isPathAuthorized(single);
  check('单文件授权第二次 0 次 realpath', realpathCalls === 0, `realpath ${realpathCalls} 次`);

  fs.realpathSync.native = realNative;
  process.exit(summary() === 0 ? 0 : 1);
})();
