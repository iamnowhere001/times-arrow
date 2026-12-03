/**
 * 密钥串不可用时的行为（F37 不变量）。
 *
 * 任务卡的硬要求：`isEncryptionAvailable()` 为 false 时**不得静默降级写明文**。
 * 代价是「旧明文迁移不了」—— 那也不能清掉它，否则用户直接丢密钥。
 * 所以正确行为是：
 *   - 旧明文原样保留（还能用），但读取时如实回报 `keyStorage: 'plaintext'`；
 *   - 新的保存请求直接失败，磁盘上不出现任何新明文；
 *   - 清除操作仍然可用（用户有权把密钥删掉）。
 *
 * 运行：npm run test:main -- ai-key
 */
const fs = require('fs');
const path = require('path');
const { loadMainProcess, createChecker, tempDir } = require('./harness.cjs');

const { check, section, summary } = createChecker();
const LEGACY_SECRET = 'sk-legacy-plaintext-a1b2';
const NEW_SECRET = 'sk-should-never-land-77cd';

const userData = tempDir('pm-userdata-ai-nokeychain-');
process.env.DEEPSEEK_API_KEY = '';

const configPath = path.join(userData, 'ai-config.json');
fs.writeFileSync(configPath, JSON.stringify({ apiKey: LEGACY_SECRET }));

const { call } = loadMainProcess({ userData, encryptionAvailable: false });
const settleStartup = () => new Promise((resolve) => setTimeout(resolve, 80));

(async () => {
  await settleStartup();

  section('1. 不可用时不清明文，但如实报告');
  const raw = fs.readFileSync(configPath, 'utf8');
  check('旧明文仍在（清掉等于丢密钥）', raw.includes(LEGACY_SECRET));
  const res = await call('ai-config-get');
  check('读取成功', res.ok === true);
  check('hasApiKey 为 true', res.data?.hasApiKey === true);
  check('keyStorage 为 plaintext', res.data?.keyStorage === 'plaintext', res.data?.keyStorage);
  check(
    '密钥仍可用（掩码有值）',
    res.data?.maskedApiKey === '••••••••a1b2',
    res.data?.maskedApiKey
  );

  section('2. 新密钥直接拒绝，不写明文');
  const setRes = await call('ai-config-set', { apiKey: NEW_SECRET });
  check('保存请求失败', setRes.ok === false, JSON.stringify(setRes));
  check('失败文案说明原因', /密钥串|钥匙串/.test(setRes.error ?? ''), setRes.error);
  const rawAfter = fs.readFileSync(configPath, 'utf8');
  check('磁盘上没有新明文', !rawAfter.includes(NEW_SECRET));
  check('磁盘上也没有加密字段', !rawAfter.includes('apiKeyEnc'));

  section('3. 清除仍然允许');
  const clearRes = await call('ai-config-set', { apiKey: '' });
  check('清除成功', clearRes.ok === true, clearRes.error);
  const cleared = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  check('apiKey 字段已移除', !('apiKey' in cleared));
  check('keyStorage 变为 none', cleared.keyStorage === 'none', cleared.keyStorage);

  process.exit(summary() ? 1 : 0);
})();
