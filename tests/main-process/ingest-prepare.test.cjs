/**
 * 导入准备与指纹缓存查询的主进程回归测试。
 *
 * 守两件事：
 *  1. `prepare-ingest` 一次读盘就给出与 `compute-file-ids` 完全一致的内容指纹，
 *     外加尺寸 / EXIF / 拍摄时间 —— 导入链路因此不必再逐张 `get-metadata`；
 *  2. `lookup-image-hashes` 只查缓存、绝不解码，但它必须真的能命中
 *     「生成缩略图时顺手算过」的那份结果。
 *
 * 样张用真实字节结构拼出来（JPEG APP1 + SOF0、PNG IHDR），
 * 这样尺寸换算、EXIF 解析、头部复用走的都是生产代码，而不是桩。
 *
 * 运行：npm run test:main -- ingest-prepare
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { loadMainProcess, createChecker, tempDir } = require('./harness.cjs');
const { computeFileFingerprint } = require('../../electron/lib/fingerprint.cjs');

const { check, section, summary } = createChecker();
const userData = tempDir('pm-userdata-ingest-');
const libDir = tempDir('pm-lib-ingest-');

/** 拼一个带 EXIF（方向 + 拍摄时间）和 SOF0 的 JPEG，尾部用 COM 段撑到 150 KB */
function buildJpeg({ width, height, orientation, dateText }) {
  // ---- TIFF / IFD ----
  const tiff = Buffer.alloc(8 + 30 + 18 + 20);
  tiff.write('II', 0, 'ascii');
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4); // IFD0 偏移

  // IFD0：2 条记录（Orientation、ExifIFD 指针）+ 下一个 IFD = 0
  tiff.writeUInt16LE(2, 8);
  let p = 10;
  tiff.writeUInt16LE(0x0112, p); // Orientation
  tiff.writeUInt16LE(3, p + 2); // SHORT
  tiff.writeUInt32LE(1, p + 4);
  tiff.writeUInt16LE(orientation, p + 8);
  p += 12;
  tiff.writeUInt16LE(0x8769, p); // ExifIFDPointer
  tiff.writeUInt16LE(4, p + 2); // LONG
  tiff.writeUInt32LE(1, p + 4);
  tiff.writeUInt32LE(38, p + 8);
  p += 12;
  tiff.writeUInt32LE(0, p);

  // Exif IFD：1 条记录（DateTimeOriginal → 偏移 56）
  tiff.writeUInt16LE(1, 38);
  tiff.writeUInt16LE(0x9003, 40);
  tiff.writeUInt16LE(2, 42); // ASCII
  tiff.writeUInt32LE(dateText.length + 1, 44);
  tiff.writeUInt32LE(56, 48);
  tiff.writeUInt32LE(0, 52);
  tiff.write(dateText, 56, 'ascii');

  const exifPayload = Buffer.concat([Buffer.from('Exif\0\0', 'binary'), tiff]);

  const app1 = Buffer.alloc(4);
  app1.writeUInt16BE(0xffe1, 0);
  app1.writeUInt16BE(exifPayload.length + 2, 2);

  // SOF0：精度 8 / 高 / 宽 / 3 个分量
  const sof = Buffer.alloc(19);
  sof.writeUInt16BE(0xffc0, 0);
  sof.writeUInt16BE(17, 2);
  sof[4] = 8;
  sof.writeUInt16BE(height, 5);
  sof.writeUInt16BE(width, 7);
  sof[9] = 3;
  for (let i = 0; i < 3; i += 1) {
    sof[10 + i * 3] = i + 1;
    sof[11 + i * 3] = 0x11;
    sof[12 + i * 3] = 0;
  }

  // 尾部 COM 段撑大文件，逼指纹走「头 64 KB + 尾 64 KB」那条路
  const chunks = [Buffer.from([0xff, 0xd8]), app1, Buffer.from(exifPayload), sof];
  let filled = 0;
  while (filled < 150 * 1024) {
    const payload = Buffer.alloc(60000, 0x20);
    const com = Buffer.alloc(4);
    com.writeUInt16BE(0xfffe, 0);
    com.writeUInt16BE(payload.length + 2, 2);
    chunks.push(com, payload);
    filled += payload.length + 4;
  }
  chunks.push(Buffer.from([0xff, 0xd9]));
  return Buffer.concat(chunks);
}

/**
 * 拼一个「SOF 在头部、EXIF 跨过 64 KB 边界」的 JPEG：
 * SOF0 紧跟在 SOI 后（尺寸能在 64 KB 头里读到），随后用 COM 段把 APP1 推到约 62 KB 处 ——
 * EXIF 标记落在头部内、DateTimeOriginal 的字符串落在 64 KB 之外。
 * 用来守「头部只解析出半份 EXIF 时不能把它缓存成最终答案」：
 * readMetadata 必须自己补读 512 KB，而不是把缺拍摄时间的结果返回并写进缓存。
 */
function buildJpegWithLateDate({ width, height, dateText }) {
  const DATE_OFFSET = 4096;
  const tiff = Buffer.alloc(DATE_OFFSET + dateText.length + 8);
  tiff.write('II', 0, 'ascii');
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);

  // IFD0：Orientation（6，顺时针 90°）+ ExifIFD 指针
  tiff.writeUInt16LE(2, 8);
  let p = 10;
  tiff.writeUInt16LE(0x0112, p);
  tiff.writeUInt16LE(3, p + 2);
  tiff.writeUInt32LE(1, p + 4);
  tiff.writeUInt16LE(6, p + 8);
  p += 12;
  tiff.writeUInt16LE(0x8769, p);
  tiff.writeUInt16LE(4, p + 2);
  tiff.writeUInt32LE(1, p + 4);
  tiff.writeUInt32LE(38, p + 8);
  p += 12;
  tiff.writeUInt32LE(0, p);

  // Exif IFD：DateTimeOriginal 的值指向 4096（超出 64 KB 头）
  tiff.writeUInt16LE(1, 38);
  tiff.writeUInt16LE(0x9003, 40);
  tiff.writeUInt16LE(2, 42);
  tiff.writeUInt32LE(dateText.length + 1, 44);
  tiff.writeUInt32LE(DATE_OFFSET, 48);
  tiff.write(dateText, DATE_OFFSET, 'ascii');

  const exifPayload = Buffer.concat([Buffer.from('Exif\0\0', 'binary'), tiff]);
  const app1 = Buffer.alloc(4);
  app1.writeUInt16BE(0xffe1, 0);
  app1.writeUInt16BE(exifPayload.length + 2, 2);

  const sof = Buffer.alloc(19);
  sof.writeUInt16BE(0xffc0, 0);
  sof.writeUInt16BE(17, 2);
  sof[4] = 8;
  sof.writeUInt16BE(height, 5);
  sof.writeUInt16BE(width, 7);
  sof[9] = 3;
  for (let i = 0; i < 3; i += 1) {
    sof[10 + i * 3] = i + 1;
    sof[11 + i * 3] = 0x11;
    sof[12 + i * 3] = 0;
  }

  // COM 填充把 APP1 推到约 62 KB 处：标记在 64 KB 头内，日期字符串在头外
  const filler = Buffer.alloc(62000, 0x20);
  const com = Buffer.alloc(4);
  com.writeUInt16BE(0xfffe, 0);
  com.writeUInt16BE(filler.length + 2, 2);

  const chunks = [Buffer.from([0xff, 0xd8]), sof, com, filler, app1, Buffer.from(exifPayload)];
  let size = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  while (size < 150 * 1024) {
    const payload = Buffer.alloc(60000, 0x20);
    const tailCom = Buffer.alloc(4);
    tailCom.writeUInt16BE(0xfffe, 0);
    tailCom.writeUInt16BE(payload.length + 2, 2);
    chunks.push(tailCom, payload);
    size += payload.length + 4;
  }
  chunks.push(Buffer.from([0xff, 0xd9]));
  return Buffer.concat(chunks);
}

/** 最小 PNG：签名 + IHDR + IEND（尺寸解析只看 IHDR） */
function buildPng(width, height) {
  const ihdr = Buffer.alloc(25);
  ihdr.writeUInt32BE(13, 0);
  ihdr.write('IHDR', 4, 'ascii');
  ihdr.writeUInt32BE(width, 8);
  ihdr.writeUInt32BE(height, 12);
  ihdr[16] = 8;
  ihdr[17] = 2;
  const iend = Buffer.from([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ihdr, iend]);
}

const jpegPath = path.join(libDir, 'portrait.jpg');
const pngPath = path.join(libDir, 'flat.png');
const videoPath = path.join(libDir, 'clip.mp4');
const outsiderPath = path.join(tempDir('pm-outside-ingest-'), 'stranger.jpg');
const missingPath = path.join(libDir, 'gone.jpg');

const DATE_TEXT = '2024:05:06 07:08:09';
fs.writeFileSync(
  jpegPath,
  buildJpeg({ width: 400, height: 300, orientation: 6, dateText: DATE_TEXT })
);
fs.writeFileSync(pngPath, buildPng(1024, 768));
fs.writeFileSync(videoPath, Buffer.from('not really a video'));
fs.writeFileSync(
  outsiderPath,
  buildJpeg({ width: 40, height: 30, orientation: 1, dateText: DATE_TEXT })
);

// dHash 派生缓存：模拟「缩略图已生成、哈希已记下」的那条记录
const pngStats = fs.statSync(pngPath);
const hashKey = crypto
  .createHash('sha1')
  .update(`${pngPath}|${pngStats.size}|${Math.floor(pngStats.mtimeMs)}`)
  .digest('hex')
  .slice(0, 20);
const PNG_HASH = '0123456789abcdef';
fs.writeFileSync(
  path.join(userData, 'metadata-hash.json'),
  JSON.stringify({ v: 1, entries: { [hashKey]: PNG_HASH } })
);

const { call } = loadMainProcess({ userData });

/** 统计某个文件的 open 次数：用来证明「指纹读过的头部没有被再读一遍」 */
function countOpens(targetPath) {
  const original = fs.promises.open;
  const counter = { count: 0 };
  fs.promises.open = async (file, ...rest) => {
    if (file === targetPath) counter.count += 1;
    return original.call(fs.promises, file, ...rest);
  };
  counter.restore = () => {
    fs.promises.open = original;
  };
  return counter;
}

(async () => {
  section('1. prepare-ingest 的授权边界');
  await call('authorize-paths', [jpegPath]);
  const denied = await call('prepare-ingest', [outsiderPath, jpegPath]);
  check('未授权路径被跳过', denied.ok === true && !denied.data[outsiderPath]);
  check('同批已授权路径照常准备', Boolean(denied.data[jpegPath]?.fileId));
  const badArgs = await call('prepare-ingest', 'not-an-array');
  check('参数不是数组时返回 fail', badArgs.ok === false);

  await call('authorize-paths', [jpegPath, pngPath, videoPath]);

  section('2. 指纹与元数据一次读取');
  const jpegOpens = countOpens(jpegPath);
  const res = await call('prepare-ingest', [jpegPath, pngPath, videoPath, missingPath]);
  jpegOpens.restore();

  const jpeg = res.data[jpegPath];
  const png = res.data[pngPath];
  const video = res.data[videoPath];

  check('返回成功', res.ok === true);
  check(
    '指纹与 compute-file-ids 完全一致',
    jpeg?.fileId === (await computeFileFingerprint(jpegPath))
  );
  check('标记为元数据已补齐', jpeg?.metadataComplete === true);
  check(
    '竖拍照片给的是显示尺寸（宽高互换）',
    jpeg?.dimensions?.width === 300 && jpeg?.dimensions?.height === 400,
    JSON.stringify(jpeg?.dimensions)
  );
  const expectedDate = new Date(2024, 4, 6, 7, 8, 9).getTime();
  check('拍摄时间按本地时区解析', jpeg?.dateTaken === expectedDate, String(jpeg?.dateTaken));
  check('EXIF 方向已转成可读文案', jpeg?.exif?.orientation === '顺时针旋转 90°');
  check('不存在的文件不出现在结果里', !res.data[missingPath]);

  section('3. 头部足够时不再打开文件');
  // 第 1 节已准备过 jpegPath：内容指纹缓存（file-ids.json）与派生元数据缓存都命中，
  // 本次 prepare-ingest 一次文件都不用打开。
  check('JPEG 命中指纹与元数据缓存后不再打开文件', jpegOpens.count === 0, String(jpegOpens.count));
  check(
    '无 EXIF 的 PNG 也能给出尺寸',
    png?.dimensions?.width === 1024 && png?.dimensions?.height === 768,
    JSON.stringify(png?.dimensions)
  );
  check(
    'PNG 不会凭空多出 EXIF 字段',
    png?.exif?.orientation === undefined && png?.exif?.model === undefined
  );

  section('4. 视频只建身份，不做图片式元数据');
  check('视频有内容指纹', Boolean(video?.fileId));
  check('视频不返回尺寸 / EXIF', video?.dimensions === undefined && video?.exif === undefined);

  section('5. 头内 EXIF 被 64 KB 截断时补读，不缓存半份答案');
  {
    const latePath = path.join(libDir, 'late-exif.jpg');
    fs.writeFileSync(
      latePath,
      buildJpegWithLateDate({ width: 500, height: 400, dateText: DATE_TEXT })
    );
    await call('authorize-paths', [latePath]);
    const first = (await call('prepare-ingest', [latePath])).data[latePath];
    check(
      '拍摄时间跨越 64 KB 边界仍被读出',
      first?.dateTaken === expectedDate,
      String(first?.dateTaken)
    );
    check(
      '方向也来自补读后的 EXIF（显示尺寸交换宽高）',
      first?.dimensions?.width === 400 && first?.dimensions?.height === 500,
      JSON.stringify(first?.dimensions)
    );
    const second = (await call('prepare-ingest', [latePath])).data[latePath];
    check(
      '二次准备（走缓存）结果一致',
      second?.dateTaken === expectedDate && second?.dimensions?.width === 400,
      JSON.stringify(second)
    );
  }

  section('6. lookup-image-hashes 只查缓存');
  const looked = await call('lookup-image-hashes', [pngPath, jpegPath, videoPath, outsiderPath]);
  check('返回成功且条数与入参一致', looked.ok === true && looked.data.length === 4);
  check('命中缩略图阶段记下的哈希', looked.data[0] === PNG_HASH);
  check('没算过的文件返回 null', looked.data[1] === null);
  check('视频返回 null（不参与去重）', looked.data[2] === null);
  check('未授权路径返回 null', looked.data[3] === null);

  summary();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
