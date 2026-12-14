import { useCallback, useEffect, useState } from 'react';
import type { AiConfigSnapshot } from '@/types';
import { loadDataHealth } from '@/lib/dataAssets/health';
import { getAiConfig, hasAiConfigApi } from '@/services/aiService';

/**
 * 设置页的「本机现状」快照（2026-12-14）。
 *
 * 设置页原先只有入口没有事实：「数据与备份」是一行按钮，用户点进去才知道自己有
 * 3 份快照、还是根本没配过 AI。这个 hook 把两处**只读**状态一次取齐，让每一行
 * 都能先说现状、再给入口。
 *
 * 为什么放在 hooks 而不是组件里各取一次：通用页的「缓存占用」与「本机数据」读的是
 * 同一份健康报告，各自请求会得到两个时间点的数字，界面自相矛盾；而且清理缓存后
 * 需要同时刷新两处，写在一处才能保证一起变。
 *
 * 只读、不写盘、不发网络请求（AI 配置由主进程读本机文件，密钥永远不回渲染层）。
 */

export interface SettingsOverview {
  /** 健康报告；null = 还没取到（加载中或当前环境不支持） */
  health: DataHealthReport | null;
  healthError: string | null;
  /** AI 配置快照（无密钥明文）；null = 还没取到或环境不支持 */
  ai: AiConfigSnapshot | null;
  loading: boolean;
  /** 清理缓存之类动作完成后重新取一次 */
  refresh: () => Promise<void>;
}

export const useSettingsOverview = (): SettingsOverview => {
  const [health, setHealth] = useState<DataHealthReport | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [ai, setAi] = useState<AiConfigSnapshot | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    // 两条通道互不依赖：AI 读不到不该拖住缓存统计，反之亦然
    const [healthRes, aiRes] = await Promise.all([
      loadDataHealth(),
      hasAiConfigApi()
        ? getAiConfig().catch(() => null)
        : Promise.resolve<IpcResult<AiConfigSnapshot> | null>(null),
    ]);

    if (healthRes.ok) {
      setHealth(healthRes.data);
      setHealthError(null);
    } else {
      setHealthError(healthRes.error);
    }
    if (aiRes?.ok) setAi(aiRes.data);
    setLoading(false);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { health, healthError, ai, loading, refresh };
};
