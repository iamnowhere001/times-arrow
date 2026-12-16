/**
 * 2,000 张混合库性能夹具（可被 `scripts/make-perf-fixture.mjs` 或 e2e 直接调用）。
 *
 * 组成：2,000 张 PNG（10 个子目录，文件名含「旅行」与 IMG_ 便于搜索）+ 2 张
 * 4000×3000 大图 + 1 个视频占位 + 1 个 HEIC 占位。内容本身只用于驱动真实的
 * 扫描 / 指纹 / 缩略图 / 搜索 / 滚动 / QuickLook 链路，不测解码画质。
 *
 * 为什么不用 2,000 张各不相同的真照片：e2e 要能在几十秒内造完夹具且可重复；
 * 这里只花一次成本生成基础 PNG，每个文件追加唯一尾部字节让内容指纹（头尾采样）
 * 各不相同，从而每张图都有独立 fileId 与缩略图缓存项。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buffer) {
  let crc = -1;
  for (let i = 0; i < buffer.length; i += 1)
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ -1) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuffer = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

function encodePng(width, height, rowOf) {
  const rowLength = 1 + width * 3;
  const raw = Buffer.alloc(rowLength * height);
  const row = Buffer.alloc(rowLength);
  for (let y = 0; y < height; y += 1) {
    rowOf(y, row);
    row.copy(raw, y * rowLength);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 1 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** 基础小图：320×240 渐变色块（只生成一次，所有普通照片复用 + 唯一尾部） */
function makeBasePng() {
  return encodePng(320, 240, (y, row) => {
    row[0] = 0;
    for (let x = 0; x < 320; x += 1) {
      const offset = 1 + x * 3;
      row[offset] = (x * 255) / 319;
      row[offset + 1] = (y * 255) / 239;
      row[offset + 2] = ((x + y) * 255) / 558;
    }
  });
}

/** 大图：4000×3000 纯色（level 1 压缩快，体积小），只为撑起解码与内存峰值 */
function makeLargePng(rgb) {
  const row = Buffer.alloc(1 + 4000 * 3);
  row[0] = 0;
  for (let x = 0; x < 4000; x += 1) {
    row[1 + x * 3] = rgb[0];
    row[2 + x * 3] = rgb[1];
    row[3 + x * 3] = rgb[2];
  }
  return encodePng(4000, 3000, (_y, target) => {
    row.copy(target);
  });
}

/**
 * 建一个 2,000 张混合图库目录。
 * @param {{ root?: string, count?: number }} [options]
 */
export function createPerfLibrary({ root, count = 2000 } = {}) {
  const dir = root ?? fs.mkdtempSync(path.join(os.tmpdir(), 'pm-e2e-perf-library-'));
  fs.mkdirSync(dir, { recursive: true });
  const base = makeBasePng();
  const names = [];
  const perDir = Math.ceil(count / 10);

  for (let i = 0; i < count; i += 1) {
    const sub = path.join(dir, `roll-${String(Math.floor(i / perDir)).padStart(2, '0')}`);
    if (i % perDir === 0) fs.mkdirSync(sub, { recursive: true });
    const name =
      i % 10 === 0
        ? `旅行-${String(i).padStart(4, '0')}.png`
        : `IMG_${String(i).padStart(4, '0')}.png`;
    const trailer = Buffer.alloc(32);
    trailer.writeUInt32BE(i + 1, 0);
    trailer.writeUInt32BE((i * 2654435761) >>> 0, 4);
    trailer.write('PM-PERF-FIXTURE', 8, 'ascii');
    const target = path.join(sub, name);
    fs.writeFileSync(target, Buffer.concat([base, trailer]));
    // 拍摄时间铺开在 2024 年，时间线 / 排序有真实分布
    const at = new Date(Date.UTC(2024, i % 12, (i % 27) + 1, i % 24, 0, 0));
    fs.utimesSync(target, at, at);
    names.push(name);
  }

  // 2 张 4000px 大图
  const large = [
    { name: 'panorama-a.png', rgb: [120, 160, 200] },
    { name: 'panorama-b.png', rgb: [200, 140, 90] },
  ];
  for (const item of large) {
    const target = path.join(dir, item.name);
    fs.writeFileSync(target, makeLargePng(item.rgb));
    const at = new Date(Date.UTC(2024, 5, 15, 12, 0, 0));
    fs.utimesSync(target, at, at);
    names.push(item.name);
  }

  // 1 个视频 + 1 个 HEIC 占位：只验证扫描 / 列表 / 跳过解码不崩，不要求可播放
  const oldDate = new Date(Date.UTC(2020, 0, 1));
  const videoPath = path.join(dir, 'clip.mp4');
  fs.writeFileSync(
    videoPath,
    Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32])
  );
  fs.utimesSync(videoPath, oldDate, oldDate);
  names.push('clip.mp4');
  const heicPath = path.join(dir, 'IMG_HEIC.HEIC');
  fs.writeFileSync(
    heicPath,
    Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63])
  );
  fs.utimesSync(heicPath, oldDate, oldDate);
  names.push('IMG_HEIC.HEIC');

  return {
    dir,
    names,
    dispose: () => {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        /* 临时目录清理失败不改变测试结论 */
      }
    },
  };
}
