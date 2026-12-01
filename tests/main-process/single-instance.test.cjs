/**
 * 单实例锁（R7-01）。
 *
 * 为什么值得一条独立测试：双实例的后果不是报错，而是**静默覆盖配置**。
 * 两个进程各自把 config.json 读进自己的 storeCache，withStoreLock 只串行化
 * 进程内写队列，后写的一方整体覆盖前者 —— 收藏 / 标签 / 相簿无声消失。
 *
 * 本文件验证「第一个实例」的行为；「第二个实例」在
 * single-instance-secondary.test.cjs（harness 同一进程不能二次 require main.cjs）。
 */
const { loadMainProcess, createChecker } = require('./harness.cjs');

const check = createChecker();
const app = loadMainProcess();

/** 窗口建在 ready 的异步装配链里（读配置 → 迁移 → create），必须等它落地 */
const tick = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));

(async () => {
  await tick();

  check.section('1. 第一个实例正常启动');

  check.check('拿到了单实例锁，没有提前退出', app.exited === false && app.exitCalls.length === 0);
  check.check(
    '注册了 IPC handler（说明后续装配没有被打断）',
    Object.keys(app.handlers).length > 0,
    `handlers=${Object.keys(app.handlers).length}`
  );

  check.section('2. second-instance 事件被接管');

  const secondInstanceHandlers = app.appEvents['second-instance'] ?? [];
  check.check('注册且只注册了一个 second-instance 回调', secondInstanceHandlers.length === 1);

  const windowsBefore = app.getWindowInstances();
  check.check('ready 后已建出唯一主窗口', windowsBefore === 1, `windows=${windowsBefore}`);

  // 已有窗口时：只聚焦，不重建。回调抛错会让用户「点 Dock 没反应」，必须显式验证。
  let threw = null;
  try {
    for (const fn of secondInstanceHandlers)
      fn({}, ['/Applications/PhotoMinder.app'], process.cwd());
  } catch (error) {
    threw = error;
  }
  check.check('回调执行不抛错', threw === null, threw?.message);
  check.check(
    '没有因为第二个实例再建一个窗口',
    app.getWindowInstances() === windowsBefore,
    `windows=${app.getWindowInstances()}`
  );

  process.exit(check.summary() > 0 ? 1 : 0);
})();
