'use strict';

/**
 * 更新检查、更新包下载与自动安装（v0.7.0；2026-12-16 收敛为一键直接更新）。
 *
 * 为什么不用 electron-updater：macOS 上的 Squirrel.Mac 要求应用带有效代码签名，
 * 而本项目打包配置是 `identity: null`（个人自用、不签名 / 不公证）。
 * 因此这里实现「检查 GitHub Release → 下载 .app.zip 到应用内部缓存 → 校验 SHA256 →
 * 立即由外部 helper 在应用退出后替换 .app 并重启」。安装包不再落到「下载」文件夹，
 * 也不暴露路径给渲染层；替换完成或失败后由 helper 删除缓存包。
 *
 * 网络只从这里发出（与 ai.cjs 并列），渲染层不直连：
 *  - GitHub API：GET /repos/{owner}/{repo}/releases/latest
 *  - 下载：只接受 API 返回且 host 在白名单内的 https 资产地址
 * 本模块的 IPC **不接收任何渲染层路径**，缓存目录、安装路径、备份位置都由主进程决定，
 * 因此不需要 isPathAuthorized；后续不要为了「方便」加 path 参数。
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { createInstaller } = require('./update-helper.cjs');

/** 更新来源：与仓库保持一致（仓库名是 times-arrow，产物名沿用 PhotoMinder） */
const GITHUB_REPO = 'iamnowhere001/times-arrow';
const LATEST_RELEASE_URL = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;
const RELEASES_PAGE_URL = `https://github.com/${GITHUB_REPO}/releases`;
/** 发布时随 Release 一起上传的校验和清单文件名 */
const CHECKSUMS_NAME = 'SHA256SUMS.txt';

/** 检查接口超时：只是一个 JSON 请求，15s 已经足够宽松 */
const CHECK_TIMEOUT = 15_000;
/** release notes 只回传前 4000 字符：完整正文渲染层也用不到，白占内存 */
const MAX_NOTES_LENGTH = 4_000;

/** 允许下载更新包的 host（GitHub 会 302 到对象存储） */
const ALLOWED_DOWNLOAD_HOSTS = new Set([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
]);
/** 允许用系统浏览器打开的 host（发布页 / 更新说明） */
const ALLOWED_PAGE_HOSTS = new Set(['github.com']);

/** 内部更新缓存目录名：位于 userData 下，不进入用户的「下载」文件夹 */
const CACHE_DIR_NAME = 'update-cache';

/** 只有带校验和的 zip 才能应用内直接更新；DMG / 无校验和的包退回发布页 */
function isDirectUpdateAsset(asset) {
  return Boolean(asset && asset.kind === 'zip' && asset.sha256);
}

/** 解析 `v0.6.3` / `0.6.3` / `0.6`；非法版本返回 null（不抛错，便于比较前判空） */
function parseVersion(input) {
  if (typeof input !== 'string') return null;
  const match = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(input.trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2] ?? 0), Number(match[3] ?? 0)];
}

/**
 * 比较两个版本号。
 * @returns {number|null} a 新于 b 返回 1，相等 0，旧于 -1；任一无法解析返回 null
 */
function compareVersions(a, b) {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left || !right) return null;
  for (let i = 0; i < 3; i += 1) {
    if (left[i] !== right[i]) return left[i] > right[i] ? 1 : -1;
  }
  return 0;
}

/** 只接受 https + host 白名单，避免被 release 内容指向任意地址 */
function isAllowedUrl(raw, hosts) {
  if (typeof raw !== 'string' || !raw) return false;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && hosts.has(url.hostname);
  } catch {
    return false;
  }
}

/** GitHub asset 的 digest 形如 `sha256:<hex>`；只接受规范形式 */
function sha256FromDigest(digest) {
  if (typeof digest !== 'string') return null;
  const match = /^sha256:([a-fA-F0-9]{64})$/.exec(digest.trim());
  return match ? match[1].toLowerCase() : null;
}

/** 解析 SHA256SUMS.txt：`hash  filename` 或 `hash *filename` */
function parseChecksums(text) {
  const result = new Map();
  if (typeof text !== 'string') return result;
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([a-fA-F0-9]{64})\s+[*]?(.+?)\s*$/.exec(line);
    if (!match) continue;
    const name = path.basename(match[2].trim());
    result.set(name, match[1].toLowerCase());
  }
  return result;
}

/**
 * 从 release assets 里挑 arm64 更新包：优先可自动安装的 .app.zip，其次 DMG。
 * 返回的 sha256 来自 GitHub 的 asset.digest；缺失时由 checkForUpdates 从
 * SHA256SUMS.txt 补齐。没有校验和的 zip 不允许自动安装（见 installUpdate）。
 */
function pickUpdateAsset(assets, version) {
  if (!Array.isArray(assets)) return null;
  const candidates = assets.filter(
    (asset) =>
      asset &&
      typeof asset.name === 'string' &&
      /\.(zip|dmg)$/i.test(asset.name) &&
      isAllowedUrl(asset.browser_download_url, ALLOWED_DOWNLOAD_HOSTS)
  );
  if (candidates.length === 0) return null;

  const normalized = (version || '').replace(/^v/i, '');
  const expectedZip = `PhotoMinder-${normalized}-arm64.zip`.toLowerCase();
  const expectedDmg = `PhotoMinder-${normalized}-arm64.dmg`.toLowerCase();
  const arm = (asset) => /arm64|aarch64/i.test(asset.name);
  const zip = candidates.filter((asset) => /\.zip$/i.test(asset.name) && arm(asset));
  const dmg = candidates.filter((asset) => /\.dmg$/i.test(asset.name) && arm(asset));
  const zipAny = candidates.filter((asset) => /\.zip$/i.test(asset.name));
  const dmgAny = candidates.filter((asset) => /\.dmg$/i.test(asset.name));

  const picked =
    zip.find((asset) => asset.name.toLowerCase() === expectedZip) ||
    zip[0] ||
    dmg.find((asset) => asset.name.toLowerCase() === expectedDmg) ||
    dmg[0] ||
    zipAny[0] ||
    dmgAny[0];
  if (!picked) return null;

  const size = Number.isFinite(Number(picked.size)) ? Number(picked.size) : 0;
  return {
    name: picked.name,
    size,
    url: picked.browser_download_url,
    kind: /\.zip$/i.test(picked.name) ? 'zip' : 'dmg',
    sha256: sha256FromDigest(picked.digest),
  };
}

/** 资产名只取 basename，并强制是 .zip / .dmg；带路径分隔符的名字一律拒绝 */
function sanitizeAssetName(name) {
  if (typeof name !== 'string' || !name) throw new Error('更新包文件名无效');
  const base = path.basename(name);
  if (!base || base !== name || /[\\/]/.test(name) || !/\.(zip|dmg)$/i.test(base)) {
    throw new Error('更新包文件名无效');
  }
  return base;
}

function truncateNotes(body) {
  if (typeof body !== 'string') return '';
  const text = body.trim();
  return text.length > MAX_NOTES_LENGTH ? `${text.slice(0, MAX_NOTES_LENGTH)}…` : text;
}

/** 流式读取文件哈希：复用已下载文件时也要复核，不能只比大小 */
function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

function createUpdater({
  app,
  shell,
  logger,
  send = () => {},
  fetchImpl = globalThis.fetch,
  installer = null,
  userDataDir = null,
}) {
  if (typeof fetchImpl !== 'function') {
    throw new Error('当前运行环境不支持 fetch，无法检查更新');
  }

  const activeInstaller =
    installer ||
    createInstaller({
      userDataDir: userDataDir || app.getPath('userData'),
      quitImpl: () => app.quit(),
    });

  /**
   * 更新包只落在应用内部缓存目录：用户不需要也无法直接管理这个文件。
   * 启动时清掉上次残留（正常流程会由 helper 安装后删除；崩溃或强退才会留下）。
   */
  const cacheDir = path.join(app.getPath('userData'), CACHE_DIR_NAME);
  try {
    fs.rmSync(cacheDir, { recursive: true, force: true });
  } catch (error) {
    logger.warn('[updater] 清理更新缓存失败:', error.message);
  }

  /** 最近一次检查结果：下载只允许针对它，避免渲染层伪造下载地址 */
  let lastCheck = null;
  /** 正在进行的检查：并发调用共享同一请求，避免慢响应覆盖新结果 */
  let checkTask = null;
  /** 已启动安装的标记：helper 一旦落地就不能再启动第二个替换进程 */
  let installing = false;
  /** 下载中的任务：{ version, kind, sha256, filePath, tmpPath, controller, task } */
  let active = null;
  /** 最近一次下载 + 自动安装接力的完整任务：active 清空后仍可被 waitForDownload 等到 */
  let downloadTask = null;
  /** 已完成的下载：{ version, kind, sha256, filePath } */
  let downloaded = null;
  /** 最近一次下载失败的原因（供面板重开时展示） */
  let lastError = null;
  /** 上次自动安装的失败原因（helper 写入，下次启动读取） */
  let installError = activeInstaller.readInstallError();
  /** 已写入字节数，用于 update-status 的快照 */
  let received = 0;
  let total = 0;

  function emit(payload) {
    try {
      send('update-download-progress', payload);
    } catch (error) {
      // 窗口已销毁时 send 会抛错；下载本身不该因此中断
      logger.warn('[updater] 进度广播失败:', error.message);
    }
  }

  async function fetchLatestRelease() {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CHECK_TIMEOUT);
    try {
      const response = await fetchImpl(LATEST_RELEASE_URL, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'PhotoMinder-Updater',
        },
        signal: controller.signal,
      });

      // 仓库还没有任何 Release 是正常状态，不是错误
      if (response.status === 404) return null;
      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        const suffix = detail ? `：${detail.slice(0, 200)}` : '';
        throw new Error(`GitHub 返回 ${response.status}${suffix}`);
      }
      const payload = await response.json();
      if (!payload || typeof payload !== 'object') {
        throw new Error('GitHub 返回内容无法解析');
      }
      return payload;
    } catch (error) {
      if (error.name === 'AbortError')
        throw new Error('检查更新超时，请稍后重试', { cause: error });
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * asset.digest 缺失时，从 Release 里的 SHA256SUMS.txt 补齐校验和。
   * 校验和文件拿不到不是致命错误：zip 会因此失去自动安装资格，但仍可手动安装。
   */
  async function resolveChecksumFromManifest(assets, name) {
    if (!Array.isArray(assets)) return null;
    const manifest = assets.find(
      (asset) =>
        asset &&
        typeof asset.name === 'string' &&
        asset.name.toLowerCase() === CHECKSUMS_NAME.toLowerCase() &&
        isAllowedUrl(asset.browser_download_url, ALLOWED_DOWNLOAD_HOSTS)
    );
    if (!manifest) return null;
    const controller = new AbortController();
    // 与主请求同一超时：CDN 卡住时也要让「检查中…」收敛，zip 只是降级为手动安装
    const timer = setTimeout(() => controller.abort(), CHECK_TIMEOUT);
    try {
      const response = await fetchImpl(manifest.browser_download_url, {
        headers: { 'User-Agent': 'PhotoMinder-Updater' },
        signal: controller.signal,
      });
      if (!response.ok) return null;
      const text = await response.text();
      return parseChecksums(text).get(path.basename(name)) || null;
    } catch (error) {
      logger.warn('[updater] 读取校验和清单失败:', error.message);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * 检查最新 Release。
   * @returns {Promise<object>} 三种状态：available / up-to-date / no-release
   */
  async function performCheck() {
    const currentVersion = app.getVersion();
    const release = await fetchLatestRelease();

    if (!release) {
      lastCheck = { status: 'no-release', currentVersion };
      return lastCheck;
    }
    if (release.draft === true || release.prerelease === true) {
      // latest 接口通常不会返回这两类，但保留判断避免异常数据把预发布当正式版
      lastCheck = { status: 'up-to-date', currentVersion, latestVersion: release.tag_name };
      return lastCheck;
    }

    const tagName = typeof release.tag_name === 'string' ? release.tag_name : '';
    const comparison = compareVersions(tagName, currentVersion);
    if (comparison === null) {
      throw new Error(`无法识别最新版本号：${tagName || '（空）'}`);
    }

    const releaseUrl = isAllowedUrl(release.html_url, ALLOWED_PAGE_HOSTS)
      ? release.html_url
      : RELEASES_PAGE_URL;

    if (comparison <= 0) {
      lastCheck = {
        status: 'up-to-date',
        currentVersion,
        latestVersion: tagName,
        releaseUrl,
      };
      return lastCheck;
    }

    // 新一轮检查确认有可用更新：没有进行中的下载 / 安装时，旧错误不再适用
    if (!active && !installing) lastError = null;

    // 已经下过旧版本、随后又出现了更新版本：清掉旧状态与旧缓存包，
    // 否则会残留一个永远不会被安装的安装包。
    if (downloaded && downloaded.version !== tagName) {
      const stalePath = downloaded.filePath;
      downloaded = null;
      lastError = null;
      try {
        await fs.promises.unlink(stalePath);
      } catch (error) {
        if (error.code !== 'ENOENT') logger.warn('[updater] 删除旧缓存包失败:', error.message);
      }
    }

    const asset = pickUpdateAsset(release.assets, tagName);
    if (asset && !asset.sha256) {
      asset.sha256 = await resolveChecksumFromManifest(release.assets, asset.name);
    }

    lastCheck = {
      status: 'available',
      currentVersion,
      latestVersion: tagName,
      releaseName: typeof release.name === 'string' && release.name ? release.name : tagName,
      releaseNotes: truncateNotes(release.body),
      releaseUrl,
      publishedAt: typeof release.published_at === 'string' ? release.published_at : undefined,
      asset,
    };
    return lastCheck;
  }

  /**
   * 并发检查共用一次请求：启动后的静默检查与用户手动检查可能重叠，
   * 若各发一次请求，较慢的旧响应会把新结果覆盖回去。
   */
  function checkForUpdates() {
    if (checkTask) return checkTask;
    const task = performCheck();
    checkTask = task;
    const clear = () => {
      if (checkTask === task) checkTask = null;
    };
    task.then(clear, clear);
    return task;
  }

  function getDownloadState() {
    const state = active
      ? 'downloading'
      : installing
        ? 'installing'
        : lastError
          ? 'error'
          : downloaded
            ? 'done'
            : 'idle';
    const percent = total > 0 ? Math.min(100, Math.round((received / total) * 100)) : 0;
    // 不把本机缓存路径回传给渲染层：安装包生命周期完全由主进程掌握
    return {
      state,
      version: active?.version ?? downloaded?.version ?? lastCheck?.latestVersion ?? null,
      kind: active?.kind ?? downloaded?.kind ?? null,
      percent,
      received,
      total,
      error: lastError ?? undefined,
    };
  }

  function getStatus() {
    return {
      currentVersion: app.getVersion(),
      latest: lastCheck,
      download: getDownloadState(),
      installError: installError ?? undefined,
    };
  }

  /** 下载完成时清除上次的安装失败记录：那次失败已被新下载覆盖 */
  function clearInstallErrorQuietly() {
    if (!installError) return;
    try {
      activeInstaller.clearInstallError();
      installError = null;
    } catch (error) {
      logger.warn('[updater] 清除安装失败记录失败:', error.message);
    }
  }

  async function writeStreamToFile(response, tmpPath, version, expectedSize, expectedSha256) {
    const handle = await fs.promises.open(tmpPath, 'w');
    try {
      const body = response.body;
      if (!body) throw new Error('更新包下载失败：响应没有内容');

      const hash = crypto.createHash('sha256');
      const contentLength = Number(response.headers?.get?.('content-length'));
      total = Number.isFinite(contentLength) && contentLength > 0 ? contentLength : expectedSize;
      received = 0;
      emit({ phase: 'downloading', version, percent: 0, received: 0, total });
      // 有的 CDN 不返回 content-length：此时按 asset.size 展示，仍以写入字节数收尾校验
      total = total > 0 ? total : 0;

      const reader = body.getReader();
      try {
        for (;;) {
          // eslint-disable-next-line no-await-in-loop
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            hash.update(value);
            // eslint-disable-next-line no-await-in-loop
            await handle.write(value);
            received += value.byteLength;
            const percent = total > 0 ? Math.min(99, Math.round((received / total) * 100)) : 0;
            emit({ phase: 'downloading', version, percent, received, total });
          }
        }
      } finally {
        reader.releaseLock?.();
      }

      if (total > 0 && received !== total) {
        throw new Error(`更新包不完整（已下载 ${received} 字节，应为 ${total} 字节）`);
      }
      if (expectedSha256) {
        const actual = hash.digest('hex');
        if (actual !== expectedSha256) {
          throw new Error('更新包校验和不匹配，已丢弃该文件');
        }
      }
      return received;
    } finally {
      await handle.close();
    }
  }

  async function runDownload(entry, target) {
    const { version, kind, sha256, filePath, tmpPath, controller } = entry;

    // 上次已经下过同版本、大小一致的包：复核哈希后复用，避免重复消耗流量
    if (target.size > 0) {
      try {
        const info = await fs.promises.stat(filePath);
        if (info.isFile() && info.size === target.size) {
          const actual = sha256 ? await sha256File(filePath) : null;
          if (!sha256 || actual === sha256) {
            downloaded = { version, kind, sha256, filePath };
            lastError = null;
            clearInstallErrorQuietly();
            received = target.size;
            total = target.size;
            emit({
              phase: 'done',
              version,
              kind,
              percent: 100,
              received: target.size,
              total: target.size,
            });
            if (active === entry) active = null;
            return { version, filePath, reused: true };
          }
          // 大小相同但内容变了：删掉重下，不能把可疑文件当成「已下载」
          await fs.promises.unlink(filePath);
        }
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        // 不存在就正常下载
      }
    }

    try {
      const response = await fetchImpl(target.url, {
        headers: { 'User-Agent': 'PhotoMinder-Updater' },
        signal: controller.signal,
        redirect: 'follow',
      });
      if (!response.ok) {
        throw new Error(`下载更新包失败（HTTP ${response.status}）`);
      }
      // 跟随 302 后要再校验最终地址，避免被重定向到白名单之外的站点
      if (response.url && !isAllowedUrl(response.url, ALLOWED_DOWNLOAD_HOSTS)) {
        throw new Error('更新包地址不在允许的下载来源内');
      }

      await writeStreamToFile(response, tmpPath, version, target.size, sha256);
      await fs.promises.rename(tmpPath, filePath);
      downloaded = { version, kind, sha256, filePath };
      lastError = null;
      clearInstallErrorQuietly();
      emit({ phase: 'done', version, kind, percent: 100, received, total });
      logger.info(`[updater] 更新包已下载到内部缓存: ${filePath}`);
      return { version, filePath, reused: false };
    } catch (error) {
      // 取消与失败都不留下半截文件：否则下次会误以为「已经下过」
      try {
        await fs.promises.unlink(tmpPath);
      } catch {
        // 文件没创建或已被清理
      }
      if (error.name === 'AbortError') {
        emit({ phase: 'cancelled', version, percent: 0, received, total });
        logger.info('[updater] 用户取消下载更新包');
        return null;
      }
      lastError = error.message || '下载更新包失败';
      emit({ phase: 'error', version, percent: 0, received, total, message: lastError });
      logger.warn('[updater] 下载更新包失败:', lastError);
      throw error;
    } finally {
      if (active === entry) active = null;
    }
  }

  /**
   * 开始一键更新。同步完成参数校验并立刻返回，真正的下载在后台进行，
   * 进度通过 update-download-progress 广播；下载并校验通过后自动接力安装，
   * 不需要用户再点第二次。只有带校验和的 zip 支持直接更新，其余资产请走发布页。
   */
  function startDownload() {
    if (installing) throw new Error('更新正在安装中，应用即将退出');
    if (active) throw new Error('更新包正在下载中');
    if (!lastCheck || lastCheck.status !== 'available') {
      throw new Error('没有可下载的更新，请先检查更新');
    }
    if (!lastCheck.asset) {
      throw new Error('该版本没有提供更新包，请前往发布页下载');
    }
    if (!isDirectUpdateAsset(lastCheck.asset)) {
      throw new Error('该版本不支持应用内直接更新，请前往发布页下载');
    }

    lastError = null;
    received = 0;
    total = lastCheck.asset.size;
    const version = lastCheck.latestVersion;
    const fileName = sanitizeAssetName(lastCheck.asset.name);
    const filePath = path.join(cacheDir, fileName);
    fs.mkdirSync(cacheDir, { recursive: true });

    // 先登记 active 再启动任务：这样随后的取消 / 状态查询都能拿到同一个任务
    const entry = {
      version,
      kind: lastCheck.asset.kind,
      sha256: lastCheck.asset.sha256,
      filePath,
      tmpPath: `${filePath}.download`,
      controller: new AbortController(),
      task: null,
    };
    active = entry;
    entry.task = (async () => {
      let result;
      try {
        result = await runDownload(entry, lastCheck.asset);
      } catch {
        // 下载失败已由 runDownload 记录并广播，这里不再重复处理
        return;
      }
      if (!result) return;
      // 下载和校验在同一条链路完成：校验通过立即接力安装，应用随后退出重启
      try {
        installUpdate();
      } catch (error) {
        downloaded = null;
        await fs.promises.unlink(filePath).catch(() => {});
        lastError = error.message || '启动更新失败';
        emit({ phase: 'error', version, percent: 0, received, total, message: lastError });
        logger.warn('[updater] 启动自动安装失败:', lastError);
      }
    })();
    downloadTask = entry.task;
    return { started: true };
  }

  /** 等待当前下载与自动安装接力结束（测试与退出清理用）；没有任务时立即返回 */
  async function waitForDownload() {
    const task = downloadTask;
    if (task) {
      try {
        await task;
      } catch {
        // 失败已记录，等待方只关心「结束了」
      }
    }
  }

  /** 取消下载：中止请求并等清理完成，返回是否真的取消了一个任务 */
  async function cancelDownload() {
    if (!active) return { cancelled: false };
    active.controller.abort();
    await waitForDownload();
    return { cancelled: true };
  }

  /**
   * 安装更新：校验下载状态后交给 helper 落地。
   * 只有带有效校验和的 zip 能自动安装；DMG 或无校验和的包不走这里。
   */
  function installUpdate() {
    if (installing) throw new Error('更新正在安装中，应用即将退出');
    if (active) throw new Error('更新包正在下载中，请等待完成');
    if (!downloaded) throw new Error('尚未下载更新包');
    if (downloaded.kind !== 'zip') {
      throw new Error('当前更新包不支持自动安装，请前往发布页下载');
    }
    if (!downloaded.sha256) {
      throw new Error('更新包缺少校验和，为安全起见不允许自动安装');
    }
    installing = true;
    try {
      const result = activeInstaller.install({
        zipPath: downloaded.filePath,
        version: downloaded.version,
      });
      emit({
        phase: 'installing',
        version: downloaded.version,
        kind: 'zip',
        percent: 100,
        received: total || received,
        total: total || received,
      });
      logger.info(`[updater] 已启动自动安装: ${downloaded.filePath}`);
      return result;
    } catch (error) {
      installing = false;
      throw error;
    }
  }

  async function openReleasePage() {
    const url =
      lastCheck && isAllowedUrl(lastCheck.releaseUrl, ALLOWED_PAGE_HOSTS)
        ? lastCheck.releaseUrl
        : RELEASES_PAGE_URL;
    await shell.openExternal(url);
    return true;
  }

  /** 应用退出前调用：中止未完成的下载，避免留下 .download 残留 */
  async function dispose() {
    if (active) {
      active.controller.abort();
      await waitForDownload();
    }
  }

  function registerUpdaterIpc({ handle, ok }) {
    handle('update-check', async () => ok(await checkForUpdates()));
    handle('update-status', async () => ok(getStatus()));
    handle('update-download', async () => ok(startDownload()));
    handle('update-cancel-download', async () => ok(await cancelDownload()));
    handle('update-open-release', async () => ok(await openReleasePage()));
  }

  return {
    registerUpdaterIpc,
    checkForUpdates,
    startDownload,
    cancelDownload,
    waitForDownload,
    getStatus,
    getDownloadState,
    installUpdate,
    openReleasePage,
    dispose,
  };
}

module.exports = {
  CACHE_DIR_NAME,
  CHECKSUMS_NAME,
  isDirectUpdateAsset,
  createUpdater,
  compareVersions,
  parseVersion,
  parseChecksums,
  sha256FromDigest,
  pickUpdateAsset,
  sanitizeAssetName,
};
