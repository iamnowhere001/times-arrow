import { useCallback, useEffect, useRef, useState } from 'react';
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
 *
 * 两条容易被忽略的时序：
 * - **子弹层关闭后必须重取**：在 AI 设置里保存密钥、或在数据与备份里做了路径重连，
 *   回来时设置页仍挂在原地（没重挂就不会重跑挂载 effect）。`suspended` 由
 *   true 变回 false 就是「子弹层刚关掉」的信号。
 * - **并发刷新只认最后一次**：连续点「重试」或清理后立刻刷新时，先发的请求可能后到，
 *   不设序号会让旧快照覆盖新快照。
 */

export interface SettingsOverview {
  /** 健康报告；null = 还没取到（加载中或当前环境不支持） */
  health: DataHealthReport | null;
  healthError: string | null;
  /** AI 配置快照（无密钥明文）；null = 还没取到或环境不支持 */
  ai: AiConfigSnapshot | null;
  /** AI 配置读取失败的原因；null = 正常 */
  aiError: string | null;
  loading: boolean;
  /** 清理缓存之类动作完成后重新取一次 */
  refresh: () => Promise<void>;
}

export const useSettingsOverview = (suspended = false): SettingsOverview => {
  const [health, setHealth] = useState<DataHealthReport | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [ai, setAi] = useState<AiConfigSnapshot | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  /** 最新一次刷新的序号；旧请求回来时直接丢弃，避免覆盖新状态 */
  const requestSeqRef = useRef(0);

  const refresh = useCallback(async () => {
    const seq = requestSeqRef.current + 1;
    requestSeqRef.current = seq;

    // 两条通道互不依赖：AI 读不到不该拖住缓存统计，反之亦然
    const [healthRes, aiRes] = await Promise.all([
      loadDataHealth().catch((error: unknown) => ({
        ok: false as const,
        error: error instanceof Error ? error.message : '读取本机数据失败',
      })),
      hasAiConfigApi()
        ? getAiConfig().catch((error: unknown) => ({
            ok: false as const,
            error: error instanceof Error ? error.message : '读取 AI 配置失败',
          }))
        : Promise.resolve(null),
    ]);

    // 过期响应：只丢弃，不动 loading —— 最新那次请求会负责收尾
    if (seq !== requestSeqRef.current) return;

    if (healthRes.ok) {
      setHealth(healthRes.data);
      setHealthError(null);
    } else {
      // 已有旧报告时保留它：一次刷新失败不该把可用的事实整块换成错误页
      setHealthError(healthRes.error);
    }
    if (aiRes) {
      if (aiRes.ok) {
        setAi(aiRes.data);
        setAiError(null);
      } else {
        setAiError(aiRes.error);
      }
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // 子弹层（AI 设置 / 数据与备份）关闭后重取一次，回到设置页看到的就是刚改完的状态
  const wasSuspendedRef = useRef(suspended);
  useEffect(() => {
    const was = wasSuspendedRef.current;
    wasSuspendedRef.current = suspended;
    if (was && !suspended) void refresh();
  }, [suspended, refresh]);

  return { health, healthError, ai, aiError, loading, refresh };
};
