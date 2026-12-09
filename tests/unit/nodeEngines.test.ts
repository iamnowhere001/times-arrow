import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

/**
 * `engine-strict=true` 让 engines.node 成为安装硬门槛，不是 Friendly Advice。
 * 声明写宽了，npm ci 会在依赖的 engines 上直接 EBADENGINE —— 报错指向依赖，
 * 用户却只会觉得「这个项目装不上」。
 *
 * 这组用例把「项目声明必须是所有直接依赖 engines 的子集」变成可执行约束：
 * 升依赖时若下限被抬高而 package.json 没跟上，这里会先红。
 */
const ROOT = resolve(import.meta.dirname, '../..');
const read = (relative: string) => readFileSync(resolve(ROOT, relative), 'utf8');
const nodeRequire = createRequire(import.meta.url);
const { satisfies } = nodeRequire('semver') as {
  satisfies: (version: string, range: string) => boolean;
};

const EXPECTED = '^22.13.0 || ^24.0.0 || >=26.0.0';

// 覆盖旧下限、新下限、本机版本、两个被排除的奇数大版本，以及 26 分支。
const PROBES = [
  ['20.19.0', false],
  ['22.12.0', false],
  ['22.13.0', true],
  ['22.23.4', true],
  ['23.11.0', false],
  ['24.0.0', true],
  ['25.0.0', false],
  ['26.0.0', true],
] as const;

type Manifest = {
  engines?: { node?: string };
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

describe('Node 版本门槛', () => {
  const pkg = JSON.parse(read('package.json')) as Manifest;
  const lock = JSON.parse(read('package-lock.json')) as {
    packages: Record<string, Manifest>;
  };

  it('package.json 与 lock 的 engines.node 一致且等于约定值', () => {
    expect(pkg.engines?.node).toBe(EXPECTED);
    expect(lock.packages['']?.engines?.node).toBe(EXPECTED);
  });

  it('声明接受的每个 Node 版本也必须被所有直接依赖接受', () => {
    const names = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    const checked: string[] = [];
    for (const name of names) {
      const range = lock.packages[`node_modules/${name}`]?.engines?.node;
      if (!range) continue;
      checked.push(name);
      for (const [version, allowed] of PROBES) {
        if (!allowed) continue;
        expect(
          satisfies(version, range),
          `${name}@${range} 不接受 ${version}，但项目声明接受`
        ).toBe(true);
      }
    }
    // 防止 lock 结构变化导致范围全部读空、用例变成空转。
    expect(checked.length).toBeGreaterThan(5);
  });

  it('旧下限与奇数版本按预期被拒', () => {
    for (const [version, allowed] of PROBES) {
      expect(satisfies(version, EXPECTED), version).toBe(allowed);
    }
  });

  it('文档里的环境要求与声明同步', () => {
    const wording = '22.13+ / 24.x / 26+';
    expect(read('AGENTS.md')).toContain(wording);
    expect(read('README.md')).toContain(wording);
  });
});
