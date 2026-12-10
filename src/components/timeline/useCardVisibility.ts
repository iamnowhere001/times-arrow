import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * 卡片视口邻域观察。
 *
 * 时光画廊的两种布局（长卷 / 胶片）都要回答同一个问题：哪些卡片已经接近屏幕、
 * 可以开始解析缩略图了。之前这段 IntersectionObserver 只写在 FilmStrip 里；
 * 长卷再抄一份就会出现两套 rootMargin、两套「命中后是否继续观察」的细节。
 *
 * 约定：
 * - 命中一次即停止观察（缩略图解析一次就够，之后卡片保持挂载）；
 * - 已激活的 id 只增不减；卡片离开预载区后由 MonthBlock 整体卸载来释放；
 * - 注册表用 ref，观察器创建晚于首批卡片也能补观察。
 */
export function useCardVisibility(rootMargin: string) {
  const [activeIds, setActiveIds] = useState<Set<string>>(() => new Set());
  const ioRef = useRef<IntersectionObserver | null>(null);
  const elementsRef = useRef(new Map<string, HTMLElement>());

  useEffect(() => {
    const io = new IntersectionObserver(
      (entries) => {
        const added: string[] = [];
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const id = (entry.target as HTMLElement).dataset.photoId;
          if (id) added.push(id);
          io.unobserve(entry.target);
        }
        if (added.length === 0) return;
        setActiveIds((prev) => {
          const next = new Set(prev);
          let changed = false;
          for (const id of added) {
            if (!next.has(id)) {
              next.add(id);
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      },
      { rootMargin, threshold: 0 }
    );
    ioRef.current = io;
    elementsRef.current.forEach((el) => io.observe(el));
    return () => {
      io.disconnect();
      ioRef.current = null;
    };
  }, [rootMargin]);

  const registerRef = useCallback((id: string, el: HTMLElement | null) => {
    const map = elementsRef.current;
    const prev = map.get(id);
    if (el) {
      map.set(id, el);
      ioRef.current?.observe(el);
    } else if (prev) {
      ioRef.current?.unobserve(prev);
      map.delete(id);
    }
  }, []);

  return { activeIds, registerRef };
}
