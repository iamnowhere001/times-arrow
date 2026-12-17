/**
 * 配置备份与恢复（F41）。
 *
 * 覆盖四条：手动备份 → 列表 → 恢复（含「恢复前再备份」）→ 拒绝非法标识。
 * 另外验证保留上限：不能无限堆，也不能把最近几份误删。
 *
 * 运行：npm run test:main -- config-backup
 */
const fs = require('fs');
const path = require('path');
const { loadMainProcess, createChecker, tempDir, waitForStartup } = require('./harness.cjs');

const { check, section, summary } = createChecker();
const userData = tempDir('pm-userdata-backup-');
const configPath = path.join(userData, 'config.json');
const backupDir = path.join(userData, 'backups');

process.env.DEEPSEEK_API_KEY = '';

// 启动前放一份「用户数据」：收藏 + 相簿
fs.writeFileSync(
  path.join(userData, 'preferences.json'),
  JSON.stringify({ version: 1, preferences: { theme: 'dark' } })
);
fs.writeFileSync(
  configPath,
  JSON.stringify({
    version: 2,
    favorites: ['fileid-aaa', 'fileid-bbb'],
    albums: [{ name: '旅行' }],
  })
);

const app = loadMainProcess({ userData });
const { call } = app;
const settleStartup = () => waitForStartup(userData);
const readDiskConfig = () => JSON.parse(fs.readFileSync(configPath, 'utf8'));
const listBackupFiles = () =>
  fs.existsSync(backupDir) ? fs.readdirSync(backupDir).filter((n) => n.endsWith('.json')) : [];

(async () => {
  await settleStartup();

  section('1. 手动备份');
  const created = await call('config-backup-create');
  check('备份成功', created.ok === true, created.error);
  const id = created.data?.id;
  check('返回备份标识', typeof id === 'string' && /^config-backup-\d+\.json$/.test(id), id);
  check(
    '备份内含 config.json',
    created.data?.files?.includes('config.json'),
    created.data?.files?.join(',')
  );
  check(
    '备份不含视图偏好文件（ADR-041）',
    !created.data?.files?.includes('preferences.json'),
    created.data?.files?.join(',')
  );
  check('备份文件已落盘', fs.existsSync(path.join(backupDir, id)));

  section('2. 列表');
  const listed = await call('config-backup-list');
  check('列表成功', listed.ok === true);
  check('至少一条', Array.isArray(listed.data) && listed.data.length >= 1);
  const first = listed.data[0];
  check('最新一条就是刚创建的', first?.id === id, first?.id);
  check('来源标注为手动备份', first?.reasonLabel === '手动备份', first?.reasonLabel);
  check('可解析', first?.parseOk === true);
  check('记录应用版本', typeof first?.appVersion === 'string');

  section('2.5 恢复前预览差异');
  // 模拟「用户把配置改坏了」：收藏清空
  fs.writeFileSync(configPath, JSON.stringify({ version: 2, favorites: [] }));
  const preview = await call('config-backup-preview', id);
  check('预览成功', preview.ok === true, preview.error);
  check('快照里有 config.json', preview.data?.hasConfig === true);
  const favDiff = preview.data?.changed?.find((item) => item.key === 'favorites');
  check(
    '对比出收藏差异：当前 0 → 快照 2',
    favDiff?.current === 0 && favDiff?.snapshot === 2,
    JSON.stringify(favDiff)
  );
  check(
    '未变化的项不进入 changed',
    preview.data?.changed?.every((item) => item.snapshot !== item.current) === true
  );
  const badPreview = await call('config-backup-preview', '../config.json');
  check('拒绝非法标识', badPreview.ok === false, JSON.stringify(badPreview));

  section('3. 恢复：覆盖当前配置，且先备份当前状态');
  // 恢复在主进程里带二次确认；桩默认返回「取消」，这里模拟用户点「恢复」
  app.fakeElectron.dialog.showMessageBox = async () => ({ response: 1 });
  const beforeCount = listBackupFiles().length;

  const restored = await call('config-backup-restore', id);
  check('恢复成功', restored.ok === true, restored.error);
  check('提示需要重新加载', restored.data?.needReload === true);
  check('记录了恢复前的快照', typeof restored.data?.preRestoreId === 'string');
  check(
    '恢复前快照确实新增了一份',
    listBackupFiles().length === beforeCount + 1,
    `${beforeCount} → ${listBackupFiles().length}`
  );

  const after = readDiskConfig();
  check(
    '收藏恢复回来了',
    Array.isArray(after.favorites) && after.favorites.length === 2,
    JSON.stringify(after.favorites)
  );
  check('相簿恢复回来了', Array.isArray(after.albums) && after.albums[0]?.name === '旅行');
  const prefsAfterRestore = JSON.parse(
    fs.readFileSync(path.join(userData, 'preferences.json'), 'utf8')
  );
  check(
    '恢复标注不覆盖视图偏好',
    prefsAfterRestore.preferences?.theme === 'dark',
    JSON.stringify(prefsAfterRestore)
  );
  // 内存缓存必须被清掉，否则 load-config 还会吐旧值
  const reloaded = await call('load-config');
  check(
    '重新读取拿到的是恢复后的配置',
    Array.isArray(reloaded.data?.favorites) && reloaded.data.favorites.length === 2,
    JSON.stringify(reloaded.data?.favorites)
  );

  section('4. 拒绝非法标识（防路径穿越）');
  for (const bad of ['../config.json', '/etc/passwd', 'config-backup-x.json', '', null]) {
    // eslint-disable-next-line no-await-in-loop -- 逐个校验，失败信息要按入参定位
    const res = await call('config-backup-restore', bad);
    check(`拒绝 ${JSON.stringify(bad)}`, res.ok === false, JSON.stringify(res));
  }

  section('5. 保留上限');
  // 连续备份必须串行：这里测的正是「一份接一份」时的轮转行为
  /* eslint-disable no-await-in-loop */
  for (let i = 0; i < 6; i += 1) {
    const res = await call('config-backup-create');
    if (!res.ok) check(`第 ${i + 1} 次备份成功`, false, res.error);
  }
  /* eslint-enable no-await-in-loop */
  const finalList = await call('config-backup-list');
  check('最多保留 5 份', finalList.data.length <= 5, `实际 ${finalList.data.length}`);
  check('磁盘文件数与列表一致', listBackupFiles().length === finalList.data.length);

  section('6. 版本记录独立于 config.json');
  const { createConfigBackup } = require('../../electron/main/config-backup.cjs');
  const stateDir = tempDir('pm-userdata-backup-state-');
  const freshConfig = path.join(stateDir, 'config.json');
  fs.writeFileSync(freshConfig, JSON.stringify({ version: 2, favorites: ['keep-me'] }));
  const mod = createConfigBackup({
    userDataDir: stateDir,
    appVersion: '9.9.9',
    logger: { info() {}, warn() {} },
  });
  check('首次读取为空（视为新用户）', (await mod.readLastRunVersion()) === '');
  await mod.writeLastRunVersion('0.7.3');
  check('写入后可读回', (await mod.readLastRunVersion()) === '0.7.3');
  check(
    '没有碰 config.json',
    JSON.parse(fs.readFileSync(freshConfig, 'utf8')).favorites?.[0] === 'keep-me'
  );
  check('没有产生 .bak', !fs.existsSync(`${freshConfig}.bak`));

  process.exit(summary() ? 1 : 0);
})();
