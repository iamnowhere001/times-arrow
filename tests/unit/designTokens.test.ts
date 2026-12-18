import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { readdirSync } from 'node:fs';

/**
 * D15 设计令牌单一来源 + D14 字号下限。
 *
 * 这两条都不是「好看」问题，而是会漂移的护栏：色值在 @theme 与 :root 各写一份时，
 * 改色漏改一处就是深浅主题不一致；10px 的 EXIF 数字则直接关系到长时间使用是否疲劳。
 * 用静态断言把「改色只需一处」「可读信息 ≥ 12px」钉住，比靠 code review 可靠。
 */

const css = readFileSync(resolve(process.cwd(), 'src/styles/styles.css'), 'utf8');
const themeBlock = css.slice(css.indexOf('@theme {'), css.indexOf('\n}', css.indexOf('@theme {')));
const rootBlock = css.slice(css.indexOf(':root,'), css.indexOf('\n.light-theme {'));

const tokenValue = (block: string, name: string): string | null => {
  const match = new RegExp(`\\s${name}:\\s*([^;]+);`).exec(block);
  return match ? match[1].trim() : null;
};

const hexToRgb = (hex: string): string | null => {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!match) return null;
  const value = parseInt(match[1], 16);
  return `${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}`;
};

describe('设计令牌单一来源（D15）', () => {
  it('@theme 的 hex 与 rgb 通道值一致', () => {
    const pairs: [string, string, string][] = [
      ['--color-safelight', '--safelight-rgb', '琥珀主色'],
      ['--color-signal-danger', '--signal-danger-rgb', '危险色'],
      ['--color-signal-success', '--signal-success-rgb', '成功色'],
      ['--color-signal-warning', '--signal-warning-rgb', '警告色'],
    ];
    for (const [hexToken, rgbToken, label] of pairs) {
      const hex = tokenValue(themeBlock, hexToken);
      const rgb = tokenValue(themeBlock, rgbToken);
      expect(hex, `${label} 的 hex 应在 @theme 定义`).not.toBeNull();
      expect(rgb, `${label} 的通道值应在 @theme 定义`).not.toBeNull();
      expect(hexToRgb(hex ?? ''), `${label} 的 hex 与通道值不一致`).toBe(rgb);
    }
  });

  it(':root 引用 @theme 的 token，不再手写同一份暗色值', () => {
    expect(rootBlock).toContain('--bg-primary: var(--color-ink-900);');
    expect(rootBlock).toContain('--accent-blue: var(--color-safelight);');
    expect(rootBlock).toContain('--accent-blue-rgb: var(--safelight-rgb);');
    expect(rootBlock).toContain('--accent-pink: var(--color-signal-danger);');
    expect(rootBlock).not.toContain('--bg-primary: #0c0b0a;');
    expect(rootBlock).not.toContain('--accent-blue: #e8a33d;');
    expect(rootBlock).not.toContain('--accent-pink-rgb: 233, 88, 94;');
  });

  it('注释不再宣称「改色时两处同步」', () => {
    expect(css).not.toContain('改色时两处同步');
    expect(css).toContain('唯一来源');
  });
});

describe('字号下限（D14）', () => {
  const tsxFiles: { name: string; source: string }[] = [];
  const collect = (dir: string) => {
    for (const entry of readdirSync(resolve(process.cwd(), dir), { withFileTypes: true })) {
      const rel = `${dir}/${entry.name}`;
      if (entry.isDirectory()) collect(rel);
      else if (entry.name.endsWith('.tsx')) {
        tsxFiles.push({ name: rel, source: readFileSync(resolve(process.cwd(), rel), 'utf8') });
      }
    }
  };
  collect('src/components');

  it('不再有 10px 文本', () => {
    const offenders = tsxFiles.filter((f) => f.source.includes('text-[10px]')).map((f) => f.name);
    expect(offenders).toEqual([]);
  });

  it('EXIF / 计数 / 时间（等宽数字）不再用 11px', () => {
    const offenders: string[] = [];
    for (const file of tsxFiles) {
      for (const line of file.source.split('\n')) {
        if (
          line.includes('text-[11px]') &&
          (line.includes('tabular-nums') ||
            line.includes('font-mono') ||
            line.includes('font-numeric'))
        ) {
          offenders.push(`${file.name}: ${line.trim().slice(0, 80)}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe('排版与圆角阶梯（P2-1 / P2-2）', () => {
  it('@theme 定义了完整字号阶梯与 6 档圆角（每档唯一值）', () => {
    const expected: Record<string, string> = {
      '--text-micro': '11px',
      '--text-caption': '12px',
      '--text-body': '13px',
      '--text-body-lg': '14px',
      '--text-subhead': '15px',
      '--text-title': '17px',
      '--text-heading': '20px',
      '--text-display-sm': '22px',
      '--text-display': '26px',
      '--radius-xs': '4px',
      '--radius-sm': '6px',
      '--radius-md': '8px',
      '--radius-lg': '12px',
      '--radius-xl': '16px',
      '--radius-2xl': '20px',
    };
    for (const [token, value] of Object.entries(expected)) {
      expect(tokenValue(themeBlock, token), `${token} 应在 @theme 定义`).toBe(value);
    }
  });

  it('主界面不再写显式 px 字号（统一走 text-* 阶梯）', () => {
    const primarySurfaces = [
      'src/components/layout/Sidebar.tsx',
      'src/components/layout/Toolbar.tsx',
      'src/components/layout/ContextBar.tsx',
      'src/components/layout/FolderTree.tsx',
      'src/components/layout/SortControl.tsx',
      'src/components/layout/ViewControls.tsx',
      'src/components/grid/ImageGrid.tsx',
      'src/components/grid/ImageCard.tsx',
      'src/components/grid/EmptyStates.tsx',
      'src/components/detail/DetailsPane.tsx',
      'src/components/common/Stat.tsx',
      'src/components/common/UpdatePill.tsx',
      'src/components/common/ShortcutsContent.tsx',
      'src/components/settings/SettingsView.tsx',
    ];
    const offenders = primarySurfaces.filter((file) =>
      /text-\[\d+(?:\.\d+)?px\]/.test(readFileSync(resolve(process.cwd(), file), 'utf8'))
    );
    expect(offenders).toEqual([]);
  });

  it('Tailwind 默认字号类不再与阶梯并行（text-xs / text-sm 棘轮归零）', () => {
    const offenders: string[] = [];
    const collect = (dir: string) => {
      for (const entry of readdirSync(resolve(process.cwd(), dir), { withFileTypes: true })) {
        const rel = `${dir}/${entry.name}`;
        if (entry.isDirectory()) collect(rel);
        else if (entry.name.endsWith('.tsx')) {
          const source = readFileSync(resolve(process.cwd(), rel), 'utf8');
          for (const [index, line] of source.split('\n').entries()) {
            if (/\btext-(?:xs|sm)\b/.test(line)) {
              offenders.push(`${rel}:${index + 1}: ${line.trim().slice(0, 80)}`);
            }
          }
        }
      }
    };
    collect('src/components');
    // 新增代码请用 text-caption / text-body-lg；Tailwind 默认的 12 / 14px 类不再并行使用
    expect(offenders).toEqual([]);
  });

  it('未分层的旧排版类不再覆盖字号令牌（caption 不再被写死成 13px）', () => {
    // @theme 里是 --text-caption 变量定义；这里拦的是 .text-caption { font-size: … } 这种
    // 未分层规则——它优先级高于 @layer，会把整档字号悄悄改掉。
    expect(css).not.toMatch(/\.text-caption\s*\{[^}]*font-size/);
    expect(css).not.toMatch(/\.text-title\s*\{[^}]*font-size/);
    // 令牌本身仍是 12 / 13 / 14 三档，不再有 caption 与 body 撞档
    expect(tokenValue(themeBlock, '--text-caption')).toBe('12px');
    expect(tokenValue(themeBlock, '--text-body')).toBe('13px');
    expect(tokenValue(themeBlock, '--text-body-lg')).toBe('14px');
  });

  it('显式 px 字号总量棘轮：只减不增（当前基线 5）', () => {
    let total = 0;
    const collect = (dir: string) => {
      for (const entry of readdirSync(resolve(process.cwd(), dir), { withFileTypes: true })) {
        const rel = `${dir}/${entry.name}`;
        if (entry.isDirectory()) collect(rel);
        else if (entry.name.endsWith('.tsx')) {
          const source = readFileSync(resolve(process.cwd(), rel), 'utf8');
          total += (source.match(/text-\[\d+(?:\.\d+)?px\]/g) ?? []).length;
        }
      }
    };
    collect('src/components');
    // 新增代码请用 text-micro / text-caption / …；确需迁移时可以下调这个数字。
    // 2026-12-02 第二轮走查后只剩 5 处：年份的 44/56/68（展示型大字）与视频
    // 控件里 2 个 8px 角标，均不属于正文排版阶梯。
    expect(total).toBeLessThanOrEqual(5);
  });
});

describe('弹层基座统一（D17）', () => {
  it('14 个 Modal 全部接入 ModalShell，基座保留 a11y 接线与 role=dialog / aria-modal', () => {
    const dir = resolve(process.cwd(), 'src/components/modal');
    const files = readdirSync(dir).filter((name) => name.endsWith('.tsx'));
    // 数量是刻意钉住的：新增弹层必须走同一个基座，不能自带一套焦点陷阱
    expect(files).toHaveLength(14);
    for (const name of files) {
      const source = readFileSync(resolve(dir, name), 'utf8');
      // 确认类弹窗允许委托给 ConfirmModal —— 它才是 ModalShell 的使用者；
      // 关键是「不自己另起一套焦点陷阱」，而不是必须直接出现 <ModalShell>
      expect(source, `${name} 未接入基座`).toMatch(/<(ModalShell|ConfirmModal)/);
    }
    // 行为基座（焦点陷阱 / Esc / 焦点归还）与 dialog 语义收在 ModalShell 一处
    const shell = readFileSync(
      resolve(process.cwd(), 'src/components/common/ModalShell.tsx'),
      'utf8'
    );
    expect(shell).toContain('useModalA11y(');
    expect(shell).toContain('role="dialog"');
    expect(shell).toContain('aria-modal');
  });
});

describe('设计基准（ADR-045）', () => {
  it('不再保留彩色光晕阴影令牌', () => {
    expect(css).not.toMatch(/--shadow-glow/);
    expect(css).not.toContain('glow-blue');
    expect(css).not.toContain('glow-purple');
    expect(css).not.toContain('glow-cyan');
  });

  it('四档时长固定在 :root，两条曲线固定在 @theme', () => {
    expect(rootBlock).toContain('--duration-quick: 120ms;');
    expect(rootBlock).toContain('--duration-base: 180ms;');
    expect(rootBlock).toContain('--duration-enter: 240ms;');
    expect(rootBlock).toContain('--duration-slow: 320ms;');
    expect(themeBlock).toContain('--ease-out: cubic-bezier(0.2, 0, 0, 1);');
    expect(themeBlock).toContain('--ease-spring: cubic-bezier(0.34, 1.36, 0.64, 1);');
  });

  it('键盘焦点是 2px 琥珀实线 + 4px 20% 光晕的双环', () => {
    expect(css).toContain('outline: 2px solid var(--accent-blue);');
    expect(css).toContain('box-shadow: 0 0 0 4px rgba(var(--accent-blue-rgb), 0.2);');
  });

  it('悬停不混入琥珀描边 / 内阴影，按压缩放只有 0.98，悬停不放大', () => {
    const offenders: string[] = [];
    const collect = (dir: string) => {
      for (const entry of readdirSync(resolve(process.cwd(), dir), { withFileTypes: true })) {
        const rel = `${dir}/${entry.name}`;
        if (entry.isDirectory()) {
          collect(rel);
          continue;
        }
        if (!entry.name.endsWith('.tsx')) continue;
        const source = readFileSync(resolve(process.cwd(), rel), 'utf8').replace(
          /disabled:active:scale-100/g,
          ''
        );
        if (/hover:(?:border|shadow)-\[[^\]]*accent-blue/.test(source)) {
          offenders.push(`${rel}: 琥珀 hover 描边`);
        }
        if (/hover:shadow-\[inset/.test(source)) {
          offenders.push(`${rel}: 悬停内阴影`);
        }
        for (const match of source.matchAll(/(?:^|[^\w-])active:scale-[^\s'"`]+/g)) {
          if (!match[0].includes('active:scale-[0.98]')) {
            offenders.push(`${rel}: ${match[0].trim()}`);
          }
        }
        if (/(?:group-)?hover:scale-\[1\.|(?:group-)?hover:scale-10[1-9]/.test(source)) {
          offenders.push(`${rel}: 悬停放大`);
        }
      }
    };
    collect('src/components');
    expect(offenders).toEqual([]);
  });

  it('显式圆角只减不增（当前基线 5 处：照片 3px 与空状态插画形状）', () => {
    let total = 0;
    const collect = (dir: string) => {
      for (const entry of readdirSync(resolve(process.cwd(), dir), { withFileTypes: true })) {
        const rel = `${dir}/${entry.name}`;
        if (entry.isDirectory()) {
          collect(rel);
          continue;
        }
        if (!entry.name.endsWith('.tsx')) continue;
        const source = readFileSync(resolve(process.cwd(), rel), 'utf8');
        total += (source.match(/rounded-\[(?!inherit)[^\]]+\]/g) ?? []).length;
      }
    };
    collect('src/components');
    expect(total).toBeLessThanOrEqual(5);
  });
});

describe('键盘与状态反馈回归', () => {
  const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

  it('弹层优先于整页视图接管快捷键，原生交互元素不再触发图库导航', () => {
    const source = readSource('src/hooks/useKeyboardShortcuts.ts');
    const overlayGuard = source.indexOf('if (e.defaultPrevented || isOverlayOpen) return;');
    const pageViewGuard = source.indexOf('if (isDuplicateDetectorOpen)');
    expect(overlayGuard).toBeGreaterThan(-1);
    expect(overlayGuard).toBeLessThan(pageViewGuard);
    // 3 个既有的单键分支 + C（挑片）：新增单键入口时必须同时补守卫
    expect(source.match(/if \(contextMenu \|\| isInteractive\) return;/g)).toHaveLength(4);
  });

  it('焦点循环排除 inert 控件，媒体预览可绕开隐藏控制条', () => {
    const source = readSource('src/hooks/useModalA11y.ts');
    expect(source).toContain("!el.closest('[inert]')");
    expect(source).toContain("initialFocus === 'container'");
    expect(source).toContain('document.fullscreenElement');

    // QuickLook 已按职责拆成多个文件（2026-12-02）：控件显隐相关的 inert 层可能落在
    // QuickLook.tsx 或它的子组件里。守卫按「整个 QuickLook* 家族」聚合，而不是钉死单文件，
    // 否则每次合法拆分都会误报，逼着人把代码塞回大文件。
    const quickLookDir = resolve(process.cwd(), 'src/components/detail');
    const quickLook = readdirSync(quickLookDir)
      .filter((name) => name.startsWith('QuickLook') && name.endsWith('.tsx'))
      .sort()
      .map((name) => readFileSync(resolve(quickLookDir, name), 'utf8'))
      .join('\n');
    expect(quickLook).toContain("initialFocus: 'container'");
    expect(quickLook).toContain('role="dialog"');
    expect(quickLook.match(/inert=\{!showControls\}/g)?.length).toBeGreaterThanOrEqual(4);
    expect(quickLook).toContain('shouldFocusCloseRef.current = true');
    expect(quickLook).toContain("addEventListener('keydown', revealForKeyboard, true)");
    const focusEffect = quickLook.indexOf(
      'if (!showControls || !shouldFocusCloseRef.current) return;'
    );
    const keyboardEffect = quickLook.indexOf('const revealForKeyboard');
    expect(focusEffect).toBeGreaterThan(-1);
    expect(focusEffect).toBeLessThan(keyboardEffect);
  });

  it('删除确认只响应焦点所在按钮，不再全局吞掉 Enter', () => {
    // 焦点与 Enter 的处理集中在 ConfirmModal：删除 / 清空列表共用同一份实现
    const source = readSource('src/components/modal/ConfirmModal.tsx');
    expect(source).toContain('confirmRef.current?.focus()');
    expect(source).not.toContain("window.addEventListener('keydown', onKey)");
    for (const wrapper of ['DeleteConfirmModal.tsx', 'ClearListConfirmModal.tsx']) {
      expect(readSource(`src/components/modal/${wrapper}`)).toContain('<ConfirmModal');
    }
  });

  it('快捷键总览复用弹层焦点管理', () => {
    const source = readSource('src/components/common/ShortcutsOverlay.tsx');
    expect(source).toContain("import { useModalA11y } from '@/hooks/useModalA11y'");
    expect(source).toContain('useModalA11y({ isOpen: true, onClose, containerRef: dialogRef })');
    expect(source).toContain('ref={dialogRef}');
  });

  it('收起导航与详情抽屉时，内部控件退出 Tab 顺序', () => {
    const sidebar = readSource('src/components/layout/Sidebar.tsx');
    const details = readSource('src/components/detail/DetailsPane.tsx');
    expect(sidebar).toContain('inert={!isOpen}');
    expect(sidebar).toContain('aria-hidden={!isOpen}');
    expect(details).toContain('inert={!isDetailsPaneOpen}');
    expect(details).toContain('aria-hidden={!isDetailsPaneOpen}');
  });

  it('导出预览失败可见且可重试，生成中禁止保存', () => {
    const source = readSource('src/components/detail/DetailsPane.tsx');
    expect(source).toContain('setPreviewError(');
    expect(source).toContain('role="alert"');
    expect(source).toContain('重新生成预览');
    expect(source).toContain('disabled={isGeneratingPreview || (!previewData && !previewError)}');
  });

  it('列表排序使用原生按钮，地图地点选择有键盘闭环', () => {
    const grid = readSource('src/components/grid/ImageGrid.tsx');
    expect(grid).toContain('aria-sort={active ?');
    expect(grid).toContain('onClick={() => onSort(sortKey)}');

    const map = readSource('src/components/map/LocationMap.tsx');
    expect(map).toContain("case 'PageDown':");
    expect(map).toContain("case 'Enter':");
    expect(map).toContain('aria-describedby="map-keyboard-help"');
    expect(map).toContain('aria-live="polite"');
  });
});
