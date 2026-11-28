'use strict';

/**
 * EXIF / 图片尺寸解析。
 *
 * 这些函数只依赖传入的 Buffer（以及惰性加载的 exifreader），不碰文件系统、
 * 不依赖主进程闭包，因此从 media-pipeline 中拆出来单独维护：
 * 扫描链路负责读文件，解析规则集中在这里，改 EXIF 字段时不必翻整条管线。
 */

/** EXIF 方向值 → 中文说明 */
const ORIENTATION_LABELS = {
  1: '正常',
  2: '水平镜像',
  3: '旋转 180°',
  4: '垂直镜像',
  5: '镜像并旋转 90°',
  6: '顺时针旋转 90°',
  7: '镜像并旋转 270°',
  8: '逆时针旋转 90°',
};

/** EXIF 色彩空间值 → 名称 */
const COLOR_SPACE_LABELS = { 1: 'sRGB', 65535: '未校准' };

/**
 * 把 EXIF GPS 坐标（度分秒 + 南北/东西）换算为十进制度数。
 * ExifReader 的 value 可能是 [[分子,分母],[...],[...]] 或字符串，两种都兼容。
 */
function toDecimalGps(coord, ref) {
  if (!coord) return undefined;

  const raw = coord.value ?? coord.description;
  let parts;
  if (Array.isArray(raw)) {
    parts = raw.map((v) => (Array.isArray(v) ? v[0] / (v[1] || 1) : Number(v)));
  } else if (typeof raw === 'string') {
    parts = raw
      .split(/[^\d.]+/)
      .filter(Boolean)
      .map(Number);
  }

  if (!parts || parts.length < 2 || parts.some((n) => Number.isNaN(n))) return undefined;
  const [deg, min = 0, sec = 0] = parts;

  let decimal = deg + min / 60 + sec / 3600;
  if (ref === 'S' || ref === 'W') decimal = -decimal;
  return Number(decimal.toFixed(6));
}

function parseExifBuffer(buffer) {
  try {
    // 惰性加载：只在真的解析 EXIF 时才把 exifreader 拉起来
    const ExifReader = require('exifreader');
    const tags = ExifReader.load(buffer) || {};

    let dateTaken;
    const dateOriginal = tags.DateTimeOriginal?.description || tags.DateTime?.description;
    if (dateOriginal) {
      const parts = String(dateOriginal).split(/[: ]/);
      if (parts.length >= 6) {
        const [y, m, d, h, min, s] = parts;
        const parsed = new Date(
          parseInt(y, 10),
          parseInt(m, 10) - 1,
          parseInt(d, 10),
          parseInt(h, 10),
          parseInt(min, 10),
          parseInt(s, 10)
        );
        if (!Number.isNaN(parsed.getTime())) dateTaken = parsed.getTime();
      }
    }

    const latitude = toDecimalGps(
      tags.GPSLatitude,
      tags.GPSLatitudeRef?.value ?? tags.GPSLatitudeRef
    );
    const longitude = toDecimalGps(
      tags.GPSLongitude,
      tags.GPSLongitudeRef?.value ?? tags.GPSLongitudeRef
    );
    const orientationValue = tags.Orientation ? Number(tags.Orientation.value) : undefined;

    return {
      dateTaken,
      // 原始方向值（1~8）：调用方据此换算「用户实际看到的宽高」
      orientationValue:
        orientationValue >= 1 && orientationValue <= 8 ? orientationValue : undefined,
      exif: {
        make: tags.Make?.description,
        model: tags.Model?.description,
        exposureTime: tags.ExposureTime?.description,
        fNumber: tags.FNumber?.description,
        iso: tags.ISOSpeedRatings?.description,
        focalLength: tags.FocalLength?.description,
        lensModel: tags.LensModel?.description,
        orientation:
          orientationValue >= 1 && orientationValue <= 8
            ? ORIENTATION_LABELS[orientationValue]
            : undefined,
        colorSpace: tags.ColorSpace
          ? (COLOR_SPACE_LABELS[Number(tags.ColorSpace.value)] ?? tags.ColorSpace.description)
          : undefined,
        gps:
          latitude !== undefined && longitude !== undefined ? { latitude, longitude } : undefined,
      },
    };
  } catch {
    return { dateTaken: undefined, exif: undefined };
  }
}

/** WebP（VP8 / VP8L / VP8X）尺寸解析 */
function readWebpSize(buffer) {
  const format = buffer.toString('ascii', 12, 16);
  if (format === 'VP8 ') {
    return {
      width: buffer.readUInt16LE(26) & 0x3fff,
      height: buffer.readUInt16LE(28) & 0x3fff,
    };
  }
  if (format === 'VP8L') {
    const b0 = buffer[21];
    const b1 = buffer[22];
    const b2 = buffer[23];
    const b3 = buffer[24];
    return {
      width: 1 + (((b1 & 0x3f) << 8) | b0),
      height: 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)),
    };
  }
  if (format === 'VP8X') {
    return {
      width: 1 + (buffer[24] | (buffer[25] << 8) | (buffer[26] << 16)),
      height: 1 + (buffer[27] | (buffer[28] << 8) | (buffer[29] << 16)),
    };
  }
  return null;
}

/** JPEG：定位 SOFn 段读取宽高（跳过其它段） */
function readJpegSize(buffer) {
  let offset = 2; // 跳过 SOI
  const len = buffer.length;
  while (offset + 9 < len) {
    if (buffer[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = buffer[offset + 1];
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    // 无长度字段：TEM / RSTn / SOI
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      offset += 2;
      continue;
    }
    const size = buffer.readUInt16BE(offset + 2);
    // SOF0..SOF15，排除 DHT(C4) / JPG(C8) / DAC(CC)
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7) };
    }
    if (size < 2) return null;
    offset += 2 + size;
  }
  return null;
}

/**
 * 只从文件头解析图片尺寸。
 * 相比 nativeImage.createFromPath（会完整解码），这让元数据读取快了 1~2 个数量级，
 * 几万张的图库里这是能否流畅补齐 metadata 的关键。
 * 解析不到（HEIC / TIFF 等）时由调用方退回解码一次。
 */
function readImageSize(buffer) {
  if (!buffer || buffer.length < 30) return null;
  try {
    // PNG
    if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
      return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
    }
    // GIF
    if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46) {
      return { width: buffer.readUInt16LE(6), height: buffer.readUInt16LE(8) };
    }
    // BMP
    if (buffer[0] === 0x42 && buffer[1] === 0x4d) {
      return {
        width: Math.abs(buffer.readInt32LE(18)),
        height: Math.abs(buffer.readInt32LE(22)),
      };
    }
    // WebP
    if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') {
      return readWebpSize(buffer);
    }
    // JPEG
    if (buffer[0] === 0xff && buffer[1] === 0xd8) {
      return readJpegSize(buffer);
    }
  } catch {
    /* 解析失败交由调用方兜底 */
  }
  return null;
}

module.exports = {
  parseExifBuffer,
  readImageSize,
  toDecimalGps,
  readWebpSize,
  readJpegSize,
};
