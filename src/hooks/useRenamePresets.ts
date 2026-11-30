/**
 * 自定义重命名预设的读写（F30）。
 *
 * 弹窗自己持有这份状态，而不是从 App 一路传下来：预设只在这一处使用，
 * 传参链会把 `App → AppOverlays → RenameModal` 三层都染上「重命名」这个细节。
 *
 * 落盘走 `savePersistedConfig`（合并写入 config.json）。写失败由 persistence 层
 * 统一弹 Toast —— 这里不重复提示，避免同一件事报两遍。
 *
 * 状态更新与落盘分开写：不在 `setState` 的 updater 里发副作用 ——
 * React 18 的严格模式会重复调用 updater，落盘就会执行两次。
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { RenamePreset } from '@/types';
import { loadPersistedConfig, savePersistedConfig } from '@/lib/persistence/persistence';
import {
  readRenamePresets,
  removeRenamePreset,
  renameRenamePreset,
  saveRenamePreset,
} from '@/lib/fs/renamePresets';

export interface RenamePresetsState {
  /** 自定义预设（内置预设由 `builtinRenamePresets()` 提供，不在这里） */
  custom: RenamePreset[];
  /** 保存（同名覆盖）；超过上限时淘汰最旧的一条，返回是否发生了淘汰 */
  save: (preset: RenamePreset) => boolean;
  remove: (id: string) => void;
  rename: (id: string, name: string) => void;
}

export function useRenamePresets(isOpen: boolean): RenamePresetsState {
  const [custom, setCustom] = useState<RenamePreset[]>([]);
  /** 与 custom 同步的镜像：连续保存时不必依赖上一次渲染的闭包值 */
  const listRef = useRef<RenamePreset[]>([]);

  const commit = useCallback((next: RenamePreset[]) => {
    listRef.current = next;
    setCustom(next);
    void savePersistedConfig({ renamePresets: next });
  }, []);

  // 每次打开都重读：用户在别处改过 config.json（或换台机器导入配置）时能拿到最新规则
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    void loadPersistedConfig().then((config) => {
      if (cancelled) return;
      const list = readRenamePresets(config).custom;
      listRef.current = list;
      setCustom(list);
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  const save = useCallback(
    (preset: RenamePreset) => {
      const { list, evicted } = saveRenamePreset(listRef.current, preset);
      commit(list);
      return evicted;
    },
    [commit]
  );

  const remove = useCallback(
    (id: string) => {
      const next = removeRenamePreset(listRef.current, id);
      if (next.length !== listRef.current.length) commit(next);
    },
    [commit]
  );

  const rename = useCallback(
    (id: string, name: string) => {
      const next = renameRenamePreset(listRef.current, id, name);
      if (next !== listRef.current) commit(next);
    },
    [commit]
  );

  return { custom, save, remove, rename };
}
