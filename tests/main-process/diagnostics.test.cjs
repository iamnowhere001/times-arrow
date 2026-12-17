/**
 * 诊断包（F39）：导出、脱敏、可解释。
 *
 * 这份测试的重点不是「能导出」，而是**导出之后能安全地贴出去**：
 *   - 不含 API Key 明文（哪怕它正躺在 ai-config.json 里）；
 *   - 不含家目录完整路径与用户名；
 *   - 不含照片目录路径（来源只报名称）；
 *   - 每条警告都能对上一条「下一步」。
 *
 * 运行：npm run test:main -- diagnostics
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadMainProcess, createChecker, tempDir, waitForStartup } = require('./harness.cjs');

const { check, section, summary } = createChecker();
const SECRET = 'sk-diagnostics-must-not-leak-42xz';
const HOME = os.homedir();
const PHOTO_DIR = path.join(HOME, 'Pictures', '显影测试库');

const userData = tempDir('pm-userdata-diagnostics-');
const outPath = path.join(tempDir('pm-diag-out-'), 'diagnostics.json');

process.env.DEEPSEEK_API_KEY = '';
fs.writeFileSync(
  path.join(userData, 'config.json'),
  JSON.stringify({
    version: 2,
    lastRunVersion: '0.7.3',
    favorites: ['fileid-1', 'fileid-2'],
    tags: { 'fileid-1': ['海边'], 'fileid-2': ['夜景'] },
    albums: [{ name: '2026 夏' }],
    sources: [{ path: PHOTO_DIR, kind: 'directory' }],
    preferences: { theme: 'dark', viewMode: 'grid' },
  })
);

const app = loadMainProcess({ userData });
const { call, fakeElectron } = app;
const settleStartup = () => waitForStartup(userData);

(async () => {
  await settleStartup();

  // 让密钥落成密文（迁移路径已在 ai-key-migration 覆盖），这里只关心诊断包不外泄
  const setRes = await call('ai-config-set', { apiKey: SECRET });
  check('准备：密钥已保存', setRes.ok === true, setRes.error);

  fakeElectron.dialog.showSaveDialog = async () => ({ canceled: false, filePath: outPath });

  section('1. 导出');
  const res = await call('export-diagnostics');
  check('导出成功', res.ok === true, res.error);
  check('返回落盘路径', res.data?.path === outPath, res.data?.path);
  check('文件确实存在', fs.existsSync(outPath));
  check('体积大于 0', (res.data?.bytes ?? 0) > 0);

  const text = fs.readFileSync(outPath, 'utf8');
  const report = JSON.parse(text);

  section('2. 不含密钥');
  check('全文不含 API Key', !text.includes(SECRET));
  check('不含加密字段名', !text.includes('apiKeyEnc'));
  check('只报告「已配置 + 存储形态」', report.privacy?.apiKey?.configured === true);
  check(
    '存储形态为 encrypted',
    report.privacy?.apiKey?.storage === 'encrypted',
    report.privacy?.apiKey?.storage
  );

  section('3. 路径脱敏');
  check('全文不含家目录绝对路径', !text.includes(HOME), HOME);
  // 测试的 userData 在系统临时目录下（不在家目录里），因此这里只断言形态：
  // 真实环境是 ~/Library/Application Support/PhotoMinder，会被折叠成 ~
  check('userData 是字符串', typeof report.storage?.userData === 'string');
  check('不含照片目录的完整路径', !text.includes(path.join(HOME, 'Pictures')));
  check(
    '来源只报名称',
    JSON.stringify(report.storage?.config?.sources ?? []) ===
      JSON.stringify([{ kind: 'directory', name: '显影测试库' }]),
    JSON.stringify(report.storage?.config?.sources)
  );

  section('4. 内容可解释');
  check('声明不含照片', report.about?.includes('不含照片'));
  check('声明无遥测', report.privacy?.telemetry === false);
  check('列出三条联网通道', report.privacy?.networkChannels?.length === 3);
  check(
    '带环境信息',
    report.runtime?.platform === process.platform && Boolean(report.runtime?.node)
  );
  check('带应用版本', typeof report.app?.version === 'string');
  check('带配置规模', report.storage?.config?.favorites === 2, report.storage?.config?.favorites);
  check(
    '视图偏好规模从 preferences.json 合并统计',
    Array.isArray(report.storage?.config?.preferences) &&
      report.storage.config.preferences.includes('theme') &&
      report.storage.config.preferences.includes('viewMode'),
    JSON.stringify(report.storage?.config?.preferences)
  );
  check(
    '文件清单包含 preferences.json',
    Array.isArray(report.storage?.files) &&
      report.storage.files.some((file) => file.name === 'preferences.json'),
    JSON.stringify(report.storage?.files?.map((file) => file.name))
  );
  check('带健康报告', report.health !== null && typeof report.health === 'object');
  check('给出下一步建议', Array.isArray(report.nextSteps) && report.nextSteps.length > 0);
  check(
    '建议是中文可读句',
    report.nextSteps.every((step) => typeof step === 'string' && step.length > 8)
  );

  section('4.5 issue 草稿');
  const draft = await call('diagnostics-issue-draft');
  check('草稿生成成功', draft.ok === true, draft.error);
  const markdown = typeof draft.data === 'string' ? draft.data : '';
  check('带问题描述模板', markdown.includes('## 问题描述'));
  check('带环境信息', markdown.includes('## 环境') && markdown.includes('应用版本'));
  check(
    '带健康摘要与下一步',
    markdown.includes('## 健康检查摘要') && markdown.includes('## 下一步建议')
  );
  check('不含 API Key', !markdown.includes(SECRET));
  check('不含照片目录路径', !markdown.includes(PHOTO_DIR));
  check('不含家目录完整路径', !markdown.includes(HOME));

  section('5. 用户取消不是失败');
  fakeElectron.dialog.showSaveDialog = async () => ({ canceled: true, filePath: undefined });
  const cancelled = await call('export-diagnostics');
  check(
    '取消返回 ok(null)',
    cancelled.ok === true && cancelled.data === null,
    JSON.stringify(cancelled)
  );

  process.exit(summary() ? 1 : 0);
})();
