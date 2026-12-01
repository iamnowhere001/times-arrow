import { describe, expect, it } from 'vitest';
import { createThumbQueue } from '@/lib/cache/thumbQueue';

/** 手写可控的异步任务：resolve 之前一直挂起，便于观察队列顺序 */
function deferredTask(log: string[], name: string) {
  let release: () => void = () => {};
  const run = () => {
    log.push(name);
    return new Promise<void>((resolve) => {
      release = resolve;
    });
  };
  return { run, release: () => release() };
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('createThumbQueue', () => {
  it('高优先级先出队，即使它是后入队的', async () => {
    const log: string[] = [];
    const queue = createThumbQueue(1);
    const a = deferredTask(log, 'low-a');
    const b = deferredTask(log, 'high-b');

    queue.enqueue('a', 'low', a.run);
    queue.enqueue('b', 'high', b.run);
    await flush();
    expect(log).toEqual(['low-a']);

    a.release();
    await flush();
    expect(log).toEqual(['low-a', 'high-b']);
    b.release();
  });

  it('并发上限生效，超出部分排队', async () => {
    const log: string[] = [];
    const queue = createThumbQueue(2);
    const tasks = ['a', 'b', 'c'].map((name) => deferredTask(log, name));
    tasks.forEach((task, index) => queue.enqueue(String(index), 'high', task.run));
    await flush();
    expect(log).toEqual(['a', 'b']);
    expect(queue.stats()).toEqual({ active: 2, high: 1, low: 0 });

    tasks[0].release();
    await flush();
    expect(log).toEqual(['a', 'b', 'c']);
    tasks[1].release();
    tasks[2].release();
  });

  it('同 key 先预取后进视口：就地提升，不重复排队', async () => {
    const log: string[] = [];
    const queue = createThumbQueue(1);
    const blocker = deferredTask(log, 'blocker');
    const target = deferredTask(log, 'target');

    queue.enqueue('blocker', 'high', blocker.run);
    await flush();
    const low = queue.enqueue('same', 'low', target.run);
    const high = queue.enqueue('same', 'high', target.run);
    // 两次入队返回同一个 promise：调用方能直接共用结果
    expect(high.promise).toBe(low.promise);

    blocker.release();
    await flush();
    expect(log).toEqual(['blocker', 'target']);
    expect(queue.stats()).toEqual({ active: 1, high: 0, low: 0 });
    target.release();
  });

  it('取消未开始的任务：不执行，promise 立即落定', async () => {
    const log: string[] = [];
    const queue = createThumbQueue(1);
    const blocker = deferredTask(log, 'blocker');
    const pendingTask = deferredTask(log, 'pending');

    queue.enqueue('blocker', 'high', blocker.run);
    const handle = queue.enqueue('pending', 'low', pendingTask.run);
    expect(handle.cancel()).toBe(true);
    await expect(handle.promise).resolves.toBeUndefined();

    blocker.release();
    await flush();
    expect(log).toEqual(['blocker']);
    expect(queue.stats()).toEqual({ active: 0, high: 0, low: 0 });
    pendingTask.release();
  });

  it('取消已开始的任务不会把它从执行中摘掉（结果由调用方丢弃）', async () => {
    const log: string[] = [];
    const queue = createThumbQueue(1);
    const task = deferredTask(log, 'running');
    const handle = queue.enqueue('k', 'high', task.run);
    await flush();
    expect(log).toEqual(['running']);

    // 已开始：不能真取消，返回 false 让调用方知道「只能丢弃结果」
    expect(handle.cancel()).toBe(false);
    expect(queue.stats().active).toBe(1);
    task.release();
    await flush();
    expect(queue.stats().active).toBe(0);
  });

  it('已经开始的 key 再入队：不重复执行，且返回的是「那次执行」的 promise', async () => {
    const log: string[] = [];
    const queue = createThumbQueue(1);
    const task = deferredTask(log, 'once');
    const first = queue.enqueue('k', 'high', task.run);
    await flush();
    const second = queue.enqueue('k', 'high', task.run);
    await flush();
    expect(log).toEqual(['once']);
    // 关键：第二次拿到的必须是同一个会落定的 promise，否则调用方会永久等待（幽灵转圈）
    expect(second.scheduled).toBe(false);
    expect(second.promise).toBe(first.promise);
    task.release();
    await expect(second.promise).resolves.toBeUndefined();
  });

  it('clear 清空未开始的任务，已开始的不受影响', async () => {
    const log: string[] = [];
    const queue = createThumbQueue(1);
    const running = deferredTask(log, 'running');
    const waiting = deferredTask(log, 'waiting');
    queue.enqueue('r', 'high', running.run);
    queue.enqueue('w', 'high', waiting.run);
    await flush();

    queue.clear();
    expect(queue.stats()).toEqual({ active: 1, high: 0, low: 0 });
    running.release();
    await flush();
    expect(log).toEqual(['running']);
    waiting.release();
  });

  it('任务抛错不阻断队列', async () => {
    const log: string[] = [];
    const queue = createThumbQueue(1);
    const next = deferredTask(log, 'next');
    queue.enqueue('bad', 'high', async () => {
      throw new Error('boom');
    });
    queue.enqueue('next', 'low', next.run);
    await flush();
    expect(log).toEqual(['next']);
    next.release();
  });
});

describe('低优先级保留位', () => {
  it('预取最多占用 concurrency - lowReserve 个槽，剩下的永远留给视口内请求', async () => {
    const log: string[] = [];
    const queue = createThumbQueue(4, 2);
    // 低优先级上限 = 2
    const lows = ['l1', 'l2', 'l3'].map((name) => deferredTask(log, name));
    lows.forEach((task, index) => queue.enqueue(`low-${index}`, 'low', task.run));
    await flush();
    expect(log).toEqual(['l1', 'l2']);
    expect(queue.stats()).toEqual({ active: 2, high: 0, low: 1 });

    // 视口内的请求一到就能立刻拿到槽（不用等低优先级跑完）
    const high = deferredTask(log, 'high');
    queue.enqueue('high', 'high', high.run);
    await flush();
    expect(log).toEqual(['l1', 'l2', 'high']);
    expect(queue.stats()).toEqual({ active: 3, high: 0, low: 1 });

    highs: {
      lows.forEach((task) => task.release());
      high.release();
      await flush();
      expect(log).toContain('l3');
    }
  });

  it('没有视口请求时低优先级仍能用满自己的额度', async () => {
    const log: string[] = [];
    const queue = createThumbQueue(2, 1);
    const a = deferredTask(log, 'a');
    const b = deferredTask(log, 'b');
    queue.enqueue('a', 'low', a.run);
    queue.enqueue('b', 'low', b.run);
    await flush();
    expect(log).toEqual(['a']);
    a.release();
    await flush();
    expect(log).toEqual(['a', 'b']);
    b.release();
  });
});
