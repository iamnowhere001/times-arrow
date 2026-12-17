import React, { useEffect, useRef, useState } from 'react';
import { ManualAlbum, SmartAlbum } from '@/types';
import { CullIcon, RefreshIcon } from '@/components/icons';
import { Stat } from '@/components/common/Stat';
import type { RankedTag } from '@/lib/tags/tagOperations';
import { clearInternalDrag, isInternalDrag } from '@/lib/drag/internalDrag';
import { filePathsFromDrop } from '@/lib/drag/dropPaths';
import { AlbumIcon, DuplicateIcon, TagIcon, TrashIcon } from '../sidebarIcons';
import {
  AlbumRow,
  DisclosureLabel,
  EmptyAlbumButton,
  GROUP_CARD,
  GROUP_DIVIDER,
  IconMini,
  NavRow,
  ROW_BASE,
  SectionActionButton,
  SectionLabel,
} from './parts';

/**
 * 分组卡 · 整理：决定留哪些、怎么归档。
 *
 * 挑片与重复照片是「清理」动作，标签与相簿是「归档」动作；
 * 默认收起后者，让侧栏一屏内先回答「我现在能做什么」。
 *
 * 两种相簿的内联编辑态共用一条 `editingAlbumId`：两边 id 前缀不同
 * （manual- / album-），不会互相误伤。查重与落盘都交给上层 hook。
 */
interface OrganizeSectionProps {
  /** 库中是否有内容：决定「挑片 / 重复照片 / 清空列表」是否可用 */
  hasPhotos: boolean;
  /** 只读 `counts.all`：清空列表行尾显示当前张数 */
  counts: { all: number };
  onStartCulling: () => void;
  onCheckDuplicates: () => void;
  /** 当前是否处于重复照片视图：与整页模块共用同一套选中态 */
  isDuplicatesActive: boolean;
  /** 请求清空照片列表：破坏性操作，由 App 统一弹二次确认 */
  onRequestReset: () => void;
  /** 全库标签频次（与批量标签面板同源） */
  rankedTags: RankedTag[];
  /** 当前作为筛选条件生效的标签 */
  activeTags: string[];
  onSelectTag: (name: string) => void;
  /** 打开标签管理（重命名 / 合并 / 删除） */
  onOpenTagManager: () => void;
  /** 智能相簿（只存筛选条件） */
  albums: SmartAlbum[];
  /** 每个相簿当前命中的数量 */
  albumCounts: Record<string, number>;
  activeAlbumId: string | null;
  onSelectAlbum: (album: SmartAlbum) => void;
  onDeleteAlbum: (id: string) => void;
  /** 重命名相簿；返回 false 表示重名 / 无效，侧栏保持编辑态 */
  onRenameAlbum: (id: string, name: string) => boolean;
  /** 打开「存为智能相簿」弹窗 */
  onRequestSaveAlbum: () => void;
  /** 手动相簿：成员集合，与智能相簿并列 */
  manualAlbums: ManualAlbum[];
  /** 每本手动相簿在当前图库里的可见张数 */
  manualAlbumCounts: Record<string, number>;
  activeManualAlbumId: string | null;
  onSelectManualAlbum: (album: ManualAlbum) => void;
  /** 新建空相簿（打开命名弹窗） */
  onRequestCreateManualAlbum: () => void;
  /** 重命名手动相簿；返回 false 表示重名 / 无效 */
  onRenameManualAlbum: (id: string, name: string) => boolean;
  /** 删除手动相簿（App 侧二次确认 + 可撤销） */
  onDeleteManualAlbum: (id: string) => void;
  /** 在侧栏里上移 / 下移，改变相簿排序 */
  onMoveManualAlbum: (id: string, offset: -1 | 1) => void;
  /**
   * 把拖到手动相簿行上的照片加入该相簿。
   * 落点只接受「应用内拖出」的照片（见 lib/drag/internalDrag），
   * 从访达拖入的文件仍归全局导入遮罩处理，不在这里导入。
   */
  onDropPhotosToAlbum: (filePaths: string[], albumId: string) => void;
  /**
   * 把拖到标签行上的照片直接打上该标签。
   * 与相簿落点同一口径：只接受应用内拖出的照片，落盘仍走批量标签链路。
   */
  onDropPhotosToTag: (filePaths: string[], tagName: string) => void;
}

/** 挑片 / 重复照片：两条清理入口，都没有计数列 */
const OrganizeSection: React.FC<OrganizeSectionProps> = ({
  hasPhotos,
  counts,
  onStartCulling,
  onCheckDuplicates,
  isDuplicatesActive,
  onRequestReset,
  rankedTags,
  activeTags,
  onSelectTag,
  onOpenTagManager,
  albums,
  albumCounts,
  activeAlbumId,
  onSelectAlbum,
  onDeleteAlbum,
  onRenameAlbum,
  onRequestSaveAlbum,
  manualAlbums,
  manualAlbumCounts,
  activeManualAlbumId,
  onSelectManualAlbum,
  onRequestCreateManualAlbum,
  onRenameManualAlbum,
  onDeleteManualAlbum,
  onMoveManualAlbum,
  onDropPhotosToAlbum,
  onDropPhotosToTag,
}) => {
  const [showAllTags, setShowAllTags] = useState(false);
  /** 标签与相簿默认收起：它们是「归档」动作，先让侧栏回答「现在能做什么」 */
  const [isCollectionsOpen, setIsCollectionsOpen] = useState(
    activeTags.length > 0 || !!activeAlbumId || !!activeManualAlbumId
  );
  const [editingAlbumId, setEditingAlbumId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  /** 当前被拖到的相簿行 id：只用于高亮，不参与任何业务判断 */
  const [dropAlbumId, setDropAlbumId] = useState<string | null>(null);
  /** 当前被拖到的标签名：只用于高亮 */
  const [dropTagName, setDropTagName] = useState<string | null>(null);
  const albumInputRef = useRef<HTMLInputElement>(null);

  const handleAlbumDragOver = (event: React.DragEvent<HTMLLIElement>, albumId: string) => {
    // 只接应用内拖出的照片：从访达拖进来的文件不归相簿行管 —— 那是导入。
    if (!isInternalDrag() || !event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'copy';
    setDropAlbumId(albumId);
  };

  const handleAlbumDragLeave = (event: React.DragEvent<HTMLLIElement>) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setDropAlbumId(null);
  };

  const handleAlbumDrop = (event: React.DragEvent<HTMLLIElement>, albumId: string) => {
    if (!isInternalDrag()) return;
    event.preventDefault();
    event.stopPropagation();
    setDropAlbumId(null);
    const paths = filePathsFromDrop(event.dataTransfer);
    // 落点判定已完成，标志留着只会影响下一次导入的遮罩
    clearInternalDrag();
    if (paths.length > 0) onDropPhotosToAlbum(paths, albumId);
  };

  const handleTagDragOver = (event: React.DragEvent<HTMLLIElement>, tagName: string) => {
    if (!isInternalDrag() || !event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'copy';
    setDropTagName(tagName);
  };

  const handleTagDragLeave = (event: React.DragEvent<HTMLLIElement>) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setDropTagName(null);
  };

  const handleTagDrop = (event: React.DragEvent<HTMLLIElement>, tagName: string) => {
    if (!isInternalDrag()) return;
    event.preventDefault();
    event.stopPropagation();
    setDropTagName(null);
    const paths = filePathsFromDrop(event.dataTransfer);
    clearInternalDrag();
    if (paths.length > 0) onDropPhotosToTag(paths, tagName);
  };

  useEffect(() => {
    if (editingAlbumId) albumInputRef.current?.select();
  }, [editingAlbumId]);

  // 标签 / 相簿被命中时自动展开；否则保持收起，侧栏先回答「现在能做什么」。
  useEffect(() => {
    if (activeTags.length > 0 || activeAlbumId || activeManualAlbumId) setIsCollectionsOpen(true);
  }, [activeTags.length, activeAlbumId, activeManualAlbumId]);

  const startRename = (album: SmartAlbum) => {
    setEditingAlbumId(album.id);
    setEditingName(album.name);
  };
  const commitRename = (id: string) => {
    if (onRenameAlbum(id, editingName)) setEditingAlbumId(null);
  };
  /** 手动相簿走同一套内联编辑态 */
  const startManualRename = (album: ManualAlbum) => {
    setEditingAlbumId(album.id);
    setEditingName(album.name);
  };
  const commitManualRename = (id: string) => {
    if (onRenameManualAlbum(id, editingName)) setEditingAlbumId(null);
  };

  const visibleTags = showAllTags ? rankedTags : rankedTags.slice(0, 8);

  return (
    <section aria-label="整理" className={GROUP_CARD}>
      <NavRow
        icon={<CullIcon size={18} strokeWidth={1.8} />}
        label="挑片"
        onClick={onStartCulling}
        disabled={!hasPhotos}
        title="逐张过片：F 收藏 / X 标记待删 / Z 撤销，⌘⌫ 一次删除"
      />
      <NavRow
        icon={<DuplicateIcon />}
        label="重复照片"
        onClick={onCheckDuplicates}
        active={isDuplicatesActive}
        disabled={!hasPhotos}
        title="找出完全相同与相似的照片，逐组比对后清理"
      />

      <div aria-hidden="true" className={GROUP_DIVIDER} />

      <DisclosureLabel
        open={isCollectionsOpen}
        onToggle={() => setIsCollectionsOpen((prev) => !prev)}
        title="标签与相簿：默认收起，点开查看；+ 新建相簿"
        active={activeTags.length > 0 || !!activeAlbumId || !!activeManualAlbumId}
        action={
          <SectionActionButton
            label="新建相簿"
            title="新建一本空相簿，再把照片放进去"
            onClick={onRequestCreateManualAlbum}
            size="md"
          />
        }
      >
        标签与相簿
      </DisclosureLabel>

      {isCollectionsOpen && (
        <>
          {/* 标签按使用频次排序，点击即筛（与筛选面板共用 filters.tags） */}
          {rankedTags.length > 0 && (
            <>
              <div>
                <SectionLabel
                  title="按使用频次排列，点击即筛选"
                  action={
                    <button
                      type="button"
                      onClick={onOpenTagManager}
                      title="管理标签：重命名 / 合并 / 删除"
                      className="rounded-md px-1.5 py-0.5 text-micro font-medium text-[var(--text-tertiary)] hover:bg-[var(--bg-sidebar-hover)] hover:text-[var(--text-primary)] transition-colors duration-120"
                    >
                      管理
                    </button>
                  }
                >
                  标签
                </SectionLabel>
                <ul className="space-y-0.5">
                  {visibleTags.map((item) => {
                    const active = activeTags.includes(item.name);
                    const isDropTarget = dropTagName === item.name;
                    return (
                      <li
                        key={item.name}
                        onDragOver={(event) => handleTagDragOver(event, item.name)}
                        onDragLeave={handleTagDragLeave}
                        onDrop={(event) => handleTagDrop(event, item.name)}
                      >
                        <button
                          type="button"
                          onClick={() => onSelectTag(item.name)}
                          aria-pressed={active}
                          title={`${item.count} 张照片使用；点击${active ? '取消筛选' : '按此标签筛选'}；拖照片到这里可直接打标签`}
                          className={`${ROW_BASE} h-8 gap-2.5 px-2 text-body ${
                            isDropTarget
                              ? 'bg-[rgba(var(--accent-blue-rgb),0.18)] text-[var(--accent-blue)] ring-2 ring-inset ring-[var(--accent-blue)]'
                              : active
                                ? 'bg-[rgba(var(--accent-blue-rgb),0.15)] text-[var(--accent-blue)] ring-1 ring-inset ring-[rgba(var(--accent-blue-rgb),0.3)]'
                                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-sidebar-hover)] hover:shadow-[inset_0_0_0_1px_rgba(var(--accent-blue-rgb),0.12)] active:bg-[var(--bg-glass-active)]'
                          }`}
                        >
                          <span
                            className={`shrink-0 transition-colors duration-120 ${
                              active
                                ? 'text-[var(--accent-blue)]'
                                : 'text-[var(--text-tertiary)] group-hover:text-[var(--text-primary)]'
                            }`}
                          >
                            <TagIcon />
                          </span>
                          <span className="truncate">{item.name}</span>
                          <Stat
                            value={item.count}
                            emphasis="micro"
                            inheritColor
                            className={`ml-auto shrink-0 ${
                              active ? 'opacity-90' : 'text-[var(--text-tertiary)]'
                            }`}
                          />
                        </button>
                      </li>
                    );
                  })}
                </ul>
                {rankedTags.length > 8 && (
                  <button
                    type="button"
                    onClick={() => setShowAllTags((prev) => !prev)}
                    className="mt-1 px-2 py-1 text-body font-medium text-[var(--text-tertiary)] hover:text-[var(--text-primary)] transition-colors"
                  >
                    {showAllTags ? '收起标签' : `展开全部 ${rankedTags.length} 个标签`}
                  </button>
                )}
              </div>
              <div aria-hidden="true" className={GROUP_DIVIDER} />
            </>
          )}

          {/* 相簿（手动）：成员是用户显式放进去的，与下面的智能相簿并列 */}
          <div>
            <SectionLabel
              title="手动相簿：放进去的照片才在里面，图库变化不会自动增删"
              action={
                <SectionActionButton
                  label="新建相簿"
                  title="新建相簿"
                  onClick={onRequestCreateManualAlbum}
                />
              }
            >
              相簿
            </SectionLabel>

            {manualAlbums.length === 0 ? (
              <EmptyAlbumButton
                label="新建相簿"
                title="新建一本相簿，把挑好的照片放进去"
                onClick={onRequestCreateManualAlbum}
              />
            ) : (
              <ul className="space-y-0.5">
                {manualAlbums.map((album, index) => {
                  const active = activeManualAlbumId === album.id;
                  const count = manualAlbumCounts[album.id] ?? 0;
                  return (
                    <AlbumRow
                      key={album.id}
                      icon={<AlbumIcon />}
                      name={album.name}
                      count={count}
                      active={active}
                      title={`${album.name}（${count} 张，照片仍在原处）`}
                      editing={editingAlbumId === album.id}
                      editingName={editingName}
                      onEditingNameChange={setEditingName}
                      onCommitRename={() => commitManualRename(album.id)}
                      onCancelRename={() => setEditingAlbumId(null)}
                      onSelect={() => onSelectManualAlbum(album)}
                      inputRef={albumInputRef}
                      actionsWidth="pr-24"
                      dropActive={dropAlbumId === album.id}
                      onDragOver={(event) => handleAlbumDragOver(event, album.id)}
                      onDragLeave={handleAlbumDragLeave}
                      onDrop={(event) => handleAlbumDrop(event, album.id)}
                      actions={
                        <>
                          <IconMini
                            label="上移"
                            disabled={index === 0}
                            onClick={() => onMoveManualAlbum(album.id, -1)}
                            active={active}
                          >
                            <svg
                              className="w-3 h-3"
                              fill="none"
                              stroke="currentColor"
                              viewBox="0 0 24 24"
                              strokeWidth="2.4"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            >
                              <polyline points="6 14 12 8 18 14" />
                            </svg>
                          </IconMini>
                          <IconMini
                            label="下移"
                            disabled={index === manualAlbums.length - 1}
                            onClick={() => onMoveManualAlbum(album.id, 1)}
                            active={active}
                          >
                            <svg
                              className="w-3 h-3"
                              fill="none"
                              stroke="currentColor"
                              viewBox="0 0 24 24"
                              strokeWidth="2.4"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            >
                              <polyline points="6 10 12 16 18 10" />
                            </svg>
                          </IconMini>
                          <IconMini
                            label="重命名"
                            onClick={() => startManualRename(album)}
                            active={active}
                          >
                            <svg
                              className="w-3 h-3"
                              fill="none"
                              stroke="currentColor"
                              viewBox="0 0 24 24"
                              strokeWidth="2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            >
                              <path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7" />
                              <path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z" />
                            </svg>
                          </IconMini>
                          <IconMini
                            label="删除相簿"
                            danger
                            onClick={() => onDeleteManualAlbum(album.id)}
                            active={active}
                          >
                            <TrashIcon />
                          </IconMini>
                        </>
                      }
                    />
                  );
                })}
              </ul>
            )}
          </div>

          <div aria-hidden="true" className={GROUP_DIVIDER} />

          {/* 智能相簿 */}
          <div>
            <SectionLabel
              title="按自己的规则把照片归组：新照片符合条件会自动进来"
              action={
                <SectionActionButton
                  label="新建智能相簿"
                  title="把当前筛选条件存为智能相簿"
                  onClick={onRequestSaveAlbum}
                />
              }
            >
              智能相簿
            </SectionLabel>

            {albums.length === 0 ? (
              <EmptyAlbumButton
                label="把当前筛选存为相簿"
                title="把当前筛选条件存为相簿，之后一键回到同样的筛选"
                onClick={onRequestSaveAlbum}
              />
            ) : (
              <ul className="space-y-0.5">
                {albums.map((album) => {
                  const active = activeAlbumId === album.id;
                  const count = albumCounts[album.id] ?? 0;
                  return (
                    <AlbumRow
                      key={album.id}
                      icon={<AlbumIcon />}
                      name={album.name}
                      count={count}
                      active={active}
                      title={album.name}
                      editing={editingAlbumId === album.id}
                      editingName={editingName}
                      onEditingNameChange={setEditingName}
                      onCommitRename={() => commitRename(album.id)}
                      onCancelRename={() => setEditingAlbumId(null)}
                      onSelect={() => onSelectAlbum(album)}
                      inputRef={albumInputRef}
                      actions={
                        <>
                          <button
                            type="button"
                            onClick={() => startRename(album)}
                            title={`重命名相簿「${album.name}」`}
                            aria-label={`重命名相簿 ${album.name}`}
                            className={`flex items-center justify-center w-6 h-6 rounded-md transition-colors duration-120 ${
                              active
                                ? 'text-[var(--accent-contrast)] opacity-80 hover:opacity-100 hover:bg-[var(--accent-contrast-soft)]'
                                : 'text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-glass-hover)]'
                            }`}
                          >
                            <svg
                              className="w-3.5 h-3.5"
                              fill="none"
                              stroke="currentColor"
                              viewBox="0 0 24 24"
                              strokeWidth="2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            >
                              <path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7" />
                              <path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z" />
                            </svg>
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteAlbum(album.id)}
                            title={`删除相簿「${album.name}」`}
                            aria-label={`删除相簿 ${album.name}`}
                            className={`flex items-center justify-center w-6 h-6 rounded-md transition-colors duration-120 ${
                              active
                                ? 'text-[var(--accent-contrast)] opacity-80 hover:opacity-100 hover:bg-[var(--accent-contrast-soft)]'
                                : 'text-[var(--accent-pink)] hover:bg-[rgba(var(--accent-pink-rgb),0.14)]'
                            }`}
                          >
                            <TrashIcon />
                          </button>
                        </>
                      }
                    />
                  );
                })}
              </ul>
            )}
          </div>
        </>
      )}

      <div aria-hidden="true" className={GROUP_DIVIDER} />

      {/* 清空列表：会话操作，放在「整理」末尾；磁盘文件不受影响。 */}
      <div>
        <button
          type="button"
          onClick={onRequestReset}
          disabled={!hasPhotos}
          title={
            hasPhotos
              ? '清空列表中的全部照片并重置筛选与缓存；磁盘上的原文件不会被删除'
              : '列表为空'
          }
          className={`${ROW_BASE} h-8 gap-2.5 px-2 text-body ${
            hasPhotos
              ? 'text-[var(--text-secondary)] hover:bg-[rgba(var(--accent-pink-rgb),0.1)] hover:text-[var(--accent-pink)]'
              : 'text-[var(--text-quaternary)] cursor-not-allowed'
          }`}
        >
          <span
            className={`shrink-0 transition-colors duration-120 ${
              hasPhotos
                ? 'text-[var(--text-tertiary)] group-hover:text-[var(--accent-pink)]'
                : 'text-[var(--text-quaternary)]'
            }`}
          >
            <RefreshIcon size={13} strokeWidth={2} />
          </span>
          <span className="truncate">清空列表</span>
          {hasPhotos && (
            <Stat
              value={counts.all}
              emphasis="micro"
              inheritColor
              className="ml-auto shrink-0 text-[var(--text-quaternary)] transition-colors duration-120 group-hover:text-[var(--accent-pink)]"
            />
          )}
        </button>
      </div>
    </section>
  );
};

export default React.memo(OrganizeSection);
