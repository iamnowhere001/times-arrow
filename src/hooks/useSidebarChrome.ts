import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

/**
 * 侧栏导航区的滚动渐隐状态（从 Sidebar.tsx 抽出）。
 *
 * 为什么需要它：macOS 的滚动条默认不常驻，「整理」卡片被切掉一半时看起来像渲染出错。
 * 渐隐同时是「下面还有内容」的唯一提示 —— 不引入额外箭头或文字，
 * 只让被切开的边缘柔化，注意力才不会被吸走。
 *
 * 三条实现约束（都是踩过的）：
 * 1. 相簿 / 标签 / 来源增删会改变内容高度但不触发 scroll，所以渲染后必须同步一次；
 * 2. 滚动事件用 rAF 节流：一个滚轮手势会触发几十次，不节流等于每帧 setState；
 * 3. 状态未翻转时返回原对象，避免相同值触发重渲染。
 */
export function useSidebarScrollFade() {
  const navRef = useRef<HTMLElement>(null);
  const [navEdge, setNavEdge] = useState({ top: false, bottom: false });

  const syncNavEdge = useCallback(() => {
    const el = navRef.current;
    if (!el) return;
    const top = el.scrollTop > 2;
    const bottom = el.scrollTop + el.clientHeight < el.scrollHeight - 2;
    setNavEdge((prev) => (prev.top === top && prev.bottom === bottom ? prev : { top, bottom }));
  }, []);

  // 内容高度变化不触发 scroll，渲染后同步一次兜住
  useLayoutEffect(() => {
    syncNavEdge();
  });

  useEffect(() => {
    const el = navRef.current;
    if (!el) return;
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        syncNavEdge();
      });
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      el.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [syncNavEdge]);

  return { navRef, navEdge };
}

/** 侧栏右缘拖拽调宽（220–300）。拖拽中不启用过渡，否则指针跟手、边界 300ms 后才追上。 */
export function useSidebarResize({
  isOpen,
  width,
  onWidthChange,
}: {
  isOpen: boolean;
  width: number;
  onWidthChange: (width: number) => void;
}) {
  const [isResizing, setIsResizing] = useState(false);

  const beginResize = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!isOpen) return;
      event.preventDefault();
      const startX = event.clientX;
      const startWidth = width;
      setIsResizing(true);
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';

      const onMove = (moveEvent: PointerEvent) => {
        onWidthChange(Math.min(300, Math.max(220, startWidth + (moveEvent.clientX - startX))));
      };
      const onUp = () => {
        setIsResizing(false);
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp, { once: true });
    },
    [isOpen, width, onWidthChange]
  );

  /** 方向键每次 8px，Home 复位到 244 —— 不靠鼠标也能调 */
  const resizeByKeyboard = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        onWidthChange(Math.max(220, width - 8));
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        onWidthChange(Math.min(300, width + 8));
      } else if (event.key === 'Home') {
        event.preventDefault();
        onWidthChange(244);
      }
    },
    [width, onWidthChange]
  );

  return { isResizing, beginResize, resizeByKeyboard };
}
