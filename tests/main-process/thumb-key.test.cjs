/* eslint-disable no-await-in-loop -- 真实交互 / 逐张验证必须串行等待上一步落定 */
/**
 * 缩略图 / 整图预览缓存键改按内容指纹 `fileId`（P0）。
 *
 * 旧键是 `sha1(路径|体积|mtime|档位)`：批量重命名或移动后所有缩略图与整图预览
 * 全部失效重建，完全重复的两份文件也各占一份缓存 —— 而产品其余部分早就已经
 * 按 `fileId`（体积 + 头尾各 64KB）认定「同一份内容」。
 *
 * 这里钉住四件事：
 * 1. 重命名 / 移动 100 张后缩略图重建数为 0，返回同一个 pm:// 地址；
 * 2. 两份内容完全相同的照片只落一份缓存；
 * 3. 不同内容（头尾不同 / 体积不同）不会串用缓存；已知的「同体积、头尾相同、
 *    中间不同」样本在内容指纹口径下就是同一身份，共用缓存是刻意边界（见下方说明）；
 * 4. 代际升级到 `t4-` / `full-v3-` 后旧代际文件按名字被清理，临时路径 key 不与正式 key 混用。
 *
 * 运行：npm run test:main -- thumb-key
 */
const fs = require('fs');
const path = require('path');
const { createChecker, tempDir } = require('./harness.cjs');
const { createMediaPipeline } = require('../../electron/main/media-pipeline.cjs');
const {
  thumbCacheKeyForFile,
  thumbCacheKeyForPath,
  thumbGenerationPrefix,
  THUMB_RENDER_VERSION,
} = require('../../electron/main/media/thumb-cache.cjs');
const {
  fullPreviewCacheKey,
  fullPreviewPathKey,
  fullPreviewCachePrefix,
  isLegacyFullPreviewName,
  FULL_PREVIEW_VERSION,
} = require('../../electron/main/media/full-preview.cjs');

const check = createChecker();

/** 简化图片对象：只满足 thumbnail-service 用到的接口，并在 resize 时计数 */
function makeImage() {
  return {
    isEmpty: () => false,
    getSize: () => ({ width: 400, height: 300 }),
    resize: () => ({
      toJPEG: () => Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
      toBitmap: () => Buffer.alloc(9 * 8 * 4, 7),
    }),
    toJPEG: () => Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
    toBitmap: () => Buffer.alloc(400 * 300 * 4, 7),
  };
}

function createStubNativeImage() {
  const calls = { createFromPath: 0, createFromBuffer: 0 };
  return {
    calls,
    nativeImage: {
      createFromPath: () => {
        calls.createFromPath += 1;
        return makeImage();
      },
      createFromBuffer: () => {
        calls.createFromBuffer += 1;
        return makeImage();
      },
      createFromBitmap: () => makeImage(),
    },
  };
}

/** 写入可区分的字节内容（指纹由 size + 头尾各 64KB 决定） */
function writeBlob(targetPath, seed, size = 4096) {
  const buffer = Buffer.alloc(size);
  buffer.writeUInt32LE(seed >>> 0, 0);
  buffer.writeUInt32LE((seed + 17) >>> 0, size - 4);
  fs.writeFileSync(targetPath, buffer);
}

(async () => {
  check.section('1. 纯函数：key 形态与输入口径');
  {
    const fileKeyA = thumbCacheKeyForFile('a'.repeat(32), 4096, 320);
    const fileKeyB = thumbCacheKeyForFile('a'.repeat(32), 4096, 320);
    const fileKeyOtherSize = thumbCacheKeyForFile('a'.repeat(32), 4096, 640);
    const fileKeyOtherSize2 = thumbCacheKeyForFile('a'.repeat(32), 8192, 320);
    check.check(
      '同 fileId + 体积 + 档位 → 稳定 key，前缀为当前代际',
      fileKeyA === fileKeyB && fileKeyA.startsWith(`${thumbGenerationPrefix()}-`),
      fileKeyA
    );
    check.check('档位不同 → key 不同', fileKeyA !== fileKeyOtherSize);
    check.check('体积不同 → key 不同', fileKeyA !== fileKeyOtherSize2);
    const tempKey = thumbCacheKeyForPath('/tmp/photos/a.jpg', { size: 10, mtimeMs: 1 }, 320);
    check.check(
      '临时路径 key 带 tmp 标记且不与正式 key 相同',
      tempKey.includes('tmp-') && tempKey !== fileKeyA,
      tempKey
    );

    const fullA = fullPreviewCacheKey('full', 'a'.repeat(32), 4096);
    const fullB = fullPreviewCacheKey('full', 'a'.repeat(32), 4096);
    const livpA = fullPreviewCacheKey('livp', 'a'.repeat(32), 4096);
    check.check(
      '整图预览 key 按 fileId 稳定且区分 full / livp',
      fullA === fullB &&
        fullA.startsWith(`${fullPreviewCachePrefix('full')}-`) &&
        livpA.startsWith(`${fullPreviewCachePrefix('livp')}-`)
    );
    const fullTemp = fullPreviewPathKey('full', '/tmp/a.heic', { size: 1, mtimeMs: 2 });
    check.check('整图预览临时路径 key 带 tmp 标记', fullTemp.includes('tmp-'));
    check.check(
      '代际版本已升级（t4 / full-v3）',
      THUMB_RENDER_VERSION === 4 && FULL_PREVIEW_VERSION === 3,
      `t${THUMB_RENDER_VERSION} / v${FULL_PREVIEW_VERSION}`
    );
    check.check(
      '旧代际整图预览按名字判旧（v2 / 纯 hash），当前代际（含 tmp）不算旧',
      isLegacyFullPreviewName('full-v2-0123.jpg') &&
        isLegacyFullPreviewName('full-0123456789abcdef.jpg') &&
        !isLegacyFullPreviewName('full-v3-0123.jpg') &&
        !isLegacyFullPreviewName(`${fullPreviewPathKey('full', '/x', { size: 1, mtimeMs: 2 })}.jpg`)
    );
  }

  check.section('2. 重命名 100 张后缩略图零重建，地址不变');
  {
    const userDataDir = tempDir('pm-thumbkey-data-');
    const sourceDir = tempDir('pm-thumbkey-src-');
    const stub = createStubNativeImage();
    const media = createMediaPipeline({
      userDataDir,
      nativeImage: stub.nativeImage,
      logger: { warn() {}, info() {}, debug() {}, error() {} },
      authorizeRoot() {},
      isPathAuthorized: () => true,
      UNAUTHORIZED_ERROR: 'unauthorized',
    });
    const thumbDir = media.getThumbDir();
    const files = [];
    for (let i = 0; i < 100; i += 1) {
      const target = path.join(sourceDir, `IMG_${String(i).padStart(4, '0')}.png`);
      writeBlob(target, i + 1);
      files.push(target);
    }

    const urlsBefore = new Map();
    for (const file of files) {
      urlsBefore.set(file, await media.ensureThumbnail(file, 320));
    }
    const initialFiles = fs.readdirSync(thumbDir).filter((name) => name.endsWith('.jpg'));
    check.check(
      '首次 100 张各落一份 t4- 缩略图',
      initialFiles.length === 100 && initialFiles.every((name) => name.startsWith('t4-')),
      `实际 ${initialFiles.length} 个 · 例 ${initialFiles[0]}`
    );

    // 批量重命名为全新路径（mtime 不变，模拟整理动作）
    const renamed = new Map();
    for (let i = 0; i < 100; i += 1) {
      const next = path.join(sourceDir, `renamed-${String(i).padStart(4, '0')}.png`);
      fs.renameSync(files[i], next);
      renamed.set(files[i], next);
    }

    const buildCallsBefore = stub.calls.createFromPath;
    let sameUrl = 0;
    for (const [oldPath, newPath] of renamed) {
      const url = await media.ensureThumbnail(newPath, 320);
      if (url && url === urlsBefore.get(oldPath)) sameUrl += 1;
    }
    const afterRenameFiles = fs.readdirSync(thumbDir).filter((name) => name.endsWith('.jpg'));
    check.check(
      '重命名后返回与改名前相同的 pm:// 地址（按 fileId 命中）',
      sameUrl === 100,
      `${sameUrl}/100`
    );
    check.check(
      '缓存文件数不增（重建数 = 0）',
      afterRenameFiles.length === initialFiles.length,
      `${initialFiles.length} → ${afterRenameFiles.length}`
    );
    check.check(
      '没有触发缩略图重新解码',
      stub.calls.createFromPath === buildCallsBefore,
      `createFromPath ${buildCallsBefore} → ${stub.calls.createFromPath}`
    );

    check.section('3. 完全重复的两份照片共用一份缓存');
    const dupA = path.join(sourceDir, 'dup-a.png');
    const dupB = path.join(sourceDir, 'dup-b.png');
    writeBlob(dupA, 424242);
    fs.copyFileSync(dupA, dupB);
    const countBeforeDup = fs.readdirSync(thumbDir).filter((n) => n.endsWith('.jpg')).length;
    const urlA = await media.ensureThumbnail(dupA, 320);
    const urlB = await media.ensureThumbnail(dupB, 320);
    const countAfterDup = fs.readdirSync(thumbDir).filter((n) => n.endsWith('.jpg')).length;
    check.check('两份相同内容返回同一地址', Boolean(urlA) && urlA === urlB, `${urlA} vs ${urlB}`);
    check.check(
      '只新增一份磁盘缓存',
      countAfterDup === countBeforeDup + 1,
      `${countBeforeDup} → ${countAfterDup}`
    );

    check.section('4. 内容不同不串用缓存（及已知同指纹边界）');
    const other = path.join(sourceDir, 'other.png');
    writeBlob(other, 9999);
    const urlOther = await media.ensureThumbnail(other, 320);
    check.check(
      '不同内容得到不同缓存地址',
      urlOther && urlOther !== urlA,
      `${urlOther} vs ${urlA}`
    );

    // 已知边界：>128KB 时指纹只覆盖体积 + 头尾各 64KB，
    // 「同体积、头尾相同、中间不同」的两份文件在身份口径上就是同一份内容（与标注一致）。
    // 缓存是可重建数据，此处钉住这是刻意取舍，而不是路径 key 回退。
    const bigA = path.join(sourceDir, 'collide-a.png');
    const bigB = path.join(sourceDir, 'collide-b.png');
    const makeBig = (middleFill) => {
      const buf = Buffer.alloc(200 * 1024, 0x33);
      buf[0] = 1;
      buf[100] = 2; // 头部（前 64KB 一致）
      // 只改中间 64KB 之外的区域：头尾 64KB 保持逐字节相同
      for (let i = 64 * 1024; i < 136 * 1024; i += 1) buf[i] = middleFill;
      buf[buf.length - 1] = 3; // 尾部（后 64KB 一致）
      return buf;
    };
    fs.writeFileSync(bigA, makeBig(0x11));
    fs.writeFileSync(bigB, makeBig(0x22));
    const resolvedA = await media.resolveFileId(bigA);
    const resolvedB = await media.resolveFileId(bigB);
    check.check(
      '已知边界：头尾相同、中间不同的文件内容指纹相同（同一身份 → 共用缓存）',
      resolvedA?.id && resolvedA.id === resolvedB?.id,
      `${resolvedA?.id} / ${resolvedB?.id}`
    );

    check.section('5. 旧代际（t3-）清理，当前代际与临时 key 保留');
    const t3Name = `${'a'.repeat(40)}.jpg`;
    fs.writeFileSync(path.join(thumbDir, t3Name), Buffer.from([0xff, 0xd8]));
    const legacyGen = `t3-${'b'.repeat(40)}.jpg`;
    fs.writeFileSync(path.join(thumbDir, legacyGen), Buffer.from([0xff, 0xd8]));
    const tempName = `${thumbCacheKeyForPath('/tmp/x.jpg', { size: 1, mtimeMs: 1 }, 320)}.jpg`;
    fs.writeFileSync(path.join(thumbDir, tempName), Buffer.from([0xff, 0xd8]));
    const currentName = `${thumbCacheKeyForFile('c'.repeat(32), 1, 320)}.jpg`;
    fs.writeFileSync(path.join(thumbDir, currentName), Buffer.from([0xff, 0xd8]));
    await media.pruneThumbCache({ force: true });
    check.check(
      '旧代际 t3 / 纯 hash 被清理',
      !fs.existsSync(path.join(thumbDir, legacyGen)) && !fs.existsSync(path.join(thumbDir, t3Name))
    );
    check.check(
      '当前代际 t4 与临时 tmp key 保留',
      fs.existsSync(path.join(thumbDir, currentName)) &&
        fs.existsSync(path.join(thumbDir, tempName))
    );

    fs.rmSync(userDataDir, { recursive: true, force: true });
    fs.rmSync(sourceDir, { recursive: true, force: true });
  }

  process.exit(check.summary() > 0 ? 1 : 0);
})();
