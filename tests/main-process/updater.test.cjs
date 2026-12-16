/**
 * v0.6.3：更新检查与一键直接更新（2026-12-16 收敛）。
 *
 * 这里的重点是「不联网也要能验证」：所有请求都由注入的 fetchImpl 打桩，
 * 但仍走真实的 updater 代码路径（版本比较 / 资产筛选 / 写盘 / 取消 / 校验 /
 * 下载完成自动接力安装）。
 *
 * 运行：npm run test:main
 */
const fs = require('fs');
const path = require('path');
const {
  CACHE_DIR_NAME,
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
const ZIP_URL = ASSET_URL.replace('.dmg', '.zip');
const ZIP_NAME = 'PhotoMinder-0.6.3-arm64.zip';
const ASSET_BYTES = Buffer.from('zip-bytes');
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

/** 可应用内直接更新的 .app.zip；默认带 GitHub asset.digest */
function makeZipRelease(overrides = {}, { digest = true } = {}) {
  const asset = {
    name: ZIP_NAME,
    size: ASSET_BYTES.length,
    browser_download_url: ZIP_URL,
    ...(digest ? { digest: `sha256:${ASSET_SHA256}` } : {}),
  };
  return makeRelease({ assets: [asset], ...overrides });
}

function makeHarness({ fetchImpl, version = '0.6.2', installer = null }) {
  const userData = tempDir('pm-updates-');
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
      getPath: () => userData,
      quit() {},
    },
    shell: {
      openExternal: async (url) => {
        opened.push(url);
      },
    },
    logger: { info() {}, warn() {} },
    send: (channel, payload) => events.push({ channel, payload }),
    fetchImpl,
    installer: activeInstaller,
  });
  return { updater, userData, events, opened, installCalls };
}

function cachedPathOf(userData) {
  return path.join(userData, CACHE_DIR_NAME, ZIP_NAME);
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

  section('5. 下载落到内部缓存并自动接力安装');
  {
    const { updater, userData, events, installCalls } = makeHarness({
      fetchImpl: async (url) => {
        if (url === ZIP_URL) {
          return new Response(ASSET_BYTES, {
            status: 200,
            headers: { 'content-length': String(ASSET_BYTES.length) },
          });
        }
        return jsonResponse(makeZipRelease());
      },
    });

    await updater.checkForUpdates();
    updater.startDownload();
    await updater.waitForDownload();

    const cachedPath = cachedPathOf(userData);
    check('缓存目录内已落盘', fs.existsSync(cachedPath));
    check('不再落到用户目录根部', !fs.existsSync(path.join(userData, ZIP_NAME)));
    check('内容正确', fs.readFileSync(cachedPath).equals(ASSET_BYTES));
    check('没有残留 .download', !fs.existsSync(`${cachedPath}.download`));
    check(
      '收到 done 进度',
      events.some((e) => e.payload.phase === 'done' && e.payload.percent === 100),
      JSON.stringify(events.map((e) => e.payload.phase))
    );
    check(
      '收到 installing 进度',
      events.some((e) => e.payload.phase === 'installing'),
      JSON.stringify(events.map((e) => e.payload.phase))
    );
    check(
      '下载完成立即自动启动安装，无需二次点击',
      installCalls.length === 1,
      String(installCalls.length)
    );
    check('传给 helper 的是内部缓存路径', installCalls[0]?.zipPath === cachedPath);
    check('传入版本号', installCalls[0]?.version === 'v0.6.3');
    check('状态为 installing', updater.getDownloadState().state === 'installing');
    const state = updater.getDownloadState();
    check('下载状态不回传本地路径', !Object.prototype.hasOwnProperty.call(state, 'filePath'));
    const progressPayload = events.find((e) => e.payload.phase === 'downloading')?.payload;
    check('进度事件不带本地路径', progressPayload && !('filePath' in progressPayload));
  }

  section('6. 已有同大小缓存包时复核哈希后复用');
  {
    let assetFetches = 0;
    const { updater, userData, installCalls } = makeHarness({
      fetchImpl: async (url) => {
        if (url === ZIP_URL) {
          assetFetches += 1;
          return new Response(ASSET_BYTES, { status: 200 });
        }
        return jsonResponse(makeZipRelease());
      },
    });
    const cacheDir = path.join(userData, CACHE_DIR_NAME);
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(path.join(cacheDir, ZIP_NAME), ASSET_BYTES);

    await updater.checkForUpdates();
    updater.startDownload();
    await updater.waitForDownload();
    check('不重复下载', assetFetches === 0, String(assetFetches));
    check('复用后同样自动安装', installCalls.length === 1, String(installCalls.length));
  }

  section('7. 取消下载会清理半截文件');
  {
    const controllerRef = { signal: null };
    const { updater, userData, events, installCalls } = makeHarness({
      fetchImpl: async (url, options) => {
        if (url === ZIP_URL) {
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
        return jsonResponse(makeZipRelease());
      },
    });

    await updater.checkForUpdates();
    updater.startDownload();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const cancelled = await updater.cancelDownload();
    await updater.waitForDownload();

    const cachedPath = cachedPathOf(userData);
    check('取消返回 true', cancelled.cancelled === true, JSON.stringify(cancelled));
    check('取消信号已发出', controllerRef.signal?.aborted === true);
    check('没有最终文件', !fs.existsSync(cachedPath));
    check('没有临时文件', !fs.existsSync(`${cachedPath}.download`));
    check('取消后不会启动安装', installCalls.length === 0);
    check(
      '收到 cancelled 事件',
      events.some((e) => e.payload.phase === 'cancelled'),
      JSON.stringify(events.map((e) => e.payload.phase))
    );
  }

  section('8. 大小校验与安装守卫');
  {
    const { updater, userData, events, installCalls } = makeHarness({
      fetchImpl: async (url) => {
        if (url === ZIP_URL) {
          return new Response(Buffer.from('abc'), {
            status: 200,
            headers: { 'content-length': '100' },
          });
        }
        return jsonResponse(makeZipRelease());
      },
    });
    await updater.checkForUpdates();
    updater.startDownload();
    await updater.waitForDownload();

    const cachedPath = cachedPathOf(userData);
    check('大小不符不落盘', !fs.existsSync(cachedPath));
    check('临时文件已删除', !fs.existsSync(`${cachedPath}.download`));
    check('大小不符不会启动安装', installCalls.length === 0);
    check(
      '收到 error 事件',
      events.some((e) => e.payload.phase === 'error' && e.payload.message.includes('不完整')),
      JSON.stringify(events.map((e) => e.payload.phase))
    );
  }
  {
    const { updater, installCalls } = makeHarness({
      fetchImpl: async () => jsonResponse(makeZipRelease()),
    });
    let rejected = false;
    try {
      updater.installUpdate();
    } catch {
      rejected = true;
    }
    check('未下载时拒绝安装', rejected && installCalls.length === 0);
  }

  section('9. 打开发布页只允许 GitHub');
  {
    const { updater, opened } = makeHarness({
      fetchImpl: async () => jsonResponse(makeRelease()),
    });
    await updater.checkForUpdates();
    await updater.openReleasePage();
    check('打开的是 release 页面', opened.includes(RELEASE_URL), JSON.stringify(opened));
  }

  section('10. 校验和解析');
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

  section('11. zip 优先与降级');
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

  section('12. 校验和清单补齐');
  {
    const manifestUrl =
      'https://github.com/iamnowhere001/times-arrow/releases/download/v0.6.3/SHA256SUMS.txt';
    const release = makeZipRelease(
      {
        assets: [
          {
            name: ZIP_NAME,
            size: ASSET_BYTES.length,
            browser_download_url: ZIP_URL,
          },
          { name: 'SHA256SUMS.txt', size: 100, browser_download_url: manifestUrl },
        ],
      },
      { digest: false }
    );
    const { updater } = makeHarness({
      fetchImpl: async (url) => {
        if (url === manifestUrl) {
          return new Response(`${ASSET_SHA256}  ${ZIP_NAME}\n`, {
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
    const release = makeZipRelease(
      {
        assets: [
          {
            name: ZIP_NAME,
            size: ASSET_BYTES.length,
            browser_download_url: ZIP_URL,
          },
          { name: 'SHA256SUMS.txt', size: 100, browser_download_url: manifestUrl },
        ],
      },
      { digest: false }
    );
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

  section('13. 下载时校验哈希');
  {
    const { updater, userData, events, installCalls } = makeHarness({
      fetchImpl: async (url) => {
        if (url === ZIP_URL) {
          return new Response(ASSET_BYTES, {
            status: 200,
            headers: { 'content-length': String(ASSET_BYTES.length) },
          });
        }
        return jsonResponse(makeZipRelease());
      },
    });
    await updater.checkForUpdates();
    updater.startDownload();
    await updater.waitForDownload();
    const cachedPath = cachedPathOf(userData);
    check('哈希匹配时落盘', fs.existsSync(cachedPath));
    check('状态进入 installing', updater.getDownloadState().state === 'installing');
    check('下载状态带 kind', updater.getDownloadState().kind === 'zip');
    check(
      'done 事件带 kind',
      events.some((e) => e.payload.phase === 'done' && e.payload.kind === 'zip')
    );
    check('校验通过后自动交给 helper', installCalls.length === 1);
  }
  {
    // 内容被换掉但大小不变：只有哈希能发现
    const wrongDigest = crypto.createHash('sha256').update('tampered').digest('hex');
    const release = makeZipRelease({
      assets: [
        {
          name: ZIP_NAME,
          size: ASSET_BYTES.length,
          browser_download_url: ZIP_URL,
          digest: `sha256:${wrongDigest}`,
        },
      ],
    });
    const { updater, userData, events, installCalls } = makeHarness({
      fetchImpl: async (url) => {
        if (url === ZIP_URL) {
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
    check('哈希不符不落盘', !fs.existsSync(cachedPathOf(userData)));
    check('哈希不符不会启动安装', installCalls.length === 0);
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

  section('14. 不可直接更新的资产不退化为本地下载');
  {
    const { updater, userData, installCalls } = makeHarness({
      fetchImpl: async () => jsonResponse(makeRelease()),
    });
    await updater.checkForUpdates();
    let message = '';
    try {
      updater.startDownload();
    } catch (error) {
      message = error.message;
    }
    check('只有 DMG 时拒绝下载', message.includes('不支持应用内直接更新'), message);
    check('缓存目录没有产生文件', !fs.existsSync(path.join(userData, CACHE_DIR_NAME)));
    check('没有启动安装', installCalls.length === 0);
  }
  {
    const { updater, userData, installCalls } = makeHarness({
      fetchImpl: async () => jsonResponse(makeZipRelease({}, { digest: false })),
    });
    await updater.checkForUpdates();
    let message = '';
    try {
      updater.startDownload();
    } catch (error) {
      message = error.message;
    }
    check('zip 缺少校验和时拒绝下载', message.includes('不支持应用内直接更新'), message);
    check('缓存目录没有产生文件', !fs.existsSync(path.join(userData, CACHE_DIR_NAME)));
    check('没有启动安装', installCalls.length === 0);
  }
  {
    // 打包环境之外（如开发模式）helper 启动失败：清理缓存包并给出可见错误
    const installer = {
      readInstallError: () => null,
      clearInstallError() {},
      install: () => {
        throw new Error('只有打包后的桌面应用支持自动安装');
      },
    };
    const { updater, userData, events } = makeHarness({
      fetchImpl: async (url) => {
        if (url === ZIP_URL) {
          return new Response(ASSET_BYTES, {
            status: 200,
            headers: { 'content-length': String(ASSET_BYTES.length) },
          });
        }
        return jsonResponse(makeZipRelease());
      },
      installer,
    });
    await updater.checkForUpdates();
    updater.startDownload();
    await updater.waitForDownload();
    check('安装启动失败后清理缓存包', !fs.existsSync(cachedPathOf(userData)));
    check('状态回到 error', updater.getDownloadState().state === 'error');
    check(
      '广播安装启动失败',
      events.some(
        (e) => e.payload.phase === 'error' && e.payload.message.includes('打包后的桌面应用')
      ),
      JSON.stringify(events.map((e) => e.payload))
    );
  }

  section('15. 安装失败在下次启动可见');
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

  section('16. 并发检查共用一次请求');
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

  section('17. 重复安装不会启动第二个 helper');
  {
    const { updater, installCalls } = makeHarness({
      fetchImpl: async (url) => {
        if (url === ZIP_URL) {
          return new Response(ASSET_BYTES, { status: 200 });
        }
        return jsonResponse(makeZipRelease());
      },
    });
    await updater.checkForUpdates();
    updater.startDownload();
    await updater.waitForDownload();

    let message = '';
    try {
      updater.installUpdate();
    } catch (error) {
      message = error.message;
    }
    check('再次安装被拒绝', message.includes('正在安装中'), message);
    check('helper 只启动一次', installCalls.length === 1, String(installCalls.length));
  }

  process.exitCode = summary();
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
