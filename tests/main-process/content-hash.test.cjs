/**
 * 内容指纹 vs 全文哈希（2026-12 审查 2.1）。
 *
 * 审查指出：「完全重复」的信任锚其实只是「大小 + 头尾一致」。本测试把这句话
 * 变成可执行的事实 —— 造两份**大小相同、头尾相同、中间不同**的文件：
 *
 *   - `computeFileFingerprint`（内容指纹）判它们「同一份文件」；
 *   - `computeFileContentHash`（全文哈希）判它们不同。
 *
 * 前者是身份（便宜、导入时对几万张都跑），后者是删除前的证据。
 * 两者都不能替换对方：用指纹当证据会误删连拍图，用全文哈希当身份会把导入拖垮。
 *
 * 运行：npm run test:main -- content-hash
 */
const fs = require('fs');
const path = require('path');
const {
  computeFileFingerprint,
  computeFileFingerprints,
  computeFileContentHash,
  computeFileContentHashes,
} = require('../../electron/lib/fingerprint.cjs');
const { createChecker, tempDir } = require('./harness.cjs');

const { check, section, summary } = createChecker();

const SAMPLE = 64 * 1024;
/** 头尾一致、中间不同：正是「连拍图」的形状 */
function buildPair() {
  const head = Buffer.alloc(SAMPLE, 0x41);
  const middleA = Buffer.alloc(SAMPLE, 0x01);
  const middleB = Buffer.alloc(SAMPLE, 0x02);
  const tail = Buffer.alloc(SAMPLE, 0x5a);
  return {
    a: Buffer.concat([head, middleA, tail]),
    b: Buffer.concat([head, middleB, tail]),
  };
}

(async () => {
  const dir = tempDir('pm-content-hash-');
  const { a, b } = buildPair();
  const fileA = path.join(dir, 'a.jpg');
  const fileB = path.join(dir, 'b.jpg');
  const copyOfA = path.join(dir, 'a-copy.jpg');
  fs.writeFileSync(fileA, a);
  fs.writeFileSync(fileB, b);
  fs.writeFileSync(copyOfA, a);

  section('1. 内容指纹看不见中间（已知且刻意的取舍）');
  const fpA = await computeFileFingerprint(fileA);
  const fpB = await computeFileFingerprint(fileB);
  check('两份文件体积相同', a.length === b.length, `${a.length} / ${b.length}`);
  check('内容指纹把中间不同的两份文件判成同一个 id', fpA === fpB, `${fpA} / ${fpB}`);

  section('2. 全文哈希能区分');
  const hashA = await computeFileContentHash(fileA);
  const hashB = await computeFileContentHash(fileB);
  check('全文哈希是 64 位十六进制', /^[0-9a-f]{64}$/.test(hashA || ''), String(hashA));
  check('中间不同 → 全文哈希不同', hashA !== hashB, `${hashA} / ${hashB}`);

  section('3. 逐字节相同的副本');
  const hashCopy = await computeFileContentHash(copyOfA);
  check('同一份内容的副本全文哈希相同', hashA === hashCopy);

  section('4. 读不到的文件返回 null（调用方按「未通过」处理）');
  check('不存在的路径', (await computeFileContentHash(path.join(dir, 'nope.jpg'))) === null);
  check('非字符串', (await computeFileContentHash(null)) === null);
  check('目录不是文件', (await computeFileContentHash(dir)) === null);

  section('5. 空文件也给确定答案');
  const empty = path.join(dir, 'empty.jpg');
  fs.writeFileSync(empty, '');
  const hashEmpty = await computeFileContentHash(empty);
  check('空文件返回哈希而不是 null', typeof hashEmpty === 'string' && hashEmpty.length === 64);

  section('6. 批量入口');
  const ids = await computeFileFingerprints([fileA, fileB], 2);
  check('批量指纹覆盖两个路径', Object.keys(ids).length === 2);
  const hashes = await computeFileContentHashes([fileA, fileB, path.join(dir, 'nope.jpg')], 2);
  check('批量全文哈希跳过读不到的路径', Object.keys(hashes).length === 2, JSON.stringify(hashes));
  check('批量结果与单张一致', hashes[fileA] === hashA && hashes[fileB] === hashB);

  process.exit(summary() === 0 ? 0 : 1);
})();
