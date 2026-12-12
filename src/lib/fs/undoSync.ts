/**
 * 撤销后的列表同步。
 *
 * 文件操作的撤销有两条入口：
 *   - 成功 Toast 上的「撤销本次改名 / 撤销本次移动」——按 `batchId` 整批撤；
 *   - ⌘Z / 菜单「编辑 → 撤销上次文件操作」——只撤日志里最近一条。
 *
 * 两条入口都改了磁盘，但此前只有第一条回写列表：磁盘上的名字回来了，网格与
 * 重复检测页还显示旧文件名。这里把「路径换回原位」抽成唯一的纯函数，
 * 两条入口共用，避免再出现只改一半的实现。
 *
 * 只负责**仍在列表里的条目**的路径 / 名称 / 地址替换；被摘除的条目（删除、
 * 移到库外）需要原对象才能放回，由调用方按会话登记补回。
 */

import { Photo } from '@/types';
import { pmFileUrl } from './pathUtils';

/** 一次撤销里「文件从 `to` 回到了 `from`」 */
export interface PathRestore {
  /** 撤销后的路径（= 操作前的原路径） */
  from: string;
  /** 撤销前的路径（= 操作后的路径） */
  to: string;
}

/** 主进程回报的撤销结果：类型 + 原路径 + 可选的当前路径 */
export interface UndoRestoreInfo {
  /** `rename` / `delete` / `move`（来自操作日志） */
  type: string;
  /** 撤销后文件所在路径 */
  path: string;
  /** 原路径；删除类没有 `to` */
  from?: string;
  to?: string;
}

const fileNameOf = (target: string): string => target.split(/[\\/]/).pop() || target;

/**
 * 把撤销结果写回列表条目。
 *
 * 没有任何条目命中时返回原数组（引用不变）：撤销一个不在当前视图里的文件
 * 不该让整张网格重渲染。
 */
export function applyPathRestores(photos: Photo[], restored: readonly PathRestore[]): Photo[] {
  if (restored.length === 0) return photos;
  const backByPath = new Map(restored.map((item) => [item.to, item.from]));
  let changed = false;
  const next = photos.map((photo) => {
    const back = photo.path ? backByPath.get(photo.path) : undefined;
    if (!back) return photo;
    changed = true;
    return {
      ...photo,
      path: back,
      name: fileNameOf(back),
      url: pmFileUrl(back),
      // 缩略图按路径分键：旧缓存属于旧路径，必须丢弃重新取
      thumbnail: undefined,
    };
  });
  return changed ? next : photos;
}
