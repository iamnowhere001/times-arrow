import React from 'react';
import type { GridDensity } from '@/lib/grid/gridDensity';
import { savePersistedConfig } from '@/lib/persistence/persistence';
import { resolveRadioNav } from '@/lib/settings/radioNav';
import { setUserReduceTransparency } from '@/lib/ui/appearance';
import { useAppearance } from '@/hooks/useAppearance';
import { MonitorIcon, MoonIcon, SunIcon } from '@/components/layout/sidebarIcons';
import { CARD, CheckIcon, PAGE, PageHeading } from '@/components/settings/settingsPrimitives';

/**
 * 「外观」页（2026-12-14 精修）。
 *
 * 三个决定都在这页，但它们的**反馈方式不同**，所以控件也不同：
 * - 主题：改的是整屏观感，必须给画面（三张预缩小图），选项名本身说明不了「暖石墨」；
 * - 网格间距：改的是照片之间的缝，必须给**真实间距**（4px vs 2px 的方块阵列），
 *   写「舒适 / 紧凑」而不给图等于让人靠猜；
 * - 减少透明度：改的是材质本身，一句话说明即够，给开关。
 *
 * 两组单选卡片都支持方向键（含上下与 Home / End）—— 卡片是非活动项不在 Tab 顺序里，
 * 少了方向键，键盘用户只能停在当前档、切不到另一档。
 */

type Theme = 'dark' | 'light' | 'system';

interface AppearancePanelProps {
  themeMode: Theme;
  onThemeModeChange: (mode: Theme) => void;
  gridDensity: GridDensity;
  onGridDensityChange: (density: GridDensity) => void;
}

const THEME_OPTIONS = [
  { id: 'system', label: '跟随系统', icon: <MonitorIcon />, desc: '随系统自动切换深浅色' },
  { id: 'light', label: '浅色', icon: <SunIcon />, desc: '始终使用相纸白主题' },
  { id: 'dark', label: '深色', icon: <MoonIcon />, desc: '始终使用暖石墨暗房主题' },
] as const;

/** 网格间距只给两档：再多就又变成「每个组件自己判断 11 还是 12」 */
const DENSITY_OPTIONS: { id: GridDensity; label: string; desc: string }[] = [
  { id: 'comfortable', label: '舒适', desc: '照片间 4px 细缝，边界清楚' },
  { id: 'compact', label: '紧凑', desc: '净留白 2px，同屏看到更多' },
];

/* ------------------------------------------------------------------ */
/* 主题小样                                                            */
/* ------------------------------------------------------------------ */

/**
 * 缩小的应用窗口：侧栏 + 网格。
 *
 * 这里刻意写死两套色值 —— 它不是「跟随当前主题的界面」，而是**另一个主题的示意**。
 * 用 token 画会永远画出当前主题，三张卡看起来一样。
 *
 * 暗色小样的底用 ink-800（#131211）而不是 ink-900（#0c0b0a）：76px 高的小图里
 * 纯黑底上 4% 白的方块会整块糊掉，「暖石墨」的层次正是这张预览要说明的东西。
 */
const MiniPreview: React.FC<{ tone: 'light' | 'dark' }> = ({ tone }) => {
  const light = tone === 'light';
  const line = light ? 'bg-[rgba(26,22,17,0.18)]' : 'bg-[rgba(250,247,242,0.3)]';
  const lineSoft = light ? 'bg-[rgba(26,22,17,0.1)]' : 'bg-[rgba(250,247,242,0.16)]';
  const tile = light
    ? 'bg-[rgba(26,22,17,0.07)] border border-[rgba(26,22,17,0.06)]'
    : 'bg-[rgba(255,246,232,0.11)] border border-[rgba(255,246,232,0.09)]';
  const accent = light ? 'bg-[rgba(166,99,21,0.55)]' : 'bg-[rgba(232,163,61,0.72)]';

  return (
    <div
      className={`flex h-full w-full ${
        light ? 'bg-[var(--color-paper)]' : 'bg-[var(--color-ink-800)]'
      }`}
    >
      <div
        className={`flex w-[26%] flex-col gap-1.5 p-2 ${
          light ? 'bg-[rgba(26,22,17,0.045)]' : 'bg-[var(--color-ink-700)]'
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

const ThemePreview: React.FC<{ tone: Theme }> = ({ tone }) => {
  if (tone === 'system') {
    return (
      <div
        aria-hidden="true"
        className="flex h-[76px] overflow-hidden rounded-sm border border-[var(--border-subtle)]"
      >
        <div className="w-1/2">
          <MiniPreview tone="light" />
        </div>
        <div className="w-1/2 border-l border-[rgba(26,22,17,0.2)]">
          <MiniPreview tone="dark" />
        </div>
      </div>
    );
  }
  return (
    <div
      aria-hidden="true"
      className="h-[76px] overflow-hidden rounded-sm border border-[var(--border-subtle)]"
    >
      <MiniPreview tone={tone} />
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* 网格密度小样                                                        */
/* ------------------------------------------------------------------ */

/**
 * 密度小样用**真实间距**：这里 gap 的 4 / 2 就是网格里实际生效的像素。
 * 换成等比例的示意（比如两档都 gap-1）会让「紧凑」看起来和「舒适」一样。
 *
 * 方块画成「有描边的照片」而不是纯色块：4px 与 2px 的差在纯色块之间几乎读不出来，
 * 一旦缝的两侧有 1px 描边，同样的 2px 差就变成了肉眼可辨的密与疏。
 */
const DensityPreview: React.FC<{ density: GridDensity }> = ({ density }) => {
  const compact = density === 'compact';
  return (
    <div
      aria-hidden="true"
      className="flex h-[60px] items-center justify-center rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-secondary)]"
    >
      <div className="grid grid-cols-6" style={{ gap: compact ? 2 : 4 }}>
        {Array.from({ length: 12 }, (_, index) => (
          <span
            key={index}
            className="h-[30px] w-[24px] rounded-xs border border-[var(--border-subtle)] bg-[var(--bg-glass-active)]"
          />
        ))}
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* 选项卡                                                              */
/* ------------------------------------------------------------------ */

interface ChoiceCardProps {
  active: boolean;
  onClick: () => void;
  id?: string;
  label: string;
  icon: React.ReactNode;
  desc: string;
  children: React.ReactNode;
}

/**
 * 选中态三层叠加而不是只换边框色：边框、底、勾各说一遍「选的是这个」。
 * 只靠边框时，在相纸底上 1px 的琥珀线几乎看不出来。
 */
const ChoiceCard: React.FC<ChoiceCardProps> = ({
  active,
  onClick,
  id,
  label,
  icon,
  desc,
  children,
}) => (
  <button
    type="button"
    id={id}
    role="radio"
    aria-checked={active}
    tabIndex={active ? 0 : -1}
    onClick={onClick}
    className={`group rounded-md border p-2.5 text-left transition-all duration-180 outline-hidden focus-visible:ring-2 focus-visible:ring-[rgba(var(--accent-blue-rgb),0.5)] ${
      active
        ? 'border-[rgba(var(--accent-blue-rgb),0.55)] bg-[rgba(var(--accent-blue-rgb),0.07)] shadow-[var(--shadow-sm)]'
        : 'border-[var(--border-subtle)] hover:border-[var(--border-default)] hover:bg-[var(--bg-glass-hover)]'
    }`}
  >
    {children}
    <span className="mt-2 flex items-center gap-1.5">
      <span
        className={`flex w-4 shrink-0 items-center justify-center transition-colors duration-120 ${
          active
            ? 'text-[var(--accent-blue)]'
            : 'text-[var(--text-tertiary)] group-hover:text-[var(--text-secondary)]'
        }`}
      >
        {icon}
      </span>
      <span
        className={`text-body font-medium ${
          active ? 'text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'
        }`}
      >
        {label}
      </span>
      <span
        aria-hidden="true"
        className={`ml-auto flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors duration-120 ${
          active
            ? 'border-transparent bg-[var(--accent-blue)] text-[var(--accent-contrast)]'
            : 'border-[var(--border-default)] text-transparent'
        }`}
      >
        <CheckIcon />
      </span>
    </span>
    <span className="mt-0.5 block text-pretty text-micro leading-relaxed text-[var(--text-tertiary)]">
      {desc}
    </span>
  </button>
);

/* ------------------------------------------------------------------ */
/* 页面                                                                */
/* ------------------------------------------------------------------ */

export const AppearancePanel: React.FC<AppearancePanelProps> = ({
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

  // 单选组的键盘走法：与原生 radio 一致，移动即选中；焦点跟着落到新选项上
  const handleThemeKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const current = THEME_OPTIONS.findIndex((option) => option.id === themeMode);
    const nextIndex = resolveRadioNav(current, event.key, THEME_OPTIONS.length);
    if (nextIndex < 0) return;
    event.preventDefault();
    const next = THEME_OPTIONS[nextIndex];
    if (next.id !== themeMode) onThemeModeChange(next.id);
    requestAnimationFrame(() =>
      document.getElementById(`theme-option-${next.id}`)?.focus({ preventScroll: true })
    );
  };

  const handleDensityKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const current = DENSITY_OPTIONS.findIndex((option) => option.id === gridDensity);
    const nextIndex = resolveRadioNav(current, event.key, DENSITY_OPTIONS.length);
    if (nextIndex < 0) return;
    event.preventDefault();
    const next = DENSITY_OPTIONS[nextIndex];
    if (next.id !== gridDensity) onGridDensityChange(next.id);
    requestAnimationFrame(() =>
      document.getElementById(`density-option-${next.id}`)?.focus({ preventScroll: true })
    );
  };

  const reduced = appearance.userReduceTransparency;

  return (
    <div className={PAGE}>
      <PageHeading
        title="外观"
        desc="相纸与暗房：浅色偏相纸白，深色是暖石墨。照片之外的区域尽量安静。"
      />

      <section className="mb-4" aria-labelledby="settings-appearance-theme">
        <div className="flex items-baseline justify-between gap-3 px-1 pb-2">
          <h2 id="settings-appearance-theme" className="section-label">
            主题模式
          </h2>
          <span className="text-micro text-[var(--text-quaternary)]">方向键切换</span>
        </div>
        <div
          role="radiogroup"
          aria-label="主题模式"
          onKeyDown={handleThemeKeyDown}
          className="grid gap-2.5 sm:grid-cols-3"
        >
          {THEME_OPTIONS.map((option) => (
            <ChoiceCard
              key={option.id}
              id={`theme-option-${option.id}`}
              active={themeMode === option.id}
              onClick={() => {
                if (themeMode !== option.id) onThemeModeChange(option.id);
              }}
              label={option.label}
              icon={option.icon}
              desc={option.desc}
            >
              <ThemePreview tone={option.id} />
            </ChoiceCard>
          ))}
        </div>
      </section>

      <section className="mb-4" aria-labelledby="settings-appearance-density">
        <div className="flex items-baseline justify-between gap-3 px-1 pb-2">
          <h2 id="settings-appearance-density" className="section-label">
            网格间距
          </h2>
          <span className="text-micro text-[var(--text-quaternary)]">只影响网格视图</span>
        </div>
        <div
          role="radiogroup"
          aria-label="网格间距"
          onKeyDown={handleDensityKeyDown}
          className="grid gap-2.5 sm:grid-cols-2"
        >
          {DENSITY_OPTIONS.map((option) => (
            <ChoiceCard
              key={option.id}
              id={`density-option-${option.id}`}
              active={gridDensity === option.id}
              onClick={() => {
                if (gridDensity !== option.id) onGridDensityChange(option.id);
              }}
              label={option.label}
              icon={
                <span className="flex h-4 w-4 items-center justify-center">
                  <span
                    className={`block h-2.5 w-2.5 rounded-xs border ${
                      gridDensity === option.id
                        ? 'border-[var(--accent-blue)]'
                        : 'border-[var(--border-hover)]'
                    }`}
                  />
                </span>
              }
              desc={option.desc}
            >
              <DensityPreview density={option.id} />
            </ChoiceCard>
          ))}
        </div>
      </section>

      {/*
        玻璃降级：系统辅助功能与本应用开关是「或」关系 ——
        系统要求降级时，这里关不掉它，只能说明为什么还关着。
      */}
      <section className={`${CARD} px-4 py-3.5`}>
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-body font-semibold text-[var(--text-primary)]">减少透明度</h3>
              {appearance.systemReduceTransparency && (
                <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] px-1.5 py-[1px] text-micro font-medium text-[var(--accent-cyan)]">
                  系统已开启
                </span>
              )}
            </div>
            <p className="mt-1 text-pretty text-micro leading-relaxed text-[var(--text-tertiary)]">
              关掉窗口与弹层的半透明材质，改用实色底。背景杂乱或需要更高对比度时更清楚。
            </p>
            {appearance.systemReduceTransparency && (
              <p className="mt-1.5 text-micro leading-relaxed text-[var(--text-quaternary)]">
                来自「辅助功能 → 显示 → 降低透明度」，本开关无法覆盖系统设置。
              </p>
            )}
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={reduced}
            aria-label="减少透明度"
            onClick={toggleReduceTransparency}
            title={reduced ? '恢复玻璃材质' : '改用实色材质'}
            className="group mt-0.5 flex shrink-0 items-center gap-2 rounded-full outline-hidden focus-visible:ring-2 focus-visible:ring-[rgba(var(--accent-blue-rgb),0.5)]"
          >
            <span
              className={`text-micro font-medium transition-colors ${
                reduced
                  ? 'text-[var(--accent-cyan)]'
                  : 'text-[var(--text-quaternary)] group-hover:text-[var(--text-tertiary)]'
              }`}
            >
              {reduced ? '已启用' : '启用'}
            </span>
            <span
              className={`relative h-5 w-9 rounded-full transition-colors duration-180 ${
                reduced ? 'bg-[var(--accent-blue)]' : 'bg-[var(--border-default)]'
              }`}
            >
              <span
                className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-transform duration-180 ease-entrance ${
                  reduced ? 'translate-x-4' : 'translate-x-0'
                }`}
              />
            </span>
          </button>
        </div>
      </section>
    </div>
  );
};

export default AppearancePanel;
