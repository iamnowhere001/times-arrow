/**
 * 导出转换时保留拍摄信息（EXIF）。
 *
 * 为什么需要：导出弹层此前默认「JPEG + 质量 0.9」并走 canvas 重编码 ——
 * 用户以为「导出 = 复制一份」，实际拿到的是再压缩一次、且拍摄时间 / 相机 / 位置
 * 全部丢失的「分享图」。这是静默改变语义，比缺功能更伤信任。
 *
 * 本模块只做字节搬运：
 * - 从源文件（JPEG 的 APP1 / PNG 的 eXIf）取出 EXIF 的 TIFF 数据；
 * - 写进输出文件（JPEG 的 APP1 / PNG 的 eXIf chunk），不修改原图。
 *
 * 边界：WebP 的 EXIF chunk 需要在 VP8X 里先置位，代价与收益不成比例，
 * 这里明确「不保留」，由界面文案说清楚，而不是悄悄丢掉。
 */

const JPEG_SOI = 0xffd8;
const EXIF_HEADER = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00]; // "Exif\0\0"

const isJpeg = (bytes: Uint8Array): boolean =>
  bytes.length > 4 && ((bytes[0] << 8) | bytes[1]) === JPEG_SOI;

const isPng = (bytes: Uint8Array): boolean =>
  bytes.length > 8 &&
  bytes[0] === 0x89 &&
  bytes[1] === 0x50 &&
  bytes[2] === 0x4e &&
  bytes[3] === 0x47;

const startsWithExifHeader = (bytes: Uint8Array, offset: number): boolean =>
  EXIF_HEADER.every((value, index) => bytes[offset + index] === value);

const ascii = (bytes: Uint8Array, offset: number, length: number): string => {
  let text = '';
  for (let i = 0; i < length; i += 1) text += String.fromCharCode(bytes[offset + i] ?? 0);
  return text;
};

const readUint32 = (bytes: Uint8Array, offset: number): number =>
  ((bytes[offset] << 24) |
    (bytes[offset + 1] << 16) |
    (bytes[offset + 2] << 8) |
    bytes[offset + 3]) >>>
  0;

/**
 * 取出 JPEG 源文件里所有 EXIF APP1 段（含 marker 与长度字段）。
 * 只扫到 SOS 之前：之后是熵编码数据，不会再出现元数据段。
 */
export function extractJpegExifSegments(bytes: Uint8Array): Uint8Array[] {
  const segments: Uint8Array[] = [];
  if (!isJpeg(bytes)) return segments;

  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) break;
    const marker = bytes[offset + 1];
    // 填充字节
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    // EOI / SOS：元数据段到此为止
    if (marker === 0xd9 || marker === 0xda) break;
    // 无长度字段的独立标记
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    const size = (bytes[offset + 2] << 8) | bytes[offset + 3];
    if (size < 2 || offset + 2 + size > bytes.length) break;
    if (marker === 0xe1 && startsWithExifHeader(bytes, offset + 4)) {
      segments.push(bytes.slice(offset, offset + 2 + size));
    }
    offset += 2 + size;
  }
  return segments;
}

/** 取出 TIFF 数据（JPEG 的 APP1 去掉 "Exif\0\0"，或 PNG 的 eXIf chunk 正文） */
export function extractExifTiff(bytes: Uint8Array): Uint8Array | null {
  if (isJpeg(bytes)) {
    const segment = extractJpegExifSegments(bytes)[0];
    if (!segment || segment.length <= 4 + EXIF_HEADER.length) return null;
    return segment.slice(4 + EXIF_HEADER.length);
  }
  if (isPng(bytes)) {
    let offset = 8;
    while (offset + 8 <= bytes.length) {
      const length = readUint32(bytes, offset);
      const type = ascii(bytes, offset + 4, 4);
      const next = offset + 12 + length;
      if (next > bytes.length) return null;
      if (type === 'eXIf') return bytes.slice(offset + 8, offset + 8 + length);
      if (type === 'IEND') return null;
      offset = next;
    }
  }
  return null;
}

/** 把 EXIF APP1 段插到 SOI 之后；已有同类段时不重复插入 */
export function injectJpegExif(jpeg: Uint8Array, segments: Uint8Array[]): Uint8Array {
  if (segments.length === 0 || !isJpeg(jpeg)) return jpeg;
  const existing = extractJpegExifSegments(jpeg);
  // canvas 产物通常没有 EXIF；若已有（某些浏览器会带上方向），不重复插入完全相同的段
  const sameSegment = (a: Uint8Array, b: Uint8Array): boolean =>
    a.length === b.length && a.every((value, index) => value === b[index]);
  const fresh = segments.filter((segment) => !existing.some((item) => sameSegment(item, segment)));
  if (fresh.length === 0) return jpeg;

  const added = fresh.reduce((total, segment) => total + segment.length, 2);
  const out = new Uint8Array(jpeg.length + added - 2);
  out.set(jpeg.subarray(0, 2), 0);
  let offset = 2;
  for (const segment of fresh) {
    out.set(segment, offset);
    offset += segment.length;
  }
  out.set(jpeg.subarray(2), offset);
  return out;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let value = n;
    for (let k = 0; k < 8; k += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[n] = value >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** 在 IEND 之前插入 eXIf chunk；已有 eXIf 或结构不认识时原样返回 */
export function injectPngExif(png: Uint8Array, tiff: Uint8Array): Uint8Array {
  if (!isPng(png) || tiff.length === 0) return png;

  let offset = 8;
  let iendAt = -1;
  while (offset + 8 <= png.length) {
    const length = readUint32(png, offset);
    const type = ascii(png, offset + 4, 4);
    const next = offset + 12 + length;
    if (next > png.length) return png;
    if (type === 'eXIf') return png;
    if (type === 'IEND') {
      iendAt = offset;
      break;
    }
    offset = next;
  }
  if (iendAt < 0) return png;

  const chunk = new Uint8Array(12 + tiff.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, tiff.length);
  chunk.set([0x65, 0x58, 0x49, 0x66], 4); // "eXIf"
  chunk.set(tiff, 8);
  view.setUint32(8 + tiff.length, crc32(chunk.subarray(4, 8 + tiff.length)));

  const out = new Uint8Array(png.length + chunk.length);
  out.set(png.subarray(0, iendAt), 0);
  out.set(chunk, iendAt);
  out.set(png.subarray(iendAt), iendAt + chunk.length);
  return out;
}

export type ExifOutputFormat = 'image/jpeg' | 'image/png' | 'image/webp' | 'original';

/**
 * 把源文件的 EXIF 写进转换后的输出。
 *
 * @param source 源文件字节；读不到（未授权 / 已删除）时为 null，直接返回输出
 * @returns 带拍摄信息的输出；格式不支持或源里没有 EXIF 时原样返回
 */
export function preserveExif(
  source: Uint8Array | null,
  output: Uint8Array,
  format: ExifOutputFormat
): Uint8Array {
  if (!source || source.length === 0) return output;
  if (format === 'image/jpeg') {
    return injectJpegExif(output, extractJpegExifSegments(source));
  }
  if (format === 'image/png') {
    const tiff = extractExifTiff(source);
    return tiff ? injectPngExif(output, tiff) : output;
  }
  return output;
}
