#!/usr/bin/env node
'use strict';

/**
 * 发布基线：把「体积有没有悄悄涨」变成可对比的数字。
 *
 * 为什么需要它：ROADMAP §4.6 的 v1.0.0 退出标准写着「DMG 体积、启动时间、
 * 首屏时间设基线，超过阈值先查回归」，但仓库里一直没有基线与采集入口。
 * 这个脚本只采**能在无 GUI 环境稳定拿到**的两个数：dist 总体积与发布产物体积；
 * 启动 / 首屏时间由冒烟与手动记录负责，不在这里假装测到。
 *
 * 默认只打印对比，不写文件（避免 --check 把工作区弄脏）。
 * 加 --write 才把本次结果追加进 docs/release-baseline.json。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASELINE_PATH = path.join(ROOT, 'docs', 'release-baseline.json');
const WRITE = process.argv.includes('--write');

function dirSize(target) {
  if (!fs.existsSync(target)) return null;
  let total = 0;
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) total += fs.statSync(full).size;
    }
  };
  walk(target);
  return total;
}

function fileSize(target) {
  try {
    return fs.statSync(target).size;
  } catch {
    return null;
  }
}

const mb = (bytes) => (bytes === null ? '—' : `${(bytes / 1024 / 1024).toFixed(2)} MB`);
const delta = (now, before) => {
  if (now === null || before === null || before === undefined || before === 0) return '';
  const percent = ((now - before) / before) * 100;
  const sign = percent >= 0 ? '+' : '';
  return ` (${sign}${percent.toFixed(1)}%)`;
};

const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const history = fs.existsSync(BASELINE_PATH)
  ? JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'))
  : [];
const previous = history.filter((entry) => entry.version !== version).at(-1);

const entry = {
  version,
  capturedAt: new Date().toISOString(),
  distBytes: dirSize(path.join(ROOT, 'dist')),
  dmgBytes: fileSize(path.join(ROOT, 'release', `PhotoMinder-${version}-arm64.dmg`)),
  zipBytes: fileSize(path.join(ROOT, 'release', `PhotoMinder-${version}-arm64.zip`)),
  electron: JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).devDependencies
    .electron,
};

console.log(`发布基线 · v${version}`);
console.log(`  dist     ${mb(entry.distBytes)}${delta(entry.distBytes, previous?.distBytes)}`);
console.log(`  DMG      ${mb(entry.dmgBytes)}${delta(entry.dmgBytes, previous?.dmgBytes)}`);
console.log(`  ZIP      ${mb(entry.zipBytes)}${delta(entry.zipBytes, previous?.zipBytes)}`);
if (previous) {
  console.log(`  对比基线 v${previous.version}（${previous.capturedAt.slice(0, 10)}）`);
} else {
  console.log('  还没有其它版本的基线，本次作为起点');
}
console.log('  启动 / 首屏时间由冒烟与手动记录负责，脚本不伪造这两个数。');

if (WRITE) {
  const next = [...history.filter((item) => item.version !== version), entry].slice(-20);
  fs.writeFileSync(BASELINE_PATH, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  console.log(`已写入 ${path.relative(ROOT, BASELINE_PATH)}`);
}
