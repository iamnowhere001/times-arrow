import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * 文字对比度护栏（2026-12 设计与交互审查 P0-1）。
 *
 * 为什么要有这组用例：文字令牌是 alpha 值，肉眼判断「够不够灰」几乎必然失准 ——
 * 改版前浅色主题的 `--text-tertiary` 是 0.42，实算只有 2.66:1，而它承载的正是
 * 空状态说明、设置项描述这类必读文字。这类问题不会报错、不会崩，只会让人读得吃力，
 * 所以只能用数值钉住。
 *
 * 阈值取自 WCAG 2.1：正文 4.5:1（AA）、大字与辅助信息 3:1。
 * quaternary 只允许承载禁用态与占位符，因此给一条「仍可辨识」的 2:1 下限，
 * 防止它被继续往下调。
 */

const css = readFileSync(resolve(process.cwd(), 'src/styles/styles.css'), 'utf8');

/** 截取一个 CSS 块的声明区（从标记行到其后第一个顶格的 `}`） */
function blockAfter(marker: string): string {
  const start = css.indexOf(marker);
  if (start < 0) throw new Error(`styles.css 里找不到 ${marker}`);
  const end = css.indexOf('\n}', start);
  if (end < 0) throw new Error(`${marker} 块没有闭合`);
  return css.slice(start, end);
}

function declarations(block: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const match of block.matchAll(/(--[\w-]+):\s*([^;]+);/g)) {
    map.set(match[1], match[2].trim());
  }
  return map;
}

const theme = declarations(blockAfter('@theme {'));
const dark = declarations(blockAfter(':root,'));
const light = declarations(blockAfter('.light-theme {'));

type Rgb = [number, number, number];

function parseColor(value: string, scope: Map<string, string>): { rgb: Rgb; alpha: number } {
  const varMatch = /^var\((--[\w-]+)\)$/.exec(value);
  if (varMatch) {
    const inner = scope.get(varMatch[1]) ?? theme.get(varMatch[1]);
    if (!inner) throw new Error(`无法解析 ${value}`);
    return parseColor(inner, scope);
  }
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex) {
    const n = parseInt(hex[1], 16);
    return { rgb: [(n >> 16) & 255, (n >> 8) & 255, n & 255], alpha: 1 };
  }
  const rgba = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(value);
  if (rgba) {
    return {
      rgb: [Number(rgba[1]), Number(rgba[2]), Number(rgba[3])],
      alpha: rgba[4] === undefined ? 1 : Number(rgba[4]),
    };
  }
  throw new Error(`无法解析颜色 ${value}`);
}

const channel = (c: number): number => {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};

const luminance = ([r, g, b]: Rgb): number =>
  0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);

function contrast(fg: Rgb, bg: Rgb): number {
  const [hi, lo] = [luminance(fg), luminance(bg)].sort((a, b) => b - a);
  return (hi + 0.05) / (lo + 0.05);
}

/** 按 alpha 把文字色叠到底色上，得到屏幕上的实际颜色 */
function over(fg: Rgb, bg: Rgb, alpha: number): Rgb {
  return fg.map((c, i) => Math.round(c * alpha + bg[i] * (1 - alpha))) as Rgb;
}

function ratioOf(scope: Map<string, string>, token: string): number {
  const bg = parseColor(scope.get('--bg-primary') ?? '', scope).rgb;
  const fg = parseColor(scope.get(token) ?? '', scope);
  return contrast(over(fg.rgb, bg, fg.alpha), bg);
}

const THEMES: [string, Map<string, string>][] = [
  ['深色', dark],
  ['浅色', light],
];

/** 每个令牌的最低要求，理由见文件头 */
const FLOOR: [string, number, string][] = [
  ['--text-primary', 7, '主文字'],
  ['--text-secondary', 4.5, '正文与说明文字的下限'],
  ['--text-tertiary', 3, '辅助标签（≥16px 或非必要信息）'],
  ['--text-quaternary', 2, '仅禁用态与占位符'],
];

describe('文字对比度（WCAG 2.1）', () => {
  for (const [name, scope] of THEMES) {
    for (const [token, floor, why] of FLOOR) {
      it(`${name}主题 ${token} ≥ ${floor}:1（${why}）`, () => {
        const actual = ratioOf(scope, token);
        expect(
          Number(actual.toFixed(2)),
          `${name} ${token} 实测 ${actual.toFixed(2)}:1，低于 ${floor}:1`
        ).toBeGreaterThanOrEqual(floor);
      });
    }
  }

  it('两套主题的层级不被拉平：secondary 明显强于 tertiary', () => {
    for (const [name, scope] of THEMES) {
      const secondary = ratioOf(scope, '--text-secondary');
      const tertiary = ratioOf(scope, '--text-tertiary');
      expect(secondary, `${name} 主题 secondary 与 tertiary 几乎同级`).toBeGreaterThan(
        tertiary * 1.15
      );
    }
  });
});

describe('必读文案不得借用辅助色', () => {
  const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

  it('空状态的说明段落使用 secondary', () => {
    const source = read('src/components/grid/EmptyStates.tsx');
    const descriptions = source.split('\n').filter((line) => line.includes('leading-relaxed'));
    expect(descriptions.length).toBeGreaterThan(0);
    for (const line of descriptions) {
      expect(line, `空状态说明仍在用辅助色：${line.trim()}`).not.toContain('--text-tertiary');
    }
  });
});
