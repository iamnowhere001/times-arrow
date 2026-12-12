/**
 * 从 `electron/ipc-manifest.cjs` 生成两处契约文件：
 *
 *   - `electron/preload.cjs`              暴露面（contextBridge）
 *   - `src/types/ipc-api.generated.d.ts`  类型面
 *
 * 为什么生成而不是手写：这两处 + 测试里的冻结清单是同一份契约的三种写法，
 * 靠人肉同步时漏一处不会报错，只会静默失效（`moveFiles` 的 `priorTargets`
 * 就在 preload 漏传过，后果是跨卷重试多复制一份文件）。
 *
 * 注册（`handle('channel', …)`）**不生成**：handler 要不要先 `isPathAuthorized()`
 * 是人要看的判断，生成器没法替你回答。
 *
 * 用法：
 *   npm run ipc:gen                 改写两个产物
 *   node scripts/gen-ipc.cjs --check 只比对，不写盘（CI / 测试用）
 *
 * `tests/main-process/ipc-generated.test.cjs` 会断言磁盘上的产物与清单一致，
 * 手改了产物而没改清单时直接失败。
 */
const fs = require('fs');
const path = require('path');

const { INVOKE, EVENTS } = require('../electron/ipc-manifest.cjs');

const APP_ROOT = path.resolve(__dirname, '..');

const PRELOAD_PATH = 'electron/preload.cjs';
const TYPES_PATH = 'src/types/ipc-api.generated.d.ts';

const GENERATED_BY = '由 `npm run ipc:gen` 从 `electron/ipc-manifest.cjs` 生成，不要手改。';

/** 单行注释块；多行时拆成 JSDoc */
function docBlock(doc, indent) {
  if (!doc) return [];
  const lines = doc.split('\n');
  if (lines.length === 1) return [`${indent}/** ${lines[0]} */`];
  return [
    `${indent}/**`,
    ...lines.map((line) => (line ? `${indent} * ${line}` : `${indent} *`)),
    `${indent} */`,
  ];
}

/** 形参声明：`(a: string, b?: number)` */
function tsParams(entry) {
  return entry.params.map((p) => `${p.name}${p.optional ? '?' : ''}: ${p.type}`).join(', ');
}

/** 形参名：`(a, b)` */
function jsParams(entry) {
  return entry.params.map((p) => p.name).join(', ');
}

/** 多行返回类型按 8 空格缩进重排，避免生成的类型面挤成一行 */
function indentRet(ret, indent) {
  return ret
    .split('\n')
    .map((line, index) => (index === 0 ? line : `${indent}${line}`))
    .join('\n');
}

function preloadEntry(entry) {
  const lines = docBlock(entry.doc, '  ');
  if (entry.preloadBody) {
    lines.push(...entry.preloadBody);
    return lines;
  }
  const args = entry.preloadArgs || jsParams(entry);
  const call = args ? `'${entry.channel}', ${args}` : `'${entry.channel}'`;
  lines.push(`  ${entry.method}: (${jsParams(entry)}) => ipcRenderer.invoke(${call}),`);
  return lines;
}

function eventEntry(entry) {
  const lines = docBlock(entry.doc, '  ');
  if (entry.preloadBody) {
    lines.push(...entry.preloadBody);
    return lines;
  }
  const hasPayload = entry.payload !== null && entry.payload !== undefined;
  const listener = hasPayload
    ? 'const listener = (_event, payload) => callback(payload);'
    : 'const listener = () => callback();';
  lines.push(`  ${entry.method}: (callback) => {`);
  lines.push(`    ${listener}`);
  lines.push(`    ipcRenderer.on('${entry.channel}', listener);`);
  lines.push(`    return () => ipcRenderer.removeListener('${entry.channel}', listener);`);
  lines.push('  },');
  return lines;
}

function renderPreload() {
  const lines = [
    '/**',
    ` * ${GENERATED_BY}`,
    ' *',
    ' * 返回协议：所有 invoke 类接口都返回 IpcResult<T>（见 src/types/global.d.ts）：',
    ' *   成功 → { ok: true,  data: T }',
    ' *   失败 → { ok: false, error: string, code?: string }',
    ' * 主进程侧由 `handle()` 统一兜底（异常也会被转成 ok:false），因此这里不需要 try/catch，',
    ' * 也不需要为每个接口单独约定返回形状。',
    ' *',
    ' * 事件订阅类接口（onXxx）返回取消订阅函数，不属于 invoke 协议。',
    ' */',
    "const { contextBridge, ipcRenderer, webUtils } = require('electron');",
    '',
    "contextBridge.exposeInMainWorld('electronAPI', {",
  ];

  let group = null;
  for (const entry of INVOKE) {
    if (entry.group && entry.group !== group) {
      // 第一组紧贴 `({`，后面每组前留一个空行；否则会多出文件开头的空行
      if (group !== null && lines[lines.length - 1] !== '') lines.push('');
      group = entry.group;
      lines.push(`  // ${group}`);
    }
    lines.push(...preloadEntry(entry));
  }

  if (lines[lines.length - 1] !== '') lines.push('');
  lines.push('  // 事件订阅（主进程 → 渲染层）：均返回取消订阅函数');
  for (const entry of EVENTS) lines.push(...eventEntry(entry));

  lines.push('});');
  lines.push('');
  return lines.join('\n');
}

function typeEntry(entry) {
  const lines = docBlock(entry.doc, '    ');
  if (entry.local) {
    lines.push(`    ${entry.method}: (${tsParams(entry)}) => ${entry.ret};`);
    return lines;
  }
  const ret = entry.ret.includes('\n')
    ? `Promise<\n      IpcResult<${indentRet(entry.ret, '      ')}>\n    >`
    : `Promise<IpcResult<${entry.ret}>>`;
  lines.push(`    ${entry.method}: (${tsParams(entry)}) => ${ret};`);
  return lines;
}

function eventTypeEntry(entry) {
  const lines = docBlock(entry.doc, '    ');
  if (entry.preloadBody) {
    // 手写订阅体只影响实现，类型仍由清单里的 payload 决定
    const param = entry.payloadOptional ? `${entry.payloadName}?: ` : `${entry.payloadName}: `;
    lines.push(
      `    ${entry.method}: (callback: (${param}${entry.payload}) => void) => () => void;`
    );
    return lines;
  }
  const param =
    entry.payload === null || entry.payload === undefined
      ? ''
      : entry.payloadOptional
        ? `${entry.payloadName}?: ${entry.payload}`
        : `${entry.payloadName}: ${entry.payload}`;
  lines.push(`    ${entry.method}: (callback: (${param}) => void) => () => void;`);
  return lines;
}

function renderTypes() {
  const lines = [
    '/**',
    ` * ${GENERATED_BY}`,
    ' *',
    ' * 类型面（`window.electronAPI`）。共享的数据结构（`IpcResult` / `FileInfo` / …）',
    ' * 仍在 `src/types/global.d.ts`：那部分是领域语义，不由 IPC 清单决定。',
    ' */',
    'declare global {',
    '  interface Window {',
    '    electronAPI: IpcApi;',
    '  }',
    '',
    '  /** 渲染层可用的 IPC 面；每一项都与 `electron/ipc-manifest.cjs` 一一对应 */',
    '  interface IpcApi {',
  ];

  for (const entry of INVOKE) lines.push(...typeEntry(entry));
  for (const entry of EVENTS) lines.push(...eventTypeEntry(entry));

  lines.push('  }');
  lines.push('}');
  lines.push('');
  lines.push('export {};');
  lines.push('');
  return lines.join('\n');
}

function render() {
  return { [PRELOAD_PATH]: renderPreload(), [TYPES_PATH]: renderTypes() };
}

function main() {
  const check = process.argv.includes('--check');
  const outputs = render();
  const stale = [];

  for (const [rel, content] of Object.entries(outputs)) {
    const full = path.join(APP_ROOT, rel);
    const current = fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : null;
    if (current === content) continue;
    if (check) {
      stale.push(rel);
      continue;
    }
    fs.writeFileSync(full, content);
    console.log(`已生成 ${rel}`);
  }

  if (stale.length) {
    console.error(`产物与清单不一致：\n  - ${stale.join('\n  - ')}\n请运行 npm run ipc:gen`);
    process.exit(1);
  }
  if (check) console.log('IPC 产物与清单一致');
}

if (require.main === module) main();

module.exports = { render, PRELOAD_PATH, TYPES_PATH };
