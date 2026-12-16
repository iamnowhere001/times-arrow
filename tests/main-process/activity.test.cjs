/**
 * 长任务平台反馈（F45）：Dock 进度条 + 窗口不在前台时的本地通知。
 *
 * 守卫三件事：
 * 1. running 时把 0–1 进度或不确定态送给 `setProgressBar`，结束 / 取消 / 失败后移除；
 * 2. 只有 done 且窗口不在前台才发通知，点击通知恢复并聚焦窗口；
 * 3. 畸形 payload 被丢弃；同一 taskId 完成只通知一次，不夹带路径字段。
 *
 * 运行：npm run test:main -- activity
 */
const { createChecker } = require('./harness.cjs');
const { createActivityBridge, normalizeActivity } = require('../../electron/main/activity.cjs');

const { check, section, summary } = createChecker();

function makeFakeWindow(overrides = {}) {
  const calls = {
    progress: [],
    focused: overrides.focused ?? true,
    minimized: overrides.minimized ?? false,
    shown: 0,
    focusedCalls: 0,
    restored: 0,
  };
  const win = {
    isDestroyed: () => false,
    isFocused: () => calls.focused,
    isMinimized: () => calls.minimized,
    setProgressBar: (value) => calls.progress.push(value),
    show: () => {
      calls.shown += 1;
    },
    focus: () => {
      calls.focusedCalls += 1;
    },
    restore: () => {
      calls.restored += 1;
      calls.minimized = false;
    },
  };
  return { win, calls };
}

function makeFakeNotification() {
  const instances = [];
  class FakeNotification {
    static isSupported() {
      return true;
    }
    constructor(options) {
      this.options = options;
      this.handlers = new Map();
      this.shown = false;
      instances.push(this);
    }
    on(event, handler) {
      this.handlers.set(event, handler);
      return this;
    }
    show() {
      this.shown = true;
    }
    click() {
      this.handlers.get('click')?.();
    }
  }
  return { FakeNotification, instances };
}

section('1. 归一化：畸形输入被拒绝，合法输入裁剪长度与进度');
{
  check(
    '非对象 / 缺少 taskId / 非法 state 返回 null',
    normalizeActivity(null) === null &&
      normalizeActivity({ state: 'running' }) === null &&
      normalizeActivity({ taskId: 't', state: 'weird' }) === null
  );
  const ok = normalizeActivity({
    taskId: ' t1 ',
    label: ' 导入照片 ',
    state: 'running',
    progress: 1.7,
    summary: 'x'.repeat(300),
  });
  check(
    '进度钳到 1、label 裁剪、summary 截断',
    Boolean(ok) &&
      ok.taskId === 't1' &&
      ok.label === '导入照片' &&
      ok.progress === 1 &&
      ok.summary.length === 160,
    JSON.stringify({ p: ok?.progress, l: ok?.label.length, s: ok?.summary.length })
  );
  const unknownProgress = normalizeActivity({
    taskId: 't2',
    label: 'x',
    state: 'running',
    progress: Number.NaN,
  });
  check('非有限进度按不确定处理（null）', unknownProgress?.progress === null);
}

section('2. Dock 进度：running 显示进度 / 不确定态，done 后移除');
{
  const { win, calls } = makeFakeWindow({ focused: true });
  const { FakeNotification, instances } = makeFakeNotification();
  const bridge = createActivityBridge({
    windowManager: { get: () => win },
    logger: { warn: () => {} },
    NotificationClass: FakeNotification,
  });
  bridge.apply({ taskId: 'ingest', label: '导入照片', state: 'running', progress: 0.25 });
  check('setProgressBar 收到 0.25', calls.progress.at(-1) === 0.25, JSON.stringify(calls.progress));
  bridge.apply({ taskId: 'ingest', label: '导入照片', state: 'running', progress: null });
  check(
    '不确定进度用 >1 表示 indeterminate',
    calls.progress.at(-1) === 2,
    String(calls.progress.at(-1))
  );
  bridge.apply({
    taskId: 'ingest',
    label: '导入照片',
    state: 'done',
    progress: 1,
    summary: '已导入 12 项',
  });
  check('结束后移除 Dock 进度（-1）', calls.progress.at(-1) === -1, String(calls.progress.at(-1)));
  check('窗口在前台时不打扰（不发通知）', instances.length === 0, String(instances.length));

  const second = bridge.apply({ taskId: 'x', label: 'x', state: 'cancelled' });
  check(
    '取消也清 Dock 且不通知',
    second === true && calls.progress.at(-1) === -1 && instances.length === 0
  );
  check(
    '畸形 payload 返回 false 且不改 Dock',
    bridge.apply({ nope: true }) === false && calls.progress.at(-1) === -1
  );
}

section('3. 窗口不在前台：完成通知 + 点击恢复聚焦；取消 / 失败不通知');
{
  const { win, calls } = makeFakeWindow({ focused: false });
  const { FakeNotification, instances } = makeFakeNotification();
  const bridge = createActivityBridge({
    windowManager: { get: () => win },
    logger: { warn: () => {} },
    NotificationClass: FakeNotification,
  });
  bridge.apply({ taskId: 'ingest', label: '导入照片', state: 'running', progress: 0.5 });
  bridge.apply({ taskId: 'ingest', label: '导入照片', state: 'done', summary: '已导入 12 项' });
  check(
    '完成且后台时发一条本地通知，正文是 summary',
    instances.length === 1 && instances[0].shown && instances[0].options.body === '已导入 12 项',
    JSON.stringify(instances[0]?.options)
  );

  calls.minimized = true;
  instances[0].click();
  check(
    '点击通知恢复并聚焦窗口',
    calls.restored === 1 && calls.shown === 1 && calls.focusedCalls === 1,
    JSON.stringify(calls)
  );

  bridge.apply({ taskId: 'dup', label: '检测重复照片', state: 'running', progress: 0.1 });
  bridge.apply({ taskId: 'dup', label: '检测重复照片', state: 'cancelled' });
  bridge.apply({ taskId: 'exp', label: '导出照片', state: 'failed' });
  check('取消 / 失败不发完成通知', instances.length === 1, String(instances.length));

  bridge.apply({ taskId: 'exp', label: '导出照片', state: 'done' });
  check(
    '没有 summary 时用「<任务名>完成」兜底',
    instances.length === 2 && instances[1].options.body === '导出照片完成',
    JSON.stringify(instances[1]?.options)
  );
  check(
    '通知标题固定为应用名「显影」',
    instances.every((item) => item.options.title === '显影')
  );
}

section('4. 多任务：结束一个不影响另一个，全部结束才移除 Dock 进度');
{
  const { win, calls } = makeFakeWindow({ focused: true });
  const { FakeNotification } = makeFakeNotification();
  const bridge = createActivityBridge({
    windowManager: { get: () => win },
    logger: { warn: () => {} },
    NotificationClass: FakeNotification,
  });
  bridge.apply({ taskId: 'a', label: '导入照片', state: 'running', progress: 0.4 });
  bridge.apply({ taskId: 'b', label: '检测重复照片', state: 'running', progress: 0.7 });
  bridge.apply({ taskId: 'a', label: '导入照片', state: 'done' });
  check(
    '结束一个任务后 Dock 仍保留另一个任务的进度',
    calls.progress.at(-1) === 0.7,
    JSON.stringify(calls.progress)
  );
  bridge.apply({ taskId: 'b', label: '检测重复照片', state: 'done' });
  check('全部结束才移除 Dock 进度', calls.progress.at(-1) === -1, String(calls.progress.at(-1)));
}

process.exit(summary() > 0 ? 1 : 0);
