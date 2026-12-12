/**
 * 领域 store 的最小实现。
 *
 * ## 为什么不引第三方状态库
 *
 * 图库里跨组件共享的状态只有几块（窗口布局、选择集、筛选 / 位置），
 * 它们需要的是「订阅一个快照」，而不是 action / reducer / 中间件那一整套。
 * 引入状态库会给打包体积与心智都加一层，收益只是省掉这几十行。
 *
 * ## 快照引用必须稳定
 *
 * `useSyncExternalStore` 靠 `Object.is` 判断是否重渲染：每次 `getSnapshot()`
 * 都返回新对象会让组件无限重渲染。所以只在**某个字段真的变了**时才整体替换快照，
 * 没有任何变化时连通知都不发。
 */

export interface DomainStore<T extends object> {
  getSnapshot: () => T;
  subscribe: (listener: () => void) => () => void;
  /**
   * 合并式写入：只列发生变化的字段。
   * 函数形式拿到的是当前快照，用于「基于上一值」的更新（全选 / 反选这类）。
   */
  setState: (patch: Partial<T> | ((previous: T) => Partial<T>)) => void;
}

export function createDomainStore<T extends object>(initial: T): DomainStore<T> {
  let snapshot = initial;
  const listeners = new Set<() => void>();

  const getSnapshot = () => snapshot;

  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const setState: DomainStore<T>['setState'] = (patch) => {
    const partial = typeof patch === 'function' ? patch(snapshot) : patch;
    const keys = Object.keys(partial) as (keyof T)[];
    if (keys.every((key) => Object.is(snapshot[key], partial[key]))) return;
    snapshot = { ...snapshot, ...partial };
    for (const listener of listeners) listener();
  };

  return { getSnapshot, subscribe, setState };
}
