/**
 * HEIC 缩略图的最优路径（渲染层）。
 *
 * 顺序：
 * 1. 磁盘缓存命中 → 直接返回 `pm://` 地址（不触发任何解码）；
 * 2. 未命中 → 通过 `pm://raw` 流式取原文件 → WebCodecs 硬解（优先内嵌 320×240 小图）
 *    → 画布编码 JPEG → 回写主进程磁盘缓存；
 * 3. WebCodecs 不可用 / 文件异常 → 回退主进程转换（libheif，跑在 worker 线程里）。
 *
 * 这里不自己维护并发：调用方是 `thumbCache` 的双优先级队列，同 key 去重也在那边。
 * 本模块只负责「同 key 同时来多次，只解一次」的 inflight 合并。
 */

import { pmRawFileUrl } from '@/lib/fs/pathUtils';
import { canvasToJpegBlob, decodeHeicImage, isHeicDecodeSupported } from './heicDecode';

const inflight = new Map<string, Promise<string | null>>();

async function fetchRawFile(filePath: string): Promise<Uint8Array> {
  const response = await fetch(pmRawFileUrl(filePath));
  if (!response.ok) throw new Error(`HEIC：读取原文件失败（HTTP ${response.status}）`);
  return new Uint8Array(await response.arrayBuffer());
}

function readAsBase64(blob: Blob): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== 'string') {
        reject(new Error('HEIC：缩略图编码失败'));
        return;
      }
      resolve(result.slice(result.indexOf(',') + 1));
    };
    reader.onerror = () => reject(reader.error ?? new Error('HEIC：缩略图编码失败'));
    reader.readAsDataURL(blob);
  });
}

async function peekDiskThumbnail(filePath: string, size: number): Promise<string | null> {
  try {
    const api = window.electronAPI;
    if (!api?.peekThumbnail) return null;
    const result = await api.peekThumbnail(filePath, size);
    return result.ok ? result.data.url : null;
  } catch {
    return null;
  }
}

async function writeDiskThumbnail(
  filePath: string,
  size: number,
  base64: string
): Promise<string | null> {
  try {
    const api = window.electronAPI;
    if (!api?.cacheThumbnail) return null;
    const result = await api.cacheThumbnail(filePath, size, base64);
    return result.ok ? result.data.url : null;
  } catch {
    return null;
  }
}

/** 主进程回退：HEIC 由 worker 线程里的 libheif 转码后按普通缩略图落盘 */
async function convertInMainProcess(filePath: string, size: number): Promise<string | null> {
  try {
    const api = window.electronAPI;
    if (!api?.getThumbnail) return null;
    const result = await api.getThumbnail(filePath, size);
    return result.ok ? result.data.url : null;
  } catch {
    return null;
  }
}

async function generateThumbnail(filePath: string, size: number): Promise<string | null> {
  const cached = await peekDiskThumbnail(filePath, size);
  if (cached) return cached;

  if (isHeicDecodeSupported()) {
    try {
      const bytes = await fetchRawFile(filePath);
      // 缩略图只需要小图：内嵌 thmb 够大就解它（通常几毫秒），否则才解主图
      const image = await decodeHeicImage(bytes, { maxSize: size, preferThumbnail: true });
      const blob = await canvasToJpegBlob(image.canvas, 0.8);
      const saved = await writeDiskThumbnail(filePath, size, await readAsBase64(blob));
      if (saved) return saved;
    } catch {
      // 容器异常 / 硬解不支持：交给主进程兜底
    }
  }

  return convertInMainProcess(filePath, size);
}

/**
 * 解析某张 HEIC 在指定尺寸下的缩略图地址。
 * 失败返回 null（不缓存失败结果，下次进入视口可重试）。
 */
export function resolveHeicThumbnail(filePath: string, size: number): Promise<string | null> {
  const key = `${filePath}|${size}`;
  const existing = inflight.get(key);
  if (existing) return existing;

  const task = generateThumbnail(filePath, size).finally(() => {
    inflight.delete(key);
  });
  inflight.set(key, task);
  return task;
}
