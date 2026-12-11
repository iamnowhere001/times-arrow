import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { ComponentProps } from 'react';
import ShortcutsContent from '@/components/common/ShortcutsContent';
import AboutView from '@/components/about/AboutView';
import type { GridDensity } from '@/lib/grid/gridDensity';
import { savePersistedConfig } from '@/lib/persistence/persistence';
import { clearAiCache, clearThumbCache, loadDataHealth } from '@/lib/dataAssets/health';
import { clearThumbnailCache } from '@/lib/cache/thumbCache';
import { formatBytes } from '@/lib/format/format';
import { setUserReduceTransparency } from '@/lib/ui/appearance';
import { useAppearance } from '@/hooks/useAppearance';
import {
  InfoIcon,
  KeyboardIcon,
  MonitorIcon,
  MoonIcon,
  SettingsIcon,
  SunIcon,
} from '@/components/layout/sidebarIcons';

/**
 * 设置模块（v0.7.0，2026-11-30 重做呈现层）。
 *
 * 心智模型与 macOS 系统设置一致：左侧是「应用 / 信息」入口与搜索，
 * 右侧是带大标题的分组列表。设置项之间用行内分隔线而不是三张孤立卡片，
 * 扫读时先看标题、再看说明、最后才是右侧动作 —— 视线有唯一一条纵向动线。
 *
 * 侧栏导航走中性灰：选中项是浅灰胶囊、图标裸放不套底框，琥珀只留给内容区的
 * 更新与强调动作 —— 左侧是安静的目录，不该跟右侧争夺注意力。
 * 「关于」直接复用 AboutView，更新全流程仍在原组件里，
 * 这里只负责路由与外框，不复制任何更新逻辑。
 */

type Theme = 'dark' | 'light' | 'system';
type AboutProps = ComponentProps<typeof AboutView>;
type SettingsTab = 'general' | 'appearance' | 'shortcuts' | 'about';
type Notify = (message: string, type: 'success' | 'info' | 'error' | 'warning') => void;

export type { SettingsTab };

interface SettingsViewProps {
  /** 关于页所需的全部状态与回调（由 useUpdateChecker 提供） */
  about: AboutProps;
  themeMode: Theme;
  onThemeModeChange: (mode: Theme) => void;
  /** 网格间距：舒适（净 4px）/ 紧凑（净 2px） */
  gridDensity: GridDensity;
  onGridDensityChange: (density: GridDensity) => void;
  /** 打开数据与备份弹窗（配置导入导出 / 备份 / 操作日志） */
  onOpenDataAssets: () => void;
  /** 打开 AI 设置弹窗 */
  onOpenAiSettings: () => void;
  /** 清空 AI 分析缓存后同步渲染层内存副本（App 持有 aiCacheRef 与照片状态） */
  onAiCacheCleared: () => void;
  /** Toast 出口：缓存清理结果需要用户看见 */
  onNotify?: Notify;
  onBack: () => void;
  /** 有新版本可用（侧栏「关于」上的小圆点） */
  hasUpdate: boolean;
  /** 从菜单 / 胶囊进入时直接落在「关于」页 */
  initialTab?: SettingsTab;
  /** 每次进入递增，确保已在设置页时再次点胶囊也能重新落位 */
  entryKey?: number;
  /**
   * 呈现形态。
   *
   * - `page`：占满主内容区的整页（历史形态，保留给需要独占视野的场景）；
   * - `sheet`：居中面板（默认，见 SettingsSheet）。
   *
   * 两种形态的差别只有两处：标题栏是否可拖动窗口、以及面板右上角有没有关闭按钮。
   * 内容区完全一致 —— 分叉到这里为止，再多就会出现「同一个设置在两个形态下行为不同」。
   */
  variant?: 'page' | 'sheet';
}

/* ------------------------------------------------------------------ */
/* 外观片段：与设置页共用的小控件                                       */
/* ------------------------------------------------------------------ */

const CARD = 'overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)]';

const PAGE = 'mx-auto w-full max-w-[760px] px-8 py-8';

/** 行内动作按钮：比弹窗按钮收一档，悬停才给琥珀，避免整页彩色按钮争夺注意力 */
const ROW_ACTION =
  'inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-glass)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-all duration-150 outline-hidden hover:border-[rgba(var(--accent-blue-rgb),0.35)] hover:bg-[rgba(var(--accent-blue-rgb),0.1)] hover:text-[var(--accent-blue)] active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-[rgba(var(--accent-blue-rgb),0.55)]';

const BADGE_ACCENT =
  'inline-flex items-center rounded-full border border-[rgba(var(--accent-blue-rgb),0.32)] bg-[rgba(var(--accent-blue-rgb),0.12)] px-1.5 py-0.5 text-micro font-medium text-[var(--accent-blue)]';
const BADGE_MUTED =
  'inline-flex items-center rounded-full border border-[var(--border-subtle)] px-1.5 py-0.5 text-micro font-numeric tabular-nums font-medium text-[var(--text-tertiary)]';

const Glyph: React.FC<{ size?: number; strokeWidth?: number; children: React.ReactNode }> = ({
  size = 16,
  strokeWidth = 1.9,
  children,
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={strokeWidth}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {children}
  </svg>
);

/** 关闭字形：sheet 形态的出口用 × 而不是返回箭头 —— 它不是「回到上一页」，是「收起」 */
const CloseGlyph = () => (
  <Glyph size={15} strokeWidth={2}>
    <path d="M6 6l12 12M18 6L6 18" />
  </Glyph>
);

const SearchIcon = () => (
  <Glyph size={14} strokeWidth={2}>
    <circle cx="11" cy="11" r="7"></circle>
    <line x1="20" y1="20" x2="16.2" y2="16.2"></line>
  </Glyph>
);

const DatabaseIcon = () => (
  <Glyph size={17}>
    <ellipse cx="12" cy="5.5" rx="7.5" ry="3"></ellipse>
    <path d="M4.5 5.5v6c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3v-6"></path>
    <path d="M4.5 11.5v6c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3v-6"></path>
  </Glyph>
);

const SparklesIcon = () => (
  <Glyph size={17}>
    <path d="M12 3.5l1.6 4.4L18 9.5l-4.4 1.6L12 15.5l-1.6-4.4L6 9.5l4.4-1.6L12 3.5z"></path>
    <path d="M18.5 15.5l.7 1.9 1.9.7-1.9.7-.7 1.9-.7-1.9-1.9-.7 1.9-.7.7-1.9z"></path>
  </Glyph>
);

/** 缓存管理：层叠的「可再生数据」，与数据库图标区分开 */
const LayersIcon = () => (
  <Glyph size={17}>
    <path d="M12 3.5l8.5 4.5-8.5 4.5L3.5 8 12 3.5z"></path>
    <path d="M3.5 12.2L12 16.7l8.5-4.5"></path>
    <path d="M3.5 16.4L12 20.9l8.5-4.5"></path>
  </Glyph>
);

const CheckIcon = () => (
  <Glyph size={11} strokeWidth={2.6}>
    <polyline points="4 12.5 9.5 18 20 6"></polyline>
  </Glyph>
);

const ShieldIcon = () => (
  <Glyph size={16}>
    <path d="M12 3l7 3v5.5c0 4.3-2.9 7.6-7 9.5-4.1-1.9-7-5.2-7-9.5V6l7-3z"></path>
    <polyline points="8.8 12.2 11 14.4 15.4 9.8"></polyline>
  </Glyph>
);

/* ------------------------------------------------------------------ */
/* 导航与搜索索引                                                      */
/* ------------------------------------------------------------------ */

const TABS: { id: SettingsTab; label: string; hint: string; icon: React.ReactNode }[] = [
  { id: 'general', label: '通用', hint: '数据备份、缓存、AI 与更新入口', icon: <SettingsIcon /> },
  { id: 'appearance', label: '外观', hint: '浅色 / 深色 / 跟随系统', icon: <MonitorIcon /> },
  { id: 'shortcuts', label: '快捷键', hint: '全部键盘操作说明', icon: <KeyboardIcon /> },
  { id: 'about', label: '关于', hint: '版本信息与更新', icon: <InfoIcon /> },
];

const TAB_LABEL: Record<SettingsTab, string> = {
  general: '通用',
  appearance: '外观',
  shortcuts: '快捷键',
  about: '关于',
};

interface SearchEntry {
  tab: SettingsTab;
  label: string;
  meta: string;
  keywords: string;
}

/** 扁平检索表：让「搜索设置」能直接命中某一项，而不是只匹配四个分栏名 */
const SEARCH_ENTRIES: SearchEntry[] = [
  {
    tab: 'general',
    label: '数据与备份',
    meta: '导入导出 · 备份 · 重连 · 日志',
    keywords: '数据 备份 导入 导出 配置 路径 重连 操作日志 撤销 数据与备份',
  },
  {
    tab: 'general',
    label: 'AI 分析',
    meta: 'DeepSeek API Key',
    keywords: 'ai 分析 密钥 key deepseek 接口 联网 描述 标签',
  },
  {
    tab: 'general',
    label: '缓存管理',
    meta: '缩略图 · AI 分析结果',
    keywords: '缓存 清理 清空 缩略图 ai 分析 结果 存储 空间 释放',
  },
  {
    tab: 'general',
    label: '关于与更新',
    meta: '版本 · 检查更新',
    keywords: '关于 版本 更新 升级 检查 下载 安装 release',
  },
  {
    tab: 'appearance',
    label: '主题模式',
    meta: '浅色 · 深色 · 跟随系统',
    keywords: '外观 主题 浅色 深色 暗黑 明亮 跟随系统 颜色',
  },
  {
    tab: 'appearance',
    label: '网格间距',
    meta: '舒适 · 紧凑',
    keywords: '网格 间距 留白 密度 紧凑 舒适 照片 大小',
  },
  {
    tab: 'shortcuts',
    label: '快捷键',
    meta: '主视图 · 预览 · 播放',
    keywords: '快捷键 键盘 按键 组合键 操作 shift esc space',
  },
  {
    tab: 'about',
    label: '版本与更新',
    meta: '检查 · 下载 · 安装',
    keywords: '版本 更新 下载 安装 重启 发布 github',
  },
  {
    tab: 'about',
    label: '功能与迭代记录',
    meta: '主要功能 · 更新记录',
    keywords: '功能 特色 迭代 计划 更新记录 关于',
  },
];

const THEME_OPTIONS = [
  { id: 'system', label: '跟随系统', icon: <MonitorIcon />, desc: '随 macOS 的深浅色偏好自动切换' },
  { id: 'light', label: '明亮', icon: <SunIcon />, desc: '始终使用相纸白主题' },
  { id: 'dark', label: '暗黑', icon: <MoonIcon />, desc: '始终使用暖石墨暗房主题' },
] as const;

/* ------------------------------------------------------------------ */
/* 主题预览：把「选哪个主题」变成能直接看懂的画面                        */
/* ------------------------------------------------------------------ */

const ThemePreview: React.FC<{ tone: Theme }> = ({ tone }) => {
  if (tone === 'system') {
    return (
      <div
        aria-hidden="true"
        className="flex h-[86px] overflow-hidden rounded-lg border border-[var(--border-subtle)]"
      >
        <div className="w-1/2 border-r border-[var(--border-subtle)]">
          <MiniPreview tone="light" />
        </div>
        <div className="w-1/2">
          <MiniPreview tone="dark" />
        </div>
      </div>
    );
  }
  return (
    <div
      aria-hidden="true"
      className="h-[86px] overflow-hidden rounded-lg border border-[var(--border-subtle)]"
    >
      <MiniPreview tone={tone} />
    </div>
  );
};

/** 缩小的应用窗口：侧栏 + 内容区，用真实色板而不是灰阶假图 */
const MiniPreview: React.FC<{ tone: 'light' | 'dark' }> = ({ tone }) => {
  const light = tone === 'light';
  const line = light ? 'bg-[rgba(26,22,17,0.18)]' : 'bg-[rgba(250,247,242,0.24)]';
  const lineSoft = light ? 'bg-[rgba(26,22,17,0.1)]' : 'bg-[rgba(250,247,242,0.14)]';
  const tile = light
    ? 'bg-[rgba(26,22,17,0.07)] border border-[rgba(26,22,17,0.06)]'
    : 'bg-[rgba(255,246,232,0.07)] border border-[rgba(255,246,232,0.06)]';
  const accent = light ? 'bg-[rgba(166,99,21,0.55)]' : 'bg-[rgba(232,163,61,0.65)]';

  return (
    <div
      className={`flex h-full w-full ${
        light ? 'bg-[var(--color-paper)]' : 'bg-[var(--color-ink-900)]'
      }`}
    >
      <div
        className={`flex w-[27%] flex-col gap-1.5 border-r p-2 ${
          light
            ? 'border-[rgba(26,22,17,0.08)] bg-[rgba(26,22,17,0.04)]'
            : 'border-[rgba(255,246,232,0.07)] bg-[var(--color-ink-800)]'
        }`}
      >
        <div className={`h-1 w-3/4 rounded-full ${accent}`} />
        <div className={`h-1 w-full rounded-full ${lineSoft}`} />
        <div className={`h-1 w-2/3 rounded-full ${lineSoft}`} />
      </div>
      <div className="flex-1 space-y-2 p-2.5">
        <div className={`h-1.5 w-2/5 rounded-full ${line}`} />
        <div className="grid grid-cols-3 gap-1.5">
          {[0, 1, 2].map((index) => (
            <div key={index} className={`aspect-square rounded-xs ${tile}`} />
          ))}
        </div>
        <div className={`h-1 w-3/4 rounded-full ${lineSoft}`} />
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* 分栏内容                                                            */
/* ------------------------------------------------------------------ */

const PageHeading: React.FC<{ title: string; desc: React.ReactNode }> = ({ title, desc }) => (
  <div className="mb-6">
    <h2 className="text-display-sm font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
      {title}
    </h2>
    <p className="mt-1.5 max-w-[58ch] text-body leading-relaxed text-[var(--text-secondary)]">
      {desc}
    </p>
  </div>
);

interface SettingRowProps {
  icon: React.ReactNode;
  title: string;
  desc: string;
  badge?: React.ReactNode;
  action: React.ReactNode;
}

const SettingRow: React.FC<SettingRowProps> = ({ icon, title, desc, badge, action }) => (
  <div className="flex flex-wrap items-center gap-x-3.5 gap-y-3 px-5 py-4 transition-colors duration-150 hover:bg-[var(--bg-glass)]">
    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-[rgba(var(--accent-blue-rgb),0.18)] bg-[rgba(var(--accent-blue-rgb),0.1)] text-[var(--accent-blue)]">
      {icon}
    </span>
    <div className="min-w-0 flex-1 basis-[240px]">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-body font-semibold text-[var(--text-primary)]">{title}</span>
        {badge}
      </div>
      <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-secondary)]">{desc}</p>
    </div>
    {action}
  </div>
);

interface GeneralPanelProps {
  version: string;
  hasUpdate: boolean;
  onOpenDataAssets: () => void;
  onOpenAiSettings: () => void;
  onAiCacheCleared: () => void;
  onNotify: Notify;
  onGoAbout: () => void;
}

const CACHE_ACTION = `${ROW_ACTION} disabled:pointer-events-none disabled:opacity-40`;

interface CacheManagerProps {
  onAiCacheCleared: () => void;
  onNotify: Notify;
}

/**
 * 缓存管理：只列「可再生」的两类数据 —— 缩略图与 AI 分析结果。
 *
 * 人像索引、人像模型与配置不属于缓存：删掉要么需要重新扫描，要么直接丢数据，
 * 所以这里不给清理按钮。所有删除动作都在主进程弹出系统确认框，渲染层只负责展示结果。
 */
const CacheManager: React.FC<CacheManagerProps> = ({ onAiCacheCleared, onNotify }) => {
  const [health, setHealth] = useState<DataHealthReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'corrupt' | 'all' | 'ai' | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await loadDataHealth();
      if (res.ok) setHealth(res.data);
      else setError(res.error);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleClearThumbs = async (mode: 'corrupt' | 'all') => {
    setBusy(mode);
    try {
      const res = await clearThumbCache(mode);
      if (!res.ok) {
        onNotify(res.error, 'error');
        return;
      }
      // 用户在系统确认框里取消：不是失败，也不该提示成功
      if (!res.data) return;
      // 磁盘文件已删，内存里解析过的地址必须一起作废，否则复用时会得到坏图
      clearThumbnailCache();
      onNotify(
        res.data.removed > 0
          ? `已清理 ${res.data.removed} 个缩略图，释放 ${formatBytes(res.data.freedBytes)}`
          : '没有需要清理的缩略图',
        res.data.removed > 0 ? 'success' : 'info'
      );
      await load();
    } finally {
      setBusy(null);
    }
  };

  const handleClearAi = async () => {
    setBusy('ai');
    try {
      const res = await clearAiCache();
      if (!res.ok) {
        onNotify(res.error, 'error');
        return;
      }
      if (!res.data) return;
      // 主进程已删盘；渲染层的内存副本与照片上的 AI 字段同步清掉，
      // 否则界面会继续显示已经不存在的结果，和「清空」自相矛盾
      onAiCacheCleared();
      onNotify('已清空 AI 分析缓存', 'success');
      await load();
    } finally {
      setBusy(null);
    }
  };

  if (loading) {
    return <div className="px-5 py-4 text-xs text-[var(--text-tertiary)]">正在统计缓存占用…</div>;
  }

  if (error || !health) {
    return (
      <div className="px-5 py-4">
        <p role="alert" className="text-xs leading-relaxed text-[var(--accent-pink)]">
          {error ?? '缓存统计不可用'}
        </p>
        <button type="button" onClick={() => void load()} className={`${ROW_ACTION} mt-2.5`}>
          重试
        </button>
      </div>
    );
  }

  const aiCache = health.storage.items.find((item) => item.key === 'aiCache') ?? null;

  return (
    <div className="space-y-3 px-5 py-4">
      <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-glass)] p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-caption font-medium text-[var(--text-primary)]">缩略图缓存</span>
          <span className="text-micro font-numeric tabular-nums text-[var(--text-tertiary)]">
            {health.thumbCache.files} 个 · {formatBytes(health.thumbCache.bytes)}
          </span>
        </div>
        <p className="mt-1 text-micro leading-relaxed text-[var(--text-tertiary)]">
          预算 {formatBytes(health.thumbCache.budgetBytes)}
          ，超出时按最久未访问自动修剪。清理后浏览时按需重建，不影响照片与标注。
        </p>
        {health.thumbCache.corrupt > 0 && (
          <p className="mt-1 text-micro text-[var(--accent-orange)]">
            {health.thumbCache.corrupt} 个空或无效文件（
            {formatBytes(health.thumbCache.corruptBytes)}）
          </p>
        )}
        <div className="mt-2.5 flex flex-wrap gap-2">
          <button
            type="button"
            className={CACHE_ACTION}
            disabled={busy !== null || health.thumbCache.corrupt === 0}
            onClick={() => void handleClearThumbs('corrupt')}
          >
            {busy === 'corrupt' ? '清理中…' : '清理损坏项'}
          </button>
          <button
            type="button"
            className={CACHE_ACTION}
            disabled={busy !== null || health.thumbCache.files === 0}
            onClick={() => void handleClearThumbs('all')}
          >
            {busy === 'all' ? '清理中…' : '清理全部缩略图'}
          </button>
        </div>
      </div>

      <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-glass)] p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-caption font-medium text-[var(--text-primary)]">AI 分析缓存</span>
          <span className="text-micro font-numeric tabular-nums text-[var(--text-tertiary)]">
            {formatBytes(aiCache?.bytes ?? 0)}
          </span>
        </div>
        <p className="mt-1 text-micro leading-relaxed text-[var(--text-tertiary)]">
          清空后 AI
          生成的描述与标签会从界面移除；照片、收藏、手动标签与相册不受影响，需要时可重新分析。
        </p>
        <div className="mt-2.5">
          <button
            type="button"
            className={CACHE_ACTION}
            disabled={busy !== null || !aiCache}
            onClick={() => void handleClearAi()}
          >
            {busy === 'ai' ? '清空中…' : '清空 AI 缓存'}
          </button>
        </div>
      </div>
    </div>
  );
};

const GeneralPanel: React.FC<GeneralPanelProps> = ({
  version,
  hasUpdate,
  onOpenDataAssets,
  onOpenAiSettings,
  onAiCacheCleared,
  onNotify,
  onGoAbout,
}) => {
  const [cacheOpen, setCacheOpen] = useState(false);

  return (
    <div className={PAGE}>
      {/* 本机留存的承诺由下方那条说明统一承担，这里只报入口，不重复说第二遍 */}
      <PageHeading title="通用" desc="数据备份、缓存、AI 分析与更新入口。" />

      <div className={`${CARD} divide-y divide-[var(--border-subtle)]`}>
        <SettingRow
          icon={<DatabaseIcon />}
          title="数据与备份"
          desc="配置快照与一键恢复、脱敏诊断包、导入导出、路径重连与操作日志。"
          action={
            <button type="button" onClick={onOpenDataAssets} className={ROW_ACTION}>
              打开数据与备份
            </button>
          }
        />
        <SettingRow
          icon={<SparklesIcon />}
          title="AI 分析"
          badge={<span className={BADGE_MUTED}>可选联网</span>}
          desc="配置 DeepSeek 接口与 API Key。密钥只保存在本机，仅在你主动分析图片时联网。"
          action={
            <button type="button" onClick={onOpenAiSettings} className={ROW_ACTION}>
              AI 设置
            </button>
          }
        />
        <SettingRow
          icon={<LayersIcon />}
          title="缓存管理"
          desc="查看缩略图与 AI 分析结果的占用并清理；两者都会在需要时重新生成。"
          action={
            <button
              type="button"
              onClick={() => setCacheOpen((open) => !open)}
              aria-expanded={cacheOpen}
              className={ROW_ACTION}
            >
              {cacheOpen ? '收起' : '管理缓存'}
            </button>
          }
        />
        {cacheOpen && <CacheManager onAiCacheCleared={onAiCacheCleared} onNotify={onNotify} />}
        <SettingRow
          icon={<InfoIcon />}
          title="关于与更新"
          badge={
            hasUpdate ? (
              <span className={BADGE_ACCENT}>有新版本</span>
            ) : version ? (
              <span className={BADGE_MUTED}>v{version}</span>
            ) : undefined
          }
          desc="版本信息、主要功能与更新检查；下载与安装都在「关于」里完成。"
          action={
            <button type="button" onClick={onGoAbout} className={ROW_ACTION}>
              前往关于
            </button>
          }
        />
      </div>

      <div className="mt-5 flex items-start gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-glass)] px-4 py-3">
        <span className="mt-0.5 shrink-0 text-[var(--accent-cyan)]">
          <ShieldIcon />
        </span>
        <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
          照片、标签与人脸特征只留在本机。除你主动触发的 AI
          分析和可关闭的更新检查外，应用不发起任何网络请求。
        </p>
      </div>
    </div>
  );
};

interface AppearancePanelProps {
  themeMode: Theme;
  onThemeModeChange: (mode: Theme) => void;
  gridDensity: GridDensity;
  onGridDensityChange: (density: GridDensity) => void;
}

/** 网格间距只给两档：再多就又变成「每个组件自己判断 11 还是 12」 */
const DENSITY_OPTIONS: { id: GridDensity; label: string; desc: string }[] = [
  { id: 'comfortable', label: '舒适', desc: '照片之间留一条 4px 细缝，看得清边界又不打断画面' },
  { id: 'compact', label: '紧凑', desc: '净留白 2px，照片几乎贴齐，同一屏看到更多' },
];

const AppearancePanel: React.FC<AppearancePanelProps> = ({
  themeMode,
  onThemeModeChange,
  gridDensity,
  onGridDensityChange,
}) => {
  /**
   * 玻璃降级。状态住在 lib/ui/appearance 的外部 store 里（useSyncExternalStore），
   * 这里只读快照 + 调 setter —— 不引入 React state，也不往上抛 props。
   *
   * 显示的是**用户自己的选择**而不是合并值：系统强制降级时开关不该自己跳成开，
   * 那会让人以为自己开过。系统那一路改用下面的说明文字交代。
   */
  const appearance = useAppearance();
  const toggleReduceTransparency = () => {
    const next = !appearance.userReduceTransparency;
    setUserReduceTransparency(next);
    void savePersistedConfig({ reduceTransparency: next });
  };

  // 单选组的方向键：与原生 radio 一致，移动即选中；焦点跟着落到新选项上
  const handleThemeKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const current = THEME_OPTIONS.findIndex((option) => option.id === themeMode);
    const delta = event.key === 'ArrowRight' ? 1 : -1;
    const next = THEME_OPTIONS[(current + delta + THEME_OPTIONS.length) % THEME_OPTIONS.length];
    onThemeModeChange(next.id);
    requestAnimationFrame(() =>
      document.getElementById(`theme-option-${next.id}`)?.focus({ preventScroll: true })
    );
  };

  return (
    <div className={PAGE}>
      <PageHeading
        title="外观"
        desc="界面语言是相纸与暗房：浅色偏相纸白，深色是暖石墨。照片之外的区域尽量安静。"
      />

      <section className={`${CARD} p-5`}>
        <div className="mb-4 flex items-baseline justify-between gap-3">
          <h3 className="text-body font-semibold text-[var(--text-primary)]">主题模式</h3>
          <span className="text-micro text-[var(--text-quaternary)]">方向键切换</span>
        </div>
        <div
          role="radiogroup"
          aria-label="主题模式"
          onKeyDown={handleThemeKeyDown}
          className="grid gap-3 sm:grid-cols-3"
        >
          {THEME_OPTIONS.map((option) => {
            const active = themeMode === option.id;
            return (
              <button
                key={option.id}
                id={`theme-option-${option.id}`}
                type="button"
                role="radio"
                aria-checked={active}
                tabIndex={active ? 0 : -1}
                onClick={() => {
                  if (!active) onThemeModeChange(option.id);
                }}
                className={`rounded-lg border p-3 text-left transition-all duration-200 outline-hidden focus-visible:ring-2 focus-visible:ring-[rgba(var(--accent-blue-rgb),0.55)] ${
                  active
                    ? 'border-[rgba(var(--accent-blue-rgb),0.45)] bg-[rgba(var(--accent-blue-rgb),0.07)] shadow-[0_10px_28px_-20px_rgba(var(--accent-blue-rgb),0.9)]'
                    : 'border-[var(--border-subtle)] hover:border-[var(--border-default)] hover:bg-[var(--bg-glass-hover)]'
                }`}
              >
                <ThemePreview tone={option.id} />
                <span className="mt-3 flex items-center gap-2">
                  <span
                    className={
                      active
                        ? 'text-[var(--accent-blue)]'
                        : 'text-[var(--text-tertiary)] transition-colors duration-150'
                    }
                  >
                    {option.icon}
                  </span>
                  <span
                    className={`text-body font-medium ${
                      active ? 'text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    {option.label}
                  </span>
                  <span
                    className={`ml-auto flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border transition-colors duration-150 ${
                      active
                        ? 'border-transparent bg-[var(--accent-blue)] text-[var(--accent-contrast)]'
                        : 'border-[var(--border-default)] text-transparent'
                    }`}
                  >
                    <CheckIcon />
                  </span>
                </span>
                <span className="mt-1 block text-micro leading-relaxed text-[var(--text-tertiary)]">
                  {option.desc}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <section className={`${CARD} p-5`}>
        <div className="mb-4 flex items-baseline justify-between gap-3">
          <h3 className="text-body font-semibold text-[var(--text-primary)]">网格间距</h3>
          <span className="text-micro text-[var(--text-quaternary)]">只影响网格视图</span>
        </div>
        <div role="radiogroup" aria-label="网格间距" className="grid gap-3 sm:grid-cols-2">
          {DENSITY_OPTIONS.map((option) => {
            const active = gridDensity === option.id;
            return (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => {
                  if (!active) onGridDensityChange(option.id);
                }}
                className={`rounded-lg border p-3 text-left transition-all duration-200 outline-hidden focus-visible:ring-2 focus-visible:ring-[rgba(var(--accent-blue-rgb),0.55)] ${
                  active
                    ? 'border-[rgba(var(--accent-blue-rgb),0.45)] bg-[rgba(var(--accent-blue-rgb),0.07)] shadow-[0_10px_28px_-20px_rgba(var(--accent-blue-rgb),0.9)]'
                    : 'border-[var(--border-subtle)] hover:border-[var(--border-default)] hover:bg-[var(--bg-glass-hover)]'
                }`}
              >
                <span className="flex items-center gap-2">
                  <span
                    className={`text-body font-medium ${
                      active ? 'text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    {option.label}
                  </span>
                  <span
                    className={`ml-auto flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border transition-colors duration-150 ${
                      active
                        ? 'border-transparent bg-[var(--accent-blue)] text-[var(--accent-contrast)]'
                        : 'border-[var(--border-default)] text-transparent'
                    }`}
                  >
                    <CheckIcon />
                  </span>
                </span>
                <span className="mt-1 block text-micro leading-relaxed text-[var(--text-tertiary)]">
                  {option.desc}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* 玻璃降级：系统辅助功能与本应用开关是「或」关系 ——
          系统要求降级时，这里关不掉它，只能说明为什么还关着。 */}
      <section className={`${CARD} p-5`}>
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h3 className="text-body font-semibold text-[var(--text-primary)]">减少透明度</h3>
            <p className="mt-1 text-micro leading-relaxed text-[var(--text-tertiary)]">
              关掉窗口与弹层的半透明材质，改用实色底。背景杂乱或需要更高对比度时更清楚。
            </p>
            {appearance.systemReduceTransparency && (
              <p className="mt-2 text-micro leading-relaxed text-[var(--accent-cyan)]">
                系统已开启「降低透明度」（辅助功能 → 显示），玻璃效果已自动关闭。
              </p>
            )}
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={appearance.userReduceTransparency}
            aria-label="减少透明度"
            onClick={toggleReduceTransparency}
            title={appearance.userReduceTransparency ? '恢复玻璃材质' : '改用实色材质'}
            className="group mt-0.5 flex shrink-0 items-center gap-2 outline-hidden focus-visible:ring-2 focus-visible:ring-[rgba(var(--accent-blue-rgb),0.55)] rounded-full"
          >
            <span
              className={`text-micro font-medium transition-colors ${
                appearance.userReduceTransparency
                  ? 'text-[var(--accent-cyan)]'
                  : 'text-[var(--text-quaternary)] group-hover:text-[var(--text-tertiary)]'
              }`}
            >
              {appearance.userReduceTransparency ? '已启用' : '启用'}
            </span>
            <span
              className={`relative h-5 w-9 rounded-full transition-colors duration-200 ${
                appearance.userReduceTransparency
                  ? 'bg-[var(--accent-blue)]'
                  : 'bg-[var(--bg-glass-active)]'
              }`}
            >
              <span
                className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-transform duration-200 ease-entrance ${
                  appearance.userReduceTransparency ? 'translate-x-4' : 'translate-x-0'
                }`}
              />
            </span>
          </button>
        </div>
      </section>
    </div>
  );
};

const ShortcutsPanel: React.FC = () => {
  const [query, setQuery] = useState('');
  return (
    <div className="mx-auto w-full max-w-[880px] px-8 py-8">
      <PageHeading
        title="快捷键"
        desc={
          <>
            随时按 <kbd className="kbd">⇧/</kbd> 唤出总览，<kbd className="kbd">Esc</kbd>{' '}
            关闭。也可以在下方直接筛选。
          </>
        }
      />

      <section className={`${CARD} px-5 py-4`}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-body font-semibold text-[var(--text-primary)]">全部操作</h3>
          <SearchField
            value={query}
            onChange={setQuery}
            placeholder="筛选快捷键"
            ariaLabel="筛选快捷键"
            className="w-[200px]"
          />
        </div>
        <ShortcutsContent query={query} />
      </section>
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* 搜索框：侧栏与快捷键页共用                                           */
/* ------------------------------------------------------------------ */

interface SearchFieldProps {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  ariaLabel: string;
  className?: string;
  autoFocus?: boolean;
}

const SearchField: React.FC<SearchFieldProps> = ({
  value,
  onChange,
  placeholder,
  ariaLabel,
  className = '',
  autoFocus,
}) => (
  <label className={`relative block ${className}`}>
    <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)]">
      <SearchIcon />
    </span>
    <input
      type="text"
      value={value}
      autoFocus={autoFocus}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event) => {
        // Esc 只清空搜索，不冒泡到全局「Esc 返回图库」
        if (event.key === 'Escape' && value) {
          event.stopPropagation();
          onChange('');
        }
      }}
      placeholder={placeholder}
      aria-label={ariaLabel}
      className="h-8 w-full rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-glass)] pl-8 pr-7 text-caption text-[var(--text-primary)] outline-hidden transition-colors duration-150 placeholder:text-[var(--text-quaternary)] hover:border-[var(--border-default)] focus:border-[rgba(var(--accent-blue-rgb),0.45)] focus:bg-[var(--bg-input)]"
    />
    {value && (
      <button
        type="button"
        onClick={() => onChange('')}
        aria-label="清空搜索"
        className="absolute right-1.5 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-md text-sm text-[var(--text-quaternary)] transition-colors duration-150 hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-secondary)]"
      >
        ×
      </button>
    )}
  </label>
);

/* ------------------------------------------------------------------ */
/* 设置主视图                                                          */
/* ------------------------------------------------------------------ */

export default function SettingsView({
  about,
  themeMode,
  onThemeModeChange,
  gridDensity,
  onGridDensityChange,
  onOpenDataAssets,
  onOpenAiSettings,
  onAiCacheCleared,
  onNotify = () => {},
  onBack,
  hasUpdate,
  initialTab = 'general',
  entryKey = 0,
  variant = 'sheet',
}: SettingsViewProps) {
  const isSheet = variant === 'sheet';
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [query, setQuery] = useState('');
  const handleOpenAbout = useCallback(() => setTab('about'), []);

  // 从菜单 / 胶囊进入时由 App 指定落点；同一实例里再次点击也要跳回关于页
  useEffect(() => {
    setTab(initialTab);
  }, [entryKey, initialTab]);

  const trimmedQuery = query.trim().toLowerCase();
  const results = useMemo(() => {
    if (!trimmedQuery) return [];
    return SEARCH_ENTRIES.filter((entry) =>
      `${entry.label} ${entry.meta} ${entry.keywords}`.toLowerCase().includes(trimmedQuery)
    );
  }, [trimmedQuery]);

  const goToTab = useCallback((next: SettingsTab) => {
    setTab(next);
    setQuery('');
    requestAnimationFrame(() =>
      document.getElementById(`settings-tab-${next}`)?.focus({ preventScroll: true })
    );
  }, []);

  // 左侧导航的键盘走法：上下移动、Home/End 跳到首尾，与 macOS 的列表一致
  const handleNavKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLElement>) => {
      if (trimmedQuery) return;
      if (
        event.key !== 'ArrowDown' &&
        event.key !== 'ArrowUp' &&
        event.key !== 'Home' &&
        event.key !== 'End'
      ) {
        return;
      }
      event.preventDefault();
      const current = TABS.findIndex((item) => item.id === tab);
      const nextIndex =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? TABS.length - 1
            : (current + (event.key === 'ArrowDown' ? 1 : -1) + TABS.length) % TABS.length;
      goToTab(TABS[nextIndex].id);
    },
    [goToTab, tab, trimmedQuery]
  );

  const version = about.currentVersion;

  return (
    <div className="flex h-full min-h-0">
      {/* 设置模块内导航 */}
      <aside
        className="flex w-[248px] shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-secondary)]"
        aria-label="设置导航"
      >
        <div className={`shrink-0 px-5 pb-3 pt-6 ${isSheet ? '' : 'app-drag'}`}>
          <h1 className="text-title font-semibold tracking-tight text-[var(--text-primary)]">
            设置
          </h1>
        </div>

        <div className="shrink-0 px-3 pb-2">
          <SearchField
            value={query}
            onChange={setQuery}
            placeholder="搜索设置"
            ariaLabel="搜索设置"
          />
        </div>

        <nav className="min-h-0 flex-1 overflow-y-auto custom-scrollbar px-2.5 py-1.5">
          {trimmedQuery ? (
            <div aria-label="搜索结果">
              <p className="px-2 pb-1.5 text-micro font-medium tracking-[0.06em] text-[var(--text-group-heading)]">
                搜索结果
              </p>
              {results.length === 0 ? (
                <p className="px-2 py-8 text-center text-xs leading-relaxed text-[var(--text-quaternary)]">
                  没有匹配「{query.trim()}」的设置项
                </p>
              ) : (
                <ul className="space-y-0.5">
                  {results.map((entry) => (
                    <li key={`${entry.tab}-${entry.label}`}>
                      <button
                        type="button"
                        onClick={() => goToTab(entry.tab)}
                        className="group flex w-full items-center gap-2 rounded-sm px-2.5 py-2 text-left transition-colors duration-150 outline-hidden hover:bg-[var(--bg-sidebar-hover)] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[rgba(var(--accent-blue-rgb),0.55)]"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-body font-medium text-[var(--text-primary)]">
                            {entry.label}
                          </span>
                          <span className="mt-0.5 block truncate text-micro text-[var(--text-tertiary)]">
                            {entry.meta}
                          </span>
                        </span>
                        <span className="shrink-0 text-micro text-[var(--text-quaternary)]">
                          {TAB_LABEL[entry.tab]}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : (
            <div role="tablist" aria-label="设置分栏" aria-orientation="vertical">
              {TABS.map((item) => {
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    id={`settings-tab-${item.id}`}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    tabIndex={active ? 0 : -1}
                    title={item.hint}
                    onClick={() => setTab(item.id)}
                    onKeyDown={handleNavKeyDown}
                    className={`group mb-0.5 flex w-full items-center gap-2.5 rounded-sm px-2.5 py-2 text-body font-medium transition-colors duration-150 outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[rgba(var(--accent-blue-rgb),0.55)] ${
                      active
                        ? 'bg-[var(--bg-glass-active)] font-semibold text-[var(--text-primary)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {/* 图标裸放、不套底框：选中态只靠胶囊背景与字重区分，避免侧栏里出现两重强调 */}
                    <span
                      className={`flex w-[18px] shrink-0 items-center justify-center transition-colors duration-150 ${
                        active
                          ? 'text-[var(--text-primary)]'
                          : 'text-[var(--text-tertiary)] group-hover:text-[var(--text-secondary)]'
                      }`}
                    >
                      {item.icon}
                    </span>
                    {item.label}
                    {item.id === 'about' && hasUpdate && (
                      <span
                        className="ml-auto h-1.5 w-1.5 rounded-full bg-[var(--accent-blue)]"
                        title="有新版本"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </nav>
      </aside>

      {/* 右侧内容区 */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header
          className={`flex h-[54px] shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] pl-6 ${
            isSheet ? 'pr-3' : 'app-drag pr-4'
          }`}
        >
          <div className="app-no-drag flex min-w-0 items-center gap-2 text-body">
            <span className="text-[var(--text-tertiary)]">设置</span>
            <span className="text-[var(--text-quaternary)]">/</span>
            <span className="truncate font-medium text-[var(--text-primary)]">
              {TAB_LABEL[tab]}
            </span>
          </div>
          {/* sheet 形态补一个右上角关闭：面板没有标题栏，这是最直接的出口（Esc 仍然可用） */}
          {isSheet && (
            <button
              type="button"
              onClick={onBack}
              aria-label="关闭设置"
              title="关闭设置（Esc）"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-tertiary)] transition-colors duration-150 hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[rgba(var(--accent-blue-rgb),0.55)] focus-visible:outline-hidden"
            >
              <CloseGlyph />
            </button>
          )}
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto custom-scrollbar">
          <div
            key={tab}
            role="tabpanel"
            aria-labelledby={`settings-tab-${tab}`}
            className={`animate-fadeInUp ${tab === 'about' ? 'h-full' : ''}`}
          >
            {tab === 'general' && (
              <GeneralPanel
                version={version}
                hasUpdate={hasUpdate}
                onOpenDataAssets={onOpenDataAssets}
                onOpenAiSettings={onOpenAiSettings}
                onAiCacheCleared={onAiCacheCleared}
                onNotify={onNotify}
                onGoAbout={handleOpenAbout}
              />
            )}
            {tab === 'appearance' && (
              <AppearancePanel
                themeMode={themeMode}
                onThemeModeChange={onThemeModeChange}
                gridDensity={gridDensity}
                onGridDensityChange={onGridDensityChange}
              />
            )}
            {tab === 'shortcuts' && <ShortcutsPanel />}
            {tab === 'about' && <AboutView {...about} />}
          </div>
        </div>
      </div>
    </div>
  );
}
