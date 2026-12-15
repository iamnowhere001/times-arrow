/**
 * 视图偏好独立落盘（ADR-041 / 批 5A）。
 *
 * 覆盖：
 *   1. save-config 按顶层键路由：偏好只写 preferences.json，标注只写 config.json；
 *   2. load-config 把两处拼回同一个 PersistedConfig，注释版本号仍取 config.json；
 *   3. 只带 version 的提交不写任何文件；
 *   4. saveWindowState 只写 preferences.json（窗口几何不碰标注文件）；
 *   5. splitPreferencesOut 迁移：先写新文件再清旧字段、幂等、已有偏好优先；
 *   6. cleanupStaleTemps 清理 preferences.json 遗留的临时文件。
 *
 * 必须在 require store.cjs 之前替换 fs.rename（store 加载时捕获 promisify(fs.rename)）。
 */
const fs = require('fs');
const path = require('path');
const { createChecker, tempDir } = require('./harness.cjs');

const realRename = fs.rename;
let renameTargets = [];
fs.rename = (from, to, callback) => {
  realRename(from, to, (error) => {
    if (!error) renameTargets.push(path.basename(to));
    callback(error);
  });
};

const { createStore } = require('../../electron/main/store.cjs');

const check = createChecker();
const silentLogger = { debug() {}, info() {}, warn() {}, error() {} };
const countWrites = (fileName) => renameTargets.filter((name) => name === fileName).length;
const readJson = (dir, fileName) => JSON.parse(fs.readFileSync(path.join(dir, fileName), 'utf8'));

function registerIpc(store) {
  const ipc = {};
  store.registerStoreIpc({
    handle: (channel, fn) => {
      ipc[channel] = fn;
    },
    ok: (data) => ({ ok: true, data }),
    fail: (error, code) => ({ ok: false, error, code }),
  });
  return ipc;
}

(async () => {
  check.section('1. 偏好写入只落 preferences.json');

  const dir = tempDir('pm-prefs-route-');
  const store = createStore({ userDataDir: dir, logger: silentLogger });
  const ipc = registerIpc(store);
  const configPath = path.join(dir, 'config.json');
  const prefsPath = path.join(dir, 'preferences.json');

  renameTargets = [];
  const prefSave = await ipc['save-config'](null, {
    preferences: { theme: 'dark', viewMode: 'list', lastLocation: null },
    windowBounds: { x: 10, y: 20, width: 1240, height: 820 },
    windowMaximized: false,
    version: 2,
  });
  check.check('保存成功', prefSave.ok === true, prefSave.error);
  check.check('preferences.json 已生成', fs.existsSync(prefsPath));
  check.check('config.json 没有被创建', !fs.existsSync(configPath));
  check.check(
    '写盘只发生一次且目标是 preferences.json',
    countWrites('preferences.json') === 1 && countWrites('config.json') === 0,
    `prefs=${countWrites('preferences.json')} config=${countWrites('config.json')}`
  );
  const prefs = readJson(dir, 'preferences.json');
  check.check('偏好文件有自己的版本号', prefs.version === 1, String(prefs.version));
  check.check(
    '视图偏好原样落盘',
    prefs.preferences?.theme === 'dark' && prefs.preferences?.viewMode === 'list'
  );
  check.check(
    '窗口几何一起落在偏好文件',
    prefs.windowBounds?.width === 1240 && prefs.windowMaximized === false
  );
  check.check('偏好文件不夹带标注字段', prefs.favorites === undefined && prefs.tags === undefined);

  check.section('2. 标注写入不碰 preferences.json');

  renameTargets = [];
  const favSave = await ipc['save-config'](null, {
    favorites: ['fid-a'],
    tags: { 'fid-a': ['旅行'] },
    version: 2,
  });
  check.check('保存成功', favSave.ok === true, favSave.error);
  check.check('config.json 已生成', fs.existsSync(configPath));
  check.check(
    '写盘只落在 config.json',
    countWrites('config.json') === 1 && countWrites('preferences.json') === 0,
    `config=${countWrites('config.json')} prefs=${countWrites('preferences.json')}`
  );
  const config = readJson(dir, 'config.json');
  check.check(
    '收藏与标签在 config.json',
    config.favorites?.[0] === 'fid-a' && config.tags?.['fid-a']?.[0] === '旅行'
  );
  check.check(
    'config.json 里没有偏好字段',
    config.preferences === undefined && config.windowBounds === undefined
  );

  check.section('3. 偏好再次保存不改动 config.json');

  const configBefore = fs.readFileSync(configPath, 'utf8');
  renameTargets = [];
  await ipc['save-config'](null, { preferences: { theme: 'light', viewMode: 'grid' }, version: 2 });
  check.check(
    '只写 preferences.json',
    countWrites('preferences.json') === 1 && countWrites('config.json') === 0,
    `prefs=${countWrites('preferences.json')} config=${countWrites('config.json')}`
  );
  check.check('config.json 内容字节未变', fs.readFileSync(configPath, 'utf8') === configBefore);
  check.check('偏好文件已更新', readJson(dir, 'preferences.json').preferences?.theme === 'light');

  check.section('4. load-config 拼回同一个对象，版本号取标注版本');

  const loaded = await ipc['load-config'](null);
  check.check('读取成功', loaded.ok === true, loaded.error);
  check.check(
    '标注还在',
    loaded.data.favorites?.[0] === 'fid-a' && loaded.data.tags?.['fid-a']?.[0] === '旅行'
  );
  check.check(
    '偏好拼回来',
    loaded.data.preferences?.theme === 'light' && loaded.data.preferences?.viewMode === 'grid'
  );
  check.check('窗口几何拼回来', loaded.data.windowBounds?.width === 1240);
  check.check(
    'version 仍是 config.json 的标注版本 2',
    loaded.data.version === 2,
    String(loaded.data.version)
  );

  check.section('5. 只带 version 的提交不写任何文件');

  renameTargets = [];
  const noop = await ipc['save-config'](null, { version: 2 });
  check.check('返回成功', noop.ok === true);
  check.check('没有写盘', renameTargets.length === 0, renameTargets.join(','));

  check.section('6. saveWindowState 只写 preferences.json');

  renameTargets = [];
  const configBeforeBounds = fs.readFileSync(configPath, 'utf8');
  const savedBounds = await store.saveWindowState({
    windowBounds: { x: 0, y: 0, width: 1000, height: 700 },
    windowMaximized: false,
  });
  check.check('保存成功', savedBounds === true);
  check.check(
    '只写 preferences.json',
    countWrites('preferences.json') === 1 && countWrites('config.json') === 0,
    `prefs=${countWrites('preferences.json')} config=${countWrites('config.json')}`
  );
  check.check('config.json 未被改动', fs.readFileSync(configPath, 'utf8') === configBeforeBounds);
  check.check('几何已落盘', readJson(dir, 'preferences.json').windowBounds?.width === 1000);
  renameTargets = [];
  check.check(
    '空 patch 不写盘',
    (await store.saveWindowState({})) === false && renameTargets.length === 0
  );

  check.section('7. 旧布局迁移：先写偏好再清 config，幂等');

  const legacyDir = tempDir('pm-prefs-legacy-');
  const legacyConfig = {
    version: 2,
    favorites: ['keep'],
    preferences: { theme: 'dark', sortKey: 'dateTaken' },
    windowBounds: { x: 1, y: 2, width: 1240, height: 820 },
    windowMaximized: true,
  };
  fs.writeFileSync(path.join(legacyDir, 'config.json'), JSON.stringify(legacyConfig, null, 2));
  const legacyStore = createStore({ userDataDir: legacyDir, logger: silentLogger });

  renameTargets = [];
  check.check('首次迁移返回 true', (await legacyStore.splitPreferencesOut()) === true);
  check.check('preferences.json 已生成', fs.existsSync(path.join(legacyDir, 'preferences.json')));
  const migratedPrefs = readJson(legacyDir, 'preferences.json');
  check.check(
    '偏好与窗口几何都搬到新文件',
    migratedPrefs.preferences?.theme === 'dark' &&
      migratedPrefs.windowBounds?.height === 820 &&
      migratedPrefs.windowMaximized === true
  );
  const migratedConfig = readJson(legacyDir, 'config.json');
  check.check(
    'config.json 旧偏好字段已清除',
    migratedConfig.preferences === undefined &&
      migratedConfig.windowBounds === undefined &&
      migratedConfig.windowMaximized === undefined
  );
  check.check('config.json 标注未受影响', migratedConfig.favorites?.[0] === 'keep');
  const legacyBak = readJson(legacyDir, 'config.json.bak');
  check.check('迁移前配置留在 .bak', legacyBak.preferences?.theme === 'dark');
  check.check(
    '迁移只写两处：preferences 新文件 + config 清字段',
    countWrites('preferences.json') === 1 && countWrites('config.json') === 1,
    `prefs=${countWrites('preferences.json')} config=${countWrites('config.json')}`
  );

  renameTargets = [];
  check.check('第二次迁移是 no-op', (await legacyStore.splitPreferencesOut()) === false);
  check.check('no-op 不写盘', renameTargets.length === 0, renameTargets.join(','));

  const freshLegacyStore = createStore({ userDataDir: legacyDir, logger: silentLogger });
  renameTargets = [];
  check.check(
    '新实例再跑仍是 no-op',
    (await freshLegacyStore.splitPreferencesOut()) === false && renameTargets.length === 0
  );
  const merged = await registerIpc(freshLegacyStore)['load-config'](null);
  check.check(
    '重开后 load-config 仍拼回偏好',
    merged.data?.preferences?.theme === 'dark' && merged.data.windowBounds?.width === 1240
  );

  check.section('8. 已有偏好文件优先，只补齐缺失键');

  const bothDir = tempDir('pm-prefs-both-');
  fs.writeFileSync(
    path.join(bothDir, 'config.json'),
    JSON.stringify({
      version: 2,
      favorites: ['a'],
      preferences: { theme: 'dark', viewMode: 'list' },
      windowBounds: { width: 800, height: 600 },
    })
  );
  fs.writeFileSync(
    path.join(bothDir, 'preferences.json'),
    JSON.stringify({ version: 1, preferences: { theme: 'light' }, windowMaximized: false })
  );
  const bothStore = createStore({ userDataDir: bothDir, logger: silentLogger });
  check.check('迁移返回 true', (await bothStore.splitPreferencesOut()) === true);
  const bothPrefs = readJson(bothDir, 'preferences.json');
  check.check(
    '已有偏好不被旧 config 覆盖',
    bothPrefs.preferences?.theme === 'light' && bothPrefs.preferences?.viewMode === undefined
  );
  check.check('缺失的窗口几何从 config 补齐', bothPrefs.windowBounds?.width === 800);
  check.check('已有窗口状态保留', bothPrefs.windowMaximized === false);
  const bothConfig = readJson(bothDir, 'config.json');
  check.check(
    '旧字段清掉、标注留下',
    bothConfig.favorites?.[0] === 'a' &&
      bothConfig.preferences === undefined &&
      bothConfig.windowBounds === undefined
  );

  check.section('9. 清理 preferences.json 遗留临时文件');

  const tempDirPath = tempDir('pm-prefs-temp-');
  const oldTmp = path.join(tempDirPath, 'preferences.json.999.1.tmp');
  const freshTmp = path.join(tempDirPath, 'preferences.json.999.2.tmp');
  fs.writeFileSync(oldTmp, '{}');
  fs.writeFileSync(freshTmp, '{}');
  const oldTime = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
  fs.utimesSync(oldTmp, oldTime, oldTime);
  const tempStore = createStore({ userDataDir: tempDirPath, logger: silentLogger });
  const removed = await tempStore.cleanupStaleTemps();
  check.check(
    '只清掉过期的那份',
    removed === 1 && !fs.existsSync(oldTmp) && fs.existsSync(freshTmp),
    `removed=${removed}`
  );

  process.exit(check.summary() > 0 ? 1 : 0);
})();
