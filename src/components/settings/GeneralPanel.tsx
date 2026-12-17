import React, { useCallback, useEffect, useRef, useState } from 'react';
import { clearThumbnailCache } from '@/lib/cache/thumbCache';
import { clearAiCache, clearRuntimeCache, clearThumbCache } from '@/lib/dataAssets/health';
import { formatBytes } from '@/lib/format/format';
import { useSettingsOverview } from '@/hooks/useSettingsOverview';
import {
  ACTION_QUIET,
  ACTION_SECONDARY,
  CARD,
  DatabaseIcon,
  Fact,
  FactDot,
  LayersIcon,
  Meter,
  PAGE,
  PageHeading,
  SectionLabel,
  SettingsRow,
  ShieldIcon,
  SparklesIcon,
  StatusBadge,
  relativeTime,
} from '@/components/settings/settingsPrimitives';

/**
 * 「通用」页（2026-12-14 重做）。
 *
 * 上一版是「三行 + 三个按钮」：每行只承担一个入口，用户看不出本机现在是什么状态 ——
 * 有没有快照、配没配 AI、缓存占了预算的多少，全要点进去才知道。这一版把这三件事
 * 分成两组，每行先给**事实**（份数 / 时间 / 占用 / 是否配置），再给入口：
 *
 * - 本机数据：数据与备份、AI 分析 —— 有状态、有出口；
 * - 存储：缓存都是**可再生的派生数据**，所以动作可以就地给出，不必再开一层弹窗。
 *
 * 分组不是装饰：上组是「数据与凭据」（丢了要重来），下组是「随时可重建的缓存」
 * （清了只是慢一次）。两类东西的风险完全不同，放在同一张卡里会让人以为清理缓存
 * 和恢复配置是一回事。
 */

export type Notify = (message: string, type: 'success' | 'info' | 'error' | 'warning') => void;

interface GeneralPanelProps {
  /** 面板之上又开了别的弹层（AI 设置 / 数据与备份）：关掉后要重取本机状态 */
  suspended?: boolean;
  /** 打开数据与备份；可按当前状态直接落到「路径重连」 */
  onOpenDataAssets: (tab?: 'operations' | 'relink') => void;
  onOpenAiSettings: () => void;
  onAiCacheCleared: () => void;
  onNotify: Notify;
}

/* ------------------------------------------------------------------ */
/* 行内事实                                                            */
/* ------------------------------------------------------------------ */

interface FactItem {
  key: string;
  label: string;
  tone?: 'neutral' | 'warning' | 'danger' | 'success';
}

/**
 * 事实之间用中点分隔；某项为 warning 时它自己带色，不做整行染色。
 * 用 span（display:flex）而不是 div：它渲染在整行 `<button>` 内部，
 * button 只允许 phrasing 内容。
 */
const Facts: React.FC<{ items: FactItem[] }> = ({ items }) => (
  <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
    {items.map((item, index) => (
      <React.Fragment key={item.key}>
        {index > 0 && <FactDot />}
        <Fact tone={item.tone}>{item.label}</Fact>
      </React.Fragment>
    ))}
  </span>
);

/** 相对时间的「最近」表述：`刚刚` 拼成「最近 刚刚」读起来像口吃，单独给一句 */
const latestSnapshotLabel = (timestamp: number): string | null => {
  const ago = relativeTime(timestamp);
  if (!ago) return null;
  return ago === '刚刚' ? '刚刚更新' : `最近更新 ${ago}`;
};

/* ------------------------------------------------------------------ */
/* 缓存面板                                                            */
/* ------------------------------------------------------------------ */

interface CachePanelProps {
  health: DataHealthReport | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => Promise<void>;
  onAiCacheCleared: () => void;
  onNotify: Notify;
}

type Busy = 'corrupt' | 'all' | 'ai' | 'runtime' | null;

/**
 * 缓存面板：三类**可再生**数据。
 *
 * 人物索引、人物模型与配置不在这里 —— 删掉要么得重扫全库，要么直接丢数据。
 * 「能不能清」的唯一判据是「清了会不会比不清理更麻烦」，不是「它占不占空间」。
 *
 * 所有删除都由主进程再弹一次系统确认框；渲染层拿到的 `data: null` 是「用户取消」，
 * 不是失败，不该提示成功也不该提示错误。
 */
const CachePanel: React.FC<CachePanelProps> = ({
  health,
  loading,
  error,
  onRefresh,
  onAiCacheCleared,
  onNotify,
}) => {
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
        await onRefresh();
      } finally {
        setBusy(null);
      }
    },
    [onNotify, onRefresh]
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
      await onRefresh();
    } finally {
      setBusy(null);
    }
  }, [onAiCacheCleared, onNotify, onRefresh]);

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
      await onRefresh();
    } finally {
      setBusy(null);
    }
  }, [onNotify, onRefresh]);

  if (loading) {
    return (
      <div className="border-t border-[var(--border-subtle)] px-4 py-5 text-body text-[var(--text-tertiary)]">
        正在统计缓存占用…
      </div>
    );
  }

  // 只有「完全没有报告」才把整块换成错误页；有旧报告时继续显示数据，错误另起一行说明
  if (!health) {
    return (
      <div className="border-t border-[var(--border-subtle)] px-4 py-4">
        <p role="alert" className="text-body leading-relaxed text-[var(--accent-pink)]">
          {error ?? '缓存统计不可用'}
        </p>
        <button
          type="button"
          onClick={() => void onRefresh()}
          className={`${ACTION_SECONDARY} mt-2`}
        >
          重试
        </button>
      </div>
    );
  }

  const { thumbCache, storage } = health;
  const aiItem = storage.items.find((item) => item.key === 'aiCache') ?? null;
  const ratio = thumbCache.budgetBytes > 0 ? thumbCache.bytes / thumbCache.budgetBytes : 0;
  const disabled = busy !== null;

  return (
    <div className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)] bg-[var(--bg-glass)]">
      {error && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-4 py-2">
          <p role="status" className="text-micro leading-relaxed text-[var(--accent-orange)]">
            刷新失败，以下为上一次的统计：{error}
          </p>
          <button
            type="button"
            className={ACTION_QUIET}
            disabled={disabled}
            onClick={() => void onRefresh()}
          >
            重试
          </button>
        </div>
      )}
      {/* 缩略图：唯一有预算上限的一类，用量条比数字更能说明「快满了」 */}
      <section className="px-4 py-3.5">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h3 className="text-body font-semibold text-[var(--text-primary)]">缩略图缓存</h3>
          <span className="font-numeric text-micro tabular-nums text-[var(--text-tertiary)]">
            {thumbCache.files} 个 · {formatBytes(thumbCache.bytes, 1)}
          </span>
          <span className="font-numeric text-micro tabular-nums text-[var(--text-quaternary)]">
            预算 {formatBytes(thumbCache.budgetBytes, 1)}
          </span>
          <div className="ml-auto flex items-center gap-1">
            {thumbCache.corrupt > 0 && (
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
              className={ACTION_QUIET}
              disabled={disabled || thumbCache.files === 0}
              onClick={() => void clearThumbs('all')}
            >
              {busy === 'all' ? '清理中…' : '清理全部'}
            </button>
          </div>
        </div>
        <div className="mt-2">
          <Meter ratio={ratio} label="缩略图缓存预算占用" />
        </div>
        <p className="mt-1.5 text-micro leading-relaxed text-[var(--text-tertiary)]">
          {ratio >= 0.8
            ? '已接近预算上限；超出后会在启动时自动修剪最久未访问的那部分。'
            : '超出预算时按最久未访问自动修剪；清理后浏览时按需重建，不影响照片与标注。'}
        </p>
      </section>

      {/* AI 结果：删了不影响照片，但要重新花一次调用钱 —— 说明里必须讲清代价 */}
      <section className="px-4 py-3.5">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h3 className="text-body font-semibold text-[var(--text-primary)]">AI 分析缓存</h3>
          <span className="font-numeric text-micro tabular-nums text-[var(--text-tertiary)]">
            {aiItem ? formatBytes(aiItem.bytes, 1) : '暂无结果'}
          </span>
          <button
            type="button"
            className={`${ACTION_QUIET} ml-auto`}
            disabled={disabled || !aiItem}
            onClick={() => void clearAi()}
          >
            {busy === 'ai' ? '清空中…' : '清空分析结果'}
          </button>
        </div>
        <p className="mt-1 text-micro leading-relaxed text-[var(--text-tertiary)]">
          AI 生成的描述与标签会从界面移除；照片、收藏、手动标签与相簿不受影响，需要时重新分析。
        </p>
      </section>

      {/* 运行缓存：这一项原先只在「数据与备份 → 健康」里，设置页找不到 */}
      <section className="px-4 py-3.5">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h3 className="text-body font-semibold text-[var(--text-primary)]">运行缓存</h3>
          <span className="text-micro text-[var(--text-tertiary)]">界面渲染缓存</span>
          <button
            type="button"
            className={`${ACTION_QUIET} ml-auto`}
            disabled={disabled}
            onClick={() => void clearRuntime()}
          >
            {busy === 'runtime' ? '清理中…' : '清理运行缓存'}
          </button>
        </div>
        <p className="mt-1 text-micro leading-relaxed text-[var(--text-tertiary)]">
          只清界面渲染产生的临时文件，下次打开时自动重建；设置、标注与照片都不动。
        </p>
      </section>

      <div className="flex items-center gap-1.5 px-4 py-2.5">
        <span className="font-numeric text-micro tabular-nums text-[var(--text-tertiary)]">
          本机数据合计 {formatBytes(storage.totalBytes, 1)}
        </span>
        <span className="text-micro text-[var(--text-tertiary)]">（不含照片与备份）</span>
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* 通用页                                                              */
/* ------------------------------------------------------------------ */

export const GeneralPanel: React.FC<GeneralPanelProps> = ({
  suspended = false,
  onOpenDataAssets,
  onOpenAiSettings,
  onAiCacheCleared,
  onNotify,
}) => {
  const { health, healthError, ai, aiError, loading, refresh } = useSettingsOverview(suspended);
  const [cacheOpen, setCacheOpen] = useState(false);
  const cachePanelRef = useRef<HTMLDivElement | null>(null);

  /**
   * 展开缓存后把面板滚进视野。
   *
   * 面板展开在「存储」卡片内，三项加起来约 240 高，展开前的位置在页面下半：
   * 不滚的话用户点了「管理」只看到按钮变成「收起」，下面什么都没变。
   *
   * 用 `end` 而不是 `start`：面板比视口矮时让底边对齐，三项完整可见，上方还能留住
   * 「缓存管理」那一行作为上下文；只有面板将来长过视口才退回 `start`，避免顶部被切。
   */
  useEffect(() => {
    if (!cacheOpen) return;
    const frame = requestAnimationFrame(() => {
      const panel = cachePanelRef.current;
      if (!panel) return;
      const scroller = panel.closest('[data-settings-scroller]');
      const fits = panel.getBoundingClientRect().height < (scroller?.clientHeight ?? 0);
      // 尊重系统的「减少动态效果」：JS 的 smooth 不受 CSS 的 scroll-behavior 规则影响
      const reduceMotion =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      panel.scrollIntoView({
        block: fits ? 'end' : 'start',
        behavior: reduceMotion ? 'auto' : 'smooth',
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [cacheOpen]);

  /**
   * 数据与备份的事实：只报**用户能行动的三件**——有多少快照、最近一次多久前、
   * 有多少来源现在够不着。操作日志条数在弹窗里有分页，放这里只是占位噪音。
   */
  const dataFacts = ((): FactItem[] | null => {
    if (!health) return null;
    const backups = health.config.backups.filter((item) => item.exists);
    const latest = backups.reduce((max, item) => Math.max(max, item.mtime ?? 0), 0);
    const latestLabel = latestSnapshotLabel(latest);
    const facts: FactItem[] = [
      { key: 'snapshot', label: backups.length > 0 ? `${backups.length} 份快照` : '尚无快照' },
    ];
    if (latestLabel) facts.push({ key: 'latest', label: latestLabel });
    if (health.sources.total === 0) {
      facts.push({ key: 'sources', label: '尚未添加来源' });
    } else {
      facts.push({
        key: 'sources',
        label: `来源 ${health.sources.available}/${health.sources.total} 可用`,
        tone: health.sources.available < health.sources.total ? 'danger' : 'neutral',
      });
    }
    if (health.orphans > 0) {
      facts.push({ key: 'orphans', label: `${health.orphans} 条标注待重连`, tone: 'warning' });
    }
    return facts;
  })();

  const aiConfigured = ai?.hasApiKey === true;
  const aiModel = ai?.model ?? ai?.defaults.model ?? '';
  const aiFacts = ((): FactItem[] | null => {
    if (!ai) {
      if (aiError)
        return [{ key: 'error', label: `无法读取 AI 配置：${aiError}`, tone: 'warning' }];
      return null;
    }
    const facts: FactItem[] = [];
    if (aiConfigured) {
      if (aiModel) facts.push({ key: 'model', label: aiModel });
      // 环境变量提供的密钥不归应用管理，显示尾号没有意义；只说明来源
      if (ai.keySource === 'env') {
        facts.push({ key: 'source', label: '来自环境变量' });
      } else if (ai.maskedApiKey) {
        facts.push({ key: 'mask', label: `密钥 ${ai.maskedApiKey}` });
      }
    } else {
      // 徽标已经写着「未配置」，这里不再重复同一句；给一个可行动的信息：默认模型
      if (aiModel) facts.push({ key: 'model', label: `默认模型 ${aiModel}` });
    }
    // 明文与解不开是两种「能用但不该这样」，如实说明比统一显示「已配置」负责
    if (ai.keyStorage === 'plaintext') {
      facts.push({ key: 'plaintext', label: '密钥仍以明文存储，建议重填', tone: 'warning' });
    }
    if (ai.keyStorage === 'unreadable') {
      facts.push({ key: 'unreadable', label: '密钥无法解密，请重新填写', tone: 'danger' });
    }
    return facts;
  })();

  const thumbCache = health?.thumbCache ?? null;
  const aiCacheItem = health?.storage.items.find((item) => item.key === 'aiCache') ?? null;
  const cacheFacts = ((): FactItem[] | null => {
    if (!thumbCache) return null;
    if (thumbCache.files === 0 && !aiCacheItem) return [{ key: 'empty', label: '暂无缓存' }];
    const facts: FactItem[] = [];
    if (thumbCache.files > 0) {
      facts.push({
        key: 'bytes',
        label: `${formatBytes(thumbCache.bytes, 1)} / ${formatBytes(thumbCache.budgetBytes, 1)}`,
      });
      facts.push({ key: 'files', label: `${thumbCache.files} 个缩略图` });
      if (thumbCache.corrupt > 0) {
        facts.push({ key: 'corrupt', label: `${thumbCache.corrupt} 个损坏`, tone: 'warning' });
      }
    }
    if (aiCacheItem) {
      facts.push({ key: 'ai', label: `AI 缓存 ${formatBytes(aiCacheItem.bytes, 1)}` });
    }
    return facts;
  })();

  const hasDataWarning =
    health !== null &&
    (health.orphans > 0 ||
      (health.sources.total > 0 && health.sources.available < health.sources.total));

  // 数据与备份的落点：有不可用来源 / 待重连标注时直接进「路径重连」，否则看最近操作。
  // 统计本身读不出来时整行变成「重试」，而不是带用户去一个没有数据的弹窗。
  const dataRow =
    healthError && !health
      ? { label: '重试', onClick: () => void refresh() }
      : hasDataWarning
        ? { label: '去重连', onClick: () => onOpenDataAssets('relink') }
        : { label: '打开', onClick: () => onOpenDataAssets('operations') };

  return (
    <div className={PAGE}>
      <PageHeading title="通用" desc="数据与备份、本机 AI 分析、缓存占用。" />

      <section aria-labelledby="settings-group-data" className="mb-6">
        <SectionLabel>
          <span id="settings-group-data">本机数据</span>
        </SectionLabel>
        <div className={`${CARD} divide-y divide-[var(--border-subtle)]`}>
          <SettingsRow
            icon={<DatabaseIcon />}
            title="数据与备份"
            desc="配置快照与一键恢复、脱敏诊断包、导入导出与路径重连。"
            meta={
              loading && !health ? (
                <Fact>正在读取本机数据…</Fact>
              ) : dataFacts ? (
                <Facts items={dataFacts} />
              ) : (
                <Fact tone="warning">{healthError ?? '本机数据统计不可用'}</Fact>
              )
            }
            actionLabel={dataRow.label}
            onClick={dataRow.onClick}
          />
          <SettingsRow
            icon={<SparklesIcon />}
            title="AI 分析"
            badge={
              ai ? (
                aiConfigured ? (
                  <StatusBadge tone="success">已配置</StatusBadge>
                ) : (
                  <StatusBadge tone="accent">未配置</StatusBadge>
                )
              ) : undefined
            }
            desc="兼容 OpenAI 协议的接口与密钥，只留本机；仅主动分析时联网。"
            meta={aiFacts ? <Facts items={aiFacts} /> : loading ? <Fact>正在读取配置…</Fact> : null}
            actionLabel={aiConfigured ? 'AI 设置' : '配置 AI'}
            actionTone={aiConfigured ? 'secondary' : 'primary'}
            onClick={onOpenAiSettings}
          />
        </div>
      </section>

      <section aria-labelledby="settings-group-storage">
        <SectionLabel>
          <span id="settings-group-storage">存储</span>
        </SectionLabel>
        <div className={CARD}>
          <SettingsRow
            icon={<LayersIcon />}
            title="缓存管理"
            desc="缩略图、AI 分析结果与运行缓存；都会在需要时重新生成。"
            meta={
              cacheFacts ? (
                <Facts items={cacheFacts} />
              ) : (
                <Fact>{loading ? '正在统计…' : '统计不可用'}</Fact>
              )
            }
            actionLabel={cacheOpen ? '收起' : '管理'}
            onClick={() => setCacheOpen((open) => !open)}
            ariaExpanded={cacheOpen}
            ariaControls="settings-cache-panel"
          />
          {cacheOpen && (
            <div id="settings-cache-panel" ref={cachePanelRef} className="animate-fadeIn">
              <CachePanel
                health={health}
                loading={loading}
                error={healthError}
                onRefresh={refresh}
                onAiCacheCleared={onAiCacheCleared}
                onNotify={onNotify}
              />
            </div>
          )}
        </div>
      </section>

      {/*
        隐私承诺收在页尾：它是这条产品的定位声明，不是一条设置，
        因此不做卡片、不给标题 —— 用卡片等于在说「这里也有一个决定要做」。
        `mt-auto` 让它落到内容区底部：通用页内容本就不满一屏，留白留在卡片与落款之间，
        比在页底最下方空一大块更像「读完了」。
      */}
      <div className="mt-auto flex items-start gap-2 px-1 pt-6">
        <span aria-hidden="true" className="mt-0.5 shrink-0 text-[var(--accent-cyan)]">
          <ShieldIcon />
        </span>
        {/* 这是定位声明而不是辅助标签：用 secondary（AA 4.5:1）而不是 tertiary；
            text-pretty 避免最后一行只剩「求。」这样的孤字 */}
        <p className="text-micro leading-relaxed text-pretty text-[var(--text-secondary)]">
          照片、标签与人脸特征只留在本机。联网只出现在三处：你主动触发的 AI
          分析、可关闭的更新检查，以及人物模型首次下载。
        </p>
      </div>
    </div>
  );
};

export default GeneralPanel;
