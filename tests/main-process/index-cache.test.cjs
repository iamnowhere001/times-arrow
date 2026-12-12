/**
 * 启动索引缓存（2026-12-12，P0）。
 *
 * 背景：启动恢复图库会对每个文件重算内容指纹（头尾各 64KB），再读前 512KB 解析 EXIF。
 * 1.4 万张照片就是每次启动约 9 GB 读盘，外置盘上会放大成分钟级 —— 而其中绝大多数
 * 文件上次启动已经算过、体积与 mtime 都没变。
 *
 * 这份测试钉住三件事：
 * 1. 第二次启动命中缓存时**不再读文件**；
 * 2. 文件变了（体积 / mtime）必须重新计算，不能拿旧值冒充；
 * 3. 缓存只是派生数据：文件损坏按空缓存处理，不抛错、不阻塞启动。
 *
 * 运行：npm run test:main
 */
const fs = require('fs');
const path = require('path');
const { createChecker, tempDir } = require('./harness.cjs');
const { createFileIdCache } = require('../../electron/main/media/identity-cache.cjs');
const { createMediaPipeline } = require('../../electron/main/media-pipeline.cjs');
const {
  encodeFullPreview,
  FULL_PREVIEW_MAX_EDGE,
  FULL_PREVIEW_QUALITY,
} = require('../../electron/main/media/full-preview.cjs');

const { check, section, summary } = createChecker();

/** 造一个体积约 200KB 的「类 PNG」文件：只保证尺寸可解析，内容本身不参与断言 */
function writeFakePng(targetPath, width = 640, height = 480, size = 200 * 1024) {
  const buffer = Buffer.alloc(size);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer, 0);
  buffer.writeUInt32BE(width, 16);
  buffer.writeUInt32BE(height, 20);
  fs.writeFileSync(targetPath, buffer);
}

async function main() {
  section('1. 内容指纹：命中即不读文件');
  {
    const dir = tempDir('pm-file-ids-');
    const cachePath = path.join(dir, 'file-ids.json');
    const files = [1, 2, 3].map((n) => path.join(dir, `a${n}.png`));
    files.forEach((file, index) => writeFakePng(file, 640 + index, 480));

    let calls = 0;
    const countingFingerprint = async (targetPath, stats) => {
      calls += 1;
      // 直接调用真实实现，只在外层计数 —— 计数为 0 就等于「没有读文件」
      const { computeFileFingerprint } = require('../../electron/lib/fingerprint.cjs');
      return computeFileFingerprint(targetPath, stats);
    };

    const first = createFileIdCache({
      filePath: cachePath,
      computeFingerprint: countingFingerprint,
    });
    const firstIds = await first.computeIds(files);
    check('首次全量计算', calls === 3 && Object.keys(firstIds).length === 3, `计算 ${calls} 次`);
    first.flushSync();
    check('缓存文件已写出', fs.existsSync(cachePath));

    calls = 0;
    const second = createFileIdCache({
      filePath: cachePath,
      computeFingerprint: countingFingerprint,
    });
    const secondIds = await second.computeIds(files);
    check('第二次启动不读文件', calls === 0, `计算 ${calls} 次`);
    check(
      '两次结果一致',
      files.every((file) => firstIds[file] === secondIds[file]),
      JSON.stringify(secondIds)
    );

    // 只改 mtime：体积不变也必须重算（同尺寸重导出很常见）
    const target = files[0];
    const touched = new Date(Date.now() + 5000);
    fs.utimesSync(target, touched, touched);
    calls = 0;
    await second.computeIds([target]);
    check('mtime 变化后重新计算', calls === 1, `计算 ${calls} 次`);

    // 固定一个整数毫秒的 mtime：utimes 的精度截断会让「同一时间」在 key 里差一毫秒
    const fixed = new Date(1_700_000_000_000);
    fs.utimesSync(files[1], fixed, fixed);
    calls = 0;
    const fixedIds = await second.computeIds([files[1]]);
    check('mtime 变更后重算并写入缓存', calls === 1, `计算 ${calls} 次`);

    // 只改成同样的体积与 mtime、但内容不同：命中缓存返回旧 id。
    // 这不是缺陷，而是刻意的边界：缓存键只有体积与 mtime，内容变了却两者都没变，
    // 系统层面无法分辨。这里把它钉成「已知行为」，防止有人误以为它是内容校验。
    const buffer = fs.readFileSync(files[1]);
    buffer[Math.floor(buffer.length / 2)] ^= 0xff;
    fs.writeFileSync(files[1], buffer);
    fs.utimesSync(files[1], fixed, fixed);
    calls = 0;
    const sameStat = await second.computeIds([files[1]]);
    check(
      '体积与 mtime 未变时不重算（缓存不是内容校验）',
      calls === 0 && sameStat[files[1]] === fixedIds[files[1]],
      `计算 ${calls} 次`
    );

    // 损坏的缓存文件只能「变慢」，不能「变错」或抛错
    fs.writeFileSync(cachePath, '{ 这不是 JSON');
    calls = 0;
    const recovered = createFileIdCache({
      filePath: cachePath,
      logger: { warn: () => {} },
      computeFingerprint: countingFingerprint,
    });
    const recoveredIds = await recovered.computeIds(files);
    check(
      '缓存损坏后按空缓存重算',
      calls === 3 && Object.keys(recoveredIds).length === 3,
      `计算 ${calls} 次`
    );

    fs.rmSync(dir, { recursive: true, force: true });
  }

  section('2. EXIF 摘要：命中后不再打开文件');
  {
    const userDataDir = tempDir('pm-exif-cache-');
    const sourceDir = tempDir('pm-exif-src-');
    const photoPath = path.join(sourceDir, 'photo.png');
    writeFakePng(photoPath);

    const media = createMediaPipeline({
      userDataDir,
      nativeImage: { createFromPath: () => ({ isEmpty: () => true }) },
      logger: { warn() {}, info() {}, debug() {}, error() {} },
      authorizeRoot() {},
      isPathAuthorized: () => true,
      UNAUTHORIZED_ERROR: 'unauthorized',
    });

    const realOpen = fs.promises.open;
    let opens = 0;
    fs.promises.open = async (...args) => {
      opens += 1;
      return realOpen.apply(fs.promises, args);
    };

    try {
      opens = 0;
      const first = await media.readMetadata(photoPath);
      check(
        '首次解析出尺寸',
        first.dimensions?.width === 640 && first.dimensions?.height === 480,
        JSON.stringify(first.dimensions)
      );
      check('首次确实读了文件头', opens > 0, `打开 ${opens} 次`);
      media.flushMetadataCache();

      opens = 0;
      const second = await media.readMetadata(photoPath);
      check('第二次命中缓存，不再打开文件', opens === 0, `打开 ${opens} 次`);
      check(
        '缓存命中后尺寸一致',
        second.dimensions?.width === 640 && second.dimensions?.height === 480,
        JSON.stringify(second.dimensions)
      );

      const touched = new Date(Date.now() + 5000);
      fs.utimesSync(photoPath, touched, touched);
      opens = 0;
      await media.readMetadata(photoPath);
      check('mtime 变化后重新读盘', opens > 0, `打开 ${opens} 次`);
    } finally {
      fs.promises.open = realOpen;
      fs.rmSync(userDataDir, { recursive: true, force: true });
      fs.rmSync(sourceDir, { recursive: true, force: true });
    }
  }

  section('3. 整图预览按显示上限编码');
  {
    const resizedWith = [];
    const encodedAt = [];
    const oversized = {
      getSize: () => ({ width: 4000, height: 3000 }),
      resize: (opts) => {
        resizedWith.push(opts);
        return {
          toJPEG: (quality) => {
            encodedAt.push(quality);
            return Buffer.from([0xff, 0xd8]);
          },
        };
      },
      toJPEG: () => Buffer.from([0xff, 0xd8]),
    };
    encodeFullPreview(oversized);
    const resize = resizedWith[0];
    check(
      '超限图缩到最长边上限',
      resize?.width === FULL_PREVIEW_MAX_EDGE && resize?.height === 1920,
      JSON.stringify(resize)
    );
    check('预览质量按口径编码', encodedAt[0] === FULL_PREVIEW_QUALITY, String(encodedAt[0]));

    const smallResizes = [];
    const small = {
      getSize: () => ({ width: 2000, height: 1000 }),
      resize: (opts) => {
        smallResizes.push(opts);
        return { toJPEG: () => Buffer.alloc(0) };
      },
      toJPEG: () => Buffer.from([0xff, 0xd8]),
    };
    encodeFullPreview(small);
    check('上限内的图不重新缩放', smallResizes.length === 0, JSON.stringify(smallResizes));
  }
}

main().then(
  () => process.exit(summary() > 0 ? 1 : 0),
  (error) => {
    console.error(error);
    process.exit(1);
  }
);
