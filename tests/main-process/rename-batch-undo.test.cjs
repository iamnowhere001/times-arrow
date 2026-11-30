/**
 * v0.7.0（F31 / F33）：批量重命名的批次标识与整批撤销。
 *
 * 三件事必须成立：
 *   1. `rename-file` 收下 batchId 后写进操作日志 —— 否则「撤销本次改名」无从知道撤哪些；
 *   2. `undo-rename-batch` 按**逆序**改回，且能识别链式改名（A 改成 B 的旧名）；
 *   3. 仅大小写变化必须真的落盘，不能被「同一 inode」判成「无需操作」而静默跳过。
 *
 * 运行：npm run test:main
 */
const fs = require('fs');
const path = require('path');
const { loadMainProcess, createChecker, tempDir } = require('./harness.cjs');

const { call } = loadMainProcess();
const { check, section, summary } = createChecker();

(async () => {
  const dir = tempDir('pm-rename-batch-');
  await call('authorize-paths', [dir]);

  const mk = (name, content = name) => {
    const full = path.join(dir, name);
    fs.writeFileSync(full, content);
    return full;
  };
  const exists = (name) => fs.existsSync(path.join(dir, name));
  const names = () => fs.readdirSync(dir).sort();

  section('1. 批次标识写入操作日志');
  const a = mk('a.jpg');
  const b = mk('b.jpg');
  const batchId = 'test-batch-1';
  let r = await call('rename-file', a, path.join(dir, '2026-01-01_001.jpg'), batchId);
  check(
    '第一条改名成功',
    r.ok === true && r.data.path.endsWith('2026-01-01_001.jpg'),
    JSON.stringify(r)
  );
  r = await call('rename-file', b, path.join(dir, '2026-01-01_002.jpg'), batchId);
  check('第二条改名成功', r.ok === true && r.data.path.endsWith('2026-01-01_002.jpg'));

  const log = await call('get-operation-log', { offset: 0, limit: 20, type: 'rename' });
  const batchEntries = (log.data?.entries ?? []).filter((entry) => entry.batch === batchId);
  check('两条记录都带同一个 batch', batchEntries.length === 2, JSON.stringify(batchEntries));
  check(
    'from / to 都记全了',
    batchEntries.every((entry) => entry.from && entry.to)
  );

  section('2. 整批撤销按逆序改回');
  const undo = await call('undo-rename-batch', batchId);
  check('撤销返回成功', undo.ok === true, JSON.stringify(undo));
  check('两项都改回', undo.ok && undo.data.restored.length === 2, JSON.stringify(undo.data));
  check('没有失败项', undo.ok && undo.data.failed.length === 0);
  check('磁盘回到原名', exists('a.jpg') && exists('b.jpg'), names().join(','));
  check('新的名字已消失', !exists('2026-01-01_001.jpg') && !exists('2026-01-01_002.jpg'));

  const redo = await call('undo-rename-batch', [batchId]);
  check('同一批不能重复撤销', redo.ok === false, JSON.stringify(redo));

  section('3. 链式改名（A 变成 B 的旧名）能整批回滚');
  mk('chain-a.jpg', 'A');
  mk('chain-b.jpg', 'B');
  const chainBatch = 'test-batch-chain';
  // 先 A → tmp，再 B → A：此时如果正序回滚，B 想改回 chain-b 时会撞上还没让位的 chain-a
  await call(
    'rename-file',
    path.join(dir, 'chain-a.jpg'),
    path.join(dir, 'chain-tmp.jpg'),
    chainBatch
  );
  await call(
    'rename-file',
    path.join(dir, 'chain-b.jpg'),
    path.join(dir, 'chain-a.jpg'),
    chainBatch
  );
  const chainUndo = await call('undo-rename-batch', chainBatch);
  check(
    '链式回滚全部成功',
    chainUndo.ok && chainUndo.data.failed.length === 0,
    JSON.stringify(chainUndo.data)
  );
  check(
    '两个文件都回到最初的名字',
    exists('chain-a.jpg') && exists('chain-b.jpg') && !exists('chain-tmp.jpg'),
    names().join(',')
  );
  check(
    '内容没有串（A 仍是 A、B 仍是 B）',
    fs.readFileSync(path.join(dir, 'chain-a.jpg'), 'utf8') === 'A' &&
      fs.readFileSync(path.join(dir, 'chain-b.jpg'), 'utf8') === 'B'
  );

  section('4. 仅大小写变化必须真的落盘');
  mk('Case.JPG', 'case');
  const caseRes = await call(
    'rename-file',
    path.join(dir, 'Case.JPG'),
    path.join(dir, 'case.jpg'),
    'test-batch-case'
  );
  check('返回成功且不加序号', caseRes.ok && !caseRes.data.conflicted, JSON.stringify(caseRes));
  const after = names();
  check('磁盘上的名字变成小写', after.includes('case.jpg'), after.join(','));
  check('大写名不再存在（大小写不敏感的比较用 inode 兜底）', !after.includes('Case.JPG'));
  const caseUndo = await call('undo-rename-batch', 'test-batch-case');
  check(
    '大小写改名也能撤销',
    caseUndo.ok && caseUndo.data.restored.length === 1,
    JSON.stringify(caseUndo)
  );

  section('5. 安全边界');
  const unknown = await call('undo-rename-batch', 'no-such-batch');
  check('不存在的批次明确失败', unknown.ok === false && typeof unknown.error === 'string');
  const empty = await call('undo-rename-batch', '');
  check('空批次标识被拒绝', empty.ok === false);

  const outside = tempDir('pm-rename-outside-');
  const victim = path.join(outside, 'victim.jpg');
  fs.writeFileSync(victim, 'x');
  const denied = await call('rename-file', victim, path.join(outside, 'renamed.jpg'), 'x');
  check('未授权路径的重命名被拒绝', denied.ok === false, JSON.stringify(denied));

  summary();
})();
