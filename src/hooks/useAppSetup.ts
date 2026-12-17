/**
 * 应用壳层的两块一次性状态：设置面板落点（settingsEntry）与首启向导标记。
 *
 * 两者都只服务「盖在图库上的壳」：设置是居中面板、首启向导是空库时的引导，
 * 不参与图库派生数据。把设置落点的校验（同一入口重复点击靠 `seq` 重新落位）
 * 与首启落盘口径收在一处，App 只保留与导入、菜单、Esc 的接线。
 */

import { useCallback, useRef, useState } from 'react';
import { savePersistedConfig } from '@/lib/persistence/persistence';
import { isSettingsTab, type SettingsTab } from '@/lib/settings/tabs';

export type { SettingsTab };

export interface SettingsEntry {
  tab: SettingsTab;
  seq: number;
  open: boolean;
}

export interface AppSetupResult {
  onboardingDone: boolean;
  onboardingDismissed: boolean;
  /** 配置读回后把「是否完成首启」写回这里（见 useAppConfig） */
  setOnboardingDone: (done: boolean) => void;
  /** 结束首启时调用：标记完成 + 本次会话不再显示 + 落盘 */
  completeOnboarding: () => void;
  settingsEntry: SettingsEntry;
  /** 更新检查的入口：打开设置并落到「关于」 */
  openUpdatePage: () => void;
  /** 打开设置：同一函数既是菜单事件落点也是侧栏按钮 onClick（入参可能是 MouseEvent） */
  handleOpenSettings: (tab?: unknown) => void;
  /** 设置页内切页签时记下，下次从侧栏打开时落回上次停留的那一页（会话内） */
  rememberSettingsTab: (tab: SettingsTab) => void;
  /** 关闭设置面板：只收起它，主内容区与滚动位置原样保留 */
  handleCloseSettings: () => void;
}

export function useAppSetup(): AppSetupResult {
  /**
   * 首启向导。
   *
   * 默认 `true`（不显示）：配置读出来之前先假设「已完成」，否则每次启动
   * 都会先闪一下向导再消失。读取后若发现未完成且库是空的，才真正弹出。
   */
  const [onboardingDone, setOnboardingDone] = useState(true);
  /** 本次会话内的关闭闸门：落盘是异步的，靠它避免关闭后又闪回来 */
  const [onboardingDismissed, setOnboardingDismissed] = useState(false);

  /**
   * 设置面板的落点与开合（2026-12-02）。
   *
   * 设置不再是 `mainView` 的一种 —— 它是盖在图库上的居中面板，打开时主内容区
   * 保持不变，关掉就回到原来的照片与滚动位置。
   * `seq` 让「已在设置里又点一次入口」也能重新落位：tab 值相同不会触发重渲染。
   */
  const [settingsEntry, setSettingsEntry] = useState<SettingsEntry>({
    tab: 'general',
    seq: 0,
    open: false,
  });

  const openUpdatePage = useCallback(() => {
    setSettingsEntry((current) => ({ tab: 'about', seq: current.seq + 1, open: true }));
  }, []);

  /** 上次停留的页签（会话内）：与 macOS 系统设置一致，重新打开落在上次那一页 */
  const lastTabRef = useRef<SettingsTab>('general');
  const rememberSettingsTab = useCallback((tab: SettingsTab) => {
    lastTabRef.current = tab;
  }, []);

  const handleOpenSettings = useCallback((tab?: unknown) => {
    // 入参可能是 MouseEvent（侧栏按钮 onClick）：只认合法的页签字符串
    const target = isSettingsTab(tab) ? tab : lastTabRef.current;
    setSettingsEntry((current) => ({
      tab: target,
      seq: current.seq + 1,
      open: true,
    }));
  }, []);

  const handleCloseSettings = useCallback(() => {
    setSettingsEntry((current) => (current.open ? { ...current, open: false } : current));
  }, []);

  /**
   * 结束首启的持久化部分。
   *
   * 标记写顶层 `onboardingDone` 而不是 `preferences`：后者是整体替换的，
   * 只写一个字段会把主题 / 视图偏好一起清掉。落盘失败最多让向导下次再出现一次，
   * 不会破坏任何已有设置。
   */
  const completeOnboarding = useCallback(() => {
    setOnboardingDone(true);
    setOnboardingDismissed(true);
    void savePersistedConfig({ onboardingDone: true });
  }, []);

  return {
    onboardingDone,
    onboardingDismissed,
    setOnboardingDone,
    completeOnboarding,
    settingsEntry,
    openUpdatePage,
    handleOpenSettings,
    rememberSettingsTab,
    handleCloseSettings,
  };
}
