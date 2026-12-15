import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ComponentProps } from 'react';
import ShortcutsContent from '@/components/common/ShortcutsContent';
import AboutView from '@/components/about/AboutView';
import ChangelogView from '@/components/about/ChangelogView';
import { resolveSearchResultIndex } from '@/lib/ui/searchResultNav';
import type { GridDensity } from '@/lib/grid/gridDensity';
import GeneralPanel from '@/components/settings/GeneralPanel';
import AppearancePanel from '@/components/settings/AppearancePanel';
import {
  CloseGlyph,
  HistoryIcon,
  PAGE,
  PageHeading,
  SearchIcon,
} from '@/components/settings/settingsPrimitives';
import {
  InfoIcon,
  KeyboardIcon,
  MonitorIcon,
  SettingsIcon,
} from '@/components/layout/sidebarIcons';

/**
 * 设置模块（v0.7.0 起；2026-12-14 重排导航与内容层）。
 *
 * 心智模型与 macOS 系统设置一致：左侧是导航与搜索，右侧是带大标题的分组内容。
 * 这一版动的三件事：
 *
 * 1. **导航分组**（应用 / 信息）。五个平铺页签里，前三项改的是使用方式、后两项
 *    只是「看」—— 平铺会让「更新日志」和「通用」读起来同等重要。
 * 2. **顶栏只说「设置」**。原来顶栏写「设置 / 通用」、页面里又一个大标题「通用」，
 *    两个「通用」相邻同权，人先读到的是重复。现在顶栏是容器名，页名只在页面里出现一次。
 * 3. **⌘F 聚焦搜索**。搜索框在侧栏顶部，鼠标要跨半屏；键盘入口让「找一个设置项」
 *    变成一次按键。
 *
 * 本文件只负责路由与外框（导航 / 搜索 / 顶栏 / 页容器），
 * 「通用」「外观」两页的实现分别在 GeneralPanel / AppearancePanel ——
 * 它们各自要读本机状态，混在这里会让这个文件继续长成一个 1500 行的 god 组件。
 */

type Theme = 'dark' | 'light' | 'system';
type AboutProps = ComponentProps<typeof AboutView>;
type SettingsTab = 'general' | 'appearance' | 'shortcuts' | 'changelog' | 'about';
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
   * 面板之上又开了别的弹层（AI 设置 / 数据与备份）时暂停自己的快捷键。
   * ⌘F 若在 AI 设置里也抢焦点，用户会在一个弹窗里被拽去另一个弹窗的搜索框。
   */
  suspended?: boolean;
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
/* 导航与搜索索引                                                      */
/* ------------------------------------------------------------------ */

const TABS: { id: SettingsTab; label: string; hint: string; icon: React.ReactNode }[] = [
  { id: 'general', label: '通用', hint: '本机数据、AI 分析与缓存', icon: <SettingsIcon /> },
  { id: 'appearance', label: '外观', hint: '浅色 / 深色 / 跟随系统', icon: <MonitorIcon /> },
  { id: 'shortcuts', label: '快捷键', hint: '全部键盘操作说明', icon: <KeyboardIcon /> },
  { id: 'changelog', label: '更新日志', hint: '按版本查看全部变化', icon: <HistoryIcon /> },
  { id: 'about', label: '关于', hint: '版本信息与更新', icon: <InfoIcon /> },
];

/**
 * 导航分两组：前三项改「怎么用」，后两项是「看」。
 *
 * 顺序与 TABS 完全一致（键盘上下移动按 TABS 走），分组只影响视觉，不引入第二套顺序 ——
 * 两处顺序一旦不同，方向键的移动就会看起来在跳。
 */
const NAV_GROUPS: { label: string; items: SettingsTab[] }[] = [
  { label: '应用', items: ['general', 'appearance', 'shortcuts'] },
  { label: '信息', items: ['changelog', 'about'] },
];

const TAB_LABEL: Record<SettingsTab, string> = {
  general: '通用',
  appearance: '外观',
  shortcuts: '快捷键',
  changelog: '更新日志',
  about: '关于',
};

interface SearchEntry {
  tab: SettingsTab;
  label: string;
  meta: string;
  keywords: string;
}

/** 扁平检索表：让「搜索设置」直接命中某一项，而不是只匹配五个分栏名 */
const SEARCH_ENTRIES: SearchEntry[] = [
  {
    tab: 'general',
    label: '数据与备份',
    meta: '导入导出 · 快照 · 重连 · 日志',
    keywords: '数据 备份 快照 恢复 导入 导出 配置 路径 重连 操作日志 撤销 诊断包',
  },
  {
    tab: 'general',
    label: 'AI 分析',
    meta: 'DeepSeek 接口 · API Key',
    keywords: 'ai 分析 密钥 key 配置 deepseek 接口 联网 描述 标签 模型',
  },
  {
    tab: 'general',
    label: '缓存管理',
    meta: '缩略图 · AI 结果 · 运行缓存',
    keywords: '缓存 清理 清空 缩略图 ai 结果 运行缓存 网页 脚本 存储 空间 释放 占用',
  },
  {
    tab: 'appearance',
    label: '主题模式',
    meta: '浅色 · 深色 · 跟随系统',
    keywords: '外观 主题 浅色 深色 暗黑 明亮 跟随系统 颜色 相纸',
  },
  {
    tab: 'appearance',
    label: '网格间距',
    meta: '舒适 · 紧凑',
    keywords: '网格 间距 留白 密度 紧凑 舒适 照片 大小',
  },
  {
    tab: 'appearance',
    label: '减少透明度',
    meta: '玻璃材质 · 实色底',
    keywords: '透明度 玻璃 毛玻璃 材质 实色 对比度 辅助功能',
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
    keywords: '关于 版本 更新 升级 检查 下载 安装 重启 发布 github',
  },
  {
    tab: 'changelog',
    label: '更新日志',
    meta: '全部版本 · 逐版要点',
    keywords: '更新日志 更新记录 版本 变化 变更 历史 release changelog',
  },
  {
    tab: 'about',
    label: '功能与特色',
    meta: '主要功能 · 操作技巧',
    keywords: '功能 特色 技巧 介绍 隐私 联网 定位',
  },
];

/* ------------------------------------------------------------------ */
/* 搜索框                                                              */
/* ------------------------------------------------------------------ */

interface SearchFieldProps {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  ariaLabel: string;
  className?: string;
  autoFocus?: boolean;
  /** 聚焦快捷键提示（只在空值时显示，聚焦后隐去） */
  shortcutHint?: string;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  /** 搜索态的键盘走法（上下键进结果、Enter 跳第一条）；Esc 清空仍由本组件自己处理 */
  onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>;
}

const SearchField: React.FC<SearchFieldProps> = ({
  value,
  onChange,
  placeholder,
  ariaLabel,
  className = '',
  autoFocus,
  shortcutHint,
  inputRef,
  onKeyDown,
}) => (
  <label className={`group relative block ${className}`}>
    <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)]">
      <SearchIcon />
    </span>
    <input
      ref={inputRef}
      type="text"
      value={value}
      autoFocus={autoFocus}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event) => {
        // Esc 只清空搜索，不冒泡到全局「Esc 返回图库」
        if (event.key === 'Escape' && value) {
          event.stopPropagation();
          onChange('');
          return;
        }
        onKeyDown?.(event);
      }}
      placeholder={placeholder}
      aria-label={ariaLabel}
      className="h-8 w-full rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-glass)] pl-8 pr-9 text-body text-[var(--text-primary)] outline-hidden transition-colors duration-150 placeholder:text-[var(--text-quaternary)] hover:border-[var(--border-default)] focus:border-[rgba(var(--accent-blue-rgb),0.45)] focus:bg-[var(--bg-input)]"
    />
    {value ? (
      <button
        type="button"
        onClick={() => onChange('')}
        aria-label="清空搜索"
        className="absolute right-1.5 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-md text-body-lg text-[var(--text-quaternary)] transition-colors duration-150 hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-secondary)]"
      >
        ×
      </button>
    ) : (
      shortcutHint && (
        <kbd
          aria-hidden="true"
          className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 rounded-xs border border-[var(--border-subtle)] px-1 py-[1px] text-micro font-medium text-[var(--text-quaternary)] transition-opacity duration-150 group-focus-within:opacity-0"
        >
          {shortcutHint}
        </kbd>
      )
    )}
  </label>
);

/* ------------------------------------------------------------------ */
/* 快捷键页                                                            */
/* ------------------------------------------------------------------ */

const ShortcutsPanel: React.FC = () => {
  const [query, setQuery] = useState('');
  return (
    <div className={PAGE}>
      <PageHeading
        title="快捷键"
        desc={
          <>
            随时按 <kbd className="kbd">⇧/</kbd> 唤出总览，<kbd className="kbd">Esc</kbd>{' '}
            关闭。也可以在下方直接筛选。
          </>
        }
      />
      <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
        <h2 className="section-label px-1">全部操作</h2>
        <SearchField
          value={query}
          onChange={setQuery}
          placeholder="筛选快捷键"
          ariaLabel="筛选快捷键"
          className="w-[200px]"
        />
      </div>
      {/* 与「通用」「外观」同一种卡片：设置里三种页签的容器不该长得不一样 */}
      <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] px-4 py-3.5 shadow-[var(--shadow-sm)]">
        <ShortcutsContent query={query} />
      </div>
    </div>
  );
};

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
  suspended = false,
  variant = 'sheet',
}: SettingsViewProps) {
  const isSheet = variant === 'sheet';
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement | null>(null);
  /** 搜索结果按钮的引用：键盘上下键要能真正把焦点移过去 */
  const resultRefs = useRef<Array<HTMLButtonElement | null>>([]);

  // 从菜单 / 胶囊进入时由 App 指定落点；同一实例里再次点击也要跳回关于页
  useEffect(() => {
    setTab(initialTab);
  }, [entryKey, initialTab]);

  // ⌘F：把焦点送到搜索框并全选，重新输入一条即可覆盖上一次查询
  useEffect(() => {
    if (suspended) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'f') return;
      const field = searchRef.current;
      if (!field) return;
      event.preventDefault();
      field.focus();
      field.select();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [suspended]);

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

  const focusResultAt = useCallback((index: number) => {
    resultRefs.current[index]?.focus({ preventScroll: true });
  }, []);

  // 搜索框里按上下键直接进入结果列表，Enter 跳到第一条：与顶栏搜索建议一致，
  // 不用先按 Tab 绕过几个分栏按钮才摸到结果。
  const handleSearchKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (!trimmedQuery || results.length === 0) return;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        focusResultAt(event.key === 'ArrowDown' ? 0 : results.length - 1);
      } else if (event.key === 'Enter') {
        event.preventDefault();
        goToTab(results[0].tab);
      }
    },
    [focusResultAt, goToTab, results, trimmedQuery]
  );

  // 左侧导航的键盘走法：非搜索态在页签间循环；搜索态在结果列表里循环。
  // 两种态共用同一个处理函数，避免搜索时上下键突然失效。
  const handleNavKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLElement>) => {
      const key = event.key;
      if (key !== 'ArrowDown' && key !== 'ArrowUp' && key !== 'Home' && key !== 'End') {
        return;
      }
      event.preventDefault();
      if (trimmedQuery) {
        const current = resultRefs.current.indexOf(
          document.activeElement as HTMLButtonElement | null
        );
        const next = resolveSearchResultIndex(current, key, results.length);
        if (next >= 0) focusResultAt(next);
        return;
      }
      const current = TABS.findIndex((item) => item.id === tab);
      const nextIndex =
        key === 'Home'
          ? 0
          : key === 'End'
            ? TABS.length - 1
            : (current + (key === 'ArrowDown' ? 1 : -1) + TABS.length) % TABS.length;
      goToTab(TABS[nextIndex].id);
    },
    [focusResultAt, goToTab, results.length, tab, trimmedQuery]
  );

  const version = about.currentVersion;

  const renderTabButton = (item: (typeof TABS)[number]) => {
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
        className={`group mb-0.5 flex w-full items-center gap-2.5 rounded-sm px-2.5 py-[7px] text-body font-medium transition-colors duration-150 outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[rgba(var(--accent-blue-rgb),0.5)] ${
          active
            ? 'bg-[var(--bg-glass-active)] font-semibold text-[var(--text-primary)]'
            : 'text-[var(--text-secondary)] hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)]'
        }`}
      >
        {/* 图标裸放、不套底框：选中态只靠胶囊背景与字重区分，避免侧栏里出现两重强调 */}
        <span
          className={`flex w-[18px] shrink-0 items-center justify-center transition-colors duration-150 ${
            active
              ? 'text-[var(--accent-blue)]'
              : 'text-[var(--text-tertiary)] group-hover:text-[var(--text-secondary)]'
          }`}
        >
          {item.icon ?? <span className="block h-1.5 w-1.5 rounded-full bg-current opacity-40" />}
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
  };

  return (
    <div className="flex h-full min-h-0">
      {/* 设置模块内导航：用比内容区略亮一档的侧栏底（不是更深的灰）——
          浅色下若铺 #edeae4，相纸白的内容区会像贴上去的另一张纸 */}
      <aside
        className="flex w-[236px] shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar-group)]"
        aria-label="设置导航"
      >
        {/* 左栏顶部不放「设置」标题：右侧顶栏已经有一个同高相邻的「设置」（容器名），
            两个相同大字并排读起来是重复。搜索框直接贴顶，与 macOS 系统的设置左栏同构；
            page 形态没有窗口标题栏，所以拖拽区挂在搜索框容器上 */}
        <div className={`shrink-0 px-3 pb-3 pt-4 ${isSheet ? '' : 'app-drag'}`}>
          <SearchField
            inputRef={searchRef}
            value={query}
            onChange={setQuery}
            placeholder="搜索设置"
            ariaLabel="搜索设置"
            shortcutHint="⌘F"
            onKeyDown={handleSearchKeyDown}
          />
        </div>

        <nav
          role={trimmedQuery ? undefined : 'tablist'}
          aria-label={trimmedQuery ? '搜索结果' : '设置分栏'}
          aria-orientation={trimmedQuery ? undefined : 'vertical'}
          onKeyDown={handleNavKeyDown}
          className="min-h-0 flex-1 overflow-y-auto custom-scrollbar px-2 pb-2"
        >
          {trimmedQuery ? (
            results.length === 0 ? (
              <div className="px-2 py-8 text-center">
                <p className="text-body leading-relaxed text-[var(--text-quaternary)]">
                  没有匹配「{query.trim()}」的设置项
                </p>
                <p className="mt-1.5 text-micro leading-relaxed text-[var(--text-quaternary)]">
                  试试：备份、缓存、主题、密钥
                </p>
              </div>
            ) : (
              <>
                {/* 搜索是「导航过滤」而不是「就地过滤」：点结果会跳到那一页，
                    不是把右侧缩成匹配项。既然行为不同，就得在这里说明一句 */}
                <p className="px-2.5 pb-1 text-micro text-[var(--text-quaternary)]">
                  {results.length} 项 · 点击跳到所在页
                </p>
                <ul aria-label="搜索结果" className="space-y-0.5">
                  {results.map((entry, index) => (
                    <li key={`${entry.tab}-${entry.label}`}>
                      <button
                        ref={(node) => {
                          resultRefs.current[index] = node;
                        }}
                        type="button"
                        onClick={() => goToTab(entry.tab)}
                        className="group flex w-full items-center gap-2 rounded-sm px-2.5 py-1.5 text-left transition-colors duration-150 outline-hidden hover:bg-[var(--bg-sidebar-hover)] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[rgba(var(--accent-blue-rgb),0.5)]"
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
              </>
            )
          ) : (
            NAV_GROUPS.map((group) => (
              <div key={group.label} role="presentation" className="mb-3 last:mb-0">
                <p className="section-label px-2.5 pb-1">{group.label}</p>
                {group.items.map((id) => {
                  const item = TABS.find((candidate) => candidate.id === id);
                  return item ? renderTabButton(item) : null;
                })}
              </div>
            ))
          )}
        </nav>

        {/* 版本落位在侧栏底部：用户找版本时先看左下角，不必先开「关于」 */}
        <div className="shrink-0 border-t border-[var(--border-subtle)] px-4 py-2.5">
          <p
            className="truncate font-numeric text-micro tabular-nums text-[var(--text-quaternary)]"
            title={version ? `显影 ${version}` : undefined}
          >
            显影{version ? ` ${version}` : ''}
          </p>
        </div>
      </aside>

      {/* 右侧内容区 */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header
          className={`flex h-[46px] shrink-0 items-center justify-between border-b border-[var(--border-subtle)] pl-7 pr-3 ${
            isSheet ? '' : 'app-drag'
          }`}
        >
          {/* 顶栏只说容器名：页名由下方大标题承担，相邻两个「通用」会读成重复 */}
          <span className="app-no-drag text-body font-medium text-[var(--text-tertiary)]">
            设置
          </span>
          {/* sheet 形态补一个右上角关闭：面板没有标题栏，这是最直接的出口（Esc 仍然可用） */}
          {isSheet && (
            <button
              type="button"
              onClick={onBack}
              aria-label="关闭设置"
              title="关闭设置（Esc）"
              className="flex h-7 w-7 items-center justify-center rounded-sm text-[var(--text-tertiary)] transition-colors duration-150 hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[rgba(var(--accent-blue-rgb),0.5)] focus-visible:outline-hidden"
            >
              <CloseGlyph />
            </button>
          )}
        </header>

        <div
          data-settings-scroller=""
          className="flex min-h-0 flex-1 flex-col overflow-y-auto scroll-pt-3 custom-scrollbar"
        >
          <div
            key={tab}
            role="tabpanel"
            aria-labelledby={`settings-tab-${tab}`}
            className={`animate-fadeInUp ${tab === 'about' ? 'h-full' : 'flex flex-1 flex-col'}`}
          >
            {tab === 'general' && (
              <GeneralPanel
                onOpenDataAssets={onOpenDataAssets}
                onOpenAiSettings={onOpenAiSettings}
                onAiCacheCleared={onAiCacheCleared}
                onNotify={onNotify}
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
            {tab === 'changelog' && (
              <ChangelogView currentVersion={version} onOpenRelease={about.onOpenRelease} />
            )}
            {tab === 'about' && <AboutView {...about} />}
          </div>
        </div>
      </div>
    </div>
  );
}
