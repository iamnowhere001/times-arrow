/**
 * 本地性能读数的渲染层薄封装（只读、无参数）。
 *
 * 组件不直接调 IPC；读数只在本机「数据与备份 · 健康检查」折叠区展示。
 */
import { bridgeUnavailableText } from '@/lib/platform/runtime';

export const loadPerfSnapshot = async (): Promise<IpcResult<PerfMetricsPayload>> => {
  const api = window.electronAPI;
  if (!api?.getPerfSnapshot) {
    return { ok: false, error: bridgeUnavailableText('性能读数') };
  }
  return api.getPerfSnapshot();
};
