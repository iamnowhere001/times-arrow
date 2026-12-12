/**
 * e2e 专用入口：先把 appData 指到临时目录，再加载真实主进程。
 *
 * 为什么需要这一层，而不是直接 `electron .`：
 *
 * 主进程会把 userData 钉死在 `<appData>/PhotoMinder`（见 electron/main.cjs），
 * 而 e2e 每次都要一份干净的配置与图库 —— 不隔离就会污染开发者真实的数据目录，
 * 每跑一次都在里面轮转备份、写迁移报告。
 *
 * `app.setPath('appData', ...)` 必须在任何 `getPath()` 之前执行，所以只能在
 * 主进程入口被 require 之前完成；Playwright 的 `_electron.launch({ args })`
 * 正好允许把「入口脚本」换成这个文件。主进程代码本身不需要为测试留任何开关。
 */
const path = require('path');
const { app } = require('electron');

const appDataDir = process.env.PM_E2E_APP_DATA;
if (!appDataDir) {
  console.error('[e2e] 缺少 PM_E2E_APP_DATA：请通过 tests/e2e 的辅助函数启动');
  process.exit(2);
}

app.setPath('appData', path.resolve(appDataDir));

require(path.join(__dirname, '../../electron/main.cjs'));
