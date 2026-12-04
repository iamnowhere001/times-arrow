/**
 * 缩略图请求队列（v0.7.2 · F20）。
 *
 * 原来的闸门是一个布尔计数 + 一条 FIFO 等待链：谁先排队谁先执行。
 * 快速滚动时，先进入视口又马上滚出视口的卡片会占住前排，
 * 而真正停在视口里的那几张反而排在后面 —— 表现为「停下来还要等一会儿才清晰」。
 *
 * 这里做四件事：
 * 1. **双优先级**：`high`（视口内）永远先出队，`low`（预取）只在队列空闲时消化；
 * 2. **可提升**：同一张图先被预取、随后进入视口时，就地升为 high，不重复排队；
 * 3. **可取消**：还没开始的请求能直接摘掉，开始之后由调用方丢弃结果；
 * 4. **低优先级有保留位**：`low` 最多用 `concurrency - lowReserve` 个槽，
 *    任何时刻都留出空位给视口内的请求 —— 预取只能吃剩余产能，不能把前台挤出去。
 *
 * 纯逻辑、无 DOM、无 IPC，便于单测覆盖优先级与取消语义。
 */

export type ThumbPriority = 'high' | 'low';

export interface ThumbTaskHandle {
  /** 任务执行完成（含被取消）时 resolve；调用方仍需自己判断是否采用结果 */
  promise: Promise<void>;
  /** 返回 true 表示「还没开始、已从队列摘掉」；false 表示已在执行，只能丢弃结果 */
  cancel: () => boolean;
  /**
   * 是否由本次调用真正排上了队。
   * 同 key 已在执行时返回 false，此时 `promise` 指向那次执行，仍然会落定 ——
   * 「返回一个永不 resolve 的 promise」是幽灵转圈的根源，这里从接口上禁掉。
   */
  scheduled: boolean;
}

export interface ThumbQueueStats {
  active: number;
  high: number;
  low: number;
}

export interface ThumbQueue {
  enqueue: (key: string, priority: ThumbPriority, run: () => Promise<void>) => ThumbTaskHandle;
  stats: () => ThumbQueueStats;
  /** 清空未开始的任务（清空图库 / 重新打开目录时用） */
  clear: () => void;
}

interface Entry {
  key: string;
  priority: ThumbPriority;
  run: () => Promise<void>;
  cancelled: boolean;
  started: boolean;
  settle: () => void;
  promise: Promise<void>;
}

export function createThumbQueue(concurrency: number, lowReserve = 4): ThumbQueue {
  const limit = Math.max(1, Math.floor(concurrency));
  /** 低优先级最多占用的槽数：其余始终留给视口内请求 */
  const lowLimit = Math.max(1, limit - Math.max(0, Math.floor(lowReserve)));
  /** 已排队（未开始）的条目：同 key 去重 */
  const pending = new Map<string, Entry>();
  /** 正在执行的条目：同 key 再次入队时直接复用它的 promise，绝不再造一个不会落定的 */
  const running = new Map<string, Entry>();
  /** 两个队列各自按入队顺序出队；提升优先级会往 high 里补一条，旧的低优先级条目出队时跳过 */
  const highQueue: Entry[] = [];
  const lowQueue: Entry[] = [];

  /** 当前正在跑的低优先级数量（决定还能不能再放低优先级进来） */
  const runningLowCount = (): number => {
    let count = 0;
    running.forEach((entry) => {
      if (entry.priority === 'low') count += 1;
    });
    return count;
  };

  const pickNext = (): Entry | null => {
    while (highQueue.length > 0) {
      const entry = highQueue.shift() as Entry;
      if (entry.cancelled || entry.started || pending.get(entry.key) !== entry) continue;
      return entry;
    }
    // 低优先级只在保留位之外取槽：预取永远不能占满所有并发
    if (runningLowCount() >= lowLimit) return null;
    while (lowQueue.length > 0) {
      const entry = lowQueue.shift() as Entry;
      if (entry.cancelled || entry.started || pending.get(entry.key) !== entry) continue;
      return entry;
    }
    return null;
  };

  const pump = () => {
    while (running.size < limit) {
      const entry = pickNext();
      if (!entry) break;
      entry.started = true;
      pending.delete(entry.key);
      running.set(entry.key, entry);
      Promise.resolve()
        .then(entry.run)
        .catch(() => {})
        .finally(() => {
          running.delete(entry.key);
          entry.settle();
          pump();
        });
    }
  };

  const enqueue = (key: string, priority: ThumbPriority, run: () => Promise<void>) => {
    const existing = pending.get(key);
    if (existing) {
      // 预取升级为视口内：就地提优先级，不重新排队（避免同一张图排两次）
      if (existing.priority === 'low' && priority === 'high') {
        existing.priority = 'high';
        highQueue.push(existing);
        pump();
      }
      return {
        promise: existing.promise,
        scheduled: true,
        cancel: () => {
          if (existing.started) return false;
          existing.cancelled = true;
          pending.delete(key);
          existing.settle();
          return true;
        },
      };
    }

    const inFlight = running.get(key);
    if (inFlight) {
      // 已经在跑：交给调用方「那次执行」的 promise。
      // 早先这里返回 Promise.resolve()，调用方随后等的是自己新建的 promise，
      // 于是永远等不到 —— 表现就是卡片一直转圈而队列已经空闲。
      return { promise: inFlight.promise, scheduled: false, cancel: () => false };
    }

    let settle: () => void = () => {};
    const promise = new Promise<void>((resolve) => {
      settle = resolve;
    });
    const entry: Entry = {
      key,
      priority,
      run,
      cancelled: false,
      started: false,
      settle,
      promise,
    };
    pending.set(key, entry);
    if (priority === 'high') highQueue.push(entry);
    else lowQueue.push(entry);
    pump();

    return {
      promise,
      scheduled: true,
      cancel: () => {
        if (entry.started) return false;
        entry.cancelled = true;
        pending.delete(key);
        entry.settle();
        return true;
      },
    };
  };

  const clear = () => {
    pending.forEach((entry) => {
      entry.cancelled = true;
      entry.settle();
    });
    pending.clear();
    highQueue.length = 0;
    lowQueue.length = 0;
  };

  /** 只数「还活着」的条目：提升优先级会在另一条队列里留下一条已作废的引用 */
  const liveCount = (queue: Entry[]): number =>
    queue.reduce(
      (total, entry) =>
        !entry.cancelled && !entry.started && pending.get(entry.key) === entry ? total + 1 : total,
      0
    );

  return {
    enqueue,
    stats: () => ({ active: running.size, high: liveCount(highQueue), low: liveCount(lowQueue) }),
    clear,
  };
}
