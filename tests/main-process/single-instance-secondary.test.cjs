/**
 * 单实例锁 · 第二个实例（R7-01）。
 *
 * 期望行为：拿不到锁 → app.exit(0) → **不注册任何 handler、不读任何存储、不建窗口**。
 * 最后一条尤其重要：第二个实例只要碰一次 config.json，就足以制造一次覆盖。
 */
const { loadMainProcess, createChecker } = require('./harness.cjs');

const check = createChecker();
const app = loadMainProcess({ singleInstanceLock: false });

check.section('1. 第二个实例立即退出');

check.check(
  '调用了 app.exit()',
  app.exitCalls.length === 1,
  `exitCalls=${JSON.stringify(app.exitCalls)}`
);
check.check('退出码为 0（不是崩溃退出）', app.exitCalls[0] === 0);
check.check('标记为已退出', app.exited === true);

check.section('2. 退出前没有产生任何副作用');

check.check(
  '没有注册任何 IPC handler',
  Object.keys(app.handlers).length === 0,
  `handlers=${Object.keys(app.handlers).join(',')}`
);
check.check('没有注册 pm:// 协议 handler', Object.keys(app.protocolHandlers).length === 0);
check.check('没有创建窗口', app.getWindowInstances() === 0, `windows=${app.getWindowInstances()}`);
check.check(
  '没有注册 second-instance 回调（自己就是被拒的那个）',
  !app.appEvents['second-instance']
);

process.exit(check.summary() > 0 ? 1 : 0);
