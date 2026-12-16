#!/usr/bin/env node
/**
 * 生成性能基线用的 2,000 张混合库（与 e2e perf 用例同一份夹具代码）。
 *
 * 用法：
 *   node scripts/make-perf-fixture.mjs --out /tmp/pm-perf-lib
 *   node scripts/make-perf-fixture.mjs --out /tmp/pm-perf-lib --count 2000
 */
import path from 'node:path';
import { createPerfLibrary } from '../tests/e2e/helpers/perfFixture.mjs';

const args = process.argv.slice(2);
const argOf = (name, fallback) => {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const out = argOf('--out', '');
const count = Number(argOf('--count', '2000')) || 2000;
if (!out) {
  console.error('用法：node scripts/make-perf-fixture.mjs --out <目录> [--count 2000]');
  process.exit(1);
}
const library = createPerfLibrary({ root: path.resolve(out), count });
console.log(`已生成 ${library.names.length} 个文件：${library.dir}`);
console.log('启动应用后打开该目录，在「数据与备份 · 健康检查 → 性能读数」查看本机数字。');
