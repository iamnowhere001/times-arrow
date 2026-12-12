import { describe, expect, it } from 'vitest';
import {
  extractExifTiff,
  extractJpegExifSegments,
  injectJpegExif,
  injectPngExif,
  preserveExif,
} from '@/lib/export/exifPreserve';

/**
 * 导出保真（§3.3）：转换格式时把拍摄信息搬进输出。
 *
 * 这些用例只构造最小可解析的字节结构，断言「搬过去了 / 没重复搬 / 格式不支持就明确不动」，
 * 不做像素级校验 —— 真正的风险是静默丢 EXIF，而不是编码细节。
 */

/** 一个最小 TIFF 头（little-endian + 空的 IFD）；内容本身不重要 */
const TIFF = [0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00];

const EXIF_HEADER = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00];

const toUint8 = (parts: number[][]): Uint8Array => Uint8Array.from(parts.flat());

/** 带一个 EXIF APP1 的 JPEG（SOI → APP1 → SOF0 → EOI） */
function jpegWithExif(): Uint8Array {
  const payload = [...EXIF_HEADER, ...TIFF];
  const length = payload.length + 2;
  const app1 = [0xff, 0xe1, length >> 8, length & 0xff, ...payload];
  const sof = [0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00];
  return toUint8([[0xff, 0xd8], app1, sof, [0xff, 0xd9]]);
}

/** 不带 EXIF 的 JPEG：模拟 canvas 的输出 */
const plainJpeg = (): Uint8Array =>
  toUint8([
    [0xff, 0xd8],
    [0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01],
    [0xff, 0xd9],
  ]);

/** 最小 PNG：签名 + IHDR + IEND（CRC 不参与解析，置零即可） */
function plainPng(): Uint8Array {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const ihdr = [0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, ...new Array(17).fill(0)];
  const iend = [0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0x00, 0x00, 0x00, 0x00];
  return toUint8([signature, ihdr, iend]);
}

/** 按 PNG chunk 结构扫一遍，返回指定类型的正文 */
function pngChunk(type: string, png: Uint8Array): Uint8Array | null {
  let offset = 8;
  while (offset + 8 <= png.length) {
    const length =
      ((png[offset] << 24) | (png[offset + 1] << 16) | (png[offset + 2] << 8) | png[offset + 3]) >>>
      0;
    const current = String.fromCharCode(
      png[offset + 4],
      png[offset + 5],
      png[offset + 6],
      png[offset + 7]
    );
    if (current === type) return png.slice(offset + 8, offset + 8 + length);
    offset += 12 + length;
  }
  return null;
}

describe('JPEG：搬 APP1 段', () => {
  it('从源文件取出 EXIF 段', () => {
    const segments = extractJpegExifSegments(jpegWithExif());
    expect(segments).toHaveLength(1);
    expect(segments[0][0]).toBe(0xff);
    expect(segments[0][1]).toBe(0xe1);
  });

  it('写进 canvas 输出后仍能解析出拍摄信息', () => {
    const source = jpegWithExif();
    const output = injectJpegExif(plainJpeg(), extractJpegExifSegments(source));
    expect(output[0]).toBe(0xff);
    expect(output[1]).toBe(0xd8);
    expect(Array.from(extractExifTiff(output) ?? [])).toEqual(TIFF);
  });

  it('重复写入不会叠加段', () => {
    const segments = extractJpegExifSegments(jpegWithExif());
    const once = injectJpegExif(plainJpeg(), segments);
    const twice = injectJpegExif(once, segments);
    expect(extractJpegExifSegments(twice)).toHaveLength(1);
    expect(twice.length).toBe(once.length);
  });
});

describe('PNG：写 eXIf chunk', () => {
  it('插入后可读回同一份 TIFF', () => {
    const output = injectPngExif(plainPng(), Uint8Array.from(TIFF));
    const chunk = pngChunk('eXIf', output);
    expect(chunk).not.toBeNull();
    expect(Array.from(chunk ?? [])).toEqual(TIFF);
    expect(Array.from(extractExifTiff(output) ?? [])).toEqual(TIFF);
  });

  it('已有 eXIf 时不重复插入', () => {
    const once = injectPngExif(plainPng(), Uint8Array.from(TIFF));
    const twice = injectPngExif(once, Uint8Array.from(TIFF));
    expect(twice.length).toBe(once.length);
  });
});

describe('preserveExif 的分流', () => {
  it('JPEG 输出保留拍摄信息', () => {
    const output = preserveExif(jpegWithExif(), plainJpeg(), 'image/jpeg');
    expect(extractJpegExifSegments(output)).toHaveLength(1);
  });

  it('PNG 输出保留拍摄信息', () => {
    const output = preserveExif(jpegWithExif(), plainPng(), 'image/png');
    expect(pngChunk('eXIf', output)).not.toBeNull();
  });

  it('WebP 明确不保留，输出原样返回', () => {
    const raw = Uint8Array.from([1, 2, 3, 4]);
    expect(Array.from(preserveExif(jpegWithExif(), raw, 'image/webp'))).toEqual([1, 2, 3, 4]);
  });

  it('读不到源文件时不影响导出', () => {
    const raw = plainJpeg();
    expect(preserveExif(null, raw, 'image/jpeg')).toBe(raw);
  });
});
