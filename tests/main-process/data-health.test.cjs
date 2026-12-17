/**
 * 数据健康检查回归测试（随 v0.6.7 交付；扩展见 F46）。
 *
 * 这条链路是「能不能长期把照片库交给它」的可见证据：
 *   - 备份是否存在、是否还能解析（不能解析的备份等于没有备份）；
 *   - 迁移留下的 orphans、缩略图缓存占用、操作日志与崩溃记录；
 *   - 有风险时汇总成 warnings，而不是让用户自己逐个面板翻。
 *
 * 运行：npm run test:main
 */
const fs = require('fs');
const path = require('path');
const { createChecker, loadMainProcess, tempDir, waitForStartup } = require('./harness.cjs');

const { check, section, summary } = createChecker();

const userData = tempDir('pm-health-');

// 一个可用来源 + 一个已消失的来源：健康检查只回答「还在不在」，不写白名单
const okSource = path.join(userData, 'source-ok');
fs.mkdirSync(okSource, { recursive: true });
const missingSource = path.join(userData, 'source-missing');

const config = {
  version: 2,
  favorites: ['fid-1'],
  tags: { 'fid-2': ['旅行'] },
  dateOverrides: {},
  videoMeta: {},
  albums: [],
  sources: [
    { path: okSource, kind: 'directory', addedAt: Date.now() },
    { path: missingSource, kind: 'directory', addedAt: Date.now() },
  ],
  preferences: {},
  orphans: { favorites: ['/old/a.jpg'], tags: { '/old/b.jpg': ['旧标签'] } },
};
fs.writeFileSync(path.join(userData, 'config.json'), JSON.stringify(config, null, 2));
fs.writeFileSync(path.join(userData, 'config.json.bak'), JSON.stringify(config, null, 2));
fs.writeFileSync(path.join(userData, 'config.json.bak.1'), 'not json');

// AI 分析结果缓存：可清空，清空后健康报告里不再出现这一项
// 放两条：清空回执的 removed 要按「条数」计，而不是「删了 1 个文件」
fs.writeFileSync(
  path.join(userData, 'ai-cache.json'),
  JSON.stringify({
    version: 2,
    entries: {
      'fid-1': { description: '海边', tags: ['旅行'] },
      'fid-2': { description: '山顶', tags: ['风景'] },
    },
  })
);

const thumbDir = path.join(userData, 'thumbnails');
fs.mkdirSync(thumbDir, { recursive: true });
fs.writeFileSync(path.join(thumbDir, 'a.jpg'), Buffer.alloc(100));
fs.writeFileSync(path.join(thumbDir, 'b.jpg'), Buffer.alloc(200));
// 0 字节的缩略图：不读内容就能断定的「不可用」
fs.writeFileSync(path.join(thumbDir, 'c.jpg'), Buffer.alloc(0));

const ops = [
  { id: '1', at: Date.now() - 3000, type: 'rename', from: '/x/a.jpg', to: '/x/b.jpg' },
  { id: '2', at: Date.now() - 2000, type: 'delete', from: '/x/c.jpg' },
  { id: '3', at: Date.now() - 1000, type: 'undo', target: '2' },
];
fs.writeFileSync(
  path.join(userData, 'operation-log.jsonl'),
  ops.map((o) => JSON.stringify(o)).join('\n') + '\n'
);

const crashAt = Date.now() - 5000;
fs.writeFileSync(
  path.join(userData, 'crash-log.jsonl'),
  JSON.stringify({ at: crashAt, kind: 'uncaught-exception', message: 'boom' }) + '\n'
);
fs.writeFileSync(
  path.join(userData, 'crash-pending.json'),
  JSON.stringify([{ at: crashAt, kind: 'uncaught-exception', message: 'boom' }])
);

fs.writeFileSync(
  path.join(userData, 'migration-report.json'),
  JSON.stringify({
    at: Date.now() - 10000,
    changed: true,
    stats: { paths: 12, matched: 10, orphans: 2 },
  })
);

// 损坏备份留证（只应出现在 warnings 与 corruptBackups 里）
fs.writeFileSync(path.join(userData, 'config.json.corrupt-1'), '{ broken');

const app = loadMainProcess({ userData });

(async () => {
  // ready 回调会异步跑一次迁移并把本次结果写进 migration-report.json；
  // 等它落地后再放回我们准备的「上次迁移」记录，断言才有确定对象。
  await waitForStartup(userData);
  fs.writeFileSync(
    path.join(userData, 'migration-report.json'),
    JSON.stringify({
      at: Date.now() - 10000,
      changed: true,
      stats: { paths: 12, matched: 10, orphans: 2 },
    })
  );

  section('1. 报告结构完整');
  const res = await app.call('get-data-health');
  check('get-data-health 返回成功', res.ok === true, JSON.stringify(res));
  const report = res.ok ? res.data : null;
  check('带检查时间', typeof report?.checkedAt === 'number');
  check('识别当前配置版本 v2', report?.config.version === 2, String(report?.config.version));
  check('当前配置可解析', report?.config.parseOk === true);
  check(
    '识别备份文件',
    report?.config.backups?.length === 2,
    String(report?.config.backups?.length)
  );

  section('2. 备份可解析性');
  const bak = report?.config.backups?.find((b) => b.name === 'config.json.bak');
  const bak1 = report?.config.backups?.find((b) => b.name === 'config.json.bak.1');
  check('config.json.bak 存在且可解析', bak?.exists === true && bak?.parseOk === true);
  check('config.json.bak.1 存在但不可解析', bak1?.exists === true && bak1?.parseOk === false);

  section('3. 数据量统计');
  check('orphans 计数正确（1 + 1）', report?.orphans === 2, String(report?.orphans));
  check(
    '缩略图缓存统计文件数与字节数',
    report?.thumbCache.files === 3 && report.thumbCache.bytes === 300,
    JSON.stringify(report?.thumbCache)
  );
  check(
    '识别 0 字节缩略图',
    report?.thumbCache.corrupt === 1 && report.thumbCache.corruptBytes === 0,
    JSON.stringify(report?.thumbCache)
  );
  check(
    '来源可用性：1 可用 / 1 不可用',
    report?.sources.total === 2 &&
      report.sources.available === 1 &&
      report.sources.unavailable[0]?.path === missingSource,
    JSON.stringify(report?.sources)
  );
  const thumbItem = report?.storage?.items?.find((item) => item.key === 'thumbnails');
  check(
    '存储分布包含缩略图且合计不低于缩略图占用',
    thumbItem?.bytes === 300 && report.storage.totalBytes >= 300,
    JSON.stringify(report?.storage)
  );
  check(
    '存储分布包含 AI 分析缓存',
    Boolean(report?.storage?.items?.find((item) => item.key === 'aiCache'))
  );
  check(
    '操作日志条数 / 最近时间',
    report?.operationLog.entries === 3 && report?.operationLog.lastAt === ops[2].at
  );
  check(
    '崩溃日志条数 / 最近时间',
    report?.crashLog.entries === 1 && report?.crashLog.lastAt === crashAt
  );

  section('4. 迁移记录');
  check('读到最近一次迁移结果', report?.migration?.changed === true);
  check('迁移统计完整', report?.migration?.stats?.orphans === 2);

  section('5. 风险汇总（warnings）');
  const warnings = report?.warnings ?? [];
  const text = warnings.join(' | ');
  check('备份不可解析进入 warnings', text.includes('config.json.bak.1'));
  check('待重连孤儿进入 warnings', text.includes('2 条标注等待路径重连'));
  check('不可用来源进入 warnings', text.includes('1 个来源不可用'));
  check('无效缩略图进入 warnings', text.includes('1 个空或无效文件'));
  check('崩溃记录进入 warnings', text.includes('崩溃日志里有 1 条记录'));
  check('损坏备份进入 warnings', text.includes('损坏备份'));
  check(
    '每条警告都有对应动作',
    Array.isArray(report?.warningActions) &&
      report.warningActions.length === warnings.length &&
      report.warningActions.every((action) => typeof action.label === 'string' && action.kind),
    JSON.stringify(report?.warningActions)
  );
  const corruptAction = report?.warningActions?.find(
    (action) => action.kind === 'clear-corrupt-thumbs'
  );
  check(
    '损坏缩略图动作可一键修复',
    corruptAction?.autoFixable === true,
    JSON.stringify(corruptAction)
  );
  check(
    '不可用来源动作指向路径重连',
    report?.warningActions?.some((action) => action.kind === 'open-relink') === true
  );

  section('6. 不误清空待提示队列');
  const notices = await app.call('crash-notices');
  check(
    '健康检查之后崩溃提示仍在',
    notices.ok && notices.data.length === 1,
    JSON.stringify(notices)
  );

  section('7. 清理缩略图缓存');
  app.fakeElectron.dialog.showMessageBox = async () => ({ response: 1 });
  const clearedCorrupt = await app.call('clear-thumb-cache', 'corrupt');
  check(
    '只清理损坏项：删除 1 个',
    clearedCorrupt.ok && clearedCorrupt.data?.removed === 1,
    JSON.stringify(clearedCorrupt)
  );
  check(
    '正常缩略图不受影响',
    !fs.existsSync(path.join(thumbDir, 'c.jpg')) &&
      fs.existsSync(path.join(thumbDir, 'a.jpg')) &&
      fs.existsSync(path.join(thumbDir, 'b.jpg'))
  );
  const afterCorrupt = await app.call('get-data-health');
  check(
    '清理后损坏计数归零',
    afterCorrupt.ok && afterCorrupt.data?.thumbCache.corrupt === 0,
    JSON.stringify(afterCorrupt.ok ? afterCorrupt.data?.thumbCache : afterCorrupt)
  );

  const invalidMode = await app.call('clear-thumb-cache', 'nope');
  check('无效清理模式被拒绝', invalidMode.ok === false, JSON.stringify(invalidMode));

  app.fakeElectron.dialog.showMessageBox = async () => ({ response: 0 });
  const cancelled = await app.call('clear-thumb-cache', 'all');
  check(
    '取消清理返回 ok(null)，不是失败',
    cancelled.ok === true && cancelled.data === null,
    JSON.stringify(cancelled)
  );
  check(
    '取消后文件仍在',
    fs.existsSync(path.join(thumbDir, 'a.jpg')) && fs.existsSync(path.join(thumbDir, 'b.jpg'))
  );

  app.fakeElectron.dialog.showMessageBox = async () => ({ response: 1 });
  const clearedAll = await app.call('clear-thumb-cache', 'all');
  check(
    '清理全部：删除剩余 2 个',
    clearedAll.ok && clearedAll.data?.removed === 2,
    JSON.stringify(clearedAll)
  );
  check('缩略图目录已清空', fs.readdirSync(thumbDir).length === 0);

  section('8. 清空 AI 分析缓存');
  const aiCachePath = path.join(userData, 'ai-cache.json');
  app.fakeElectron.dialog.showMessageBox = async () => ({ response: 0 });
  const cancelledAi = await app.call('clear-ai-cache');
  check(
    '取消清空返回 ok(null)，不是失败',
    cancelledAi.ok === true && cancelledAi.data === null,
    JSON.stringify(cancelledAi)
  );
  check('取消后 AI 缓存文件仍在', fs.existsSync(aiCachePath));

  app.fakeElectron.dialog.showMessageBox = async () => ({ response: 1 });
  const clearedAi = await app.call('clear-ai-cache');
  check(
    '确认清空：返回清掉的条数与释放字节',
    clearedAi.ok && clearedAi.data?.removed === 2 && clearedAi.data?.freedBytes > 0,
    JSON.stringify(clearedAi)
  );
  check('AI 缓存文件已删除', !fs.existsSync(aiCachePath));

  const afterAi = await app.call('get-data-health');
  check(
    '清空后健康报告不再列出 AI 缓存',
    afterAi.ok && !afterAi.data?.storage?.items?.some((item) => item.key === 'aiCache'),
    JSON.stringify(afterAi.ok ? afterAi.data?.storage : afterAi)
  );

  process.exit(summary() === 0 ? 0 : 1);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
