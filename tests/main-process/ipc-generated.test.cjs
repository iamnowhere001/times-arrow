/**
 * IPC 产物新鲜度守卫。
 *
 * `preload.cjs` 与 `ipc-api.generated.d.ts` 由 `scripts/gen-ipc.cjs` 从
 * `electron/ipc-manifest.cjs` 生成。生成物一旦被手改，类型面与实现面就会各说一套，
 * 而唯一能发现它的时机就是发布后用户点不动按钮 —— 所以这里直接比对字节。
 *
 * 失败时的修法只有一条：改清单，然后 `npm run ipc:gen`。不要改生成物。
 *
 * 运行：npm run test:main -- ipc-generated
 */
const fs = require('fs');
const path = require('path');
const { createChecker, APP_ROOT } = require('./harness.cjs');
const { render } = require('../../scripts/gen-ipc.cjs');
const { INVOKE, EVENTS } = require('../../electron/ipc-manifest.cjs');

const { check, section, summary } = createChecker();

section('1. 磁盘产物 = 清单生成结果');

for (const [rel, expected] of Object.entries(render())) {
  const full = path.join(APP_ROOT, rel);
  const actual = fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : '';
  check(
    `${rel} 与清单一致`,
    actual === expected,
    '产物被手改或忘记运行 npm run ipc:gen —— 请只改 electron/ipc-manifest.cjs 再生成'
  );
}

section('2. 清单自身完整');

/** invoke 通道（本地工具没有 channel） */
const invokeChannels = INVOKE.filter((entry) => !entry.local).map((entry) => entry.channel);

const methods = [...INVOKE, ...EVENTS].map((entry) => entry.method);
const duplicateMethods = methods.filter((method, index) => methods.indexOf(method) !== index);
check('方法名无重复', duplicateMethods.length === 0, duplicateMethods.join('；'));

const channels = [...invokeChannels, ...EVENTS.map((entry) => entry.channel)];
const duplicateChannels = channels.filter((channel, index) => channels.indexOf(channel) !== index);
check('通道名无重复', duplicateChannels.length === 0, duplicateChannels.join('；'));

const localTools = INVOKE.filter((entry) => entry.local);
check(
  '本地工具（不经 IPC）不声明通道',
  localTools.every((entry) => !entry.channel),
  localTools
    .filter((entry) => entry.channel)
    .map((entry) => entry.method)
    .join('；')
);

process.exit(summary() === 0 ? 0 : 1);
