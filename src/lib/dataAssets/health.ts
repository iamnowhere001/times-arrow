/**
 * 「数据健康检查」的渲染层薄封装（随 v0.6.7 交付；扩展见）。
 *
 * 组件不直接调 IPC：一是分层守卫要求组件直连 IPC 只减不增，
 * 二是这两个动作都属于「数据与备份」域，放在 lib 里更容易被将来的入口复用。
 */

import { bridgeUnavailableText } from '@/lib/platform/runtime';

/** 拉取健康报告；通道缺失时返回可直接展示的失败结果 */
export const loadDataHealth = async (): Promise<IpcResult<DataHealthReport>> => {
  const api = window.electronAPI;
  if (!api?.getDataHealth) {
    return { ok: false, error: bridgeUnavailableText('健康检查') };
  }
  return api.getDataHealth();
};

/** 清理缩略图缓存；用户取消时 data 为 null，不是失败 */
export const clearThumbCache = async (
  mode: 'all' | 'corrupt'
): Promise<IpcResult<{ removed: number; freedBytes: number } | null>> => {
  const api = window.electronAPI;
  if (!api?.clearThumbCache) {
    return { ok: false, error: bridgeUnavailableText('清理缩略图缓存') };
  }
  return api.clearThumbCache(mode);
};

/** 清空 AI 分析缓存（描述与标签）；用户取消时 data 为 null，不是失败 */
export const clearAiCache = async (): Promise<
  IpcResult<{ removed: number; freedBytes: number } | null>
> => {
  const api = window.electronAPI;
  if (!api?.clearAiCache) {
    return { ok: false, error: bridgeUnavailableText('清空 AI 分析缓存') };
  }
  return api.clearAiCache();
};

/** 清理界面渲染缓存；用户取消时 data 为 null，不是失败 */
export const clearRuntimeCache = async (): Promise<IpcResult<{ cleared: boolean } | null>> => {
  const api = window.electronAPI;
  if (!api?.clearRuntimeCache) {
    return { ok: false, error: bridgeUnavailableText('清理运行缓存') };
  }
  return api.clearRuntimeCache();
};

/** 打开崩溃日志；成功返回 null，失败返回可直接展示的文案 */
export const openCrashLogFile = async (): Promise<string | null> => {
  const api = window.electronAPI;
  if (!api?.openCrashLog) return bridgeUnavailableText('打开日志');
  const result = await api.openCrashLog();
  return result.ok ? null : result.error;
};
