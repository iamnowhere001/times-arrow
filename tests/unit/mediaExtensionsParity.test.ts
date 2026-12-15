import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * 两张媒体扩展名表的**跨进程一致性**测试。
 *
 * 为什么要有这一条：
 * - 渲染层用 `src/lib/media/mediaTypes.ts` 的 `IMAGE_EXTENSIONS` / `VIDEO_EXTENSIONS`
 *   决定「这条能不能显示、按什么 MIME 请求」；
 * - 主进程用 `electron/main/media/extensions.cjs` 里的同名表决定「扫描时收不收、拖放收不收」。
 * - 两边是两份手抄本，只靠注释约定「必须保持一致」。只改一边的后果是**裂脑**：
 *   渲染层能导入，主进程扫描却把它过滤掉（或者反过来，扫描进了库、渲染层当未知类型）。
 *
 * 之前没有任何断言守着这件事。这里用源码解析（而不是 import）：
 * 主进程模块 `require('electron')`，在 vitest 的 node 环境里跑不起来；
 * 而这两张表本身就是字面量，正则抽取足够稳，还能顺便守住「表长什么样」。
 *
 * 约定：主进程表带前导点（`.mp4`），渲染层不带（`mp4`）—— 比较前统一去掉点。
 */

const ROOT = resolve(__dirname, '../..');
const RENDERER_FILE = resolve(ROOT, 'src/lib/media/mediaTypes.ts');
const MAIN_FILE = resolve(ROOT, 'electron/main/media/extensions.cjs');

/** 从 `const X = new Set([...]);` 里取出全部字符串字面量（去前导点、去重、排序） */
function readSetLiteral(source: string, name: string, file: string): string[] {
  const block = new RegExp(`const ${name} = new Set\\(\\[([\\s\\S]*?)\\]\\);`).exec(source);
  if (!block) throw new Error(`在 ${file} 里找不到 ${name}`);
  const tokens = [...block[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  return normalize(tokens);
}

/** 从 `const X = { ... };` 里取出所有键（支持裸键与引号键，主进程侧键带前导点） */
function readRecordKeys(source: string, name: string, file: string): string[] {
  const block = new RegExp(`const ${name}(?::[^=]+)? = \\{([\\s\\S]*?)\\n(?:  )?\\};`).exec(source);
  if (!block) throw new Error(`在 ${file} 里找不到 ${name}`);
  const keys = [...block[1].matchAll(/(?:'([.a-z0-9]+)'|([.a-z0-9]+))\s*:\s*'/g)].map(
    (m) => m[1] ?? m[2]
  );
  return normalize(keys);
}

function normalize(tokens: string[]): string[] {
  return [...new Set(tokens.map((token) => token.replace(/^\./, '')))].sort();
}

const rendererSource = readFileSync(RENDERER_FILE, 'utf8');
const mainSource = readFileSync(MAIN_FILE, 'utf8');

describe('媒体扩展名表 · 渲染层与主进程一致', () => {
  it('图片扩展名两张表完全相同', () => {
    const renderer = readSetLiteral(rendererSource, 'IMAGE_EXTENSIONS', RENDERER_FILE);
    const main = readSetLiteral(mainSource, 'IMAGE_EXTENSIONS', MAIN_FILE);
    expect(renderer.length).toBeGreaterThan(0);
    expect(main).toEqual(renderer);
  });

  it('视频扩展名两张表完全相同', () => {
    const renderer = readSetLiteral(rendererSource, 'VIDEO_EXTENSIONS', RENDERER_FILE);
    const main = readSetLiteral(mainSource, 'VIDEO_EXTENSIONS', MAIN_FILE);
    expect(renderer.length).toBeGreaterThan(0);
    expect(main).toEqual(renderer);
  });

  it('音频扩展名两张表完全相同', () => {
    const renderer = readSetLiteral(rendererSource, 'AUDIO_EXTENSIONS', RENDERER_FILE);
    const main = readSetLiteral(mainSource, 'AUDIO_EXTENSIONS', MAIN_FILE);
    expect(renderer.length).toBeGreaterThan(0);
    expect(main).toEqual(renderer);
  });

  it('音频 MIME 表的键集合一致', () => {
    const renderer = readRecordKeys(rendererSource, 'AUDIO_MIME_BY_EXT', RENDERER_FILE);
    const main = readRecordKeys(mainSource, 'AUDIO_MIME_TYPES', MAIN_FILE);
    expect(renderer.length).toBeGreaterThan(0);
    expect(main).toEqual(renderer);
  });

  it('视频 MIME 表的键集合一致（渲染层少一项就是 pm:// 请求错类型）', () => {
    const renderer = readRecordKeys(rendererSource, 'VIDEO_MIME_BY_EXT', RENDERER_FILE);
    const main = readRecordKeys(mainSource, 'VIDEO_MIME_TYPES', MAIN_FILE);
    expect(renderer.length).toBeGreaterThan(0);
    expect(main).toEqual(renderer);
  });
});
