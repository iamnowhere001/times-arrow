import React from 'react';
import { LibraryLocation, LibrarySource } from '@/types';
import { Stat } from '@/components/common/Stat';
import type { FolderTreeSource } from '@/lib/filter/folderTree';
import { FileIcon, RemoveSourceIcon, WarningIcon } from '../sidebarIcons';
import FolderTree from '../FolderTree';
import { GROUP_CARD, ROW_BASE, SectionLabel } from './parts';

/**
 * 分组卡 · 位置：文件夹是这套工作台的骨架。
 *
 * 产品不建影子库，所以「我在哪个真实目录」应先于「我要什么分类」；
 * 树只展开当前层级，深度浏览交给 Finder。
 */
export interface LocationSectionProps {
  /** 常驻文件夹来源（新在前）：重启后可一键重开，是图库的「骨架」 */
  directorySources: LibrarySource[];
  /** 文件夹树（来源为根、子目录带计数）：与 directorySources 同源，但多了层级与计数 */
  folderTree: FolderTreeSource[];
  /** 当前位置（来源 / 文件夹）：树的高亮来源 */
  location: LibraryLocation;
  /** 点树节点收窄范围；`folderPath` 为 null 表示点的是来源根 */
  onSelectFolder: (sourcePath: string, folderPath: string | null) => void;
  /** 单独添加的文件来源：聚合成一行，点击原地补进列表 */
  fileSources: LibrarySource[];
  /** 当前不可用的来源路径（不存在 / 卷未挂载），单独标注而不是静默丢弃 */
  unavailableSourcePaths: Set<string>;
  /** 重新扫描来源：点击行改成「定位」之后，重扫需要独立出口 */
  onRescanDirectorySource: (path: string) => void;
  onRemoveDirectorySource: (path: string) => void;
  /** 把照片拖到树节点上：移动进该目录（与「移动到文件夹…」同一套落盘逻辑） */
  onDropFilesToFolder: (filePaths: string[], targetDir: string) => void;
  onSelectFileSources: () => void;
  onRemoveFileSources: () => void;
}

const LocationSection: React.FC<LocationSectionProps> = ({
  directorySources,
  folderTree,
  location,
  onSelectFolder,
  fileSources,
  unavailableSourcePaths,
  onRescanDirectorySource,
  onRemoveDirectorySource,
  onDropFilesToFolder,
  onSelectFileSources,
  onRemoveFileSources,
}) => {
  /** 单独文件来源：聚合成一行，计数与不可用数量都在这里算好 */
  const fileSourceCount = fileSources.length;
  const unavailableFileCount = fileSources.reduce(
    (count, source) => (unavailableSourcePaths.has(source.path) ? count + 1 : count),
    0
  );
  const filePreview = fileSources
    .slice(0, 3)
    .map((source) => source.path.split(/[\\/]/).filter(Boolean).pop() ?? source.path)
    .join('、');

  return (
    <section aria-label="位置" className={GROUP_CARD}>
      <SectionLabel title="打开或拖入的文件夹；点文件夹收窄范围，箭头展开子目录">位置</SectionLabel>
      {directorySources.length === 0 && fileSourceCount === 0 ? (
        <p className="px-2 pt-0.5 text-caption leading-relaxed text-[var(--text-secondary)]">
          打开或拖入文件夹，会记在这里。
        </p>
      ) : (
        <div className="max-h-[42vh] overflow-y-auto overscroll-contain pr-0.5">
          {folderTree.length > 0 && (
            <FolderTree
              tree={folderTree}
              location={location}
              onSelect={onSelectFolder}
              onRescan={onRescanDirectorySource}
              onRemove={onRemoveDirectorySource}
              onDropFiles={onDropFilesToFolder}
            />
          )}
          {fileSourceCount > 0 && (
            <ul className="space-y-0.5">
              {/* 单独添加的文件没有目录可聚合，收成一行；点击把所有文件来源补进列表 */}
              <li className="group/source relative">
                <button
                  type="button"
                  onClick={onSelectFileSources}
                  title={`${fileSourceCount} 个单独添加的文件：${filePreview}${
                    fileSourceCount > 3 ? ' 等' : ''
                  }${unavailableFileCount > 0 ? `\n其中 ${unavailableFileCount} 个已不可用` : ''}\n点击再次补进列表`}
                  className={`${ROW_BASE} h-8 gap-2.5 px-2 group-hover/source:pr-8 group-focus-within/source:pr-8 text-left text-caption ${
                    unavailableFileCount > 0
                      ? 'text-[var(--accent-orange)] hover:bg-[rgba(var(--accent-orange-rgb),0.12)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-sidebar-hover)] hover:shadow-[inset_0_0_0_1px_rgba(var(--accent-blue-rgb),0.12)] hover:text-[var(--text-primary)] active:bg-[var(--bg-glass-active)]'
                  }`}
                >
                  <span
                    className={`shrink-0 ${unavailableFileCount > 0 ? 'text-[var(--accent-orange)]' : 'text-[var(--text-tertiary)] group-hover:text-[var(--accent-cyan)]'} transition-colors duration-150`}
                  >
                    <FileIcon />
                  </span>
                  <span className="truncate">单独添加的文件</span>
                  <span className="ml-auto shrink-0 transition-opacity duration-150 group-hover/source:opacity-0 group-focus-within/source:opacity-0">
                    {unavailableFileCount > 0 ? (
                      <WarningIcon />
                    ) : (
                      <Stat
                        value={fileSourceCount}
                        emphasis="micro"
                        inheritColor
                        className="text-[var(--text-tertiary)]"
                      />
                    )}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={onRemoveFileSources}
                  title="移除全部单独添加的文件来源（磁盘文件不会被删除）"
                  aria-label="移除单独添加的文件来源"
                  className="absolute right-1 top-1/2 -translate-y-1/2 flex items-center justify-center w-6 h-6 rounded-md opacity-0 pointer-events-none group-hover/source:opacity-100 group-hover/source:pointer-events-auto group-focus-within/source:opacity-100 group-focus-within/source:pointer-events-auto focus-visible:opacity-100 focus-visible:pointer-events-auto text-[var(--text-tertiary)] hover:text-[var(--accent-pink)] hover:bg-[var(--bg-glass-hover)] transition-opacity duration-150"
                >
                  <RemoveSourceIcon />
                </button>
              </li>
            </ul>
          )}
        </div>
      )}
    </section>
  );
};

export default React.memo(LocationSection);
