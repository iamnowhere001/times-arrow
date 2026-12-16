/**
 * 渲染层活动状态（F45）与平台反馈接线守卫。
 *
 * - 快照引用稳定（不变不通知）；任务结束即移除；
 * - 上报主进程的 payload 只有任务名 / 进度 / 状态 / 摘要，**不带 detail**（当前文件名等）；
 * - 取消入口转发到任务自己的取消回调；
 * - 各长任务 Hook 确实把进度报进同一份状态（静态接线断言）。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  reportActivity,
  finishActivity,
  cancelActivity,
  subscribeActivities,
  getActivitiesSnapshot,
  resetActivitiesForTests,
} from '@/lib/state/activity';

const ROOT = resolve(process.cwd());
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

let sent: ActivityReportPayload[] = [];

beforeEach(() => {
  resetActivitiesForTests();
  sent = [];
  (globalThis as unknown as { window?: unknown }).window = {
    electronAPI: {
      reportActivity: (payload: ActivityReportPayload) => {
        sent.push(payload);
        return Promise.resolve({ ok: true, data: true });
      },
    },
  };
});

describe('活动状态 store', () => {
  it('上报后可读、进度变化通知；字段未变不重复通知', () => {
    let notifications = 0;
    const off = subscribeActivities(() => {
      notifications += 1;
    });
    reportActivity({
      id: 'ingest',
      kind: 'ingest',
      label: '导入照片',
      detail: 'a.jpg',
      progress: 0.1,
    });
    const first = getActivitiesSnapshot();
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({
      id: 'ingest',
      label: '导入照片',
      detail: 'a.jpg',
      progress: 0.1,
    });
    const before = notifications;
    reportActivity({
      id: 'ingest',
      kind: 'ingest',
      label: '导入照片',
      detail: 'a.jpg',
      progress: 0.1,
    });
    expect(notifications).toBe(before);
    expect(getActivitiesSnapshot()).toBe(first);
    reportActivity({
      id: 'ingest',
      kind: 'ingest',
      label: '导入照片',
      detail: 'a.jpg',
      progress: 0.5,
    });
    expect(getActivitiesSnapshot()).not.toBe(first);
    off();
  });

  it('上报主进程不含 detail（文件名只留本机）', () => {
    reportActivity({
      id: 'export',
      kind: 'export',
      label: '导出照片',
      detail: '/private/secret-name.jpg',
      progress: 0.2,
    });
    const payload = sent.at(-1);
    expect(payload).toBeDefined();
    expect(JSON.stringify(payload)).not.toContain('secret-name');
    expect(payload).toMatchObject({
      taskId: 'export',
      label: '导出照片',
      state: 'running',
      progress: 0.2,
    });
    expect('detail' in (payload as object)).toBe(false);
  });

  it('结束后从活动列表移除；done 带摘要，取消 / 失败不带摘要', () => {
    reportActivity({ id: 'ingest', label: '导入照片', progress: 0.5 });
    finishActivity('ingest', { state: 'done', summary: '已导入 12 项' });
    expect(getActivitiesSnapshot()).toHaveLength(0);
    expect(sent.at(-1)).toMatchObject({ state: 'done', summary: '已导入 12 项' });

    reportActivity({ id: 'dup', label: '检测重复照片', progress: 0.5 });
    finishActivity('dup', { state: 'cancelled', summary: '不应发送' });
    expect(sent.at(-1)).toMatchObject({ state: 'cancelled' });
    expect(sent.at(-1)?.summary).toBeUndefined();

    reportActivity({ id: 'x', label: '导出照片', progress: 0.5 });
    finishActivity('x', { state: 'failed' });
    expect(sent.at(-1)).toMatchObject({ state: 'failed' });
  });

  it('取消回调触发任务自己的取消入口；没有回调时安全无操作', () => {
    const cancel = vi.fn();
    reportActivity({ id: 'face-scan', label: '识别人物', progress: null, cancel });
    cancelActivity('face-scan');
    expect(cancel).toHaveBeenCalledTimes(1);
    cancelActivity('missing');
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('未上报过的任务直接 finish 不向主进程发空状态（避免重复通知）', () => {
    finishActivity('never', { state: 'done', summary: 'x' });
    expect(sent).toHaveLength(0);
  });
});

describe('平台反馈接线守卫', () => {
  it('各长任务 Hook 都上报统一活动状态', () => {
    expect(read('src/hooks/useIngestPipeline.ts')).toContain(
      "reportActivity({\n        id: 'ingest'"
    );
    expect(read('src/hooks/useDuplicateDetection.ts')).toContain("id: 'duplicates'");
    expect(read('src/hooks/useFaceRecognition.ts')).toContain("id: 'face-scan'");
    expect(read('src/components/modal/ExportModal.tsx')).toContain("id: 'export'");
  });

  it('顶栏两处入口都有活动指示器，且不渲染历史列表', () => {
    expect(read('src/components/layout/Toolbar.tsx')).toContain('ActivityIndicator');
    expect(read('src/components/layout/ViewHeader.tsx')).toContain('ActivityIndicator');
    const indicator = read('src/components/common/ActivityIndicator.tsx');
    expect(indicator).toContain('useActivities');
    expect(indicator).toContain('cancelActivity');
    expect(indicator).toContain('aria-expanded');
    expect(indicator).toContain('aria-label');
  });

  it('主进程注册 activity-update 并通过活动桥更新 Dock / 通知', () => {
    const main = read('electron/main.cjs');
    expect(main).toContain("handle('activity-report'");
    expect(main).toContain('createActivityBridge');
    expect(read('electron/main/activity.cjs')).toContain('setProgressBar');
    expect(read('electron/main/activity.cjs')).toContain('Notification');
  });
});
