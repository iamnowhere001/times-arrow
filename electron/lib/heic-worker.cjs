'use strict';

/**
 * HEIC 转码 worker（libheif-js / WASM）。
 *
 * 为什么单独开线程：heic-convert 的解码是同步 WASM，跑在主进程主线程上时
 * 整个应用的事件循环（IPC、窗口消息、菜单）都会被卡住 —— 十几张 HEIC 排队
 * 转码就能让界面「假死」若干秒。放进 worker_threads 后主进程始终保持响应。
 *
 * 这是**兜底路径**：正常显示走渲染层 WebCodecs 硬解（见 `src/lib/heic/`），
 * 只有硬解不可用或文件异常时才会到这里。
 *
 * 协议：主线程 post { id, buffer }（ArrayBuffer，转移所有权），
 * worker 回 { id, buffer } 或 { id, error }。请求按到达顺序串行处理。
 */

const { parentPort } = require('worker_threads');
const convert = require('heic-convert');

let chain = Promise.resolve();

parentPort.on('message', (message) => {
  chain = chain.then(async () => {
    try {
      const converted = await convert({
        buffer: Buffer.from(message.buffer),
        format: 'JPEG',
        quality: 0.92,
      });
      const buffer = Buffer.from(converted);
      const copy = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
      parentPort.postMessage({ id: message.id, buffer: copy }, [copy]);
    } catch (error) {
      parentPort.postMessage({
        id: message.id,
        error: String((error && error.message) || error),
      });
    }
  });
});
