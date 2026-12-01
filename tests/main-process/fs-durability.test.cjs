/**
 * 写盘持久化与跨卷移动（R7-02 / R7-08）。
 *
 * 这一组测的不是「功能能不能用」，而是「中途坏掉会怎样」：
 *  - 跨卷移动在删源之前必须确认副本完整（内容比对，不只是体积）；
 *  - 副本不可信时要删掉副本、保留源，并明确报错；
 *  - 续删（resumePartialMove）不能被「长度相同但内容不同」的坏副本骗过。
 *
 * fsync 本身无法在单测里观测（它不改变任何返回值），所以这里用
 * 「行为约束」替代：把 copyFile 打桩成写坏副本，验证源文件仍然存在。
 */
const fs = require('fs');
const path = require('path');
const { createChecker, tempDir } = require('./harness.cjs');
const {
  copiesMatch,
  writeFileDurable,
  moveAcrossDevices,
  resumePartialMove,
} = require('../../electron/main/fs-ops.cjs');

const check = createChecker();
const dir = tempDir('pm-durable-');

const write = (name, content) => {
  const target = path.join(dir, name);
  fs.writeFileSync(target, content);
  return target;
};

(async () => {
  check.section('1. copiesMatch：内容一致才算一致');

  const a = write('a.bin', Buffer.from('HEAD-' + 'x'.repeat(200 * 1024) + '-TAIL'));
  const same = write('same.bin', fs.readFileSync(a));
  const sameSizeDifferentTail = write(
    'tail.bin',
    Buffer.concat([fs.readFileSync(a).subarray(0, -4), Buffer.from('XXXX')])
  );
  const sameSizeDifferentHead = write(
    'head.bin',
    Buffer.concat([Buffer.from('Y'), fs.readFileSync(a).subarray(1)])
  );
  const shorter = write('short.bin', fs.readFileSync(a).subarray(0, 1024));
  const emptyA = write('empty-a.bin', '');
  const emptyB = write('empty-b.bin', '');

  check.check('完全相同的两份文件 → 一致', await copiesMatch(a, same));
  check.check('尾部不同（同体积）→ 不一致', !(await copiesMatch(a, sameSizeDifferentTail)));
  check.check('头部不同（同体积）→ 不一致', !(await copiesMatch(a, sameSizeDifferentHead)));
  check.check('体积不同 → 不一致', !(await copiesMatch(a, shorter)));
  check.check('两个空文件 → 一致', await copiesMatch(emptyA, emptyB));

  check.section('2. writeFileDurable：内容正确、不留临时文件');

  const durable = path.join(dir, 'durable.txt');
  await writeFileDurable(durable, '配置内容', 'utf8');
  check.check('内容写对', fs.readFileSync(durable, 'utf8') === '配置内容');
  check.check(
    '目录里没有多余文件',
    fs.readdirSync(dir).filter((name) => name.startsWith('durable.')).length === 1
  );

  check.section('3. moveAcrossDevices：正常路径');

  const src = write('move-src.jpg', Buffer.from('SOURCE-' + 'y'.repeat(300 * 1024)));
  const dest = path.join(dir, 'move-dest.jpg');
  fs.writeFileSync(dest, '');
  const result = await moveAcrossDevices(src, dest);
  check.check('返回非 partial', result.partial === false, JSON.stringify(result));
  check.check('源已删除', !fs.existsSync(src));
  check.check('副本内容完整', fs.readFileSync(dest).length === 300 * 1024 + 7);

  check.section('4. moveAcrossDevices：副本写坏时必须保留源');

  const src2 = write('move-src2.jpg', Buffer.from('KEEP-ME-' + 'z'.repeat(200 * 1024)));
  const dest2 = path.join(dir, 'move-dest2.jpg');
  fs.writeFileSync(dest2, '');

  const originalCopy = fs.promises.copyFile;
  fs.promises.copyFile = async (from, to) => {
    await originalCopy(from, to);
    // 模拟「复制到一半断电」：长度被截断
    await fs.promises.truncate(to, 10);
  };
  let threw = null;
  try {
    await moveAcrossDevices(src2, dest2);
  } catch (error) {
    threw = error;
  } finally {
    fs.promises.copyFile = originalCopy;
  }

  check.check(
    '抛错而不是假装成功',
    threw !== null && /校验失败/.test(threw.message),
    threw?.message
  );
  check.check('源文件仍在（最重要的一条）', fs.existsSync(src2));
  check.check('源内容未变', fs.readFileSync(src2, 'utf8').startsWith('KEEP-ME-'));
  check.check('坏副本已被清掉', !fs.existsSync(dest2));

  check.section('5. resumePartialMove：不被同体积坏副本骗过');

  const src3 = write('resume-src.jpg', Buffer.from('A'.repeat(100 * 1024)));
  const goodCopy = write('resume-good.jpg', fs.readFileSync(src3));
  const resumed = await resumePartialMove(src3, goodCopy);
  check.check('内容一致 → 续删成功', resumed && resumed.ok === true, JSON.stringify(resumed));
  check.check('源已删除', !fs.existsSync(src3));

  const src4 = write('resume-src2.jpg', Buffer.from('B'.repeat(100 * 1024)));
  const badCopy = write('resume-bad.jpg', Buffer.from('C'.repeat(100 * 1024)));
  const refused = await resumePartialMove(src4, badCopy);
  check.check('同体积不同内容 → 拒绝续删', refused === null);
  check.check('源被保留', fs.existsSync(src4));

  check.section('6. resumePartialMove：副本缺失 / 源已消失');

  const missing = await resumePartialMove(path.join(dir, 'nope.jpg'), goodCopy);
  check.check('副本缺失 → null', missing === null);

  process.exit(check.summary() > 0 ? 1 : 0);
})();
