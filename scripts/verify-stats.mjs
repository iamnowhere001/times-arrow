#!/usr/bin/env node
/**
 * 读 `.logs/verify-runs.log`，给出命令级验证通过率与耗时。
 *
 * 为什么只做命令级：token、任务级一次通过率、走查打回都只能从会话 / 任务卡里读，
 * 本地唯一能无成本自动采集的是 `npm run check` 每次的成败与耗时。
 * 它只用于回看趋势，不参与任何判定。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LOG = path.join(ROOT, '.logs', 'verify-runs.log');

if (!fs.existsSync(LOG)) {
  console.log('还没有 .logs/verify-runs.log：跑几次 npm run check 后再看');
  process.exit(0);
}

const runs = fs
  .readFileSync(LOG, 'utf8')
  .split('\n')
  .map((line) => line.trim().split(/\s+/))
  .filter((parts) => parts.length === 3)
  .map(([at, outcome, seconds]) => ({ at, ok: outcome === 'OK', seconds: Number(seconds) }))
  .filter((run) => Number.isFinite(run.seconds));

if (runs.length === 0) {
  console.log('.logs/verify-runs.log 里没有可读的记录');
  process.exit(0);
}

const pass = runs.filter((run) => run.ok).length;
const durations = runs.map((run) => run.seconds).sort((a, b) => a - b);
const median = durations[Math.floor(durations.length / 2)];
const avg = durations.reduce((sum, value) => sum + value, 0) / durations.length;
const rate = ((pass / runs.length) * 100).toFixed(0);

console.log(
  `验证命令共 ${runs.length} 次：通过 ${pass} 次（${rate}%），平均 ${avg.toFixed(1)}s，中位 ${median}s`
);
console.log(
  `最近 10 次：${runs
    .slice(-10)
    .map((run) => (run.ok ? 'OK' : 'FAIL'))
    .join(' ')}`
);
