#!/usr/bin/env node
'use strict';

/**
 * 为更新包生成 SHA256SUMS.txt，随 Release 一起上传。
 *
 * 为什么需要它：autoupdater 要替换的是本机可执行代码，只比文件大小不够 ——
 * 内容被篡改但大小不变时无法察觉。GitHub API 的 asset.digest 在新 Release 上
 * 通常可用，但不能假设每个历史 Release 都有，所以发布侧显式产出清单兜底。
 *
 * 必须在 recompressDmg.js 之后运行：DMG 会被重压，哈希只对应最终文件。
 * 清单格式沿用 coreutils：`hash␠␠filename`，文件名只取 basename。
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const RELEASE_DIR = path.join(ROOT, 'release');
const OUTPUT = path.join(RELEASE_DIR, 'SHA256SUMS.txt');
const TARGET_RE = /\.(zip|dmg)$/i;

function sha256(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(file);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

async function main() {
  if (!fs.existsSync(RELEASE_DIR)) {
    console.log('[checksums] 未找到 release 目录，跳过');
    return;
  }

  const { version } = require(path.join(ROOT, 'package.json'));
  const files = fs
    .readdirSync(RELEASE_DIR)
    .filter((name) => TARGET_RE.test(name) && name.includes(String(version)))
    .sort();

  if (files.length === 0) {
    console.warn(`[checksums] 未找到当前版本 ${version} 的更新包，跳过`);
    return;
  }

  const lines = [];
  for (const name of files) {
    // eslint-disable-next-line no-await-in-loop -- 并发会打乱 lines 的顺序，而校验文件按行比对
    const digest = await sha256(path.join(RELEASE_DIR, name));
    lines.push(`${digest}  ${name}`);
  }
  fs.writeFileSync(OUTPUT, `${lines.join('\n')}\n`, 'utf8');
  console.log(`[checksums] 已写入 ${OUTPUT}（${files.length} 个文件）`);
}

main().catch((error) => {
  console.error('[checksums] 生成失败:', error.message);
  process.exitCode = 1;
});
