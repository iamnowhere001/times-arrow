/**
 * 只读卷 / 无写权限的目标目录（2026-12-12，§3.8）。
 *
 * 写操作的入口先问一次「这里能写吗」，而不是占位、复制到一半才抛 EROFS ——
 * 后者会在用户目录里留下占位空文件或半份副本。这里钉住：
 * 可写目录返回 null，不可写 / 不存在都必须给出面向用户的中文原因。
 *
 * 运行：npm run test:main
 */
const fs = require('fs');
const path = require('path');
const { createChecker, tempDir } = require('./harness.cjs');
const { ensureWritableDir } = require('../../electron/main/fs-ops.cjs');

const { check, section, summary } = createChecker();

(async () => {
  section('可写与不可写');

  const writable = tempDir('pm-writable-');
  check('普通临时目录可写', (await ensureWritableDir(writable)) === null);

  const missing = path.join(writable, 'not-there');
  const missingReason = await ensureWritableDir(missing);
  check(
    '不存在的目录给出可读原因',
    typeof missingReason === 'string' && missingReason.includes('只读'),
    String(missingReason)
  );

  // 去掉写权限：模拟只读卷（测试以普通用户运行；root 下 mode 不生效，跳过该断言）
  const readonly = tempDir('pm-readonly-');
  let readonlyReason;
  try {
    fs.chmodSync(readonly, 0o500);
    readonlyReason = await ensureWritableDir(readonly);
  } finally {
    fs.chmodSync(readonly, 0o700);
  }
  if (process.getuid && process.getuid() === 0) {
    console.log('  SKIP  以 root 运行，权限位不生效');
  } else {
    check(
      '没有写权限的目录被拦下',
      typeof readonlyReason === 'string' && readonlyReason.includes('只读'),
      String(readonlyReason)
    );
  }

  fs.rmSync(writable, { recursive: true, force: true });
  fs.rmSync(readonly, { recursive: true, force: true });

  process.exit(summary() > 0 ? 1 : 0);
})();
