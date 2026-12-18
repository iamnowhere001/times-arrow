import React, { useCallback, useState } from 'react';
import { clearThumbnailCache } from '@/lib/cache/thumbCache';
import { clearAiCache, clearRuntimeCache, clearThumbCache } from '@/lib/dataAssets/health';
import { formatBytes } from '@/lib/format/format';
import { useDataHealth } from '@/hooks/useSettingsOverview';
import {
  ACTION_QUIET,
  ACTION_SECONDARY,
  CARD,
  Meter,
  PAGE,
  PageHeading,
  SectionLabel,
} from '@/components/settings/settingsPrimitives';

/**
 * 「缓存管理」页（2026-12-18 从「通用 · 存储」独立成页）。
 *
 * 原先它折叠在通用页的「存储」分组里：先点「管理」才展开，展开后还得靠滚动
 * 把面板拽进视野 —— 一个可再生的派生数据清理入口，却要两步才能看见现状。
 * 独立成页后打开就是全部三类缓存与占用，动作直接落在每一项右侧。
 *
 * 三类都是**可再生**数据：删了只是下次慢一点。每项的说明都讲清「清了之后
 * 要付出什么」—— 缩略图重新生成、运行缓存下次打开重建、AI 结果重新分析要再花
 * 一次调用钱。人物索引、人物模型与配置不在这里 —— 删掉要么得重扫全库，
 * 要么直接丢数据。
 *
 * 所有删除都由主进程再弹一次系统确认框；渲染层拿到的 `data: null` 是「用户取消」，
 * 不是失败，不该提示成功也不该提示错误。
 */

type Notify = (message: string, type: 'success' | 'info' | 'error' | 'warning') => void;
type Busy = 'corrupt' | 'all' | 'ai' | 'runtime' | null;

interface CachePanelProps {
  /** 面板之上又开了别的弹层（数据与备份）时暂停重取，关掉后刷新 */
  suspended?: boolean;
  onAiCacheCleared: () => void;
  onNotify: Notify;
}

export const CachePanel: React.FC<CachePanelProps> = ({
  suspended = false,
  onAiCacheCleared,
  onNotify,
}) => {
  const { health, healthError, loading, refresh } = useDataHealth(suspended);
  const [busy, setBusy] = useState<Busy>(null);

  const clearThumbs = useCallback(
    async (mode: 'corrupt' | 'all') => {
      setBusy(mode);
      try {
        const res = await clearThumbCache(mode);
        if (!res.ok) {
          onNotify(res.error, 'error');
          return;
        }
        if (!res.data) return;
        // 磁盘文件已删，内存里解析过的地址必须一起作废，否则复用时会得到坏图
        clearThumbnailCache();
        onNotify(
          res.data.removed > 0
            ? `已清理 ${res.data.removed} 个缩略图，释放 ${formatBytes(res.data.freedBytes)}`
            : '没有需要清理的缩略图',
          res.data.removed > 0 ? 'success' : 'info'
        );
        await refresh();
      } finally {
        setBusy(null);
      }
    },
    [onNotify, refresh]
  );

  const clearAi = useCallback(async () => {
    setBusy('ai');
    try {
      const res = await clearAiCache();
      if (!res.ok) {
        onNotify(res.error, 'error');
        return;
      }
      if (!res.data) return;
      // 主进程已删盘；渲染层内存副本与照片上的 AI 字段同步清掉，
      // 否则界面会继续显示已经不存在的结果，和「清空」自相矛盾
      onAiCacheCleared();
      const { removed, freedBytes } = res.data;
      if (removed > 0) {
        onNotify(`已清空 ${removed} 条 AI 分析结果`, 'success');
      } else if (freedBytes > 0) {
        onNotify('AI 分析缓存已是空的，已清理缓存文件', 'info');
      } else {
        onNotify('没有可清空的 AI 分析结果', 'info');
      }
      await refresh();
    } finally {
      setBusy(null);
    }
  }, [onAiCacheCleared, onNotify, refresh]);

  const clearRuntime = useCallback(async () => {
    setBusy('runtime');
    try {
      const res = await clearRuntimeCache();
      if (!res.ok) {
        onNotify(res.error, 'error');
        return;
      }
      if (!res.data) return;
      onNotify('已清理运行缓存，下次打开界面时会按需重建', 'success');
      await refresh();
    } finally {
      setBusy(null);
    }
  }, [onNotify, refresh]);

  const disabled = busy !== null;

  const thumbCache = health?.thumbCache ?? null;
  const aiItem = health?.storage.items.find((item) => item.key === 'aiCache') ?? null;
  const ratio =
    thumbCache && thumbCache.budgetBytes > 0 ? thumbCache.bytes / thumbCache.budgetBytes : 0;

  return (
    <div className={PAGE}>
      <PageHeading title="缓存管理" desc="缩略图、AI 分析结果与运行缓存；都会在需要时重新生成。" />

      {!health && loading ? (
        <section className={`${CARD} px-4 py-5`}>
          <p role="status" className="text-body text-[var(--text-tertiary)]">
            正在统计缓存占用…
          </p>
        </section>
      ) : !health ? (
        <section className={`${CARD} px-4 py-4`}>
          <p role="alert" className="text-body leading-relaxed text-[var(--accent-pink)]">
            {healthError ?? '缓存统计不可用'}
          </p>
          <button
            type="button"
            onClick={() => void refresh()}
            className={`${ACTION_SECONDARY} mt-3`}
          >
            重试
          </button>
        </section>
      ) : (
        <>
          {healthError && (
            <div
              role="status"
              className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-sm border border-[var(--border-subtle)] px-3 py-2"
            >
              <p className="text-micro leading-relaxed text-[var(--accent-orange)]">
                刷新失败，以下为上一次的统计：{healthError}
              </p>
              <button
                type="button"
                className={ACTION_QUIET}
                disabled={disabled}
                onClick={() => void refresh()}
              >
                重试
              </button>
            </div>
          )}

          <section aria-labelledby="settings-cache-storage">
            <SectionLabel>
              <span id="settings-cache-storage">缓存占用</span>
            </SectionLabel>
            <div className={`${CARD} divide-y divide-[var(--border-subtle)]`}>
              {/* 缩略图：唯一有预算上限的一类，用量条比数字更能说明「快满了」 */}
              <section className="px-4 py-4">
                <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                      <h3 className="text-body font-semibold text-[var(--text-primary)]">
                        缩略图缓存
                      </h3>
                      <span className="font-numeric text-micro tabular-nums text-[var(--text-tertiary)]">
                        {thumbCache?.files ?? 0} 个 · {formatBytes(thumbCache?.bytes ?? 0, 1)}
                      </span>
                      <span className="font-numeric text-micro tabular-nums text-[var(--text-quaternary)]">
                        预算 {formatBytes(thumbCache?.budgetBytes ?? 0, 1)}
                      </span>
                    </div>
                    <p className="mt-1 text-micro leading-relaxed text-[var(--text-tertiary)]">
                      {ratio >= 0.8
                        ? '已接近预算上限；超出后会在启动时自动修剪最久未访问的那部分。'
                        : '浏览时按需生成，超出预算时自动修剪最久未访问的那部分；清理后不影响照片与标注。'}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {thumbCache && thumbCache.corrupt > 0 && (
                      <button
                        type="button"
                        className={ACTION_QUIET}
                        disabled={disabled}
                        onClick={() => void clearThumbs('corrupt')}
                      >
                        {busy === 'corrupt' ? '清理中…' : `清理损坏项 ${thumbCache.corrupt}`}
                      </button>
                    )}
                    <button
                      type="button"
                      className={ACTION_SECONDARY}
                      disabled={disabled || !thumbCache || thumbCache.files === 0}
                      onClick={() => void clearThumbs('all')}
                    >
                      {busy === 'all' ? '清理中…' : '清理全部'}
                    </button>
                  </div>
                </div>
                <div className="mt-3">
                  <Meter ratio={ratio} label="缩略图缓存预算占用" />
                </div>
              </section>

              {/* AI 结果：删了不影响照片，但要重新花一次调用钱 —— 说明里必须讲清代价 */}
              <section className="px-4 py-4">
                <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                      <h3 className="text-body font-semibold text-[var(--text-primary)]">
                        AI 分析缓存
                      </h3>
                      <span className="font-numeric text-micro tabular-nums text-[var(--text-tertiary)]">
                        {aiItem ? formatBytes(aiItem.bytes, 1) : '暂无结果'}
                      </span>
                    </div>
                    <p className="mt-1 text-micro leading-relaxed text-[var(--text-tertiary)]">
                      AI
                      生成的描述与标签会从界面移除；照片、收藏、手动标签与相簿不受影响，需要时重新分析会再调用一次接口。
                    </p>
                  </div>
                  <button
                    type="button"
                    className={`${ACTION_SECONDARY} shrink-0`}
                    disabled={disabled || !aiItem}
                    onClick={() => void clearAi()}
                  >
                    {busy === 'ai' ? '清空中…' : '清空分析结果'}
                  </button>
                </div>
              </section>

              {/* 运行缓存：这一项原先只在「数据与备份 → 健康」里，设置页找不到 */}
              <section className="px-4 py-4">
                <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                      <h3 className="text-body font-semibold text-[var(--text-primary)]">
                        运行缓存
                      </h3>
                      <span className="text-micro text-[var(--text-tertiary)]">界面渲染缓存</span>
                    </div>
                    <p className="mt-1 text-micro leading-relaxed text-[var(--text-tertiary)]">
                      只清界面渲染产生的临时文件，下次打开时自动重建；设置、标注与照片都不动。
                    </p>
                  </div>
                  <button
                    type="button"
                    className={`${ACTION_SECONDARY} shrink-0`}
                    disabled={disabled}
                    onClick={() => void clearRuntime()}
                  >
                    {busy === 'runtime' ? '清理中…' : '清理运行缓存'}
                  </button>
                </div>
              </section>

              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 px-4 py-3">
                <span className="font-numeric text-micro tabular-nums text-[var(--text-tertiary)]">
                  本机数据合计 {formatBytes(health.storage.totalBytes, 1)}
                </span>
                <span className="text-micro text-[var(--text-tertiary)]">（不含照片与备份）</span>
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
};

export default CachePanel;
