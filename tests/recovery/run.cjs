/**
 * 恢复演练：把「数据可恢复」从口头承诺变成一条可重复执行的脚本。
 *
 * 四条演练对应 ROADMAP §10 F41（v0.8.0 公开发布信任版）的恢复清单：
 *   1. config.json.bak 恢复：导入覆盖后，旧配置必须还能从 .bak 拿回来；
 *   2. orphans 路径重连：来源搬家后，按内容指纹把孤儿标注续回主字段；
 *   3. 回收站撤销：按「文件名 + 体积 + mtime」从 ~/.Trash 取回；
 *   4. 配置导入导出：导出不含 API Key，导入能完整替换并留底。
 *
 * 全部在临时 HOME / 临时 userData 里跑，不碰真实照片库与真实回收站。
 * 与 main-process 单元测试不同，这里按「演练顺序」执行：
 * 后一步消费前一步留下的磁盘状态 —— 正是真实恢复时的样子。
 */
const fs = require('fs');
const path = require('path');
const { loadMainProcess, createChecker, tempDir } = require('../main-process/harness.cjs');
const { createStore } = require('../../electron/main/store.cjs');
const { computeFileFingerprints } = require('../../electron/lib/fingerprint.cjs');

const check = createChecker();

// HOME 必须在加载主进程之前改：os.homedir() 决定 ~/.Trash 的位置
const fakeHome = tempDir('pm-recovery-home-');
process.env.HOME = fakeHome;
fs.mkdirSync(path.join(fakeHome, '.Trash'), { recursive: true });

const userData = tempDir('pm-recovery-data-');
const app = loadMainProcess({ userData });
const configPath = path.join(userData, 'config.json');
const backupPath = `${configPath}.bak`;

const settle = () => new Promise((resolve) => setTimeout(resolve, 60));

(async () => {
  await settle();

  /* ---------------------------------------------------------------- 1 */
  check.section('1. .bak 恢复：配置被覆盖后仍能拿回原配置');

  const original = { favorites: ['fileId-original'], tags: { 旅行: ['a'] }, version: 2 };
  const seeded = await app.call('save-config', original);
  check.check('原配置已写入', seeded.ok === true, JSON.stringify(seeded));

  // 覆盖一次：store 写盘前会自动把上一版轮转到 .bak
  await app.call('save-config', { favorites: ['fileId-replacement'] });
  check.check('覆盖后留下 .bak', fs.existsSync(backupPath));

  const backupRaw = fs.readFileSync(backupPath, 'utf8');
  const backupData = JSON.parse(backupRaw);
  check.check(
    '.bak 里是覆盖前的收藏',
    backupData.favorites?.[0] === 'fileId-original',
    backupRaw.slice(0, 120)
  );

  // 演练「从备份文件恢复」：cp 回原路径，再用一个全新 store 读（绕开主进程缓存）
  fs.writeFileSync(configPath, backupRaw, 'utf8');
  const freshStore = createStore({ userDataDir: userData, logger: { warn() {}, info() {} } });
  const afterRestore = await freshStore.readStore('config.json');
  check.check(
    '.bak 恢复后收藏完整',
    afterRestore.favorites?.[0] === 'fileId-original',
    JSON.stringify(afterRestore.favorites)
  );
  check.check('标签一并恢复', afterRestore.tags?.旅行?.[0] === 'a');

  /* ---------------------------------------------------------------- 2 */
  check.section('2. orphans 重连：来源搬家后续接标注');

  const oldRoot = path.join(userData, '旧卷', '图库');
  const newRoot = path.join(userData, '新卷', '图库');
  for (const dir of [oldRoot, newRoot]) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'photo.jpg'), 'PHOTO-DATA');
  }

  const orphanPath = path.join(oldRoot, 'photo.jpg');
  const orphanConfig = {
    version: 2,
    sources: [{ path: oldRoot, kind: 'directory' }],
    orphans: { favorites: [orphanPath] },
    favorites: [],
  };
  // 走真实 IPC 写入：主进程的内存快照与磁盘必须同时更新
  await app.call('save-config', orphanConfig);

  const authorized = await app.call('authorize-paths', [newRoot]);
  check.check('目标目录已授权', authorized.ok === true, JSON.stringify(authorized));

  const relinked = await app.call('relink-source', oldRoot, newRoot);
  check.check('重连返回成功', relinked.ok === true, JSON.stringify(relinked));
  check.check(
    '孤儿记录被采纳',
    relinked.ok && relinked.data.count === 1,
    JSON.stringify(relinked.data)
  );

  const configAfterRelink = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  check.check(
    'sources 已指向新路径',
    configAfterRelink.sources?.[0]?.path === newRoot,
    JSON.stringify(configAfterRelink.sources)
  );
  check.check(
    'orphans 已清空',
    (configAfterRelink.orphans?.favorites ?? []).length === 0,
    JSON.stringify(configAfterRelink.orphans)
  );

  const expected = await computeFileFingerprints([path.join(newRoot, 'photo.jpg')], 8);
  check.check(
    '收藏按新路径的内容指纹续上',
    configAfterRelink.favorites?.[0] === expected[path.join(newRoot, 'photo.jpg')],
    JSON.stringify(configAfterRelink.favorites)
  );

  /* ---------------------------------------------------------------- 3 */
  check.section('3. 回收站撤销：三重校验取回');

  const originalFile = path.join(userData, '待恢复', 'important.jpg');
  fs.mkdirSync(path.dirname(originalFile), { recursive: true });
  const fileBytes = Buffer.from('IMPORTANT-PHOTO');
  const statTime = Date.now() - 60_000;

  const trashed = path.join(fakeHome, '.Trash', 'important.jpg');
  fs.writeFileSync(trashed, fileBytes);
  fs.utimesSync(trashed, new Date(statTime), new Date(statTime));

  const opId = 'recovery-drill-delete';
  fs.appendFileSync(
    path.join(userData, 'operation-log.jsonl'),
    JSON.stringify({
      id: opId,
      at: Date.now(),
      type: 'delete',
      from: originalFile,
      size: fileBytes.length,
      mtime: statTime,
    }) + '\n'
  );

  // 真实恢复时用户会先重新导入那个文件夹；撤销要求原路径在本会话白名单内
  await app.call('authorize-paths', [path.dirname(originalFile)]);

  const restored = await app.call('undo-operation', opId);
  check.check('撤销返回成功', restored.ok === true, JSON.stringify(restored));
  check.check('文件已回到原位', fs.existsSync(originalFile));
  check.check(
    '内容完整',
    fs.existsSync(originalFile) && fs.readFileSync(originalFile).equals(fileBytes)
  );
  check.check('回收站里的副本已移走', !fs.existsSync(trashed));

  /* ---------------------------------------------------------------- 4 */
  check.section('4. 配置导入导出：格式标识与密钥边界');

  const exportPath = path.join(userData, 'exported-config.json');
  app.fakeElectron.dialog.showSaveDialog = async () => ({ canceled: false, filePath: exportPath });

  const exported = await app.call('export-config');
  check.check('导出成功', exported.ok && !!exported.data?.path, JSON.stringify(exported));
  const payload = JSON.parse(fs.readFileSync(exportPath, 'utf8'));
  check.check('格式标识仍是 PhotoMinder', payload.app === 'PhotoMinder', payload.app);
  check.check('不含 API Key 字段', !('apiKey' in payload) && !('aiConfig' in payload));

  app.fakeElectron.dialog.showOpenDialog = async () => ({
    canceled: false,
    filePaths: [exportPath],
  });
  app.fakeElectron.dialog.showMessageBox = async () => ({ response: 1 });
  const imported = await app.call('import-config');
  check.check(
    '导入成功且要求重载',
    imported.ok && imported.data?.needReload === true,
    JSON.stringify(imported)
  );
  check.check('导入前留了 .bak', fs.existsSync(backupPath));

  process.exit(check.summary() > 0 ? 1 : 0);
})();
