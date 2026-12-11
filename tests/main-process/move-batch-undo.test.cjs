/**
 * 移动必须可撤销（2026-12 审查 2.6）。
 *
 * 批判点：重命名有「撤销本次改名」，删除有回收站，**移动成功后没有任何撤销入口** ——
 * 而它恰恰是最容易点错目标文件夹的一条，移到库外还会直接把条目从列表里摘掉。
 * 撤销能力的分布不对称，说明它不是统一设计，而是逐个功能补上去的。
 *
 * 现在 `move-files` 给每次调用生成一个批次标识并写进操作日志，
 * `undo-move-batch` 按批次逆序移回。四条语义必须成立：
 *   1. 批次标识写到每条 move 记录上（否则无从知道撤哪些）；
 *   2. 整批移回原目录，内容不串；
 *   3. 同一批不能重复撤销（否则会把用户后来放进去的文件再搬走）；
 *   4. 原位置已有同名文件时明确失败，绝不覆盖。
 *
 * 运行：npm run test:main -- move-batch
 */
const fs = require('fs');
const path = require('path');
const { loadMainProcess, createChecker, tempDir } = require('./harness.cjs');

const { call } = loadMainProcess();
const { check, section, summary } = createChecker();

(async () => {
  const src = tempDir('pm-move-src-');
  const dest = tempDir('pm-move-dest-');
  await call('authorize-paths', [src, dest]);

  const mk = (dir, name, content = name) => {
    const full = path.join(dir, name);
    fs.writeFileSync(full, content);
    return full;
  };
  const exists = (dir, name) => fs.existsSync(path.join(dir, name));
  const names = (dir) => fs.readdirSync(dir).sort();

  section('1. 移动写入批次标识');
  mk(src, 'a.jpg', 'A');
  mk(src, 'b.jpg', 'B');
  const moved = await call('move-files', [path.join(src, 'a.jpg'), path.join(src, 'b.jpg')], dest);
  check('移动成功', moved.ok === true, JSON.stringify(moved));
  check('返回批次标识', typeof moved.data?.batch === 'string' && moved.data.batch.length > 0);
  check(
    '两个文件都到了目标目录',
    exists(dest, 'a.jpg') && exists(dest, 'b.jpg'),
    names(dest).join(',')
  );

  const log = await call('get-operation-log', { offset: 0, limit: 20, type: 'move' });
  const batchEntries = (log.data?.entries ?? []).filter((e) => e.batch === moved.data.batch);
  check('两条记录都带同一个批次', batchEntries.length === 2, JSON.stringify(batchEntries));
  check(
    'from / to 都记全了',
    batchEntries.every((e) => e.from && e.to)
  );

  section('2. 整批移回原目录，内容不串');
  const undo = await call('undo-move-batch', moved.data.batch);
  check('撤销返回成功', undo.ok === true, JSON.stringify(undo));
  check('两项都移回', undo.ok && undo.data.restored.length === 2, JSON.stringify(undo.data));
  check('没有失败项', undo.ok && undo.data.failed.length === 0);
  check('文件回到源目录', exists(src, 'a.jpg') && exists(src, 'b.jpg'), names(src).join(','));
  check('目标目录已空', names(dest).length === 0, names(dest).join(','));
  check(
    '内容没有串（a 仍是 A、b 仍是 B）',
    fs.readFileSync(path.join(src, 'a.jpg'), 'utf8') === 'A' &&
      fs.readFileSync(path.join(src, 'b.jpg'), 'utf8') === 'B'
  );

  section('3. 同一批不能重复撤销');
  const redo = await call('undo-move-batch', moved.data.batch);
  check('第二次撤销明确失败', redo.ok === false, JSON.stringify(redo));
  check('文件仍在原位（没有被搬走）', exists(src, 'a.jpg') && exists(src, 'b.jpg'));

  section('4. 原位置被占用时绝不覆盖');
  mk(src, 'c.jpg', 'C-ORIGINAL');
  const movedC = await call('move-files', [path.join(src, 'c.jpg')], dest);
  check('先移动成功', movedC.ok === true && exists(dest, 'c.jpg'));
  // 撤销前，用户在原目录新建了同名文件（例如从备份里恢复了一份）
  mk(src, 'c.jpg', 'NEW-AT-ORIGIN');
  const conflict = await call('undo-move-batch', movedC.data.batch);
  check('撤销返回成功（逐条回报）', conflict.ok === true, JSON.stringify(conflict));
  check(
    '这一条被记为失败',
    conflict.ok && conflict.data.failed.length === 1,
    JSON.stringify(conflict.data)
  );
  check(
    '失败原因说明原位置已占用',
    conflict.data.failed[0].reason.includes('原位置已有同名文件'),
    conflict.data.failed[0].reason
  );
  check(
    '原位置的文件没有被覆盖',
    fs.readFileSync(path.join(src, 'c.jpg'), 'utf8') === 'NEW-AT-ORIGIN'
  );
  check(
    '目标位置的文件也没有被删掉',
    fs.readFileSync(path.join(dest, 'c.jpg'), 'utf8') === 'C-ORIGINAL'
  );

  section('5. 原文件夹已不存在时明确失败');
  const src2 = tempDir('pm-move-src2-');
  const dest2 = tempDir('pm-move-dest2-');
  await call('authorize-paths', [src2, dest2]);
  mk(src2, 'd.jpg', 'D');
  const movedD = await call('move-files', [path.join(src2, 'd.jpg')], dest2);
  fs.rmdirSync(src2);
  const goneDir = await call('undo-move-batch', movedD.data.batch);
  check('撤销整体仍返回 ok', goneDir.ok === true, JSON.stringify(goneDir));
  check('这一条失败', goneDir.ok && goneDir.data.failed.length === 1);
  check(
    '原因说明原文件夹已不存在',
    goneDir.data.failed[0].reason.includes('原文件夹已不存在'),
    goneDir.data.failed[0].reason
  );
  check('文件留在目标目录，没有被搬走', exists(dest2, 'd.jpg'));

  section('6. 无成功项的批次 / 不存在的批次');
  const same = await call('move-files', [path.join(dest2, 'd.jpg')], dest2);
  check('同目录移动被跳过', same.ok === true && same.data.results[0].skipped === true);
  const sameUndo = await call('undo-move-batch', same.data.batch);
  check('同目录批次无可撤销项', sameUndo.ok === false, JSON.stringify(sameUndo));
  const unknown = await call('undo-move-batch', 'no-such-batch');
  check('不存在的批次明确失败', unknown.ok === false && typeof unknown.error === 'string');
  const empty = await call('undo-move-batch', '');
  check('空批次标识被拒绝', empty.ok === false);

  process.exit(summary() === 0 ? 0 : 1);
})();
