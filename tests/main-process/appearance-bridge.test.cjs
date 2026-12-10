/**
 * 外观事实桥（`appearance-get` / `appearance-changed`）。
 *
 * 这条通道存在的唯一理由：`prefers-reduced-transparency` 至今未在 Chromium 实现
 * （MDN 标为 Limited availability / 非 Baseline），渲染层没有任何办法自己查到
 * 系统「降低透明度」的开关，只能由主进程从 `nativeTheme.prefersReducedTransparency`
 * 转述。这里钉住四件事：
 *   1. 取值只来自 nativeTheme，不臆造；
 *   2. 系统变化会主动推给窗口（否则用户改了辅助功能设置要重启才生效）；
 *   3. 没有 nativeTheme 时不崩 —— 主进程测试桩与浏览器里都没有它；
 *   4. 通道里**没有**深浅色：那是 prefers-color-scheme 的职责，多传一份就是第二真相。
 *
 * 运行：npm run test:main
 */
const { createChecker, loadMainProcess } = require('./harness.cjs');
const { createAppearanceBridge } = require('../../electron/main/appearance.cjs');

const { check, section, summary } = createChecker();

/** 造一个可观察的桥：返回注册的 handler 与推送记录 */
function makeBridge({ prefersReducedTransparency = false } = {}) {
  const handlers = {};
  const sent = [];
  const nativeTheme = {
    prefersReducedTransparency,
    _updated: null,
    on(event, fn) {
      if (event === 'updated') this._updated = fn;
    },
    removeListener() {
      this._updated = null;
    },
  };
  createAppearanceBridge({
    handle: (channel, fn) => {
      handlers[channel] = fn;
    },
    ok: (data) => ({ ok: true, data }),
    nativeTheme,
    win: { send: (channel, payload) => sent.push({ channel, payload }) },
  });
  return { handlers, sent, nativeTheme };
}

(async () => {
  section('1. 取值只来自 nativeTheme');

  const off = makeBridge({ prefersReducedTransparency: false });
  const offResult = await off.handlers['appearance-get']({});
  check('未开启时 reduceTransparency=false', offResult.data.reduceTransparency === false);
  check(
    '只回 reduceTransparency 一个字段（不夹带深浅色）',
    JSON.stringify(Object.keys(offResult.data)) === JSON.stringify(['reduceTransparency']),
    JSON.stringify(offResult.data)
  );

  const on = makeBridge({ prefersReducedTransparency: true });
  const onResult = await on.handlers['appearance-get']({});
  check('开启时 reduceTransparency=true', onResult.data.reduceTransparency === true);

  section('2. 系统变化主动推送');

  check('订阅了 nativeTheme 的 updated 事件', typeof on.nativeTheme._updated === 'function');
  on.nativeTheme.prefersReducedTransparency = true;
  on.nativeTheme._updated();
  check(
    'updated 后推送到 appearance-changed',
    on.sent.length === 1 && on.sent[0].channel === 'appearance-changed',
    JSON.stringify(on.sent)
  );
  check(
    '推送内容是当前系统事实',
    on.sent[0]?.payload?.reduceTransparency === true,
    JSON.stringify(on.sent[0]?.payload)
  );
  check('读取本身不产生推送', (await on.handlers['appearance-get']({})).ok && on.sent.length === 1);

  section('3. 没有 nativeTheme 时降级为「未要求」');

  const bareHandlers = {};
  createAppearanceBridge({
    handle: (channel, fn) => {
      bareHandlers[channel] = fn;
    },
    ok: (data) => ({ ok: true, data }),
    nativeTheme: undefined,
    win: { send() {} },
  });
  const bare = await bareHandlers['appearance-get']({});
  check('缺 nativeTheme 时不抛错且回 false', bare.data.reduceTransparency === false);

  section('4. main.cjs 真的把它接上了');

  const main = loadMainProcess({ prefersReducedTransparency: true });
  check('appearance-get 已注册', typeof main.handlers['appearance-get'] === 'function');
  const wired = await main.call('appearance-get');
  check('接上后读到的是 nativeTheme 的取值', wired.data.reduceTransparency === true);
  check(
    'main.cjs 订阅了 nativeTheme.updated（推送链路存在）',
    Array.isArray(main.nativeTheme._listeners.updated) &&
      main.nativeTheme._listeners.updated.length > 0
  );

  process.exit(summary());
})();
