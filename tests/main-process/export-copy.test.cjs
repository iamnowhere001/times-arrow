/**
 * 原格式导出走「主进程按字节复制」的边界测试。
 *
 * 守两件事：
 * 1. 复制出来的文件与源文件逐字节一致，且源文件不被改动；
 * 2. 复制和 base64 写入共享同一套授权 / 不覆盖语义 —— 未授权路径拒绝、
 *    同名自动追加序号、源文件缺失时不得留下 0 字节占位。
 *
 * 运行：npm run test:main -- export-copy
 */
const fs = require('fs');
const path = require('path');
const { loadMainProcess, createChecker, tempDir } = require('./harness.cjs');

const { call } = loadMainProcess();
const { check, section, summary } = createChecker();

/** 造一份带可识别内容的「大」文件：大小超过普通缩略图，足以覆盖真实导出的路径 */
const sampleBytes = () => {
  const size = 1.5 * 1024 * 1024;
  const buffer = Buffer.alloc(size);
  for (let i = 0; i < size; i += 1) buffer[i] = i % 251;
  return buffer;
};

(async () => {
  const srcDir = tempDir('pm-export-src-');
  const dstDir = tempDir('pm-export-dst-');
  const outsideDir = tempDir('pm-export-out-');
  const sourcePath = path.join(srcDir, '原图.JPG');
  const bytes = sampleBytes();
  fs.writeFileSync(sourcePath, bytes);
  await call('authorize-paths', [srcDir, dstDir]);

  section('1. 原格式导出：逐字节复制');
  const first = await call('copy-file-unique', sourcePath, dstDir, '原图.JPG');
  check('复制返回成功', first.ok === true, JSON.stringify(first));
  const firstPath = first.ok ? first.data.path : '';
  check('落在目标目录且文件名正确', path.dirname(firstPath) === dstDir, firstPath);
  check(
    '输出与源文件逐字节一致',
    first.ok && fs.readFileSync(first.data.path).equals(bytes),
    first.ok ? `${fs.statSync(first.data.path).size} bytes` : '无输出'
  );
  check('源文件原样保留', fs.readFileSync(sourcePath).equals(bytes));

  section('2. 同名冲突：追加序号而不是覆盖');
  const second = await call('copy-file-unique', sourcePath, dstDir, '原图.JPG');
  check('第二次复制成功', second.ok === true, JSON.stringify(second));
  check(
    '占用了 -1 结尾的新名字',
    second.ok && /-1\.JPG$/.test(second.data.path),
    second.ok ? second.data.path : ''
  );
  check(
    '两份文件内容都保留',
    first.ok &&
      second.ok &&
      fs.readFileSync(first.data.path).equals(bytes) &&
      fs.readFileSync(second.data.path).equals(bytes)
  );

  section('3. 未授权路径一律拒绝');
  const outsideSource = path.join(outsideDir, 'outside.jpg');
  fs.writeFileSync(outsideSource, 'OUTSIDE');
  const untrustedSource = await call('copy-file-unique', outsideSource, dstDir, 'outside.jpg');
  check(
    '未授权源路径被拒绝',
    untrustedSource.ok === false && /未授权/.test(untrustedSource.error),
    JSON.stringify(untrustedSource)
  );
  const untrustedTarget = await call('copy-file-unique', sourcePath, outsideDir, '原图.JPG');
  check(
    '未授权目标目录被拒绝',
    untrustedTarget.ok === false && /未授权/.test(untrustedTarget.error),
    JSON.stringify(untrustedTarget)
  );

  section('4. 源文件缺失：明确失败且不留占位');
  const missing = await call(
    'copy-file-unique',
    path.join(srcDir, 'missing.jpg'),
    dstDir,
    'missing.jpg'
  );
  check('返回失败而不是成功', missing.ok === false, JSON.stringify(missing));
  check('目标目录没有留下 0 字节占位', !fs.existsSync(path.join(dstDir, 'missing.jpg')));

  section('5. 保留目录结构：相对子目录只允许落在目标目录内');
  const nested = await call('copy-file-unique', sourcePath, dstDir, '原图.JPG', '2024/05');
  check('带子目录复制成功', nested.ok === true, JSON.stringify(nested));
  check(
    '落在目标目录的相对子目录里',
    nested.ok && path.dirname(nested.data.path) === path.join(dstDir, '2024', '05'),
    nested.ok ? nested.data.path : ''
  );
  check('子目录里的文件内容一致', nested.ok && fs.readFileSync(nested.data.path).equals(bytes));
  const nestedWrite = await call(
    'write-file-unique',
    dstDir,
    'note.txt',
    Buffer.from('hello').toString('base64'),
    '2024/05'
  );
  check('带子目录写入成功', nestedWrite.ok === true, JSON.stringify(nestedWrite));
  check(
    '写入也落在同一子目录',
    nestedWrite.ok && path.dirname(nestedWrite.data.path) === path.join(dstDir, '2024', '05'),
    nestedWrite.ok ? nestedWrite.data.path : ''
  );

  for (const badSubDir of ['../outside', '/etc', 'a/../../b', 'a/./b']) {
    // eslint-disable-next-line no-await-in-loop -- 逐个校验，失败信息要按入参定位
    const rejected = await call('copy-file-unique', sourcePath, dstDir, 'evil.jpg', badSubDir);
    check(
      `拒绝非法子目录 ${JSON.stringify(badSubDir)}`,
      rejected.ok === false,
      JSON.stringify(rejected)
    );
  }
  check('没有在目标目录外创建文件', !fs.existsSync(path.join(path.dirname(dstDir), 'outside')));

  process.exit(summary() === 0 ? 0 : 1);
})().catch((e) => {
  console.error('测试异常:', e);
  process.exit(1);
});
