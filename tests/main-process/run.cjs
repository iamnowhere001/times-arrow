/**
 * 主进程集成测试运行器。
 *
 * 为什么不再把几十条 `node tests/main-process/*.test.cjs` 硬编码进 package.json：
 *   1. 新增测试文件必须记得改脚本，否则「加了测试但没跑」；
 *   2. 文件一多，脚本行会变成维护负担；
 *   3. agent 需要一个可预测的入口：`npm run test:main` 就是「跑这个目录下所有测试」。
 *
 * 发现规则：同目录下所有 `*.test.cjs`，按文件名排序，**每个文件独立进程**。
 * 独立进程不是洁癖：harness 会在同一进程里缓存 `require(main.cjs)` 的结果，
 * 多个存储 / 迁移测试放进同一进程会互相污染。
 *
 * ## 并发
 *
 * 每个文件本来就是独立进程 + 独立临时目录，串行跑是在浪费多核。
 * 这里用固定大小的进程池（默认 4，`PM_TEST_CONCURRENCY=1` 可退回串行），
 * 输出按文件名顺序整块回放 —— 并发不改变日志的阅读顺序，也不改变失败判定。
 *
 * ## 为什么子进程输出写临时文件而不是 pipe
 *
 * 测试文件末尾是 `process.exit(...)`。Node 对 pipe 的 stdout 是异步写，
 * `process.exit()` 可能把还没刷出去的 FAIL 行直接丢掉；写普通文件在 POSIX 上
 * 是同步的，能保证「退出码非 0 时日志一定完整」。
 *
 * 用法：
 *   npm run test:main                 # 跑全部；每个文件只回一行 PASS，失败才整块回放
 *   npm run test:main -- updater      # 只跑文件名包含 updater 的
 *   PM_TEST_VERBOSE=1 npm run test:main      # 回放全部文件输出（排障用）
 *   PM_TEST_CONCURRENCY=1 npm run test:main  # 串行（排障用）
 *
 * 默认只回摘要：一个文件几十行 PASS 对 agent 是纯噪声，会淹没真正的失败行；
 * 失败文件的完整输出仍然一字不改地打出来，判定只认退出码。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const APP_ROOT = path.resolve(__dirname, '../..');
const filter = process.argv.slice(2).join(' ').trim().toLowerCase();

const files = fs
  .readdirSync(__dirname)
  .filter((name) => name.endsWith('.test.cjs'))
  .filter((name) => (filter ? name.toLowerCase().includes(filter) : true))
  .sort();

if (files.length === 0) {
  console.error(`未找到匹配的主进程测试${filter ? `：${filter}` : ''}`);
  process.exit(1);
}

const cpuCount =
  typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length;
const requested = Number(process.env.PM_TEST_CONCURRENCY);
const concurrency = Math.max(
  1,
  Math.min(
    files.length,
    Number.isFinite(requested) && requested > 0 ? Math.floor(requested) : Math.min(4, cpuCount)
  )
);

/** 单个测试文件的硬超时：卡死的用例不该把整条验证链拖住 */
const perFileTimeoutMs = Number(process.env.PM_TEST_TIMEOUT_MS) || 120_000;

const logDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-test-main-'));
const results = new Array(files.length);
const failed = [];
const startedAt = Date.now();
const verbose = process.env.PM_TEST_VERBOSE === '1';

let nextIndex = 0;
let nextToPrint = 0;

/** 按文件名顺序回放已完成的输出，保证并发下日志仍可逐行阅读 */
function flushInOrder() {
  while (nextToPrint < files.length && results[nextToPrint]) {
    const result = results[nextToPrint];
    // 通过的文件只回一行；失败的文件整块回放（错误上下文不能省）
    process.stdout.write(
      result.ok && !verbose ? `PASS ${result.file} ${result.ms}ms\n` : result.output
    );
    nextToPrint += 1;
  }
}

function runFile(index) {
  const file = files[index];
  const full = path.join(__dirname, file);
  const logPath = path.join(logDir, `${String(index).padStart(2, '0')}-${file}.log`);
  const fd = fs.openSync(logPath, 'a');
  const fileStarted = Date.now();

  return new Promise((resolve) => {
    const child = spawn(process.execPath, [full], {
      cwd: APP_ROOT,
      env: process.env,
      // stdout / stderr 指向同一个文件描述符：共享偏移，输出顺序不会互相覆盖
      stdio: ['ignore', fd, fd],
    });
    fs.closeSync(fd);

    let settled = false;
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, perFileTimeoutMs);

    const finish = (ok) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);

      let output = '';
      try {
        output = fs.readFileSync(logPath, 'utf8');
      } catch {
        /* 日志读不出来时至少保留结论 */
      }
      fs.rmSync(logPath, { force: true });

      if (!output.endsWith('\n')) output += '\n';
      if (timedOut) output += `[runner] ${file} 超时（${perFileTimeoutMs}ms），已终止\n`;

      results[index] = {
        file,
        ms: Date.now() - fileStarted,
        output: `\n──────── ${file} ────────\n${output}`,
        ok,
      };
      if (!ok) failed.push(file);
      flushInOrder();
      resolve();
    };

    child.on('error', (error) => {
      fs.writeFileSync(logPath, `无法启动 ${file}: ${error.message}\n`, { flag: 'a' });
      finish(false);
    });
    child.on('close', (code, signal) => {
      if (code === 0) {
        finish(true);
        return;
      }
      fs.appendFileSync(
        logPath,
        `[runner] ${file} 失败：${signal ? `信号 ${signal}` : `退出码 ${code}`}\n`
      );
      finish(false);
    });
  });
}

async function worker() {
  for (;;) {
    const index = nextIndex;
    nextIndex += 1;
    if (index >= files.length) return;
    // eslint-disable-next-line no-await-in-loop -- 每个 worker 同时只跑一个文件
    await runFile(index);
  }
}

(async () => {
  try {
    await Promise.all(Array.from({ length: concurrency }, () => worker()));
  } finally {
    fs.rmSync(logDir, { recursive: true, force: true });
  }

  const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);
  console.log(`\n════════ 主进程测试汇总 ════════`);
  console.log(
    `文件 ${files.length} 个 · 通过 ${files.length - failed.length} 个 · 失败 ${failed.length} 个 · ${elapsed}s · 并发 ${concurrency}`
  );

  if (failed.length) {
    console.log(`失败文件：\n${failed.map((name) => `  - ${name}`).join('\n')}`);
    // 用 exitCode 而不是 process.exit：让 stdout 自然刷完，避免管道场景截断汇总
    process.exitCode = 1;
  }
})();
