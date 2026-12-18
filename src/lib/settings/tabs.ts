/**
 * 设置模块的页签单一事实源。
 *
 * 原先「页签有哪些」散在三处：`SettingsView` 的 `TABS`、`useAppSetup` 的落点校验
 * 与 `SettingsTab` 类型。三处各写一份字符串列表，校验那处漏了 `changelog`
 * （菜单传进来会被静默回退到「通用」），类型却仍然声称五个都合法。
 * 收在这里之后，组件、hooks 与测试引用同一份定义。
 */

export const SETTINGS_TABS = [
  'general',
  'cache',
  'appearance',
  'shortcuts',
  'changelog',
  'about',
] as const;

export type SettingsTab = (typeof SETTINGS_TABS)[number];

export const SETTINGS_TAB_LABELS: Record<SettingsTab, string> = {
  general: '通用',
  cache: '缓存管理',
  appearance: '外观',
  shortcuts: '快捷键',
  changelog: '更新日志',
  about: '关于',
};

/**
 * 导航分组：前四项改「怎么用」，后两项是「看」。
 *
 * 顺序与 `SETTINGS_TABS` 完全一致（键盘上下移动按 `SETTINGS_TABS` 走），分组只影响
 * 视觉，不引入第二套顺序 —— 两处顺序一旦不同，方向键的移动就会看起来在跳。
 */
export const SETTINGS_NAV_GROUPS: { label: string; items: SettingsTab[] }[] = [
  { label: '应用', items: ['general', 'cache', 'appearance', 'shortcuts'] },
  { label: '信息', items: ['changelog', 'about'] },
];

export function isSettingsTab(value: unknown): value is SettingsTab {
  return typeof value === 'string' && (SETTINGS_TABS as readonly string[]).includes(value);
}
