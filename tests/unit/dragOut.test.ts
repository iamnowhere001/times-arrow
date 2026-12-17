import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { clearInternalDrag, isInternalDrag, markInternalDragStart } from '@/lib/drag/internalDrag';

/**
 * 拖出闭环护栏（P1-1 · 2026-12-02）。
 *
 * 这条链路有三段，任何一段掉链子都不会报错、只会「看起来没反应」：
 *
 *   1. 卡片是拖拽源 → 主进程 `start-drag` 交给系统；
 *   2. 拖回本窗口时，系统把它当**外部文件拖入**重新送进来 —— 必须先打标，
 *      否则会弹出一整屏导入遮罩，把侧栏落点盖住；
 *   3. 侧栏树节点只接「自己人」，从访达拖进来的文件仍走导入。
 *
 * 第 2 段最容易漏：遮罩在 `handleDragOver` 里，打标在 `startDragOut` 里，
 * 两者隔着一个 hook 的返回值，改一处忘一处谁也不会发现。这里一起钉住。
 */

const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8');

describe('内部拖拽标记（运行时）', () => {
  // 模块只在第一次 mark 时注册监听器，之后复用 —— 所以这里不能按用例清空集合，
  // 只能让它们一直留着，需要时直接派发。
  const listeners = new Map<string, Set<EventListener>>();

  const dispatch = (type: string) => {
    for (const fn of listeners.get(type) ?? []) fn(new Event(type));
  };

  beforeEach(() => {
    (globalThis as unknown as { window: unknown }).window = {
      setTimeout: (fn: () => void) => globalThis.setTimeout(fn, 0),
      addEventListener: (type: string, fn: EventListener) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)?.add(fn);
      },
      removeEventListener: () => {},
    };
    clearInternalDrag();
  });

  it('未开始拖出时不算内部拖拽', () => {
    expect(isInternalDrag()).toBe(false);
  });

  it('打标之后进入内部拖拽，显式清除后退出', () => {
    markInternalDragStart();
    expect(isInternalDrag()).toBe(true);
    clearInternalDrag();
    expect(isInternalDrag()).toBe(false);
  });

  it('松开鼠标即视为拖拽结束（系统拖拽不派发 dragend，只能靠全局事件兜底）', () => {
    markInternalDragStart();
    dispatch('mouseup');
    expect(isInternalDrag()).toBe(false);
  });

  it('按 Esc 取消拖拽同样结束', () => {
    markInternalDragStart();
    dispatch('keydown');
    expect(isInternalDrag()).toBe(false);
  });

  it('标志不会永久泄漏：超时后自动失效', () => {
    vi.useFakeTimers();
    try {
      markInternalDragStart();
      expect(isInternalDrag()).toBe(true);
      // 拖到一半程序卡住 / 系统拖拽被外部抢走时，标志必须自己过期，
      // 否则接下来二十分钟里从访达拖入都不会亮遮罩
      vi.advanceTimersByTime(21_000);
      expect(isInternalDrag()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('拖出链路接线（静态断言）', () => {
  const card = read('src/components/grid/ImageCard.tsx');
  const grid = read('src/components/grid/ImageGrid.tsx');
  const list = read('src/components/grid/VirtualList.tsx');
  const tree = read('src/components/layout/FolderTree.tsx');
  const dnd = read('src/hooks/useDragAndDrop.ts');

  it('卡片与列表行都是拖拽源，内部 <img> 明确不可拖', () => {
    expect(card).toContain('draggable={!isExiting}');
    expect(card).toContain('onDragStart={(e) => onDragOut(photo, e)}');
    // <img> 默认可拖：不关掉的话浏览器会把缩略图当拖拽源，拖出来的残影不受控
    expect(card).toContain('draggable={false}');
    expect(list).toContain('onDragStart={(e) => onDragOut(photo, e)}');
  });

  it('拖的卡片在选中集里就带上整组，否则只带这一张', () => {
    expect(grid).toContain('ctx.selectedIds.has(photo.id)');
    expect(grid).toContain('ctx.photos.filter((p) => ctx.selectedIds.has(p.id))');
  });

  it('先打标再调用 start-drag：顺序反了遮罩就已经弹出来了', () => {
    const markAt = dnd.indexOf('markInternalDragStart()');
    const callAt = dnd.indexOf('window.electronAPI.startDrag(paths)');
    expect(markAt).toBeGreaterThan(-1);
    expect(callAt).toBeGreaterThan(-1);
    expect(markAt).toBeLessThan(callAt);
  });

  it('应用内拖拽不触发导入遮罩，也不被当成导入落盘', () => {
    expect(dnd).toContain('if (isInternalDrag()) return;');
  });

  it('侧栏树只接内部拖拽，并把落点交给移动逻辑', () => {
    expect(tree).toContain(
      "if (!isInternalDrag() || !e.dataTransfer.types.includes('Files')) return;"
    );
    expect(tree).toContain('onDropFiles(paths, dir)');
    // 读完落点立刻清标志，不必等超时
    expect(tree).toContain('clearInternalDrag()');
  });

  it('不可用的来源不接受落点（磁盘没挂载，移过去必然失败）', () => {
    expect(tree).toMatch(/onDragOver=\{\s*source\.unavailable\s*\?\s*undefined\s*:/);
  });

  it('移动复用同一条落盘链路，不另写一份', () => {
    const ops = read('src/hooks/useFileOperations.ts');
    // 回调必须是 useCallback 包装的稳定引用（守卫 callbackStability.test.ts），
    // 这里只钉「落点入口仍存在且仍走 runMove」，不钉具体写法
    expect(ops).toContain('const handleMoveToFolder = useCallback(');
    expect(ops).toContain('await runMove(targets, targetDir);');
  });
});
