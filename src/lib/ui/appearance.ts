/**
 * 外观降级状态（「降低透明度」）。
 *
 * ## 为什么是一个模块级 store 而不是 React state
 *
 * 玻璃是纯 CSS 表现层：真正生效的动作只有一句 —— 给 `<html>` 打上
 * `data-reduce-transparency`。把它放进 React 会让每个读它的组件重渲染，
 * 而 React 唯一需要做的事就是「订阅这个布尔值」。所以这里用
 * `useSyncExternalStore` 读外部快照，不新增任何 state。
 *
 * ## 两条来源
 *
 * - **系统**：macOS 辅助功能里的「降低透明度」。Chromium 没有实现
 *   `prefers-reduced-transparency`，只能由主进程读 `nativeTheme.prefersReducedTransparency`
 *   再推过来（见 electron/main/appearance.cjs）。
 * - **应用内**：设置 → 外观里的手动开关，落盘在 config.json 顶层
 *   （不放 `preferences`：那里是整体替换写入，为一个布尔值写它会顺手覆盖主题）。
 *
 * 合并规则是「或」：系统要求降级时，应用内开关不能把它关回去 ——
 * 无障碍设置不是偏好，是要求。
 */

/** 订阅者集合；只有快照真的变了才通知 */
const listeners = new Set<() => void>();

/** 系统是否要求降低透明度 */
let systemReduce = false;
/** 用户在本应用里的选择（持久化在 config.json 顶层） */
let userReduce = false;

export interface AppearanceState {
  /** 最终是否降级（system || user），CSS 只认这个 */
  reduceTransparency: boolean;
  /** 系统层面的要求；为 true 时设置页要说明「已由系统接管」 */
  systemReduceTransparency: boolean;
  /** 用户自己的选择，开关显示它而不是合并值，避免开关自己跳 */
  userReduceTransparency: boolean;
}

/**
 * 快照对象必须保持引用稳定，否则 useSyncExternalStore 每次读都会认为变了。
 * 只在真正变化时整体替换。
 */
let snapshot: AppearanceState = {
  reduceTransparency: false,
  systemReduceTransparency: false,
  userReduceTransparency: false,
};

/** 把状态写到根节点。属性存在即降级，删除即恢复玻璃 —— CSS 只写一条选择器 */
function applyToDocument(): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (snapshot.reduceTransparency) root.dataset.reduceTransparency = 'true';
  else delete root.dataset.reduceTransparency;
}

function publish(): void {
  const next: AppearanceState = {
    reduceTransparency: systemReduce || userReduce,
    systemReduceTransparency: systemReduce,
    userReduceTransparency: userReduce,
  };
  const changed =
    next.reduceTransparency !== snapshot.reduceTransparency ||
    next.systemReduceTransparency !== snapshot.systemReduceTransparency ||
    next.userReduceTransparency !== snapshot.userReduceTransparency;
  snapshot = next;
  applyToDocument();
  if (!changed) return;
  for (const listener of listeners) listener();
}

export function subscribeAppearance(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getAppearanceSnapshot(): AppearanceState {
  return snapshot;
}

/**
 * 用户手动切换。只改内存快照，落盘由调用方负责
 * （设置页调 `savePersistedConfig({ reduceTransparency })`）。
 */
export function setUserReduceTransparency(next: boolean): void {
  if (userReduce === next) return;
  userReduce = next;
  publish();
}

/** 配置读回后回填用户选择；不触发落盘，避免读一次就写一次 */
export function hydrateUserReduceTransparency(next: boolean): void {
  setUserReduceTransparency(next);
}

/** 主进程推来的系统事实 */
export function setSystemReduceTransparency(next: boolean): void {
  if (systemReduce === next) return;
  systemReduce = next;
  publish();
}

let bridgeWired = false;
let unsubscribeBridge: (() => void) | null = null;

/**
 * 接上主进程。在 main.tsx 里调一次。
 *
 * 浏览器里（`npm run dev`）没有 electronAPI：跳过即可，
 * 应用内开关仍然可用，只是系统偏好不会自动传进来。
 */
export async function initAppearanceBridge(): Promise<void> {
  if (bridgeWired) return;
  bridgeWired = true;

  const api = typeof window === 'undefined' ? undefined : window.electronAPI;
  if (!api?.getAppearance) return;

  try {
    const result = await api.getAppearance();
    if (result.ok) setSystemReduceTransparency(result.data.reduceTransparency);
  } catch {
    /* 拿不到就按「系统未要求降级」处理，不影响手动开关 */
  }

  unsubscribeBridge = api.onAppearanceChanged?.((next) => {
    setSystemReduceTransparency(Boolean(next?.reduceTransparency));
  });
}

/** 仅测试与热重载用：断开订阅并清空来源 */
export function resetAppearanceForTests(): void {
  unsubscribeBridge?.();
  unsubscribeBridge = null;
  bridgeWired = false;
  systemReduce = false;
  userReduce = false;
  listeners.clear();
  publish();
}
