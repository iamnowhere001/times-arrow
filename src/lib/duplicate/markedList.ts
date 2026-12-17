/**
 * 重复照片「待删清单」的文本 / CSV 导出（纯函数）。
 *
 * 清单按调用方给定的顺序输出，每张一行；CSV 带表头，字段转义遵循 RFC 4180，
 * 这样 Excel / Numbers / 文本编辑器都能直接打开而不串列。
 */

import type { Photo } from '@/types';

const csvCell = (value: string): string =>
  /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

const sizeTextOf = (photo: Photo): string => String(Math.max(0, photo.size || 0));

/** 复制用的纯文本清单：优先完整路径，没有路径时退回文件名 */
export const buildMarkedListText = (photos: readonly Photo[]): string =>
  photos.map((photo) => photo.path || photo.name).join('\n');

/** 导出用的 CSV：UTF-8 文本，首行表头，每张照片一行 */
export const buildMarkedListCsv = (photos: readonly Photo[]): string => {
  const lines = ['文件名,路径,大小(字节)'];
  for (const photo of photos) {
    lines.push([csvCell(photo.name || ''), csvCell(photo.path || ''), sizeTextOf(photo)].join(','));
  }
  return lines.join('\r\n');
};

/** 导出文件名（主进程 `write-file-unique` 遇到同名会自动追加序号） */
export const MARKED_LIST_FILE_NAME = '待删清单.csv';

/** 文本转 base64（按 UTF-8 字节处理中文与路径） */
export const encodeTextToBase64 = (text: string): string => {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  const chunk = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    const slice = bytes.subarray(offset, offset + chunk);
    let part = '';
    for (let i = 0; i < slice.length; i += 1) part += String.fromCharCode(slice[i]);
    binary += part;
  }
  return btoa(binary);
};
