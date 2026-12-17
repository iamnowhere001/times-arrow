/**
 * 文件夹树派生（v0.7.2）。
 *
 * 树**只从已加载的照片路径派生**，不为建树去全盘扫描：
 * 库越大，扫盘的代价越不可控，而用户看到的本来就是「已导入的那部分」。
 * 因此这里是一棵「视图树」：节点存在是因为下面确实有照片（或它是某个来源的根）。
 *
 * 计数口径统一为「当前筛选与搜索命中多少张」（调用方传入的已经是筛选后的列表），
 * 位置收窄发生在计数之后 —— 于是「节点上的数字」= 点进去会看到多少张，
 * 与条件条里的命中数是同一份数据，不会出现两个数各说各话。
 */

import type { LibrarySource, Photo } from '@/types';
import { basenameOfPath, isSameOrInsideDir, normalizeDirPath } from '@/lib/persistence/sources';
import { dirOfFile } from '@/lib/filter/location';

export interface FolderTreeNode {
  /** 绝对路径：点击它就是选择这个位置 */
  path: string;
  /** 末级目录名 */
  name: string;
  /** 相对来源根的层级：来源根的子目录为 1 */
  depth: number;
  /** 归属的来源根，显式记录以便「来源套来源」时不串台 */
  sourcePath: string;
  /** 直接放在这个目录里的照片数（不含子目录） */
  directCount: number;
  /** 含全部子目录的照片数：这就是节点右侧显示的数字 */
  totalCount: number;
  children: FolderTreeNode[];
}

export interface FolderTreeSource {
  path: string;
  name: string;
  /** 来源当前不可用（目录被挪走 / 卷未挂载）：仍显示，但不展开、不计数 */
  unavailable: boolean;
  /** 直接放在来源根里的照片数 */
  directCount: number;
  /** 整个来源的命中数 */
  totalCount: number;
  children: FolderTreeNode[];
}

export interface BuildFolderTreeInput {
  /** 目录来源（`kind === 'file'` 的单独文件不构成树） */
  sources: Array<Pick<LibrarySource, 'path' | 'kind'>>;
  /** 已按筛选 / 搜索收窄的照片（计数口径） */
  photos: Photo[];
  /** 运行时判定为不可用的来源路径 */
  unavailable?: ReadonlySet<string>;
}

interface MutableNode {
  path: string;
  name: string;
  depth: number;
  sourcePath: string;
  directCount: number;
  totalCount: number;
  parent: MutableNode | null;
  children: Map<string, MutableNode>;
}

/** 节点上限：防止病态目录结构（每张照片一个目录）把侧栏拖垮 */
const MAX_TREE_NODES = 20000;

const compareByName = (a: { name: string }, b: { name: string }): number =>
  a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true, sensitivity: 'base' });

const toPublicNode = (node: MutableNode): FolderTreeNode => ({
  path: node.path,
  name: node.name,
  depth: node.depth,
  sourcePath: node.sourcePath,
  directCount: node.directCount,
  totalCount: node.totalCount,
  children: [...node.children.values()].sort(compareByName).map(toPublicNode),
});

/** 把相对来源的目录拆成段；就落在来源根时返回空数组 */
function relativeSegments(dir: string, sourcePath: string): string[] {
  const base = sourcePath === '/' ? 1 : sourcePath.length + 1;
  const relative = dir.slice(base);
  return relative ? relative.split('/').filter(Boolean) : [];
}

/**
 * 建树。
 *
 * 照片归属规则：**凡是包含它的来源都记一份**。
 *
 * 这里踩过一个坑：最初按「最具体的来源」归属，结果来源套来源时，
 * 外层来源的节点数字是 0，可点进去却能看到照片（位置按目录前缀收窄，不看归属）。
 * 违反「菜单里的数字必须等于实际作用域」（原则 3）。改成每个来源各算一份后，
 * 每个来源的数字都等于它自己的作用域；代价是嵌套来源在侧栏会出现两次 ——
 * 但那本来就是两个真实存在的视图。
 *
 * 常见情况（来源互不嵌套）下每个目录只会命中一个来源，匹配到即跳出，仍是 O(n)。
 */
export function buildFolderTree({
  sources,
  photos,
  unavailable,
}: BuildFolderTreeInput): FolderTreeSource[] {
  const directories = sources.filter((source) => source.kind === 'directory');
  if (directories.length === 0) return [];

  const normalized = directories.map((source) => ({
    raw: source.path,
    path: normalizeDirPath(source.path),
    name: basenameOfPath(source.path),
  }));
  // 长路径优先：更具体的来源排在前面
  const bySpecificity = [...normalized].sort((a, b) => b.path.length - a.path.length);
  // 只有真的存在嵌套来源时才需要「一图多算」，否则匹配到第一个就可以退出
  const hasNestedSources = bySpecificity.some((outer, index) =>
    bySpecificity.slice(index + 1).some((inner) => isSameOrInsideDir(outer.path, inner.path))
  );

  const roots = new Map<string, MutableNode>();
  for (const source of normalized) {
    roots.set(source.path, {
      path: source.path,
      name: source.name,
      depth: 0,
      sourcePath: source.path,
      directCount: 0,
      totalCount: 0,
      parent: null,
      children: new Map(),
    });
  }

  let nodeCount = roots.size;

  for (const photo of photos) {
    const filePath = photo.path;
    if (!filePath) continue;
    const dir = dirOfFile(filePath);

    for (const owner of bySpecificity) {
      if (!isSameOrInsideDir(dir, owner.path)) continue;

      const root = roots.get(owner.path);
      if (!root) continue;

      let node: MutableNode = root;
      const segments = relativeSegments(dir, owner.path);
      for (const segment of segments) {
        const existing = node.children.get(segment);
        if (existing) {
          node = existing;
          continue;
        }
        // 超限时把照片计入最近一层已有祖先：宁可数字偏大，也不让树无限生长
        if (nodeCount >= MAX_TREE_NODES) break;
        const created: MutableNode = {
          path: node.path === '/' ? `/${segment}` : `${node.path}/${segment}`,
          name: segment,
          depth: node.depth + 1,
          sourcePath: owner.path,
          directCount: 0,
          totalCount: 0,
          parent: node,
          children: new Map(),
        };
        node.children.set(segment, created);
        nodeCount += 1;
        node = created;
      }

      node.directCount += 1;
      // 逐级累加总数：parent 指针让这一步是 O(深度)，不是 O(树大小)
      for (let walker: MutableNode | null = node; walker; walker = walker.parent) {
        walker.totalCount += 1;
      }

      if (!hasNestedSources) break;
    }
  }

  return normalized.map((source) => {
    const root = roots.get(source.path) as MutableNode;
    return {
      path: root.path,
      name: root.name,
      unavailable: unavailable?.has(source.raw) ?? false,
      directCount: root.directCount,
      totalCount: root.totalCount,
      children: [...root.children.values()].sort(compareByName).map(toPublicNode),
    };
  });
}

/**
 * 展开某个位置需要的祖先路径链（含来源根与它自己）。
 * 用于「从条件条 / 恢复视图选中了深层目录」时自动把树展开到可见。
 * 找不到目标时只返回来源根 —— 树里没有它，展开也没有意义。
 */
/** 拖拽悬停多久后自动展开节点：够用户改主意，又不至于等得不耐烦 */
export const DROP_HOVER_EXPAND_DELAY_MS = 600;

/**
 * 拖拽悬停时展开一个节点；已经展开则返回原集合（引用不变，避免无谓重渲染）。
 * 只加不减：悬停展开不应把用户手动展开的其它节点收掉。
 */
export function withExpandedNode(expanded: ReadonlySet<string>, path: string): ReadonlySet<string> {
  if (expanded.has(path)) return expanded;
  const next = new Set(expanded);
  next.add(path);
  return next;
}

export function ancestorPathsOf(source: FolderTreeSource, targetPath: string): string[] {
  const target = normalizeDirPath(targetPath);
  const chain: string[] = [source.path];
  if (target === normalizeDirPath(source.path)) return chain;

  const walk = (nodes: FolderTreeNode[]): boolean => {
    for (const node of nodes) {
      chain.push(node.path);
      if (normalizeDirPath(node.path) === target) return true;
      if (walk(node.children)) return true;
      chain.pop();
    }
    return false;
  };

  return walk(source.children) ? chain : [source.path];
}
