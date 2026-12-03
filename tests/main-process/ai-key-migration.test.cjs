/**
 * API Key 加密迁移（F37）。
 *
 * 断言四件事：
 *   1. 启动后磁盘上的 `ai-config.json` 不再有明文（字段与内容都查）；
 *   2. 迁移只发生一次：迁移完成后 `apiKey` 键彻底消失，不存在两套字段并存；
 *   3. 读取仍然只回掩码，并如实报告存储形态；
 *   4. 写入新密钥同样不落明文，清除时两个字段一起消失。
 *
 * ⚠️ 独立文件 / 独立进程：harness 的 `loadMainProcess()` 在同一进程里只能调一次，
 * 而且明文配置必须在 `require(main.cjs)` 之前放好（启动会预读进 storeCache）。
 *
 * 运行：npm run test:main -- ai-key
 */
const fs = require('fs');
const path = require('path');
const { loadMainProcess, createChecker, tempDir } = require('./harness.cjs');

const { check, section, summary } = createChecker();
const SECRET = 'sk-plaintext-before-migration-9f3a';
const NEW_SECRET = 'sk-after-migration-51bd';

const userData = tempDir('pm-userdata-ai-migrate-');
process.env.DEEPSEEK_API_KEY = '';

const configPath = path.join(userData, 'ai-config.json');
fs.writeFileSync(
  configPath,
  JSON.stringify({
    apiKey: SECRET,
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-flash',
  })
);

const { call } = loadMainProcess({ userData });
const settleStartup = () => new Promise((resolve) => setTimeout(resolve, 80));

const readDisk = () => fs.readFileSync(configPath, 'utf8');

(async () => {
  await settleStartup();

  section('1. 启动即迁移：磁盘无明文');
  const raw = readDisk();
  const parsed = JSON.parse(raw);
  check('磁盘文件不含明文密钥', !raw.includes(SECRET), raw.slice(0, 160));
  check('明文 apiKey 字段已移除', !('apiKey' in parsed), Object.keys(parsed).join(','));
  check(
    '存在加密字段 apiKeyEnc',
    typeof parsed.apiKeyEnc === 'string' && parsed.apiKeyEnc.length > 0
  );
  check('标注存储形态为 safeStorage', parsed.keyStorage === 'safeStorage', parsed.keyStorage);

  section('2. 读取只回掩码，并报告存储形态');
  const res = await call('ai-config-get');
  check('读取成功', res.ok === true);
  check('hasApiKey 为 true', res.data?.hasApiKey === true);
  check('掩码只带尾号 4 位', res.data?.maskedApiKey === '••••••••9f3a', res.data?.maskedApiKey);
  check('keyStorage 为 encrypted', res.data?.keyStorage === 'encrypted', res.data?.keyStorage);
  check('响应不含完整密钥', !JSON.stringify(res).includes(SECRET));

  section('3. 写入新密钥同样不落明文');
  const setRes = await call('ai-config-set', { apiKey: NEW_SECRET });
  check('保存成功', setRes.ok === true, setRes.error);
  const rawAfter = readDisk();
  check('磁盘不含新密钥明文', !rawAfter.includes(NEW_SECRET));
  check('磁盘不含旧密钥明文', !rawAfter.includes(SECRET));
  const after = await call('ai-config-get');
  check('新密钥掩码正确', after.data?.maskedApiKey === '••••••••51bd', after.data?.maskedApiKey);
  check('keyStorage 仍为 encrypted', after.data?.keyStorage === 'encrypted');

  section('4. 清除密钥：两个字段一起消失');
  const clearRes = await call('ai-config-set', { apiKey: '' });
  check('清除成功', clearRes.ok === true);
  const cleared = JSON.parse(readDisk());
  check('apiKey 字段不存在', !('apiKey' in cleared));
  check('apiKeyEnc 字段不存在', !('apiKeyEnc' in cleared));
  const clearedRes = await call('ai-config-get');
  check('hasApiKey 为 false', clearedRes.data?.hasApiKey === false);
  check('keyStorage 为 none', clearedRes.data?.keyStorage === 'none', clearedRes.data?.keyStorage);

  process.exit(summary() ? 1 : 0);
})();
