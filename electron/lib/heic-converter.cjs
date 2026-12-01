'use strict';

/**
 * HEIC 转码客户端：把 `heic-worker.cjs` 包装成「一个随时可用的 convert()」。
 *
 * 设计取舍：
 * - **懒启动**：没有人打开 HEIC 就不创建线程；
 * - **失败即降级**：worker 启动 / 崩溃 / 提前退出时，剩余请求落到主线程内的
 *   heic-convert（会阻塞，但至少功能还在），并把原因写进日志；
 * - **不把 worker 变成常驻负担**：`unref()` 之后它不会阻止应用退出。
 */

const path = require('path');
const { Worker } = require('worker_threads');

function createHeicConverter({ logger }) {
  let worker = null;
  let workerDisabled = false;
  let sequence = 0;
  /** @type {Map<number, { resolve: (b: Buffer) => void, reject: (e: Error) => void }>} */
  const pending = new Map();
  /** @type {null | ((options: object) => Promise<Uint8Array>)} */
  let inlineConvert = null;

  const loadInline = () => {
    if (!inlineConvert) inlineConvert = require('heic-convert');
    return inlineConvert;
  };

  const failAll = (error) => {
    for (const entry of pending.values()) entry.reject(error);
    pending.clear();
  };

  const shutdown = () => {
    if (!worker) return;
    const current = worker;
    worker = null;
    current.removeAllListeners();
    current.terminate().catch(() => {});
  };

  const handleMessage = (message) => {
    const entry = pending.get(message.id);
    if (!entry) return;
    pending.delete(message.id);
    if (message.error) entry.reject(new Error(message.error));
    else entry.resolve(Buffer.from(message.buffer));
  };

  const spawn = () => {
    if (worker || workerDisabled) return worker;
    try {
      worker = new Worker(path.join(__dirname, 'heic-worker.cjs'));
      worker.unref();
      worker.on('message', handleMessage);
      worker.on('error', (error) => {
        logger.warn('HEIC worker 异常，回退主线程转码:', error && error.message);
        workerDisabled = true;
        failAll(error instanceof Error ? error : new Error(String(error)));
        shutdown();
      });
      worker.on('exit', (code) => {
        if (code === 0 || workerDisabled) return;
        logger.warn(`HEIC worker 提前退出（code=${code}），回退主线程转码`);
        workerDisabled = true;
        failAll(new Error(`HEIC worker exit ${code}`));
        shutdown();
      });
    } catch (error) {
      logger.warn('HEIC worker 启动失败，回退主线程转码:', error && error.message);
      workerDisabled = true;
      worker = null;
    }
    return worker;
  };

  const convertInline = async (buffer) => {
    const convert = loadInline();
    return Buffer.from(await convert({ buffer, format: 'JPEG', quality: 0.92 }));
  };

  const convert = async (buffer) => {
    const instance = spawn();
    if (!instance) return convertInline(buffer);
    try {
      return await new Promise((resolve, reject) => {
        sequence += 1;
        const id = sequence;
        pending.set(id, { resolve, reject });
        // 复制一份再转移：worker 失败时需要保留原 Buffer 走主线程兜底
        const copy = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
        instance.postMessage({ id, buffer: copy }, [copy]);
      });
    } catch (error) {
      logger.warn('HEIC worker 转码失败，回退主线程转码:', error && error.message);
      return convertInline(buffer);
    }
  };

  const dispose = () => {
    failAll(new Error('HEIC converter disposed'));
    shutdown();
  };

  return { convert, dispose };
}

module.exports = { createHeicConverter };
