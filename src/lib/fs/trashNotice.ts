/**
 * 「第一次删除」的信任说明（P1-8 · 2026-12-02）。
 *
 * 应用最强的差异点是「删除进系统回收站、可撤销」，但这句话此前只写在 README。
 * 首次删除成功时补一句说明，把承诺放在用户真正发生删除的那一刻兑现；
 * 之后不再重复，避免每条删除 Toast 都变长。
 *
 * 只记一个布尔标记，不涉及任何用户数据；localStorage 不可用时静默跳过。
 */

const STORAGE_KEY = 'photominder.trashNoticeShown';

/** 是否需要在这次删除后解释回收站语义（首次为 true） */
export function shouldExplainTrash(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(STORAGE_KEY) !== '1';
  } catch {
    return false;
  }
}

/** 标记已经解释过；在删除成功之后调用，失败也不影响删除本身 */
export function markTrashExplained(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, '1');
  } catch {
    // 存储被禁用：下次还会再说一次，比打断删除流程更可接受
  }
}
