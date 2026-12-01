/**
 * 目录监听的回环判定（R7-14）。
 *
 * 应用自己改名 / 删除 / 移动文件后，watcher 会把这些变动当成「外部事件」回推。
 * 若在操作前把路径登记进 touchedPaths（带 TTL），事件抵达时就能认出「这是我自己干的」。
 *
 * 这段逻辑原先在 `useWatcherSync` 的两处各写了一遍，而且对「已过期」的判定相反：
 *   订阅层把过期条目当作回环丢弃，应用层把过期条目当作真实变动保留。
 * 两层取交集后，TTL 过后的第一条真实外部变动会被静默吞掉 ——
 * 用户看到的是「外部加了文件，但图库里没出现，直到重启」。
 *
 * 因此唯一口径放在这里：**过期即不再视为回环，事件必须保留。**
 * 抽成纯函数也让这条最容易写反的规则有了单测。
 */

/** 可变的回环登记集合。用最小接口而不是直接依赖 Map，便于单测注入。 */
export interface TouchRegistry {
  get(path: string): number | undefined;
  delete(path: string): boolean;
}

/**
 * 这条外部变动是否应该被应用。
 *
 * @returns true = 真实外部变动（保留）；false = 应用自身操作的回环（丢弃）
 * @sideEffect 过期条目会被顺手清掉，避免注册表无限增长
 */
export function shouldKeepExternalChange(
  path: string,
  touched: TouchRegistry,
  now: number = Date.now()
): boolean {
  const expiry = touched.get(path);
  if (expiry === undefined) return true;

  if (expiry <= now) {
    touched.delete(path);
    // 过期 = 不再是「我们刚刚做的操作」，按真实外部变动处理
    return true;
  }

  // TTL 内：应用自身操作的回环
  return false;
}
