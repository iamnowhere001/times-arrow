/**
 * v0.6.3：更新检查与更新包下载。
 *
 * 这里的重点是「不联网也要能验证」：所有请求都由注入的 fetchImpl 打桩，
 * 但仍走真实的 updater 代码路径（版本比较 / 资产筛选 / 写盘 / 取消 / 校验）。
 *
 * 运行：npm run test:main
 */
const fs = require('fs');
const path = require('path');
const {
  createUpdater,
  compareVersions,
  parseChecksums,
  pickUpdateAsset,
  sanitizeAssetName,
  sha256FromDigest,
} = require('../../electron/main/updater.cjs');
const crypto = require('crypto');
const { createChecker, tempDir } = require('./harness.cjs');

const { check, section, summary } = createChecker();

const RELEASE_URL = 'https://github.com/iamnowhere001/times-arrow/releases/tag/v0.6.3';
const ASSET_URL =
  'https://github.com/iamnowhere001/times-arrow/releases/download/v0.6.3/PhotoMinder-0.6.3-arm64.dmg';
const ASSET_BYTES = Buffer.from('dmg-bytes');
const ASSET_SHA256 = crypto.createHash('sha256').update(ASSET_BYTES).digest('hex');

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function makeRelease(overrides = {}) {
  return {
    tag_name: 'v0.6.3',
    name: 'v0.6.3',
    body: '更新说明：修复了一些问题。',
    html_url: RELEASE_URL,
    published_at: '2026-11-20T00:00:00Z',
    draft: false,
    prerelease: false,
    assets: [
      {
        name: 'PhotoMinder-0.6.3-arm64.dmg',
        size: ASSET_BYTES.length,
        browser_download_url: ASSET_URL,
        digest: `sha256:${ASSET_SHA256}`,
      },
    ],
    ...overrides,
  };
}

function makeHarness({ fetchImpl, version = '0.6.2', installer = null }) {
  const downloads = tempDir('pm-updates-');
  const events = [];
  const opened = [];
  const installCalls = [];
  const activeInstaller = installer || {
    readInstallError: () => null,
    clearInstallError() {},
    install: (params) => {
      installCalls.push(params);
      return {
        started: true,
        appPath: '/Applications/PhotoMinder.app',
        helperPath: '/tmp/install.sh',
      };
    },
  };
  const updater = createUpdater({
    app: {
      getVersion: () => version,
      getPath: () => downloads,
      quit() {},
    },
    shell: {
      openPath: async (p) => {
        opened.push(p);
        return '';
      },
      showItemInFolder: (p) => {
        opened.push(p);
      },
      openExternal: async (url) => {
        opened.push(url);
      },
    },
    logger: { info() {}, warn() {} },
    send: (channel, payload) => events.push({ channel, payload }),
    fetchImpl,
    installer: activeInstaller,
  });
  return { updater, downloads, events, opened, installCalls };
}

async function main() {
  section('1. 版本比较');
  check('v 前缀与补零', compareVersions('v0.6.3', '0.6.3') === 0);
  check('更高版本返回 1', compareVersions('v0.6.3', '0.6.2') === 1);
  check('更低版本返回 -1', compareVersions('0.6.2', 'v0.6.3') === -1);
  check('位数不同按数字比较', compareVersions('0.10.0', '0.9.9') === 1);
  check('非法版本返回 null', compareVersions('latest', '0.6.2') === null);

  section('2. 发现新版本并筛选 arm64 DMG');
  {
    const { updater } = makeHarness({
      fetchImpl: async () => jsonResponse(makeRelease()),
    });
    const result = await updater.checkForUpdates();
    check('状态为 available', result.status === 'available', JSON.stringify(result));
    check('当前版本来自 app.getVersion', result.currentVersion === '0.6.2');
    check('最新版本为 tag', result.latestVersion === 'v0.6.3');
    check('选中 arm64 资产', result.asset?.name === 'PhotoMinder-0.6.3-arm64.dmg');
    check('更新说明被回传', result.releaseNotes.includes('修复'));
    check('发布页 URL 已校验', result.releaseUrl === RELEASE_URL);
  }

  section('3. 已是最新 / 仓库无 Release');
  {
    const { updater } = makeHarness({
      fetchImpl: async () => jsonResponse(makeRelease({ tag_name: 'v0.6.2' })),
    });
    const result = await updater.checkForUpdates();
    check('同版本为 up-to-date', result.status === 'up-to-date', JSON.stringify(result));
  }
  {
    const { updater } = makeHarness({
      fetchImpl: async () => jsonResponse({ message: 'Not Found' }, 404),
    });
    const result = await updater.checkForUpdates();
    check('404 视为 no-release', result.status === 'no-release', JSON.stringify(result));
  }

  section('4. 资产地址白名单');
  {
    const { updater } = makeHarness({
      fetchImpl: async () =>
        jsonResponse(
          makeRelease({
            assets: [
              {
                name: 'PhotoMinder-0.6.3-arm64.dmg',
                size: 9,
                browser_download_url: 'http://evil.example.com/x.dmg',
              },
            ],
          })
        ),
    });
    const result = await updater.checkForUpdates();
    check('非 https / 非白名单资产被忽略', result.asset === null, JSON.stringify(result.asset));
  }
  check(
    '文件名拒绝路径分隔符',
    (() => {
      try {
        sanitizeAssetName('../evil.dmg');
        return false;
      } catch {
        return true;
      }
    })()
  );
  check(
    '正常文件名可通过',
    sanitizeAssetName('PhotoMinder-0.6.3-arm64.dmg') === 'PhotoMinder-0.6.3-arm64.dmg'
  );
  check(
    '文件名拒绝反斜杠',
    (() => {
      try {
        sanitizeAssetName('evil\\name.dmg');
        return false;
      } catch {
        return true;
      }
    })()
  );

  section('5. 下载 / 进度 / 复用');
  {
    let assetFetches = 0;
    let latestTag = 'v0.6.3';
    const { updater, downloads, events, opened } = makeHarness({
      fetchImpl: async (url) => {
        if (url === ASSET_URL) {
          assetFetches += 1;
          return new Response(ASSET_BYTES, {
            status: 200,
            headers: { 'content-length': String(ASSET_BYTES.length) },
          });
        }
        return jsonResponse(makeRelease({ tag_name: latestTag }));
      },
    });

    await updater.checkForUpdates();
    updater.startDownload();
    await updater.waitForDownload();

    const filePath = path.join(downloads, 'PhotoMinder-0.6.3-arm64.dmg');
    check('文件已落盘', fs.existsSync(filePath));
    check('内容正确', fs.readFileSync(filePath).equals(ASSET_BYTES));
    check('没有残留 .download', !fs.existsSync(`${filePath}.download`));
    check(
      '收到 done 进度',
      events.some((e) => e.payload.phase === 'done' && e.payload.percent === 100),
      JSON.stringify(events.map((e) => e.payload.phase))
    );
    check('状态变为 done', updater.getDownloadState().state === 'done');

    await updater.openDownloaded();
    check('打开的是内部记录的路径', opened[0] === filePath);

    updater.startDownload();
    await updater.waitForDownload();
    check('同大小已存在时复用，不重复下载', assetFetches === 1, String(assetFetches));

    latestTag = 'v0.6.4';
    await updater.checkForUpdates();
    check('出现更新版本时清空旧下载状态', updater.getDownloadState().state === 'idle');
  }

  section('6. 取消下载会清理半截文件');
  {
    const controllerRef = { signal: null };
    const { updater, downloads, events } = makeHarness({
      fetchImpl: async (url, options) => {
        if (url === ASSET_URL) {
          controllerRef.signal = options.signal;
          const stream = new ReadableStream({
            start(controller) {
              controller.enqueue(new Uint8Array([1, 2, 3]));
              options.signal.addEventListener('abort', () => {
                const error = new Error('aborted');
                error.name = 'AbortError';
                controller.error(error);
              });
            },
          });
          return new Response(stream, {
            status: 200,
            headers: { 'content-length': '100' },
          });
        }
        return jsonResponse(makeRelease());
      },
    });

    await updater.checkForUpdates();
    updater.startDownload();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const cancelled = await updater.cancelDownload();
    await updater.waitForDownload();

    const filePath = path.join(downloads, 'PhotoMinder-0.6.3-arm64.dmg');
    check('取消返回 true', cancelled.cancelled === true, JSON.stringify(cancelled));
    check('取消信号已发出', controllerRef.signal?.aborted === true);
    check('没有最终文件', !fs.existsSync(filePath));
    check('没有临时文件', !fs.existsSync(`${filePath}.download`));
    check(
      '收到 cancelled 事件',
      events.some((e) => e.payload.phase === 'cancelled'),
      JSON.stringify(events.map((e) => e.payload.phase))
    );
  }

  section('7. 大小校验与打开守卫');
  {
    const { updater, downloads, events } = makeHarness({
      fetchImpl: async (url) => {
        if (url === ASSET_URL) {
          return new Response(Buffer.from('abc'), {
            status: 200,
            headers: { 'content-length': '100' },
          });
        }
        return jsonResponse(makeRelease());
      },
    });
    await updater.checkForUpdates();
    updater.startDownload();
    await updater.waitForDownload();

    const filePath = path.join(downloads, 'PhotoMinder-0.6.3-arm64.dmg');
    check('大小不符不落盘', !fs.existsSync(filePath));
    check('临时文件已删除', !fs.existsSync(`${filePath}.download`));
    check(
      '收到 error 事件',
      events.some((e) => e.payload.phase === 'error' && e.payload.message.includes('不完整')),
      JSON.stringify(events.map((e) => e.payload.phase))
    );
  }
  {
    const { updater } = makeHarness({
      fetchImpl: async () => jsonResponse(makeRelease()),
    });
    let rejected = false;
    try {
      await updater.openDownloaded();
    } catch {
      rejected = true;
    }
    check('未下载时打开会被拒绝', rejected);
  }

  section('8. 打开发布页只允许 GitHub');
  {
    const { updater, opened } = makeHarness({
      fetchImpl: async () => jsonResponse(makeRelease()),
    });
    await updater.checkForUpdates();
    await updater.openReleasePage();
    check('打开的是 release 页面', opened.includes(RELEASE_URL), JSON.stringify(opened));
  }

  section('9. 校验和解析');
  {
    const otherHash = 'b'.repeat(64);
    const map = parseChecksums(
      `${ASSET_SHA256}  PhotoMinder-0.6.3-arm64.zip\n` +
        `${otherHash} *PhotoMinder-0.6.3-arm64.dmg\n` +
        `not-a-hash  ignored.zip\n` +
        `\n`
    );
    check('标准两空格格式', map.get('PhotoMinder-0.6.3-arm64.zip') === ASSET_SHA256);
    check('星号前缀格式', map.get('PhotoMinder-0.6.3-arm64.dmg') === otherHash);
    check('非法行被忽略', !map.has('ignored.zip'));
    check('digest 只接受规范 sha256', sha256FromDigest(`sha256:${ASSET_SHA256}`) === ASSET_SHA256);
    check('digest 拒绝非 hex', sha256FromDigest('sha256:xyz') === null);
    check('digest 拒绝别的算法', sha256FromDigest('md5:abc') === null);
  }

  section('10. zip 优先与降级');
  {
    const assets = [
      {
        name: 'PhotoMinder-0.6.3-arm64.dmg',
        size: 10,
        browser_download_url: ASSET_URL,
        digest: `sha256:${ASSET_SHA256}`,
      },
      {
        name: 'PhotoMinder-0.6.3-arm64.zip',
        size: 20,
        browser_download_url: ASSET_URL.replace('.dmg', '.zip'),
      },
    ];
    const picked = pickUpdateAsset(assets, 'v0.6.3');
    check(
      'zip 优先于 dmg',
      picked.kind === 'zip' && picked.name.endsWith('.zip'),
      JSON.stringify(picked)
    );
    check('无 digest 时 sha256 为 null', picked.sha256 === null);
    const onlyDmg = pickUpdateAsset([assets[0]], 'v0.6.3');
    check('只有 dmg 时降级', onlyDmg.kind === 'dmg');
    check(
      '非 arm64 资产不被优先',
      pickUpdateAsset(
        [
          { name: 'PhotoMinder-0.6.3-x64.zip', size: 1, browser_download_url: ASSET_URL },
          assets[0],
        ],
        'v0.6.3'
      ).kind === 'dmg'
    );
  }

  section('11. 校验和清单补齐');
  {
    const manifestUrl =
      'https://github.com/iamnowhere001/times-arrow/releases/download/v0.6.3/SHA256SUMS.txt';
    const release = makeRelease({
      assets: [
        {
          name: 'PhotoMinder-0.6.3-arm64.zip',
          size: ASSET_BYTES.length,
          browser_download_url: ASSET_URL.replace('.dmg', '.zip'),
        },
        { name: 'SHA256SUMS.txt', size: 100, browser_download_url: manifestUrl },
      ],
    });
    const { updater } = makeHarness({
      fetchImpl: async (url) => {
        if (url === manifestUrl) {
          return new Response(`${ASSET_SHA256}  PhotoMinder-0.6.3-arm64.zip\n`, {
            status: 200,
          });
        }
        return jsonResponse(release);
      },
    });
    const result = await updater.checkForUpdates();
    check('从清单补齐 sha256', result.asset.sha256 === ASSET_SHA256, JSON.stringify(result.asset));
  }
  {
    const { updater } = makeHarness({
      fetchImpl: async () => jsonResponse(makeRelease()),
    });
    const result = await updater.checkForUpdates();
    check('清单缺失不阻断检查', result.status === 'available' && result.asset.kind === 'dmg');
  }
  {
    const manifestUrl =
      'https://github.com/iamnowhere001/times-arrow/releases/download/v0.6.3/SHA256SUMS.txt';
    const release = makeRelease({
      assets: [
        {
          name: 'PhotoMinder-0.6.3-arm64.zip',
          size: ASSET_BYTES.length,
          browser_download_url: ASSET_URL.replace('.dmg', '.zip'),
        },
        { name: 'SHA256SUMS.txt', size: 100, browser_download_url: manifestUrl },
      ],
    });
    let hasSignal = false;
    const { updater } = makeHarness({
      fetchImpl: async (url, options) => {
        if (url === manifestUrl) {
          hasSignal = options.signal instanceof AbortSignal;
          throw new Error('清单请求失败');
        }
        return jsonResponse(release);
      },
    });
    const result = await updater.checkForUpdates();
    check('清单请求带超时信号', hasSignal);
    check('清单失败不阻断检查', result.status === 'available' && result.asset?.sha256 === null);
  }

  section('12. 下载时校验哈希');
  {
    const zipName = 'PhotoMinder-0.6.3-arm64.zip';
    const zipUrl = ASSET_URL.replace('.dmg', '.zip');
    const release = makeRelease({
      assets: [
        {
          name: zipName,
          size: ASSET_BYTES.length,
          browser_download_url: zipUrl,
          digest: `sha256:${ASSET_SHA256}`,
        },
      ],
    });
    const { updater, downloads, events } = makeHarness({
      fetchImpl: async (url) => {
        if (url === zipUrl) {
          return new Response(ASSET_BYTES, {
            status: 200,
            headers: { 'content-length': String(ASSET_BYTES.length) },
          });
        }
        return jsonResponse(release);
      },
    });
    await updater.checkForUpdates();
    updater.startDownload();
    await updater.waitForDownload();
    const filePath = path.join(downloads, zipName);
    check('哈希匹配时落盘', fs.existsSync(filePath));
    check('状态为 done', updater.getDownloadState().state === 'done');
    check('下载状态带 kind', updater.getDownloadState().kind === 'zip');
    check(
      'done 事件带 kind',
      events.some((e) => e.payload.phase === 'done' && e.payload.kind === 'zip')
    );

    const installResult = updater.installUpdate();
    check('可安装 zip 交给 helper', installResult.started === true);
  }
  {
    // 内容被换掉但大小不变：只有哈希能发现
    const zipName = 'PhotoMinder-0.6.3-arm64.zip';
    const zipUrl = ASSET_URL.replace('.dmg', '.zip');
    const wrongDigest = crypto.createHash('sha256').update('tampered').digest('hex');
    const release = makeRelease({
      assets: [
        {
          name: zipName,
          size: ASSET_BYTES.length,
          browser_download_url: zipUrl,
          digest: `sha256:${wrongDigest}`,
        },
      ],
    });
    const { updater, downloads, events } = makeHarness({
      fetchImpl: async (url) => {
        if (url === zipUrl) {
          return new Response(ASSET_BYTES, {
            status: 200,
            headers: { 'content-length': String(ASSET_BYTES.length) },
          });
        }
        return jsonResponse(release);
      },
    });
    await updater.checkForUpdates();
    updater.startDownload();
    await updater.waitForDownload();
    check('哈希不符不落盘', !fs.existsSync(path.join(downloads, zipName)));
    check(
      '报出校验和错误',
      events.some((e) => e.payload.phase === 'error' && e.payload.message.includes('校验和')),
      JSON.stringify(events.map((e) => e.payload))
    );
    let rejected = false;
    try {
      updater.installUpdate();
    } catch {
      rejected = true;
    }
    check('未下载成功时不能安装', rejected);
  }

  section('13. 安装守卫');
  {
    const { updater, installCalls } = makeHarness({
      fetchImpl: async () => jsonResponse(makeRelease()),
    });
    let rejected = false;
    try {
      updater.installUpdate();
    } catch {
      rejected = true;
    }
    check('未下载时拒绝安装', rejected && installCalls.length === 0);
  }
  {
    const { updater, installCalls } = makeHarness({
      fetchImpl: async (url) => {
        if (url === ASSET_URL) {
          return new Response(ASSET_BYTES, {
            status: 200,
            headers: { 'content-length': String(ASSET_BYTES.length) },
          });
        }
        return jsonResponse(makeRelease());
      },
    });
    await updater.checkForUpdates();
    updater.startDownload();
    await updater.waitForDownload();
    let rejected = false;
    try {
      updater.installUpdate();
    } catch {
      rejected = true;
    }
    check('dmg 不允许自动安装', rejected && installCalls.length === 0);
  }
  {
    // zip 但没有校验和：仍可下载供手动打开，但不允许自动安装
    const zipName = 'PhotoMinder-0.6.3-arm64.zip';
    const zipUrl = ASSET_URL.replace('.dmg', '.zip');
    const release = makeRelease({
      assets: [
        {
          name: zipName,
          size: ASSET_BYTES.length,
          browser_download_url: zipUrl,
        },
      ],
    });
    const { updater, installCalls } = makeHarness({
      fetchImpl: async (url) => {
        if (url === zipUrl) {
          return new Response(ASSET_BYTES, {
            status: 200,
            headers: { 'content-length': String(ASSET_BYTES.length) },
          });
        }
        return jsonResponse(release);
      },
    });
    await updater.checkForUpdates();
    updater.startDownload();
    await updater.waitForDownload();
    check('无校验和时仍可下载', updater.getDownloadState().state === 'done');
    let rejected = false;
    try {
      updater.installUpdate();
    } catch {
      rejected = true;
    }
    check('无校验和时拒绝自动安装', rejected && installCalls.length === 0);
  }

  section('14. 安装失败在下次启动可见');
  {
    const errorText = '替换应用失败，已尝试回滚';
    const installer = {
      readInstallError: () => errorText,
      clearInstallError() {},
      install: () => ({ started: true }),
    };
    const { updater } = makeHarness({
      fetchImpl: async () => jsonResponse(makeRelease()),
      installer,
    });
    const status = updater.getStatus();
    check('状态里带回安装错误', status.installError === errorText, JSON.stringify(status));
  }

  section('15. 并发检查共用一次请求');
  {
    let apiFetches = 0;
    const { updater } = makeHarness({
      fetchImpl: async () => {
        apiFetches += 1;
        await new Promise((resolve) => setTimeout(resolve, 20));
        return jsonResponse(makeRelease());
      },
    });
    const [first, second] = await Promise.all([
      updater.checkForUpdates(),
      updater.checkForUpdates(),
    ]);
    check('两次并发调用只请求一次', apiFetches === 1, String(apiFetches));
    check('两次调用拿到同一结果', first === second);
    await updater.checkForUpdates();
    check('结束后可以再次检查', apiFetches === 2, String(apiFetches));
  }
  {
    let attempts = 0;
    const { updater } = makeHarness({
      fetchImpl: async () => {
        attempts += 1;
        throw new Error('网络不可用');
      },
    });
    await Promise.allSettled([updater.checkForUpdates(), updater.checkForUpdates()]);
    check('失败时并发调用也只请求一次', attempts === 1, String(attempts));
    await updater.checkForUpdates().catch(() => {});
    check('失败结束后允许重试', attempts === 2, String(attempts));
  }

  section('16. 重复安装不会启动第二个 helper');
  {
    const zipName = 'PhotoMinder-0.6.3-arm64.zip';
    const zipUrl = ASSET_URL.replace('.dmg', '.zip');
    const release = makeRelease({
      assets: [
        {
          name: zipName,
          size: ASSET_BYTES.length,
          browser_download_url: zipUrl,
          digest: `sha256:${ASSET_SHA256}`,
        },
      ],
    });
    const { updater, installCalls } = makeHarness({
      fetchImpl: async (url) => {
        if (url === zipUrl) {
          return new Response(ASSET_BYTES, { status: 200 });
        }
        return jsonResponse(release);
      },
    });
    await updater.checkForUpdates();
    updater.startDownload();
    await updater.waitForDownload();

    let message = '';
    updater.installUpdate();
    try {
      updater.installUpdate();
    } catch (error) {
      message = error.message;
    }
    check('第二次安装被拒绝', message.includes('正在安装中'), message);
    check('helper 只启动一次', installCalls.length === 1, String(installCalls.length));
  }

  process.exitCode = summary();
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
