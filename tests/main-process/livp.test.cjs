/**
 * `.livp` 实况照片包解析回归测试（2026-12-09）。
 *
 * 背景：用户的实况照片大量以 `.livp`（HEIC/JPEG + MOV 的 ZIP）保存，
 * 旧扫描只认图片 / 视频扩展名，整批被跳过，侧栏「实况照片」永远是 0。
 *
 * 这份测试守住三件事：
 * 1. 能从包内认出主图与视频条目，并给出正确的字节偏移；
 * 2. STORE（不压缩，真实 .livp 的主流形态）与 DEFLATE 两种包都能读；
 * 3. 坏包只返回 null，不抛错把扫描整批带崩。
 *
 * 运行：npm run test:main
 */
const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
const { createChecker, tempDir } = require('./harness.cjs');
const livp = require('../../electron/main/livp.cjs');

const { check, section, summary } = createChecker();

/** 手工构造一个 STORE（method=0）的 ZIP：与 macOS 导出的 .livp 结构一致 */
function buildStoredZip(entries) {
  const chunks = [];
  const central = [];
  let offset = 0;

  for (const { name, data } of entries) {
    const nameBuffer = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 8); // method = 0 (store)
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuffer.length, 26);

    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0, 10); // method = 0
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(nameBuffer.length, 28);
    entry.writeUInt32LE(offset, 42);

    chunks.push(local, nameBuffer, data);
    central.push(entry, nameBuffer);
    offset += 30 + nameBuffer.length + data.length;
  }

  const directory = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(directory.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...chunks, directory, eocd]);
}

const dir = tempDir('pm-livp-');
const imageBytes = Buffer.from('FAKE-HEIC-BYTES-0123456789');
const videoBytes = Buffer.from('FAKE-MOV-BYTES-abcdefghij');

async function main() {
  section('STORE 包（真实 .livp 的形态）');
  {
    const filePath = path.join(dir, 'IMG_1347.livp');
    fs.writeFileSync(
      filePath,
      buildStoredZip([
        { name: 'IMG_1347.HEIC.heic', data: imageBytes },
        { name: 'IMG_1347.HEIC.mov', data: videoBytes },
      ])
    );

    check(
      'isLivpFile 认扩展名（大小写不敏感）',
      livp.isLivpFile(filePath) && livp.isLivpFile('/a/B.LIVP')
    );

    const descriptor = await livp.readDescriptor(filePath);
    check(
      '认出主图与视频条目',
      descriptor?.image?.name === 'IMG_1347.HEIC.heic' &&
        descriptor?.video?.name === 'IMG_1347.HEIC.mov',
      JSON.stringify(descriptor)
    );
    check(
      '条目偏移与长度正确',
      descriptor?.image?.method === 0 &&
        descriptor?.image?.size === imageBytes.length &&
        descriptor?.video?.size === videoBytes.length
    );

    const extracted = await livp.readImageBuffer(filePath, descriptor);
    check(
      '读取主图字节与包内一致',
      extracted !== null && extracted.buffer.equals(imageBytes),
      extracted ? `len=${extracted.buffer.length}` : 'null'
    );

    const videoEntry = await livp.readVideoEntry(filePath, descriptor);
    const videoSlice = await livp.readEntryBuffer(filePath, videoEntry, 4, 11);
    check('按区间读取视频字节', videoSlice.equals(videoBytes.subarray(4, 12)));

    const again = await livp.readDescriptor(filePath);
    check('重复读取结果一致', again?.image?.dataOffset === descriptor?.image?.dataOffset);
  }

  section('DEFLATE 包（兜底路径）');
  {
    const filePath = path.join(dir, 'compressed.livp');
    const zip = new AdmZip();
    zip.addFile('IMG_2.jpeg', imageBytes);
    zip.addFile('IMG_2.mov', videoBytes);
    fs.writeFileSync(filePath, zip.toBuffer());

    const descriptor = await livp.readDescriptor(filePath);
    check(
      '压缩包同样能认出主图与视频',
      descriptor?.image?.name === 'IMG_2.jpeg' && descriptor?.video?.name === 'IMG_2.mov'
    );

    const extracted = await livp.readImageBuffer(filePath, descriptor);
    check(
      '解压后的主图与原始字节一致',
      extracted !== null && extracted.buffer.equals(imageBytes),
      extracted ? `len=${extracted.buffer.length}` : 'null'
    );
  }

  section('异常输入');
  {
    check(
      '不存在的文件返回 null',
      (await livp.readDescriptor(path.join(dir, 'missing.livp'))) === null
    );

    const broken = path.join(dir, 'broken.livp');
    fs.writeFileSync(broken, Buffer.from('not a zip'));
    check('非 ZIP 文件返回 null', (await livp.readDescriptor(broken)) === null);

    const empty = path.join(dir, 'empty.livp');
    fs.writeFileSync(empty, buildStoredZip([{ name: 'notes.txt', data: Buffer.from('x') }]));
    check('没有主图 / 视频条目的包返回 null', (await livp.readDescriptor(empty)) === null);
  }

  process.exit(summary() === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
