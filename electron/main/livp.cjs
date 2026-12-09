'use strict';

/**
 * `.livp` 实况照片包解析。
 *
 * ## 为什么需要它
 *
 * 从 macOS「照片」或 iCloud 导出的实况照片，很多不是「HEIC + MOV 两个文件」，
 * 而是一个 `.livp` 压缩包：内部同时放着主图（多数是 HEIC，少数是 JPEG）与
 * 配套视频（MOV）。只按扩展名识别图片 / 视频时，这类文件会被整批跳过 ——
 * 用户看到的就是「图库里明明有很多实况照片，实况分类却是 0」。
 *
 * ## 设计取舍
 *
 * - **不解压到磁盘**：.livp 内条目通常是 STORE（不压缩），因此直接按条目在包内的
 *   字节偏移读取即可；实况视频也按 Range 从原包里流式返回，不额外复制几 GB。
 * - 遇到真正压缩（deflate）的包才在内存里解压，属于兜底路径。
 * - 只读：包内条目只用于显示 / 播放，重命名、删除、移动仍然作用于 `.livp` 文件本身。
 */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

/** 用 FileHandle 而不是裸 fd：能直接 await stat / read / close */
const open = (filePath) => fs.promises.open(filePath, 'r');

/** ZIP 结构签名 */
const EOCD_SIG = 0x06054b50;
const CENTRAL_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;
/** 本地文件头固定部分长度 */
const LOCAL_HEADER_SIZE = 30;
/** EOCD 固定部分长度 */
const EOCD_MIN_SIZE = 22;

/** 包内可作为主图的扩展名（按优先级排序） */
const IMAGE_ENTRY_PRIORITY = ['.heic', '.heif', '.jpg', '.jpeg', '.png'];
/** 包内可作为实况视频的扩展名（按优先级排序） */
const VIDEO_ENTRY_PRIORITY = ['.mov', '.mp4', '.m4v'];

const IMAGE_ENTRY_MIME = {
  '.heic': 'image/heic',
  '.heif': 'image/heic',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
};

const VIDEO_ENTRY_MIME = {
  '.mov': 'video/quicktime',
  '.mp4': 'video/mp4',
  '.m4v': 'video/x-m4v',
};

const isLivpFile = (filePath) => path.extname(String(filePath || '')).toLowerCase() === '.livp';

const extOfEntry = (entryName) => path.extname(entryName).toLowerCase();

async function readAt(handle, length, position) {
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await handle.read(buffer, 0, length, position);
  return bytesRead === length ? buffer : buffer.subarray(0, bytesRead);
}

function findEocd(buffer) {
  for (let offset = buffer.length - EOCD_MIN_SIZE; offset >= 0; offset -= 1) {
    if (buffer.readUInt32LE(offset) === EOCD_SIG) return offset;
  }
  return -1;
}

/**
 * 解析中央目录，返回候选条目（还不含数据偏移）。
 * 只读 EOCD 与中央目录，不把整个压缩包读进内存。
 */
async function readCentralEntries(filePath) {
  const handle = await open(filePath, 'r');
  try {
    const { size } = await handle.stat();
    if (size < EOCD_MIN_SIZE) return null;

    // EOCD 可能带最多 64KB 注释，从尾部倒着找
    const tailLength = Math.min(size, 64 * 1024 + EOCD_MIN_SIZE);
    const tail = await readAt(handle, tailLength, size - tailLength);
    const eocd = findEocd(tail);
    if (eocd < 0) return null;

    const count = tail.readUInt16LE(eocd + 10);
    const directorySize = tail.readUInt32LE(eocd + 12);
    const directoryOffset = tail.readUInt32LE(eocd + 16);
    // ZIP64 的占位值：.livp 不该出现，出现就当作无法解析
    if (count === 0xffff || directoryOffset === 0xffffffff) return null;
    if (directorySize === 0 || directoryOffset + directorySize > size) return null;

    const directory = await readAt(handle, directorySize, directoryOffset);
    const entries = [];
    let cursor = 0;
    for (let index = 0; index < count; index += 1) {
      if (cursor + 46 > directory.length) break;
      if (directory.readUInt32LE(cursor) !== CENTRAL_SIG) break;
      const flags = directory.readUInt16LE(cursor + 8);
      const method = directory.readUInt16LE(cursor + 10);
      const compressedSize = directory.readUInt32LE(cursor + 20);
      const entrySize = directory.readUInt32LE(cursor + 24);
      const nameLength = directory.readUInt16LE(cursor + 28);
      const extraLength = directory.readUInt16LE(cursor + 30);
      const commentLength = directory.readUInt16LE(cursor + 32);
      const localOffset = directory.readUInt32LE(cursor + 42);
      const name = directory.toString('utf8', cursor + 46, cursor + 46 + nameLength);
      cursor += 46 + nameLength + extraLength + commentLength;

      // 加密条目无法读取，直接忽略
      if (flags & 0x1) continue;
      entries.push({ name, method, compressedSize, size: entrySize, localOffset });
    }
    return entries;
  } finally {
    await handle.close();
  }
}

/** 由本地文件头推导条目数据在包内的实际偏移（跳过文件名与扩展字段） */
async function resolveDataOffset(handle, entry) {
  const header = await readAt(handle, LOCAL_HEADER_SIZE, entry.localOffset);
  if (header.length < LOCAL_HEADER_SIZE) return null;
  if (header.readUInt32LE(0) !== LOCAL_SIG) return null;
  const nameLength = header.readUInt16LE(26);
  const extraLength = header.readUInt16LE(28);
  return entry.localOffset + LOCAL_HEADER_SIZE + nameLength + extraLength;
}

function pickEntry(entries, priority) {
  for (const ext of priority) {
    const found = entries.find((entry) => extOfEntry(entry.name) === ext);
    if (found) return found;
  }
  return null;
}

/**
 * 读取 `.livp` 的主图 / 视频条目描述。
 *
 * 返回 `{ image, video }`，两者都可能为 null（坏包 / 只含其中一项）。
 * 条目上的 `dataOffset` / `mimeType` 已补齐，可直接按偏移读取。
 */
async function readDescriptor(filePath) {
  let entries;
  try {
    entries = await readCentralEntries(filePath);
  } catch {
    return null;
  }
  if (!entries || entries.length === 0) return null;

  const imageEntry = pickEntry(entries, IMAGE_ENTRY_PRIORITY);
  const videoEntry = pickEntry(entries, VIDEO_ENTRY_PRIORITY);
  if (!imageEntry && !videoEntry) return null;

  const handle = await open(filePath, 'r');
  try {
    const withOffset = async (entry) => {
      if (!entry) return null;
      const dataOffset = await resolveDataOffset(handle, entry);
      if (dataOffset === null) return null;
      const ext = extOfEntry(entry.name);
      return {
        ...entry,
        dataOffset,
        mimeType: IMAGE_ENTRY_MIME[ext] || VIDEO_ENTRY_MIME[ext] || 'application/octet-stream',
      };
    };
    return {
      image: await withOffset(imageEntry),
      video: await withOffset(videoEntry),
    };
  } finally {
    await handle.close();
  }
}

/**
 * 按条目偏移读取一段字节。
 * STORE 条目直接读原包；deflate 条目只能整段解压后再截取（兜底路径）。
 */
async function readEntryBuffer(filePath, entry, start = 0, end = entry.size - 1) {
  if (!entry || entry.size <= 0) return Buffer.alloc(0);
  const from = Math.max(0, Math.min(start, entry.size - 1));
  const to = Math.max(from, Math.min(end, entry.size - 1));

  if (entry.method === 0) {
    const handle = await open(filePath, 'r');
    try {
      return await readAt(handle, to - from + 1, entry.dataOffset + from);
    } finally {
      await handle.close();
    }
  }

  const compressedHandle = await open(filePath, 'r');
  let compressed;
  try {
    compressed = await readAt(compressedHandle, entry.compressedSize, entry.dataOffset);
  } finally {
    await compressedHandle.close();
  }
  const inflated = zlib.inflateRawSync(compressed);
  return inflated.subarray(from, to + 1);
}

/** 读取整张主图（用于元数据解析 / 转码 / 原始 HEIC 硬解） */
async function readImageBuffer(filePath, descriptor) {
  const resolved = descriptor || (await readDescriptor(filePath));
  if (!resolved || !resolved.image) return null;
  return {
    entry: resolved.image,
    buffer: await readEntryBuffer(filePath, resolved.image, 0, resolved.image.size - 1),
  };
}

/** 读取实况视频条目描述（播放端按 Range 读，不整段加载） */
async function readVideoEntry(filePath, descriptor) {
  const resolved = descriptor || (await readDescriptor(filePath));
  return resolved && resolved.video ? resolved.video : null;
}

module.exports = {
  isLivpFile,
  readDescriptor,
  readEntryBuffer,
  readImageBuffer,
  readVideoEntry,
};
