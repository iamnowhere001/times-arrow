/**
 * 配置「读不出来」与「文件损坏」必须分开处理（R7-07）。
 *
 * 旧行为：`readStore` 的 catch 不区分错误类型 —— `EACCES` / `EMFILE` / `EIO`
 * 与「JSON 解析失败」走同一条路：改名备份 → 从空开始 → 下一次写入覆盖。
 * 一次临时性的权限故障，因此会变成一次永久的数据丢失。
 *
 * 新契约：
 *   - `ENOENT`（首次运行）→ 空配置，可写；
 *   - 解析失败（真损坏）→ 改名备份 + 提示，可写；
 *   - 其它读取错误 → 明确报错，**禁止覆盖写入**，不碰原文件。
 *
 * ⚠️ 必须在 require(main.cjs) 之前把文件与权限摆好（ready 会预读并进缓存）。
 */
const fs = require('fs');
const path = require('path');
const { loadMainProcess, createChecker, tempDir } = require('./harness.cjs');

const check = createChecker();

const userData = tempDir('pm-userdata-eacces-');
const configPath = path.join(userData, 'config.json');
const ORIGINAL = JSON.stringify({ favorites: ['keep-me'], tags: { a: ['x'] } }, null, 2);
fs.writeFileSync(configPath, ORIGINAL);
// 属主自己也会被 000 挡住（POSIX 权限对 owner 同样生效）
fs.chmodSync(configPath, 0o000);

const app = loadMainProcess({ userData });
const settleStartup = () => new Promise((resolve) => setTimeout(resolve, 80));

(async () => {
  await settleStartup();

  check.section('1. 读取失败时不碰原文件');

  const filesAfterStartup = fs.readdirSync(userData);
  check.check(
    '没有生成 .corrupt- 备份（好文件不该被当成损坏）',
    !filesAfterStartup.some((f) => f.startsWith('config.json.corrupt-')),
    filesAfterStartup.join(',')
  );
  check.check('config.json 仍在原位', fs.existsSync(configPath));

  check.section('2. load-config 明确报错，而不是返回空配置');

  const loaded = await app.call('load-config');
  check.check('返回失败', loaded.ok === false, JSON.stringify(loaded));
  check.check('错误信息说清原因', /无法读取配置/.test(loaded.error || ''), loaded.error);

  check.section('3. save-config 拒绝覆盖');

  const saved = await app.call('save-config', { favorites: ['overwritten'] });
  check.check('保存被拒绝', saved.ok === false, JSON.stringify(saved));
  check.check('错误信息提示阻止覆盖', /阻止覆盖/.test(saved.error || ''), saved.error);

  check.section('4. 磁盘上的内容一字未改');

  fs.chmodSync(configPath, 0o600);
  const onDisk = fs.readFileSync(configPath, 'utf8');
  check.check('原内容完整保留', onDisk === ORIGINAL, onDisk.slice(0, 120));
  check.check('没有被写成空对象', onDisk.trim() !== '{}');
  check.check('没有写入新值', !onDisk.includes('overwritten'));

  process.exit(check.summary() > 0 ? 1 : 0);
})();
