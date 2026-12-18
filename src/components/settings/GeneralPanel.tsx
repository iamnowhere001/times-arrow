import React from 'react';
import { useSettingsOverview } from '@/hooks/useSettingsOverview';
import {
  CARD,
  DatabaseIcon,
  Fact,
  FactDot,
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
 * 「通用」页（2026-12-14 重做；2026-12-18 缓存管理独立成页）。
 *
 * 这一页只留下「数据与凭据」：丢了要重来的两件事 —— 数据与备份、AI 分析。
 * 每行先给**事实**（份数 / 时间 / 是否配置），再给入口。
 *
 * 「缓存管理」原先是本页的「存储」分组（随时可重建的派生数据，清了只是慢一次）；
 * 两类东西的风险完全不同，放在同一张卡里会让人以为清理缓存和恢复配置是一回事。
 * 2026-12-18 把它移到设置侧栏独立成页（见 CachePanel）。
 */

interface GeneralPanelProps {
  /** 面板之上又开了别的弹层（AI 设置 / 数据与备份）：关掉后要重取本机状态 */
  suspended?: boolean;
  /** 打开数据与备份；可按当前状态直接落到「路径重连」 */
  onOpenDataAssets: (tab?: 'operations' | 'relink') => void;
  onOpenAiSettings: () => void;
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
/* 通用页                                                              */
/* ------------------------------------------------------------------ */

export const GeneralPanel: React.FC<GeneralPanelProps> = ({
  suspended = false,
  onOpenDataAssets,
  onOpenAiSettings,
}) => {
  const { health, healthError, ai, aiError, loading, refresh } = useSettingsOverview(suspended);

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
      <PageHeading title="通用" desc="数据与备份、本机 AI 分析。" />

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
