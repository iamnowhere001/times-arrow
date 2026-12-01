#!/usr/bin/env node
'use strict';

/**
 * 把**手动测得**的启动 / 首屏时间记进当前版本基线。
 *
 * 为什么不让脚本自动测：这两个数依赖真实窗口、真实图库与显示服务，
 * 在本机 `ELECTRON_RUN_AS_NODE=1` 的环境里根本测不到。自动写一个猜出来的数，
 * 比不写更坏 —— 基线一旦掺假，之后所有「有没有回归」的判断都失去意义。
 * 所以这里只接受人明确传入的毫秒数，并标记 `timesSource: 'manual'`。
 *
 * 用法：
 *   npm run baseline:times -- --startup 820 --first-screen 640
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASELINE_PATH = path.join(ROOT, 'docs', 'release-baseline.json');

const args = process.argv.slice(2);
const readMs = (flag) => {
  const index = args.indexOf(`--${flag}`);
  if (index === -1) return null;
  const value = Number(args[index + 1]);
  if (!Number.isFinite(value) || value <= 0) {
    console.error(`--${flag} 需要正数毫秒值`);
    process.exit(1);
  }
  return Math.round(value);
};

const startupMs = readMs('startup');
const firstScreenMs = readMs('first-screen');
if (startupMs === null && firstScreenMs === null) {
  console.error('用法：npm run baseline:times -- --startup <ms> [--first-screen <ms>]');
  process.exit(1);
}

const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
if (!fs.existsSync(BASELINE_PATH)) {
  console.error('还没有基线文件：先跑 npm run baseline -- --write（或 npm run release:build）');
  process.exit(1);
}
const history = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
const entry = history.at(-1);
if (!entry || entry.version !== version) {
  console.error(`基线最后一条是 v${entry?.version}，与当前 v${version} 不符；请先采集当前版本基线`);
  process.exit(1);
}

if (startupMs !== null) entry.startupMs = startupMs;
if (firstScreenMs !== null) entry.firstScreenMs = firstScreenMs;
entry.timesSource = 'manual';

fs.writeFileSync(BASELINE_PATH, `${JSON.stringify(history, null, 2)}\n`, 'utf8');
console.log(
  `已记录 v${version} 的时间基线：启动 ${entry.startupMs ?? '—'}ms，首屏 ${entry.firstScreenMs ?? '—'}ms（手动测量）`
);
