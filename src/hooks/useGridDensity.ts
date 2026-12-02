import { useCallback, useState } from 'react';
import {
  DEFAULT_GRID_DENSITY,
  loadGridDensity,
  saveGridDensity,
  type GridDensity,
} from '@/lib/grid/gridDensity';

/** 网格间距偏好：默认舒适，切换后立即生效并写入 localStorage（P2-4） */
export function useGridDensity(): {
  gridDensity: GridDensity;
  setGridDensity: (next: GridDensity) => void;
} {
  // 惰性初始化：只在首次挂载读一次 localStorage，避免每次渲染都访问存储
  const [gridDensity, setState] = useState<GridDensity>(() =>
    typeof window === 'undefined' ? DEFAULT_GRID_DENSITY : loadGridDensity()
  );

  const setGridDensity = useCallback((next: GridDensity) => {
    setState(next);
    saveGridDensity(next);
  }, []);

  return { gridDensity, setGridDensity };
}
