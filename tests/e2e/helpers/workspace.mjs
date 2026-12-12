/**
 * e2e 公共夹具：临时图库、临时 appData、可重复的启动与等待。
 *
 * 三条纪律，缺一条测试就会变成「偶尔红」：
 *
 * 1. **不碰用户数据**：appData 指向 os.tmpdir() 下的临时目录，跑完即删。
 * 2. **内容可重复**：样张由本文件按固定像素生成（不依赖仓库里的图片），
 *    尺寸、颜色与修改时间全部写死；每张的感知哈希因此跨机器一致。
 * 3. **等待看得见的结果**：断言一律等「卡片出现在网格里」或「遮罩消失」，
 *    不靠固定 sleep —— 启动快慢不该变成测试的随机失败源。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from '@playwright/test';

/** 仓库根：从 tests/e2e/helpers 回退三级 */
export const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));

// ---------------------------------------------------------------------------
// 样张
// ---------------------------------------------------------------------------

/**
 * 样张清单。
 *
 * - `hue` 决定配色，`seed` 决定斜纹的相位与密度 —— 两者一起保证每张的 dHash 不同；
 * - `dup-a` / `dup-b` 共用同一份字节：这是重复检测唯一的确定输入，
 *   它们的内容指纹与感知哈希完全一致，必然成组；
 * - `takenAt` 写死成过去的日期：时间线分月、排序与「2024 年」文案都不随运行日期漂移。
 */
export const FIXTURE_PHOTOS = [
  {
    name: 'beach-001.png',
    width: 800,
    height: 600,
    hue: 200,
    seed: 3,
    takenAt: '2024-04-06T09:12:00',
  },
  {
    name: 'beach-002.png',
    width: 800,
    height: 600,
    hue: 205,
    seed: 7,
    takenAt: '2024-04-06T09:13:00',
  },
  {
    name: 'hill-001.png',
    width: 640,
    height: 800,
    hue: 110,
    seed: 11,
    takenAt: '2024-04-18T17:40:00',
  },
  {
    name: 'hill-002.png',
    width: 640,
    height: 800,
    hue: 118,
    seed: 13,
    takenAt: '2024-04-18T17:41:00',
  },
  {
    name: 'city-001.png',
    width: 900,
    height: 600,
    hue: 260,
    seed: 17,
    takenAt: '2024-05-02T21:05:00',
  },
  {
    name: 'city-002.png',
    width: 900,
    height: 600,
    hue: 268,
    seed: 19,
    takenAt: '2024-05-02T21:06:00',
  },
  {
    name: 'snow-001.png',
    width: 720,
    height: 720,
    hue: 30,
    seed: 23,
    takenAt: '2024-05-21T07:30:00',
  },
  {
    name: 'snow-002.png',
    width: 720,
    height: 720,
    hue: 38,
    seed: 29,
    takenAt: '2024-05-21T07:31:00',
  },
  {
    name: 'night-001.png',
    width: 800,
    height: 533,
    hue: 320,
    seed: 31,
    takenAt: '2024-06-11T23:12:00',
  },
  {
    name: 'night-002.png',
    width: 800,
    height: 533,
    hue: 328,
    seed: 37,
    takenAt: '2024-06-11T23:13:00',
  },
  {
    name: 'leaf-001.png',
    width: 600,
    height: 900,
    hue: 150,
    seed: 41,
    takenAt: '2024-06-25T11:20:00',
  },
  {
    name: 'leaf-002.png',
    width: 600,
    height: 900,
    hue: 155,
    seed: 43,
    takenAt: '2024-06-25T11:21:00',
  },
  // 完全相同的一对：重复检测必须把它们放在同一组
  {
    name: 'dup-a.png',
    width: 700,
    height: 500,
    hue: 45,
    seed: 101,
    takenAt: '2024-06-30T08:00:00',
  },
  {
    name: 'dup-b.png',
    width: 700,
    height: 500,
    hue: 45,
    seed: 101,
    takenAt: '2024-06-30T08:00:00',
  },
];

/** CRC32（PNG 分块校验）；查表法，一次构建反复使用 */
const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buffer) {
  let c = -1;
  for (let i = 0; i < buffer.length; i += 1) c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

/** 组装一个 PNG 分块：长度 + 类型 + 数据 + CRC */
function pngChunk(type, data) {
  const typeBuffer = Buffer.from(type, 'latin1');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

/** HSV → RGB，只用于生成有辨识度的样张色 */
function hsvToRgb(h, s, v) {
  const c = v * s;
  const hp = (h % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  const [r1, g1, b1] =
    hp < 1
      ? [c, x, 0]
      : hp < 2
        ? [x, c, 0]
        : hp < 3
          ? [0, c, x]
          : hp < 4
            ? [0, x, c]
            : hp < 5
              ? [x, 0, c]
              : [c, 0, x];
  const m = v - c;
  return [Math.round((r1 + m) * 255), Math.round((g1 + m) * 255), Math.round((b1 + m) * 255)];
}

/** 生成一张真彩 PNG：底色渐变 + 斜纹，保证每张的感知哈希有区分度 */
export function makePng({ width, height, hue, seed }) {
  const stride = width * 3 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // 每行的过滤器类型：None
    for (let x = 0; x < width; x += 1) {
      const fx = x / width;
      const fy = y / height;
      // 斜向条纹：方向与频率由 seed 决定，避免「一片平滑渐变」被哈希成同一张
      const stripe = Math.sin((fx * 3 + fy * 2) * Math.PI * (1 + (seed % 5))) > 0 ? 0.18 : 0;
      const value = 0.35 + 0.5 * fx * (0.4 + 0.6 * fy) + stripe;
      const [r, g, b] = hsvToRgb(hue + fx * 25, 0.55, Math.min(1, value));
      const offset = rowStart + 1 + x * 3;
      raw[offset] = r;
      raw[offset + 1] = g;
      raw[offset + 2] = b;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // 位深
  ihdr[9] = 2; // 颜色类型：真彩
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * 建一份临时图库，返回目录与期望的文件名列表。
 * 修改时间写死为样张的 `takenAt`：PNG 没有 EXIF，拍摄时间会回落到文件时间。
 */
export function createLibrary(photos = FIXTURE_PHOTOS) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-e2e-library-'));
  const pngByName = new Map();
  for (const photo of photos) {
    const key = `${photo.width}x${photo.height}:${photo.hue}:${photo.seed}`;
    if (!pngByName.has(key)) pngByName.set(key, makePng(photo));
    const filePath = path.join(dir, photo.name);
    fs.writeFileSync(filePath, pngByName.get(key));
    const takenAt = new Date(photo.takenAt);
    fs.utimesSync(filePath, takenAt, takenAt);
  }
  return { dir, names: photos.map((photo) => photo.name) };
}

// ---------------------------------------------------------------------------
// 应用
// ---------------------------------------------------------------------------

export function createAppDataDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pm-e2e-appdata-'));
}

/**
 * 预置 config.json。
 *
 * 只写「让应用直接进入图库」所需的最小字段，其余走默认值：
 * `version: 2` 跳过路径→指纹迁移，`onboardingDone` 跳过首启向导，
 * `sources` 触发启动自动恢复，`windowBounds` 固定窗口尺寸让截图可比较。
 */
export function seedConfig({ appDataDir, libraryDir, theme = 'dark' }) {
  const userDataDir = path.join(appDataDir, 'PhotoMinder');
  fs.mkdirSync(userDataDir, { recursive: true });
  const now = Date.now();
  const config = {
    version: 2,
    onboardingDone: true,
    sources: [{ path: libraryDir, kind: 'directory', addedAt: now, lastOpenedAt: now }],
    preferences: {
      theme,
      viewMode: 'grid',
      sortKey: 'dateTaken',
      sortDirection: 'desc',
      scale: 1,
      leftPaneOpen: true,
      detailsPaneOpen: true,
      sidebarWidth: 244,
      detailsPaneWidth: 380,
    },
    windowBounds: { width: 1440, height: 900 },
    windowMaximized: false,
  };
  fs.writeFileSync(path.join(userDataDir, 'config.json'), JSON.stringify(config, null, 2));
  return userDataDir;
}

/**
 * 启动真实 Electron 应用。
 *
 * 入口换成 tests/e2e/launch.cjs —— 它只做一件事：把 appData 指到临时目录，
 * 再 require 真实主进程。主进程本身没有为测试留任何开关。
 */
export async function launchApp({ appDataDir }) {
  const electronApp = await electron.launch({
    args: [path.join(REPO_ROOT, 'tests/e2e/launch.cjs')],
    cwd: REPO_ROOT,
    env: { ...process.env, PM_E2E_APP_DATA: appDataDir },
  });
  const page = await electronApp.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  return { electronApp, page };
}

/** 把窗口内容区固定到指定尺寸：截图基线不能跟着屏幕尺寸漂 */
export async function setWindowContentSize(electronApp, width, height) {
  await electronApp.evaluate(
    ({ BrowserWindow }, size) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (win) win.setContentSize(size.width, size.height);
    },
    { width, height }
  );
}

/** 等待加载遮罩（导入 / 恢复 / 批量操作）全部消失；QuickLook 是另一类对话框，不算在内 */
export async function waitForLoadingGone(page, timeout = 60_000) {
  await page.waitForFunction(
    () =>
      !Array.from(document.querySelectorAll('[role="dialog"][aria-modal="true"]')).some(
        (el) => !String(el.getAttribute('aria-label') ?? '').startsWith('预览 ')
      ),
    undefined,
    { timeout }
  );
}

/** 等首屏出现照片卡片，并返回实际渲染的卡片数（虚拟化只渲染视口内的） */
export async function waitForFirstScreen(page, { min = 6, timeout = 60_000 } = {}) {
  const cards = page.getByTestId('photo-card');
  await cards.first().waitFor({ state: 'visible', timeout });
  const count = await cards.count();
  if (count < min) {
    throw new Error(`首屏只渲染了 ${count} 张卡片，预期至少 ${min} 张`);
  }
  return count;
}

/** 等所有可见缩略图真正解码完成（截图与「首屏可用」都以此为准） */
export async function waitForThumbnails(page) {
  await page.waitForFunction(
    () => {
      const cards = Array.from(document.querySelectorAll('[data-testid="photo-card"]'));
      if (cards.length === 0) return false;
      return cards.every((card) => {
        const img = card.querySelector('img');
        return Boolean(img && img.complete && img.naturalWidth > 0);
      });
    },
    undefined,
    { timeout: 30_000 }
  );
}

/** 清理临时目录；Electron 关闭后再删，避免 watcher 持有句柄 */
export function disposeDir(dir) {
  if (!dir) return;
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    /* 临时目录清不掉不改变测试结论 */
  }
}
