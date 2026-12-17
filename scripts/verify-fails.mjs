#!/usr/bin/env node
/**
 * 只读最近一次 `npm run check` 的日志，抽出去重后的失败要点。
 *
 * 为什么不重新跑：`check` 已经把全量输出落到 `.logs/verify.log`，
 * 失败后 agent 需要的只是「哪个文件、哪一条错误」，重跑一次既慢又烧 token。
 * 与 `check-agent.sh` 的失败摘要同源，但不会附带末尾 40 行输出。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LOG = path.join(ROOT, '.logs', 'verify.log');
const LIMIT = 30;
const PATTERN = /error TS\d+|FAIL |AssertionError|Code style issues|SyntaxError|^\s*×/;

if (!fs.existsSync(LOG)) {
  console.log('没有 .logs/verify.log：先跑一次 npm run check');
  process.exit(0);
}

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');
const stripAnsi = (line) => line.replace(ANSI, '');
const lines = fs.readFileSync(LOG, 'utf8').split('\n');
const seen = new Set();
const hits = [];

for (const raw of lines) {
  const line = stripAnsi(raw).trimEnd();
  if (!PATTERN.test(line) || /\(0 errors/.test(line)) continue;
  const key = line.trim();
  if (seen.has(key)) continue;
  seen.add(key);
  hits.push(key);
}

if (hits.length === 0) {
  console.log(`没有匹配到失败行（日志 ${lines.length} 行）：最近一次 npm run check 可能已通过`);
  process.exit(0);
}

console.log(`失败要点 ${hits.length} 条（日志 .logs/verify.log，${lines.length} 行）`);
for (const line of hits.slice(0, LIMIT)) console.log(line);
if (hits.length > LIMIT) console.log(`… 其余 ${hits.length - LIMIT} 条用 grep 查 .logs/verify.log`);
