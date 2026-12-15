'use strict';

/**
 * 并发限流器。
 *
 * 所有磁盘 / 解码密集型任务都必须限流，避免 EMFILE 与内存尖峰。
 * 原本嵌在 media-pipeline.cjs 的工厂闭包内，抽成独立模块后不依赖任何管线状态，
 * 可直接被主进程测试引用。
 */
function createLimiter(concurrency) {
  let active = 0;
  const queue = [];

  const pump = () => {
    while (active < concurrency && queue.length > 0) {
      const job = queue.shift();
      active += 1;
      Promise.resolve()
        .then(job.task)
        .then(job.resolve, job.reject)
        .finally(() => {
          active -= 1;
          pump();
        });
    }
  };

  return (task) =>
    new Promise((resolve, reject) => {
      queue.push({ task, resolve, reject });
      pump();
    });
}

module.exports = { createLimiter };
