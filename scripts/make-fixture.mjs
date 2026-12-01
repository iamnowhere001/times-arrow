#!/usr/bin/env node
/**
 * 生成「万级图库」测试数据（v0.7.2 · F20 性能基线用）。
 *
 * 为什么是 PNG 而不是 JPEG：脚本要在不装任何依赖、不联网的机器上跑，
 * 而 PNG 可以用 zlib 手写出合法的 IHDR/IDAT/IEND；JPEG 做不到。
 * 图片内容是按宽高比生成的纯色块 —— 对「滚动、虚拟化、缩略图调度」这类
 * 几何与调度问题足够；它测不出解码开销的上限，这一点在 CHANGELOG 里如实写明，
 * 不拿它冒充「真实照片库性能」。
 *
 * 用法：
 *   node scripts/make-fixture.mjs --out /tmp/pm-fixture --count 10000
 *   node scripts/make-fixture.mjs --out /tmp/pm-fixture --count 500 --dirs 8
 *
 * 生成后：启动应用 → 打开 `--out` 目录 → 用 ?perf=1 观察缩略图耗时
 * （见 src/lib/cache/thumbPerf.ts）。
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

/* ---------------------------------------------------------------- PNG 编码 */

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
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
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

/** 生成一张纯色 PNG；`tint` 只改颜色，便于肉眼看出现的是不同图 */
function makePng(width, height, tint) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type: truecolor
  // compression / filter / interlace 均为 0，Buffer 默认已填

  // 每行：1 字节 filter(0) + width * 3 字节 RGB
  const rowLength = 1 + width * 3;
  const raw = Buffer.alloc(rowLength * height);
  const [r, g, b] = tint;
  for (let y = 0; y < height; y += 1) {
    const offset = y * rowLength;
    raw[offset] = 0;
    for (let x = 0; x < width; x += 1) {
      const pixel = offset + 1 + x * 3;
      // 轻微渐变，让图片不是纯死色：视觉上更容易分辨「这张加载完了」
      raw[pixel] = Math.min(255, r + Math.round((x / width) * 24));
      raw[pixel + 1] = Math.min(255, g + Math.round((y / height) * 24));
      raw[pixel + 2] = b;
    }
  }

  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 6 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/* ------------------------------------------------------------------ 参数 */

function parseArgs(argv) {
  const args = { out: '', count: 10000, dirs: 24, sources: 1 };
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    const value = argv[i + 1];
    if (key === '--out') args.out = value;
    else if (key === '--count') args.count = Number(value);
    else if (key === '--dirs') args.dirs = Number(value);
    else if (key === '--sources') args.sources = Number(value);
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
if (!args.out) {
  console.error('缺少 --out：请指定输出目录（会在其中生成 source-* 子目录）');
  process.exit(1);
}
if (!Number.isFinite(args.count) || args.count <= 0) {
  console.error('--count 必须是正整数');
  process.exit(1);
}

/** 五种宽高比：让 justified 布局真的会算出不同的行高与每行张数 */
const ASPECTS = [
  { width: 480, height: 270, name: '16x9' },
  { width: 400, height: 300, name: '4x3' },
  { width: 300, height: 400, name: '3x4' },
  { width: 360, height: 360, name: '1x1' },
  { width: 270, height: 480, name: '9x16' },
];

const TINTS = [
  [196, 132, 88],
  [88, 140, 196],
  [120, 176, 128],
  [180, 120, 172],
  [96, 96, 108],
];

/** 预先编码好五份不同宽高比的 PNG，写盘时按需复制，避免每次重新压缩 */
const encoded = ASPECTS.map((aspect, index) =>
  makePng(aspect.width, aspect.height, TINTS[index % TINTS.length])
);

const started = Date.now();
let written = 0;

for (let index = 0; index < args.count; index += 1) {
  const sourceIndex = index % Math.max(1, args.sources);
  const bucket = index % Math.max(1, args.dirs);
  const year = 2015 + (index % 10);
  const month = String((index % 12) + 1).padStart(2, '0');
  const dir = join(
    args.out,
    `source-${sourceIndex + 1}`,
    String(year),
    `${month}-trip`,
    `batch-${String(bucket).padStart(3, '0')}`
  );
  mkdirSync(dir, { recursive: true });
  const aspectIndex = index % ASPECTS.length;
  const fileName = `IMG_${String(index).padStart(6, '0')}_${ASPECTS[aspectIndex].name}.png`;
  writeFileSync(join(dir, fileName), encoded[aspectIndex]);
  written += 1;
  if (written % 1000 === 0) process.stdout.write(`\r已生成 ${written} / ${args.count}`);
}

process.stdout.write(`\r已生成 ${written} 张 → ${args.out}（${Date.now() - started}ms）\n`);
console.log(
  '提示：PNG 纯色块只用于滚动 / 调度类验证；解码成本低于真实照片，不要拿它冒充真实库性能。'
);
