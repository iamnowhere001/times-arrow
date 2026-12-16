'use strict';

/**
 * 长任务的平台反馈：Dock 进度条 + 完成时的本地通知。
 *
 * 渲染层通过 `activity-update` 报「当前最值得展示的长任务状态」（导入 / 恢复 /
 * 重复检测 / 人物扫描 / 导出 / 未来的 OCR 批处理共用同一条通道）：
 * - `running`：Dock 图标显示对应进度（`setProgressBar`）；进度未知时用不确定态。
 * - `done`：清掉 Dock 进度；窗口不在前台时用 `new Notification` 发一条本地通知，
 *   点击通知恢复并聚焦窗口。窗口就在前台时不打扰。
 * - `cancelled` / `failed`：只清进度，不再发通知（用户自己取消，或界面已有错误提示）。
 *
 * 约束（与 privacy / 纯本地一致）：
 * - 这只是本地系统 UI，不联网、不写盘；
 * - 只接收任务名、0–1 进度与一句完成摘要，不接收任何文件路径 / 文件名；
 *   渲染层不把 detail（当前文件名）传过来，多任务用 taskId 区分。
 */

const MAX_TASK_ID = 80;
const MAX_LABEL = 80;
const MAX_SUMMARY = 160;
const ACTIVITY_STATES = new Set(['running', 'done', 'cancelled', 'failed']);

const clip = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

/** 归一化渲染层上报值：字段非法时返回 null，不让畸形 payload 影响主进程 */
function normalizeActivity(input) {
  if (!input || typeof input !== 'object') return null;
  const taskId = clip(input.taskId, MAX_TASK_ID);
  const state =
    typeof input.state === 'string' && ACTIVITY_STATES.has(input.state) ? input.state : null;
  if (!taskId || !state) return null;
  const rawProgress = input.progress;
  const progress =
    typeof rawProgress === 'number' && Number.isFinite(rawProgress)
      ? Math.min(1, Math.max(0, rawProgress))
      : null;
  return {
    taskId,
    label: clip(input.label, MAX_LABEL),
    state,
    progress,
    summary: clip(input.summary, MAX_SUMMARY),
  };
}

/**
 * @param {{
 *   windowManager: { get: () => import('electron').BrowserWindow | null },
 *   logger?: { warn?: Function, info?: Function },
 *   NotificationClass?: (new (options: { title: string, body: string }) => any) & { isSupported?: () => boolean },
 * }} deps
 */
function createActivityBridge({ windowManager, logger, NotificationClass }) {
  /** taskId → { label, progress }（当前运行中的长任务） */
  const running = new Map();

  const windowOf = () => {
    try {
      return windowManager.get();
    } catch {
      return null;
    }
  };

  /** 把当前运行任务汇总到 Dock 图标：有进行中的任务就显示进度，否则移除 */
  function syncDock() {
    const win = windowOf();
    if (!win || (typeof win.isDestroyed === 'function' && win.isDestroyed())) return;
    try {
      if (running.size === 0) {
        win.setProgressBar(-1);
        return;
      }
      // 只展示最近更新的一条任务（通常同时只有一个长任务；多任务时取最后上报的）
      let latest = null;
      for (const entry of running.values()) latest = entry;
      win.setProgressBar(latest.progress === null ? 2 : latest.progress);
    } catch (error) {
      logger?.warn?.('[activity] 更新 Dock 进度失败:', error?.message || error);
    }
  }

  /** 窗口不在前台时发一条本地通知；点击恢复窗口 */
  function notifyWhenBackground(body) {
    const win = windowOf();
    const foreground =
      Boolean(win) &&
      typeof win.isFocused === 'function' &&
      win.isFocused() &&
      !(typeof win.isMinimized === 'function' && win.isMinimized());
    if (foreground) return;

    const Ctor = NotificationClass;
    if (typeof Ctor !== 'function') return;
    try {
      if (typeof Ctor.isSupported === 'function' && !Ctor.isSupported()) return;
      const notification = new Ctor({ title: '显影', body });
      notification.on?.('click', () => {
        const target = windowOf();
        if (!target) return;
        try {
          if (typeof target.isMinimized === 'function' && target.isMinimized()) target.restore();
          target.show();
          target.focus();
        } catch {
          /* 窗口已销毁 */
        }
      });
      notification.show?.();
    } catch (error) {
      logger?.warn?.('[activity] 发送本地通知失败:', error?.message || error);
    }
  }

  /** 应用一条渲染层上报；返回是否被接受 */
  function apply(input) {
    const activity = normalizeActivity(input);
    if (!activity) return false;
    const { taskId, label, state, progress, summary } = activity;

    if (state === 'running') {
      running.set(taskId, { label, progress });
      syncDock();
      return true;
    }

    running.delete(taskId);
    syncDock();
    if (state === 'done') {
      const fallback = label ? `${label}完成` : '任务完成';
      notifyWhenBackground(summary || fallback);
    }
    return true;
  }

  /** 应用退出 / 窗口销毁前清掉 Dock 上的残留进度 */
  function reset() {
    if (running.size === 0) return;
    running.clear();
    syncDock();
  }

  return { apply, reset };
}

module.exports = { createActivityBridge, normalizeActivity };
