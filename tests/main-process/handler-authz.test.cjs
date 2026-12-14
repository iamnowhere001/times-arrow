/**
 * 路径型 handler 鉴权守卫（AGENTS.md §4.2）。
 *
 * `authorization-boundary.test.cjs` 守的是「谁在写白名单」，这份守的是另一半：
 * **读路径的 handler 有没有查白名单**。前者漏了会多一个授权入口，后者漏了会变成
 * 「渲染层传什么路径，主进程就照着读什么」——一个任意文件读取。
 *
 * 三层断言：
 *   1. 清单里的通道都真实注册（防止清单写错通道名后静默空转）；
 *   2. 路径型 handler 的函数体里必须出现 `isPathAuthorized()`，授权入口必须出现
 *      `authorize*()`，探测型必须**两者都没有**（「路径探测不是授权」是硬约束）；
 *   3. 启发式兜底：任何形参名带路径语义的通道都必须落进下面四张表之一。
 *      新增这类 handler 时守卫会失败，强迫改动者先回答「它鉴权了吗」。
 *
 * 形参名启发式只当**地板**不当天花板：`probe-rename-targets`（entries）与
 * `face-scan-start`（payload）参数名不含路径词，靠显式清单覆盖。
 *
 * 静态解析、不启动 Electron。运行：npm run test:main -- handler-authz
 */
const fs = require('fs');
const path = require('path');
const { createChecker, APP_ROOT } = require('./harness.cjs');

const { check, section, summary } = createChecker();

function walk(dir, acc = []) {
  for (const entry of fs.readdirSync(path.join(APP_ROOT, dir), { withFileTypes: true })) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) walk(rel, acc);
    else if (entry.name.endsWith('.cjs')) acc.push(rel);
  }
  return acc;
}

const FILES = ['electron/main.cjs', ...walk('electron/main')];
const SOURCES = new Map(FILES.map((p) => [p, fs.readFileSync(path.join(APP_ROOT, p), 'utf8')]));

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * 取出 `handle('channel', …)` 这一整次调用的源码（按括号深度截断，跳过字符串与注释）。
 * 不这么做的话，「函数体里有没有 isPathAuthorized」只能靠行号猜，
 * 而 handler 常常跨十几行、还会嵌套模板字符串。
 */
function handlerSource(channel) {
  for (const [file, source] of SOURCES) {
    const match = new RegExp(`\\bhandle\\(\\s*['"\`]${escapeRe(channel)}['"\`]`).exec(source);
    if (!match) continue;

    let i = match.index + match[0].indexOf('(');
    let depth = 0;
    for (; i < source.length; i += 1) {
      const ch = source[i];
      if (ch === '/' && source[i + 1] === '/') {
        i = source.indexOf('\n', i);
        if (i < 0) break;
        continue;
      }
      if (ch === '/' && source[i + 1] === '*') {
        const end = source.indexOf('*/', i + 2);
        if (end < 0) break;
        i = end + 1;
        continue;
      }
      if (ch === "'" || ch === '"' || ch === '`') {
        const quote = ch;
        i += 1;
        while (i < source.length && source[i] !== quote) {
          if (source[i] === '\\') i += 1;
          i += 1;
        }
        continue;
      }
      if (ch === '(' || ch === '{' || ch === '[') depth += 1;
      else if (ch === ')' || ch === '}' || ch === ']') {
        depth -= 1;
        if (depth === 0) return { file, body: source.slice(match.index, i + 1) };
      }
    }
  }
  return null;
}

/** 通道 → 形参名（去掉 event） */
function channelParams() {
  const params = new Map();
  for (const [, source] of SOURCES) {
    for (const m of source.matchAll(
      /\bhandle\(\s*['"`]([^'"`]+)['"`]\s*,\s*async\s*\(([^)]*)\)/g
    )) {
      if (m[1] === 'pm') continue;
      params.set(
        m[1],
        m[2]
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(1)
      );
    }
  }
  return params;
}

/** 接收渲染层路径、必须查白名单 */
const MUST_CHECK = [
  'audio-tags',
  'cache-thumbnail',
  'compute-file-ids',
  'copy-file-unique',
  'copy-image',
  'delete-file',
  'get-image-hashes',
  'get-metadata',
  'get-thumbnail',
  'lookup-image-hashes',
  'move-files',
  'open-path',
  'peek-thumbnail',
  'peek-thumbnails',
  'prepare-ingest',
  'probe-rename-targets',
  'read-file',
  'relink-source',
  'rename-file',
  'show-in-folder',
  'start-backup',
  'start-drag',
  'stat-files',
  'verify-file-content',
  'write-file-unique',
];

/** 用户主动选择的入口：写白名单，而不是查白名单 */
const AUTHORIZES = ['authorize-paths', 'choose-directory', 'scan-directory', 'watch-directory'];

/** 只回答「在不在」，写白名单即违规 */
const PROBE_ONLY = ['check-paths'];

/**
 * 鉴权 / 授权下沉到别处的通道：注册点只是转发，真正的调用在被调用的模块里。
 * 登记在这里是为了让「下沉」成为显式决定，而不是「body 里搜不到所以放过」。
 */
const DELEGATED = {
  'face-scan-start': 'electron/main/face/service.cjs',
};
const AUTHORIZES_DELEGATED = {
  'select-paths': 'electron/main/ipc/dialog.cjs', // openImportDialog() 内部授权
};

const CHECK_CALL = /\bisPathAuthorized\s*\(/;
const AUTHORIZE_CALL = /(?:\b|\.)(?:authorizeRoot|authorizeFile|authorizePaths)\s*\(/;
const PATHY_PARAM = /path|dir|root|folder|files?|targets?|sources?|src|dest/i;

const params = channelParams();

section('1. 清单自检：每张表里的通道都真实注册');
{
  const unknown = [
    ...MUST_CHECK,
    ...AUTHORIZES,
    ...PROBE_ONLY,
    ...Object.keys(DELEGATED),
    ...Object.keys(AUTHORIZES_DELEGATED),
  ].filter((channel) => !params.has(channel));
  check(
    '四张表里的通道都已注册',
    unknown.length === 0,
    `清单里有未注册的通道：${unknown.join(', ') || '（无）'}`
  );
  check('确实扫到了通道', params.size > 50, `实际 ${params.size} 个`);
}

section('2. 路径型 handler 必须查白名单');
{
  const missing = [];
  for (const channel of MUST_CHECK) {
    const found = handlerSource(channel);
    if (!found) {
      missing.push(`${channel}（未找到注册点）`);
      continue;
    }
    if (!CHECK_CALL.test(found.body)) missing.push(`${channel} @ ${found.file}`);
  }
  check(
    'MUST_CHECK 的 handler 体里都有 isPathAuthorized()',
    missing.length === 0,
    missing.join('；') || '（无）'
  );

  const delegatedMissing = Object.entries(DELEGATED)
    .filter(([, module]) => !CHECK_CALL.test(SOURCES.get(module) ?? ''))
    .map(([channel, module]) => `${channel} → ${module}`);
  check(
    'DELEGATED 指向的模块里确实有 isPathAuthorized()',
    delegatedMissing.length === 0,
    delegatedMissing.join('；') || '（无）'
  );
}

section('3. 授权入口写白名单；探测型不写');
{
  const notAuthorizing = [];
  for (const channel of AUTHORIZES) {
    const found = handlerSource(channel);
    if (!found || !AUTHORIZE_CALL.test(found.body)) {
      notAuthorizing.push(`${channel}${found ? ` @ ${found.file}` : '（未找到注册点）'}`);
    }
  }
  check(
    'AUTHORIZES 的 handler 体里都有 authorize*()',
    notAuthorizing.length === 0,
    notAuthorizing.join('；') || '（无）'
  );

  const delegatedAuthz = Object.entries(AUTHORIZES_DELEGATED)
    .filter(([, module]) => !AUTHORIZE_CALL.test(SOURCES.get(module) ?? ''))
    .map(([channel, module]) => `${channel} → ${module}`);
  check(
    'AUTHORIZES_DELEGATED 指向的模块里确实有 authorize*()',
    delegatedAuthz.length === 0,
    delegatedAuthz.join('；') || '（无）'
  );

  const probe = handlerSource('check-paths');
  check(
    'check-paths 既不写白名单也不查白名单（探测不是授权）',
    !!probe && !AUTHORIZE_CALL.test(probe.body) && !CHECK_CALL.test(probe.body),
    probe ? probe.file : '（未找到注册点）'
  );
}

section('4. 启发式兜底：形参带路径语义的通道必须已分类');
{
  const classified = new Set([
    ...MUST_CHECK,
    ...AUTHORIZES,
    ...PROBE_ONLY,
    ...Object.keys(DELEGATED),
    ...Object.keys(AUTHORIZES_DELEGATED),
  ]);
  const unclassified = [...params.entries()]
    .filter(([, names]) => names.some((name) => PATHY_PARAM.test(name)))
    .map(([channel]) => channel)
    .filter((channel) => !classified.has(channel))
    .sort();
  check(
    '没有未分类的路径型通道',
    unclassified.length === 0,
    `新增路径型 handler 必须先归类：${unclassified.join(', ') || '（无）'}`
  );
  // 启发式本身也要自检：正则改坏成永不匹配时，上面那条会一直绿。
  const pathyCount = [...params.entries()].filter(([, names]) =>
    names.some((name) => PATHY_PARAM.test(name))
  ).length;
  check('启发式确实命中了通道', pathyCount >= 20, `实际 ${pathyCount} 个`);
}

process.exit(summary() === 0 ? 0 : 1);
