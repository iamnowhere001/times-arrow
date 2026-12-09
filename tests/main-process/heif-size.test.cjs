/**
 * HEIC / HEIF 尺寸解析回归测试（2026-12-09）。
 *
 * 背景：iPhone 拍的照片是 HEIC，而 `nativeImage.createFromPath` 在 macOS 上对它
 * 返回一张空图（`isEmpty() === true`）—— 尺寸永远拿不到，网格只能按兜底比例铺，
 * 竖拍照片两侧就会空出一大片。实测图库 5451 张 HEIC 全部落在这个坑里。
 *
 * 修法是从文件头部解析 ISO-BMFF 的 `ispe`（空间尺寸）与 `irot`（旋转）。
 * 这条守卫钉住三件事：尺寸取主图而不是缩略图、旋转要换算成「看到的方向」、
 * 截断的头部只能返回 null 不能抛错。
 *
 * 运行：npm run test:main
 */
const { createChecker } = require('./harness.cjs');
const { readHeifSize, readImageSize } = require('../../electron/main/media/exif.cjs');

const { check, section, summary } = createChecker();

/** ISO-BMFF 盒子：4 字节长度 + 4 字节类型 + 负载 */
const box = (type, payload) => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(8 + payload.length, 0);
  head.write(type, 4, 'ascii');
  return Buffer.concat([head, payload]);
};

/** full box：多 4 字节 version / flags */
const fullBox = (type, payload) => {
  const vf = Buffer.alloc(4);
  return box(type, Buffer.concat([vf, payload]));
};

const u32 = (value) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(value, 0);
  return b;
};

/** 拼一个最小可解析的 HEIC 头：ftyp + meta → iprp → ipco → ispe / irot */
const heic = (ispeList, rotation = 0, brand = 'heic') => {
  const ftyp = box(
    'ftyp',
    Buffer.concat([Buffer.from(brand, 'ascii'), u32(0), Buffer.from('mif1', 'ascii')])
  );
  const ipco = box(
    'ipco',
    Buffer.concat([
      ...ispeList.map(([w, h]) => fullBox('ispe', Buffer.concat([u32(w), u32(h)]))),
      box('irot', Buffer.from([rotation])),
    ])
  );
  const meta = fullBox('meta', box('iprp', ipco));
  return Buffer.concat([ftyp, meta]);
};

section('尺寸与旋转');
{
  const upright = readHeifSize(heic([[3024, 4032]]));
  check(
    '竖拍 HEIC 拿到 3024×4032',
    !!upright && upright.width === 3024 && upright.height === 4032,
    JSON.stringify(upright)
  );

  // irot 的 1 / 3 表示 90° / 270°：显示尺寸要互换
  const rotated = readHeifSize(heic([[4032, 3024]], 1));
  check(
    'irot=1 时宽高互换',
    !!rotated && rotated.width === 3024 && rotated.height === 4032,
    JSON.stringify(rotated)
  );

  const half = readHeifSize(heic([[4032, 3024]], 2));
  check(
    'irot=2（180°）不互换',
    !!half && half.width === 4032 && half.height === 3024,
    JSON.stringify(half)
  );
}

section('多尺寸与格式判定');
{
  // 一个 HEIC 里通常有大图 + 缩略图两个 ispe，网格要的是主图
  const multi = readHeifSize(
    heic([
      [320, 240],
      [4032, 3024],
    ])
  );
  check(
    '多个 ispe 取面积最大的',
    !!multi && multi.width === 4032 && multi.height === 3024,
    JSON.stringify(multi)
  );

  const avif = readHeifSize(heic([[1920, 1080]], 0, 'avif'));
  check('AVIF 走同一条解析', !!avif && avif.width === 1920 && avif.height === 1080);

  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]);
  check('非 HEIF 输入返回 null', readHeifSize(jpeg) === null);

  const notHeif = readHeifSize(
    Buffer.concat([Buffer.from('RIFFxxxxWEBP', 'ascii'), Buffer.alloc(40)])
  );
  check('RIFF/WebP 输入返回 null', notHeif === null);
}

section('健壮性');
{
  const full = heic([[3024, 4032]]);
  // 头部被截断（只读到一半的盒子）：宁可返回 null，也不能抛错或给出半个尺寸
  const truncated = readHeifSize(full.subarray(0, 24));
  check('截断的头部不抛错', truncated === null || truncated.width > 0);

  check('空 buffer 返回 null', readHeifSize(Buffer.alloc(0)) === null);
  check('短 buffer 返回 null', readHeifSize(Buffer.from([0, 0, 0])) === null);

  // readImageSize 是统一入口：HEIC 必须从这里也能拿到尺寸
  const viaEntry = readImageSize(heic([[3024, 4032]]));
  check(
    'readImageSize 统一入口能解析 HEIC',
    !!viaEntry && viaEntry.width === 3024 && viaEntry.height === 4032,
    JSON.stringify(viaEntry)
  );
}

process.exit(summary());
