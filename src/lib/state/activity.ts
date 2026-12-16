/**
 * 进行中的长任务（跨页面活动状态，2026-12-16 F45）。
 *
 * 各任务 Hook 把自己的进度报进来（导入 / 恢复 / 重复检测 / 人物扫描 / 导出……），
 * 顶栏的统一活动指示器订阅同一份快照；同一份上报顺手转给主进程——
 * Dock 进度条与「窗口不在前台时的完成通知」由主进程负责（见 `main/activity.cjs`）。
 *
 * 两个刻意的边界：
 * - **只存进行中的任务**：结束时立刻移除，留历史只会让指示器变成第二个通知中心；
 * - **不把 detail（当前文件名等）发给主进程**：主进程只需要任务名、进度与完成摘要；
 *   detail 只用于本机弹层展示。
 *
 * 快照引用稳定：没有字段变化时不替换数组、不通知订阅者（`useSyncExternalStore` 的硬要求）。
 */

export type ActivityTerminalState = 'done' | 'cancelled' | 'failed';

export interface ActivityReportInput {
  /** 稳定的任务标识（同一任务反复上报同一个 id，如 ingest / duplicates / face-scan） */
  id: string;
  /** 任务类别（无障碍 / 图标选择用，当前只区分显示） */
  kind?: string;
  /** 主文案（如「导入照片」「检测重复照片」） */
  label: string;
  /** 副文案（如当前来源名）；只在本机界面展示，不发送主进程 */
  detail?: string;
  /** 0–1；null / 缺省 = 进度不确定 */
  progress?: number | null;
  /** 点击「取消」时执行的既有取消入口 */
  cancel?: () => void;
}

export interface ActivityView {
  id: string;
  kind: string;
  label: string;
  detail?: string;
  progress: number | null;
  startedAt: number;
}

export interface FinishActivityOptions {
  state?: ActivityTerminalState;
  /** 完成时给主进程的摘要（窗口不在前台时用作通知正文），不含路径 */
  summary?: string;
  /** 任务已不在进行中时用于通知的备用任务名 */
  label?: string;
}

type Listener = () => void;

const active = new Map<string, ActivityView>();
const cancelHandlers = new Map<string, () => void>();
const listeners = new Set<Listener>();
let snapshot: readonly ActivityView[] = Object.freeze([]);
/** 主进程侧上行去重：同一任务名 / 百分比不变时不重复发 IPC */
const lastSent = new Map<string, string>();

const rebuild = () => {
  const next = Object.freeze([...active.values()].map((item) => Object.freeze({ ...item })));
  const unchanged =
    next.length === snapshot.length &&
    next.every((item, index) => {
      const prev = snapshot[index];
      return (
        prev.id === item.id &&
        prev.kind === item.kind &&
        prev.label === item.label &&
        prev.detail === item.detail &&
        prev.progress === item.progress &&
        prev.startedAt === item.startedAt
      );
    });
  if (unchanged) return;
  snapshot = next;
  for (const listener of listeners) listener();
};

const bridge = () => {
  if (typeof window === 'undefined') return undefined;
  return window.electronAPI;
};

const sendMain = (payload: ActivityReportPayload): void => {
  try {
    const api = bridge();
    if (!api?.reportActivity) return;
    void Promise.resolve(api.reportActivity(payload)).catch(() => {});
  } catch {
    /* 桥不可用（Web 预览 / 测试）时只保留本机 UI 状态 */
  }
};

const clampProgress = (value: number | null | undefined): number | null => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.min(1, Math.max(0, value));
};

/** 上报一个进行中的任务（重复调用会合并更新；结束时改用 finishActivity） */
export function reportActivity(input: ActivityReportInput): void {
  const id = typeof input.id === 'string' ? input.id.trim() : '';
  if (!id) return;
  const label = (typeof input.label === 'string' && input.label.trim()) || id;
  const detail =
    typeof input.detail === 'string' && input.detail.trim() ? input.detail.trim() : undefined;
  const progress = clampProgress(input.progress);
  if (input.cancel) cancelHandlers.set(id, input.cancel);

  const existing = active.get(id);
  const next: ActivityView = {
    id,
    kind: input.kind ?? existing?.kind ?? 'task',
    label,
    detail,
    progress,
    startedAt: existing?.startedAt ?? Date.now(),
  };
  const changed =
    !existing ||
    existing.kind !== next.kind ||
    existing.label !== next.label ||
    existing.detail !== next.detail ||
    existing.progress !== next.progress;
  if (changed) {
    active.set(id, next);
    rebuild();
  }

  const progressKey = progress === null ? 'x' : String(Math.round(progress * 100));
  const sentKey = `${label}|${progressKey}`;
  if (lastSent.get(id) === sentKey) return;
  lastSent.set(id, sentKey);
  sendMain({ taskId: id, label, progress, state: 'running' });
}

/** 结束一个任务；只有 state='done' 时主进程才可能在窗口不在前台时发完成通知 */
export function finishActivity(id: string, options: FinishActivityOptions = {}): void {
  if (typeof id !== 'string' || !id) return;
  const existing = active.get(id);
  const hadSent = lastSent.has(id);
  // 已结束且从未上报过主进程的 id 不重复发（避免重复通知）
  if (!existing && !hadSent) return;
  const state: ActivityTerminalState = options.state ?? 'done';
  const label = existing?.label ?? options.label ?? id;
  active.delete(id);
  cancelHandlers.delete(id);
  lastSent.delete(id);
  if (existing) rebuild();
  sendMain({
    taskId: id,
    label,
    progress: state === 'done' ? 1 : null,
    state,
    ...(state === 'done' && options.summary ? { summary: options.summary } : {}),
  });
}

/** 触发任务自己的取消入口（与既有的取消按钮 / 链路一致） */
export function cancelActivity(id: string): void {
  const handler = cancelHandlers.get(id);
  if (!handler) return;
  try {
    handler();
  } catch {
    /* 取消回调内部通常只发起状态变更，不应让 UI 崩掉 */
  }
}

export const subscribeActivities = (listener: Listener): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const getActivitiesSnapshot = (): readonly ActivityView[] => snapshot;

/** 测试清理（不通知订阅者） */
export function resetActivitiesForTests(): void {
  active.clear();
  cancelHandlers.clear();
  lastSent.clear();
  snapshot = Object.freeze([]);
}
