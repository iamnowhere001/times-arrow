/**
 * 弹层无障碍基座（v0.6.2 批次 5 / D17）。
 *
 * 9 个 Modal 此前各自写了 Esc，但**没有一个**做焦点管理：Tab 会跑到弹层后面的
 * 图库按钮上、打开时焦点还留在触发按钮、关闭后焦点掉回 body —— 键盘用户等于
 * 每次开弹窗都要重新 Tab 一遍。这里把四件事收成一份：
 *   1. 打开时把焦点移进弹层（第一个可聚焦元素，没有则容器本身）；
 *   2. Tab / Shift+Tab 在弹层内循环，不逸出；
 *   3. Esc 关闭（执行中可禁用，避免把进度遮罩下的弹层关掉）；
 *   4. 关闭后把焦点归还给打开它的那个元素。
 *
 * 本 hook 统一的是**行为**，不是长相：视觉外壳与布局仍由各弹层自定。
 * 结构层（遮罩 + dialog 面板 + 本 hook 的接线）后续收敛在
 * `components/common/ModalShell.tsx`，9 个弹层不再各自重复接线。
 */

import { useEffect, useRef, type RefObject } from 'react';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

export interface ModalA11yOptions {
  isOpen: boolean;
  onClose: () => void;
  /** 挂 role="dialog" 的那个容器 */
  containerRef: RefObject<HTMLElement | null>;
  /** 批量操作进行中：Esc 不关闭 */
  disabled?: boolean;
  /** 全屏媒体预览从容器起焦点，避免打开后立即聚焦按钮而阻止控制条自动隐藏 */
  initialFocus?: 'first' | 'container';
}

/** 可见的可聚焦元素；隐藏元素（display:none）不该进入 Tab 循环 */
const focusableIn = (container: HTMLElement): HTMLElement[] =>
  Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => el.getClientRects().length > 0 && !el.closest('[inert]')
  );

export const useModalA11y = ({
  isOpen,
  onClose,
  containerRef,
  disabled = false,
  initialFocus = 'first',
}: ModalA11yOptions): void => {
  // 回调与禁用态用 ref 镜像：避免 onClose 每次渲染新建导致 effect 反复重挂、
  // 进而把焦点反复抢回弹层第一个元素
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;
  const restoreRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const container = containerRef.current;
    if (!container) return;

    const active = document.activeElement;
    restoreRef.current = active instanceof HTMLElement ? active : null;

    if (!container.hasAttribute('tabindex')) container.setAttribute('tabindex', '-1');
    const initial =
      initialFocus === 'container' ? container : (focusableIn(container)[0] ?? container);
    initial.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (disabledRef.current || document.fullscreenElement) return;
        /**
         * 弹层内某个控件要自己处理 Esc 时，必须给它让路（R7-13）。
         *
         * 这个监听装在**捕获阶段**（为了让焦点陷阱先于输入框生效），
         * 因此控件自己的 onKeyDown 永远轮不到 —— 用户在「保存为预设」的输入框里
         * 按 Esc 本意是退出改名态，结果整个重命名弹窗被关掉，模板与冲突策略全丢。
         * 约定：需要局部处理 Esc 的元素加 `data-esc-local`。
         */
        const target = event.target;
        if (target instanceof Element && target.closest('[data-esc-local]')) return;
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;

      const items = focusableIn(container);
      if (items.length === 0) {
        event.preventDefault();
        container.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const current = document.activeElement;
      if (event.shiftKey && (current === first || current === container)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && current === last) {
        event.preventDefault();
        first.focus();
      }
    };

    // 捕获阶段：弹层内的输入框可能自己 stopPropagation，焦点陷阱仍要生效
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      const restore = restoreRef.current;
      restoreRef.current = null;
      if (restore && document.contains(restore)) restore.focus();
    };
  }, [initialFocus, isOpen, containerRef]);
};
