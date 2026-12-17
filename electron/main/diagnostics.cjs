'use strict';

/**
 * 诊断包。
 *
 * ## 用户问题
 *
 * 「出问题了，我该发什么给你？」此前答案只能是「截图 + 描述」，
 * 作者要靠猜。这个模块把排查需要的、又不伤隐私的信息打成一个 JSON。
 *
 * ## 边界（按这个顺序判断，宁可少写）
 *
 * - **不含照片**：不读取任何照片目录，不包含缩略图，不包含照片路径。
 * - **不含 AI 密钥**：只报告「有没有配置、以什么形式存的」，从不读取
 *   `ai-config.json` 的内容，只取文件大小。
 * - **不含用户名与完整家目录**：`/Users/<name>/...` 统一折叠为 `~/...`。
 * - **不含操作日志正文**：只给条数与最后时间（正文里有文件名）。
 *
 * 家里目录折叠不是「脱敏洁癖」：诊断包通常会被贴进 issue，
 * 里面带着用户名和整条目录结构，等于把用户的文件组织方式公开。
 *
 * ## 为什么是单个 JSON
 *
 * 不引 zip 依赖、不生成目录：用户点一次「导出诊断包」，得到一个可以
 * 直接看、也可以直接拖进对话的文件。可读性本身就是可解释性的一部分。
 */
/* eslint-disable no-await-in-loop */

const fs = require('fs');
const os = require('os');
const path = require('path');

const SCHEMA = 1;
const CRASH_TAIL = 10;
const MAX_TEXT = 4000;

const NETWORK_CHANNELS = [
  'AI 图片分析：只在你主动点击「AI 分析」时，把该张图片发往你在设置里填写的接口地址',
  '更新检查：只请求 GitHub Releases 的公开 API，可在设置中关闭',
  '人物模型下载：首次启用本地人物识别时从 InsightFace 官方或其加速镜像下载，写入前校验 SHA256',
];

/** 家目录折叠：诊断包会被贴出去，用户名与完整目录结构不该跟着走 */
function makeRedactor(home) {
  const homePrefix = home ? (home.endsWith('/') ? home : `${home}/`) : null;
  return (text) => {
    if (typeof text !== 'string' || !text) return text;
    if (!homePrefix) return text;
    return text.split(homePrefix).join('~/').split(home).join('~');
  };
}

/** 递归折叠字符串里的家目录；数组与对象都走同一条规则 */
function redactDeep(value, redact, depth = 0) {
  if (depth > 8) return value;
  if (typeof value === 'string') return redact(value).slice(0, MAX_TEXT);
  if (Array.isArray(value)) return value.map((item) => redactDeep(item, redact, depth + 1));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      out[key] = redactDeep(item, redact, depth + 1);
    }
    return out;
  }
  return value;
}

async function fileSize(filePath) {
  try {
    const stat = await fs.promises.stat(filePath);
    return { exists: true, size: stat.size };
  } catch {
    return { exists: false, size: 0 };
  }
}

/** 配置只取「规模」：条目数能说明问题是否与规模相关，内容属于用户 */
function summarizeConfig(config) {
  const count = (value) =>
    Array.isArray(value)
      ? value.length
      : value && typeof value === 'object'
        ? Object.keys(value).length
        : 0;
  const orphans = config?.orphans ?? {};
  return {
    version: Number.isFinite(Number(config?.version)) ? Number(config.version) : 0,
    favorites: count(config?.favorites),
    tags: count(config?.tags),
    dateOverrides: count(config?.dateOverrides),
    videoMeta: count(config?.videoMeta),
    albums: count(config?.albums),
    // 来源只报形态，不报路径：路径在 health 之外没有排查价值
    sources: (Array.isArray(config?.sources) ? config.sources : [])
      .filter((source) => source && typeof source.path === 'string')
      .map((source) => ({ kind: source.kind ?? 'unknown', name: path.basename(source.path) })),
    orphans: Object.values(orphans).reduce(
      (n, value) => n + (Array.isArray(value) ? value.length : Object.keys(value ?? {}).length),
      0
    ),
    preferences:
      config?.preferences && typeof config.preferences === 'object'
        ? Object.keys(config.preferences)
        : [],
  };
}

/**
 * 把诊断包压成一份可直接贴进 issue 的 Markdown 草稿。
 * 只复用已经脱敏的报告：不含照片路径、用户名与密钥；复现步骤留给用户自己补。
 */
function buildIssueDraft(report) {
  const lines = [];
  lines.push('## 问题描述');
  lines.push('');
  lines.push('<!-- 请写清：做了什么操作、看到什么结果、期望是什么；如有报错请贴原文 -->');
  lines.push('');
  lines.push('## 环境');
  lines.push(`- 应用版本：${report?.app?.version ?? 'unknown'}`);
  lines.push(
    `- 平台：${report?.runtime?.platform ?? 'unknown'} ${report?.runtime?.arch ?? ''}`.trim()
  );
  lines.push(`- Electron：${report?.runtime?.electron ?? 'unknown'}`);
  lines.push('');
  lines.push('## 健康检查摘要');
  const warnings = Array.isArray(report?.health?.warnings) ? report.health.warnings : [];
  if (warnings.length === 0) lines.push('- 未发现健康警告');
  else for (const warning of warnings) lines.push(`- ${warning}`);
  lines.push('');
  lines.push('## 下一步建议');
  const steps = Array.isArray(report?.nextSteps) ? report.nextSteps : [];
  if (steps.length === 0) lines.push('- 无');
  else for (const step of steps) lines.push(`- ${step}`);
  lines.push('');
  lines.push('---');
  lines.push('> 本草稿由显影「数据与备份」生成，不含照片路径与 AI 密钥；提交前请再检查一遍内容。');
  return lines.join('\n');
}

function createDiagnostics({
  app,
  userDataDir,
  store,
  crashReporter,
  health,
  configBackup,
  logger,
  dialog,
  resolveAiConfig,
  perf,
}) {
  const redact = makeRedactor(os.homedir());

  /** 下一步建议：每条都指向界面里真实存在的入口，不给「请联系开发者」这种空话 */
  function buildNextSteps({ healthReport, keyStorage, backups }) {
    const steps = [];

    if (healthReport?.config?.parseOk === false) {
      steps.push(
        '当前配置无法解析：先在「数据与备份 → 配置备份」恢复最近一份，启动时会把损坏文件改名留证。'
      );
    }
    if (keyStorage === 'plaintext') {
      steps.push('AI 密钥仍是明文：打开「AI 设置」重新填写一次，保存后会换成系统密钥串加密存储。');
    }
    if (keyStorage === 'unreadable') {
      steps.push(
        'AI 密钥已加密但当前解不开（换了登录用户或钥匙串被重置）：在「AI 设置」重新填写。'
      );
    }
    if ((healthReport?.orphans ?? 0) > 0) {
      steps.push('有标注等待路径重连：在「数据与备份 → 路径重连」把旧目录指到新位置。');
    }
    if ((healthReport?.crashLog?.entries ?? 0) > 0) {
      steps.push(
        '崩溃日志有记录：在「数据与备份 → 数据健康」打开日志，对照最后一条的时间点回忆操作。'
      );
    }
    if (healthReport?.migration?.error) {
      steps.push('上次启动的结构升级失败：保留本诊断包，并从「配置备份」恢复到升级前那一份。');
    }
    if (backups.length > 0) {
      steps.push('恢复配置前会先自动备份当前状态，所以「恢复错了」也可以再恢复回来。');
    }
    if (steps.length === 0) {
      steps.push('没有发现已知隐患：把这份诊断包连同复现步骤一起提供，就能定位到具体模块。');
    }
    return steps;
  }

  async function build() {
    const configStore = await store.readStore('config.json').catch(() => ({}));
    const prefStore = await store.readStore('preferences.json').catch(() => ({}));
    // 视图偏好单独落盘（ADR-041）：规模统计仍按渲染层看到的合并视图来报
    const config = {
      ...configStore,
      ...prefStore,
      version: configStore?.version ?? prefStore?.version,
    };
    const healthReport = await health.buildReport().catch(() => null);
    const backups = await configBackup.list().catch(() => []);
    const crashEntries =
      (crashReporter?.stats?.().entries ?? 0) > 0 ? (crashReporter.readLog?.() ?? []) : [];

    let keyState = { configured: false, storage: 'none' };
    try {
      const resolved = resolveAiConfig?.();
      keyState = {
        configured: Boolean(resolved?.apiKey),
        storage: resolved?.keyStorage ?? 'none',
      };
    } catch {
      /* 读不到就报 none：诊断包不该因为 AI 模块异常而整体失败 */
    }

    // 只取文件大小，不读内容 —— ai-config.json 里有密钥（即使已加密也不必要地导出）
    const files = [];
    for (const name of ['config.json', 'preferences.json', 'ai-cache.json', 'ai-config.json']) {
      const summary = await fileSize(path.join(userDataDir, name));
      files.push({ name, ...summary });
    }

    const nextSteps = buildNextSteps({
      healthReport,
      keyStorage: keyState.storage,
      backups,
    });

    return {
      schema: SCHEMA,
      generatedAt: new Date().toISOString(),
      about: '显影诊断包：用于排查问题。不含照片、不含照片路径、不含 AI 密钥；家目录已折叠为 ~。',
      app: {
        version: app?.getVersion?.() ?? 'unknown',
        packaged: app?.isPackaged === true,
      },
      runtime: {
        electron: process.versions.electron ?? null,
        chrome: process.versions.chrome ?? null,
        node: process.versions.node ?? null,
        v8: process.versions.v8 ?? null,
        platform: process.platform,
        arch: process.arch,
        release: os.release(),
      },
      storage: {
        userData: redact(userDataDir),
        files,
        config: summarizeConfig(config),
      },
      privacy: {
        networkChannels: NETWORK_CHANNELS,
        apiKey: keyState,
        photosUploaded: false,
        telemetry: false,
      },
      health: healthReport ? redactDeep(healthReport, redact) : null,
      // 本地性能汇总：只有阶段分位数 / 计数 / 字节数，没有任何路径或文件名
      performance: perf?.snapshot ? perf.snapshot() : null,
      crashes: crashEntries.slice(-CRASH_TAIL).map((entry) => ({
        at: entry.at,
        kind: entry.kind,
        message: redact(String(entry.message ?? '')).slice(0, 600),
        stack: redact(String(entry.stack ?? '')).slice(0, MAX_TEXT),
      })),
      backups: backups.map((item) => ({
        id: item.id,
        at: item.at,
        reason: item.reason,
        appVersion: item.appVersion,
        size: item.size,
        parseOk: item.parseOk,
      })),
      nextSteps,
    };
  }

  async function exportToFile() {
    const report = await build();
    const stamp = new Date()
      .toLocaleString('sv-SE', { hour12: false })
      .replace(/[: ]/g, '-')
      .slice(0, 15);
    const chosen = await dialog.showSaveDialog({
      title: '导出显影诊断包',
      defaultPath: `显影-诊断-${stamp}.json`,
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (chosen.canceled || !chosen.filePath) return null;

    const text = JSON.stringify(report, null, 2);
    await fs.promises.writeFile(chosen.filePath, text, 'utf8');
    logger?.info?.('[diagnostics] 诊断包已导出:', path.basename(chosen.filePath));
    return {
      path: chosen.filePath,
      bytes: Buffer.byteLength(text, 'utf8'),
      warnings: report.health?.warnings?.length ?? 0,
    };
  }

  function registerIpc({ handle, ok, fail }) {
    handle('export-diagnostics', async () => {
      try {
        const result = await exportToFile();
        // 用户取消是 ok(null)，不是失败（与其它对话框一致）
        return ok(result);
      } catch (error) {
        logger?.warn?.('[diagnostics] 导出失败:', error.message);
        return fail(`诊断包导出失败：${error.message}`);
      }
    });

    handle('diagnostics-issue-draft', async () => {
      try {
        return ok(buildIssueDraft(await build()));
      } catch (error) {
        logger?.warn?.('[diagnostics] 生成 issue 草稿失败:', error.message);
        return fail(`生成 issue 草稿失败：${error.message}`);
      }
    });
  }

  return {
    build,
    buildIssueDraft: async () => buildIssueDraft(await build()),
    exportToFile,
    registerIpc,
  };
}

module.exports = { createDiagnostics, buildIssueDraft, NETWORK_CHANNELS };
