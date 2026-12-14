import React, { useCallback, useState, useEffect, useMemo, useRef } from 'react';
import BatchTagsPanel, { type BatchTagsPanelProps } from './BatchTagsPanel';
import { AnalyzePanel } from './AnalyzePanel';
import { DetailsSectionNav, type DetailSection } from './DetailsSectionNav';
import { FileInfoPanel } from './FileInfoPanel';
import { PreviewSection, type ExportPreviewData } from './PreviewSection';
import { TagEditor } from './TagEditor';
import { VideoInfoPanel } from './VideoInfoPanel';
import { AudioInfoPanel } from './AudioInfoPanel';
import Glyph from '@/components/common/Glyph';
import { Photo } from '@/types';
import { extOfName, formatBytes, formatVideoDuration, isAudioPhoto, isVideoPhoto } from '@/utils';
import { audioPlaybackOutlook, videoPlaybackOutlook } from '@/lib/media/mediaTypes';
import { reportVideoMetaFromElement, videoMetaKeyOf } from '@/lib/media/videoMeta';
import { logger } from '@/lib/logger';
import { revealInFolder } from '@/services/fileService';
import { usePhotoAnalysis } from '@/hooks/usePhotoAnalysis';
import { usePhotoRename } from '@/hooks/usePhotoRename';
import { useAudioTags } from '@/hooks/useAudioTags';
import { useLayout } from '@/hooks/useLayout';
import { layoutActions } from '@/lib/state/layout';

interface DetailsPaneProps {
  selectedPhotos: Photo[];
  onUpdatePhoto: (id: string, data: Partial<Photo>) => void;
  onRenamePhoto?: (id: string, newName: string) => void;
  /** 通知回调（替代 alert） */
  onNotify?: (message: string, type: 'success' | 'info' | 'error' | 'warning') => void;
  /** 打开「AI 分析设置」弹窗（配置 DeepSeek API Key 等） */
  onOpenAiSettings?: () => void;
  /** v0.7.0：多选时的批量标签能力；不传则保持只读 */
  batchTags?: Omit<BatchTagsPanelProps, 'selectedPhotos'>;
}

interface ExportSettings {
  format: string;
  quality: number;
}

const DetailsPane: React.FC<DetailsPaneProps> = ({
  selectedPhotos,
  onUpdatePhoto,
  onRenamePhoto,
  onNotify,
  onOpenAiSettings,
  batchTags,
}) => {
  // 开合与宽度属于布局域：面板直接订阅，拖宽度不必等 App 把新值转发下来
  const { detailsPaneOpen: isDetailsPaneOpen, detailsPaneWidth: width } = useLayout();
  const onWidthChange = layoutActions.setDetailsPaneWidth;
  const isMulti = selectedPhotos.length > 1;
  const photo = selectedPhotos[0];
  const isVideo = photo ? isVideoPhoto(photo) : false;
  const isAudio = photo ? isAudioPhoto(photo) : false;
  /** 「只对图片有意义」的分支（导出压缩 / AI 分析 / 分辨率）统一用它 */
  const isImage = Boolean(photo) && !isVideo && !isAudio;

  const [isExportMode, setIsExportMode] = useState(false);
  const [exportSettings, setExportSettings] = useState<ExportSettings>({
    format: 'image/jpeg',
    quality: 0.9,
  });
  const [previewData, setPreviewData] = useState<ExportPreviewData | null>(null);
  const [isGeneratingPreview, setIsGeneratingPreview] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  /** 拖拽中关闭宽度过渡，让边界与指针完全同步 */
  const [isResizing, setIsResizing] = useState(false);

  const beginResize = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!isDetailsPaneOpen) return;
      event.preventDefault();
      const startX = event.clientX;
      const startWidth = width;
      setIsResizing(true);
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';

      const onMove = (moveEvent: PointerEvent) => {
        // 左缘向左拖 = 变宽
        onWidthChange(Math.min(480, Math.max(320, startWidth + (startX - moveEvent.clientX))));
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
    [isDetailsPaneOpen, width, onWidthChange]
  );

  const resizeByKeyboard = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        onWidthChange(Math.min(480, width + 8));
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        onWidthChange(Math.max(320, width - 8));
      } else if (event.key === 'Home') {
        event.preventDefault();
        onWidthChange(380);
      }
    },
    [width, onWidthChange]
  );

  const [tagInput, setTagInput] = useState('');
  /** 视频解码状态：元数据读取成功 / 失败（失败时给出外部播放器兜底） */
  const [videoStatus, setVideoStatus] = useState<'idle' | 'ready' | 'error'>('idle');

  /** 文件名重命名：编辑态、行内校验与焦点管理都在 hook 里 */
  const rename = usePhotoRename({ photo, isMulti, onRenamePhoto });
  /** AI 分析：请求流程与「分析中」状态，切图复位同样在 hook 内 */
  const { isAnalyzing, handleAnalyze } = usePhotoAnalysis({
    photo,
    isMulti,
    onUpdatePhoto,
    onNotify,
    onOpenAiSettings,
  });

  useEffect(() => {
    setIsExportMode(false);
    setPreviewData(null);
    setPreviewError(null);
    setExportSettings({ format: 'image/jpeg', quality: 0.9 });
    setTagInput('');
    setVideoStatus('idle');
  }, [photo?.id]);

  /** 添加用户标签：去掉前导 # 与首尾空白，重复则忽略 */
  const handleAddTag = (raw: string) => {
    const value = raw.trim().replace(/^#+/, '').trim();
    if (!value || isMulti) return;
    const current = photo.tags ?? [];
    if (current.includes(value)) {
      setTagInput('');
      return;
    }
    onUpdatePhoto(photo.id, { tags: [...current, value] });
    setTagInput('');
  };

  const handleRemoveTag = (tag: string) => {
    if (isMulti) return;
    onUpdatePhoto(photo.id, { tags: (photo.tags ?? []).filter((item) => item !== tag) });
  };

  /** 视频元数据就绪：上报时长 / 分辨率，供网格角标与详情面板共用 */
  const handleVideoMetadata = (e: React.SyntheticEvent<HTMLVideoElement>) => {
    if (reportVideoMetaFromElement(videoMetaKeyOf(photo), e.currentTarget)) {
      setVideoStatus('ready');
    }
  };

  /** 视频无法在应用内解码：给出明确的兜底入口 */
  const handleRevealInFinder = () => {
    if (photo.path) revealInFolder(photo.path);
  };

  const videoDuration = isVideo ? formatVideoDuration(photo.duration) : '';
  const videoExt = isVideo ? extOfName(photo.name) : '';

  /** 导出格式的显示名：内部值是 MIME，界面上只出现扩展名口径 */
  const exportFormatLabel =
    exportSettings.format === 'image/jpeg'
      ? 'JPEG'
      : exportSettings.format === 'image/png'
        ? 'PNG'
        : 'WebP';
  /** 重编码相对原文件的体积变化（正数=变小）；预览未就绪时为 null */
  const exportSavingPercent =
    previewData && photo.size > 0 ? Math.round((1 - previewData.size / photo.size) * 100) : null;
  const playbackOutlook = isVideo ? videoPlaybackOutlook(photo.name) : 'native';
  const { tags: audioTags, status: audioTagsStatus } = useAudioTags(photo, isAudio);

  /** 正文滚动容器：分区导航按它测量，切图 / 进入多选后也要把它滚回顶部 */
  const bodyRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    bodyRef.current?.scrollTo({ top: 0 });
    // 单选切到多选时首张照片没变（photo.id 相同），只盯 id 会让批量面板停在半截
  }, [photo?.id, isMulti]);

  /** 分区导航只列当前这类媒体真实存在的段落：视频没有 AI 分析段 */
  const sections = useMemo<DetailSection[]>(
    () => [
      { key: 'info', label: '信息' },
      { key: 'tags', label: '标签' },
      ...(isVideo ? [] : [{ key: 'ai', label: 'AI 分析' }]),
    ],
    [isVideo]
  );

  /**
   * 抽屉的开合编排。
   *
   * - 打开：宽度立即展开，内容晚 80ms 淡入 —— 先有「地方」，再有内容。
   * - 收起：内容先 150ms 退场，宽度延迟 60ms 才收 —— 反过来会像内容被挤扁。
   * - 拖宽度时两者都停用过渡：边界必须与指针逐帧同步。
   */
  const drawerOuterClass = `relative h-full overflow-hidden ${
    isResizing
      ? ''
      : `transition-[width] duration-300 ease-entrance ${isDetailsPaneOpen ? 'delay-0' : 'delay-[60ms]'}`
  }`;
  const drawerContentClass = `transition-[opacity,transform] ease-entrance ${
    isDetailsPaneOpen
      ? 'opacity-100 translate-x-0 duration-200 delay-[80ms]'
      : 'opacity-0 translate-x-2 duration-150 delay-0'
  }`;

  useEffect(() => {
    return () => {
      if (previewData?.url) URL.revokeObjectURL(previewData.url);
    };
  }, [previewData]);

  useEffect(() => {
    if (!isExportMode || !photo) return;

    // 生成过程是异步且较重的：卸载 / 切图后必须丢弃结果，
    // 否则会往已卸载的组件写状态，并白白留下一个未被回收的 ObjectURL 与全尺寸 canvas。
    let cancelled = false;

    const generate = async () => {
      setIsGeneratingPreview(true);
      setPreviewError(null);
      try {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.src = photo.url;
        await new Promise((resolve, reject) => {
          img.onload = resolve;
          img.onerror = () => reject(new Error('Image failed to load'));
        });
        if (cancelled) {
          img.src = '';
          return;
        }

        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');

        if (!ctx) {
          throw new Error('Canvas context not available');
        }

        if (exportSettings.format === 'image/jpeg') {
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
        }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0);

        // 画完即可松开对解码后位图（全尺寸）的引用，避免多张预览叠加占内存
        img.src = '';
        img.onload = null;
        img.onerror = null;

        await new Promise<void>((resolve, reject) => {
          canvas.toBlob(
            (blob) => {
              if (blob) {
                const newUrl = URL.createObjectURL(blob);
                if (cancelled) {
                  URL.revokeObjectURL(newUrl);
                  resolve();
                  return;
                }
                setPreviewData((prev) => {
                  if (prev?.url) URL.revokeObjectURL(prev.url);
                  return { url: newUrl, size: blob.size, blob };
                });
                resolve();
              } else {
                reject(new Error('Canvas toBlob failed'));
              }
            },
            exportSettings.format,
            exportSettings.quality
          );
        });

        // 释放 canvas 占用的显存 / 内存
        canvas.width = 0;
        canvas.height = 0;
      } catch (error) {
        if (cancelled) return;
        logger.error('Preview generation failed', error);
        setPreviewData(null);
        setPreviewError('无法生成导出预览，请确认图片可读取后重试。');
      } finally {
        if (!cancelled) setIsGeneratingPreview(false);
      }
    };

    const timer = setTimeout(generate, 500);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [exportSettings, isExportMode, photo]);

  const handleDownload = () => {
    if (!previewData || !photo) return;

    const link = document.createElement('a');
    link.href = previewData.url;

    let ext = 'jpg';
    if (exportSettings.format === 'image/png') ext = 'png';
    else if (exportSettings.format === 'image/webp') ext = 'webp';

    const originalName = photo.name.substring(0, photo.name.lastIndexOf('.')) || photo.name;
    link.download = `${originalName}_edited.${ext}`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  /** 左缘拖拽条：两个分支共用，避免抽屉开合时它忽隐忽现 */
  const resizeHandle = isDetailsPaneOpen ? (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="调整详情面板宽度"
      aria-valuenow={width}
      aria-valuemin={320}
      aria-valuemax={480}
      tabIndex={0}
      onPointerDown={beginResize}
      onDoubleClick={() => onWidthChange(380)}
      onKeyDown={resizeByKeyboard}
      title="拖拽调整详情面板宽度（双击复位）"
      className="absolute left-0 top-0 z-30 h-full w-1.5 -translate-x-1/2 cursor-col-resize bg-transparent transition-colors duration-150 hover:bg-[rgba(var(--accent-blue-rgb),0.2)] focus-visible:bg-[rgba(var(--accent-blue-rgb),0.24)] focus-visible:outline-none"
    />
  ) : null;

  if (selectedPhotos.length === 0) {
    return (
      // 抽屉式收展：外层只过渡宽度并裁掉溢出，内层保持固定宽度，
      // 内容因此是「滑出去」而不是被挤扁
      <div
        data-testid="details-pane"
        data-details-state="empty"
        style={{ width: isDetailsPaneOpen ? width : 0 }}
        className={drawerOuterClass}
      >
        <div
          style={{ width }}
          className={`h-full bg-[var(--bg-elevated)] border-l border-[var(--border-subtle)] p-6 flex flex-col items-center justify-center text-center ${drawerContentClass}`}
        >
          <div className="relative mb-4 h-16 w-16" aria-hidden="true">
            <span className="absolute inset-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-glass)]" />
            <span className="absolute inset-[7px] rounded-sm border border-dashed border-[var(--border-default)]" />
            <svg
              className="absolute inset-0 m-auto h-6 w-6 text-[var(--text-quaternary)]"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <rect x="3" y="4" width="18" height="16" rx="2" strokeWidth="1.5" />
              <circle cx="9" cy="10" r="1.6" strokeWidth="1.5" />
              <polyline points="21 15.5 16 10.5 5 19" strokeWidth="1.5" />
            </svg>
          </div>
          <p className="text-body font-medium text-[var(--text-secondary)]">选择一张照片查看详情</p>
          <p className="mt-1.5 text-caption text-[var(--text-tertiary)]">
            按空格快速预览，双击进入全屏
          </p>
        </div>
        {resizeHandle}
      </div>
    );
  }

  return (
    <div
      data-testid="details-pane"
      data-details-state="photo"
      inert={!isDetailsPaneOpen}
      aria-hidden={!isDetailsPaneOpen}
      style={{ width: isDetailsPaneOpen ? width : 0 }}
      className={drawerOuterClass}
    >
      <div
        style={{ width }}
        className={`h-full bg-[var(--bg-elevated)] border-l border-[var(--border-subtle)] select-text flex flex-col overflow-hidden ${drawerContentClass}`}
      >
        <div className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-[var(--border-subtle)] pr-2 pl-5">
          <h2 className="text-subhead font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
            {/* 与情境条的「已选 N 项」同一口径：两处同时可见，不能一个「已选」一个「已选择」 */}
            {isMulti ? `已选 ${selectedPhotos.length} 项` : '详情'}
          </h2>
          {/* 面板自己带一个关闭入口：此前只能回到工具栏找同一个开关，
              抽屉类面板的右上角缺一个「退出去」的把手 */}
          <button
            type="button"
            onClick={() => layoutActions.setDetailsPaneOpen(false)}
            title="关闭详情面板"
            aria-label="关闭详情面板"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--text-tertiary)] transition-colors duration-150 hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[rgba(var(--accent-blue-rgb),0.45)] focus-visible:outline-hidden"
          >
            <Glyph size={14} strokeWidth={2}>
              <path d="M6 18L18 6M6 6l12 12" />
            </Glyph>
          </button>
        </div>

        {/* 预览固定在顶部：翻看标签与 EXIF 时，照片始终留在视线里 */}
        {!isMulti && (
          <PreviewSection
            photo={photo}
            isVideo={isVideo}
            isExportMode={isExportMode}
            previewData={previewData}
            isGeneratingPreview={isGeneratingPreview}
            rename={rename}
            onVideoMetadata={handleVideoMetadata}
            onVideoError={() => setVideoStatus('error')}
            onReveal={handleRevealInFinder}
          />
        )}
        {!isMulti && (
          <DetailsSectionNav sections={sections} scrollRef={bodyRef} resetKey={photo.id} />
        )}

        <div
          ref={bodyRef}
          data-testid="details-body"
          className="min-h-0 flex-1 overflow-y-auto custom-scrollbar"
        >
          {!isMulti && (
            <div className="p-5 space-y-6">
              <section data-details-section="info" aria-label="信息" className="space-y-6">
                {/* 导出与压缩基于 canvas 重编码，仅对图片有意义。
                    这里是「操作」，下方「文件信息」是「数据」—— 用一张卡片把两类内容分开，
                    卡片内的三行沿用「标签在左、取值在右」的同一套节奏。
                    整行就是开关（role="switch"）：点击区从标题铺到轨道，副标题随状态换口，
                    关着时说「会做什么」，开着时说「现在是什么」—— 不再用一个 11px 的
                    低对比「启用 / 已启用」去重复轨道已经表达过的信息。 */}
                {isImage && (
                  <div
                    className={`rounded-md border bg-[var(--bg-glass)] transition-colors duration-200 ${
                      isExportMode
                        ? 'border-[rgba(var(--accent-blue-rgb),0.3)]'
                        : 'border-[var(--border-subtle)]'
                    }`}
                  >
                    <button
                      type="button"
                      role="switch"
                      aria-checked={isExportMode}
                      aria-label="导出与压缩"
                      onClick={() => setIsExportMode(!isExportMode)}
                      title={isExportMode ? '关闭导出与压缩' : '开启导出与压缩'}
                      className={`flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-[var(--bg-glass-hover)] focus-visible:ring-2 focus-visible:ring-[rgba(var(--accent-blue-rgb),0.5)] focus-visible:outline-hidden ${
                        isExportMode ? 'rounded-t-md' : 'rounded-md'
                      }`}
                    >
                      <span className="min-w-0">
                        <span className="block text-body font-medium text-[var(--text-primary)]">
                          导出与压缩
                        </span>
                        <span
                          className={`mt-0.5 block text-caption leading-relaxed transition-colors ${
                            isExportMode
                              ? 'text-[var(--accent-cyan)]'
                              : 'text-[var(--text-tertiary)]'
                          }`}
                        >
                          {isExportMode
                            ? `${exportFormatLabel} · ${
                                exportSettings.format === 'image/png'
                                  ? '无损'
                                  : `质量 ${Math.round(exportSettings.quality * 100)}%`
                              }${previewData ? ` · ${formatBytes(previewData.size)}` : ''}`
                            : '转换格式或降低体积后另存'}
                        </span>
                      </span>
                      {/* 轨道：关闭态必须看得出「这是个开关」。只靠 9.5% 的灰底，
                          在浅色相纸上会被读成禁用，所以补一道描边（与关于页同款） */}
                      <span
                        aria-hidden="true"
                        className={`flex h-5 w-9 shrink-0 items-center rounded-full border px-[3px] transition-colors duration-200 ${
                          isExportMode
                            ? 'border-transparent bg-[var(--accent-blue)]'
                            : 'border-[var(--border-default)] bg-[var(--bg-glass-active)]'
                        }`}
                      >
                        <span
                          className={`h-3.5 w-3.5 rounded-full bg-white shadow-sm transition-transform duration-200 ease-entrance ${
                            isExportMode ? 'translate-x-[14px]' : 'translate-x-0'
                          }`}
                        />
                      </span>
                    </button>

                    {isExportMode && (
                      <div className="animate-fadeIn space-y-3 border-t border-[var(--border-subtle)] px-3.5 py-3">
                        <div className="flex items-center justify-between gap-3">
                          <span
                            id="export-format-label"
                            className="shrink-0 text-caption text-[var(--text-secondary)]"
                          >
                            格式
                          </span>
                          <div
                            className="flex w-40 items-center gap-0.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] p-0.5"
                            role="radiogroup"
                            aria-labelledby="export-format-label"
                          >
                            {['image/jpeg', 'image/png', 'image/webp'].map((fmt) => (
                              <button
                                key={fmt}
                                type="button"
                                role="radio"
                                aria-checked={exportSettings.format === fmt}
                                onClick={() => setExportSettings((s) => ({ ...s, format: fmt }))}
                                className={`flex-1 rounded-sm py-1 text-caption font-medium transition-colors duration-150 ${
                                  exportSettings.format === fmt
                                    ? 'bg-[var(--bg-glass-active)] text-[var(--text-primary)]'
                                    : 'text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]'
                                }`}
                              >
                                {fmt === 'image/jpeg'
                                  ? 'JPEG'
                                  : fmt === 'image/png'
                                    ? 'PNG'
                                    : 'WebP'}
                              </button>
                            ))}
                          </div>
                        </div>

                        {exportSettings.format !== 'image/png' && (
                          <div>
                            <div className="flex items-baseline justify-between gap-3">
                              <label
                                htmlFor="export-quality"
                                className="text-caption text-[var(--text-secondary)]"
                              >
                                质量
                              </label>
                              <span className="text-caption font-medium tabular-nums text-[var(--accent-cyan)]">
                                {Math.round(exportSettings.quality * 100)}%
                              </span>
                            </div>
                            <input
                              id="export-quality"
                              type="range"
                              min="0.1"
                              max="1"
                              step="0.05"
                              value={exportSettings.quality}
                              onChange={(e) =>
                                setExportSettings((s) => ({
                                  ...s,
                                  quality: parseFloat(e.target.value),
                                }))
                              }
                              className="mt-1.5 w-full h-1.5 rounded-full appearance-none cursor-pointer accent-[var(--accent-blue)]"
                            />
                          </div>
                        )}

                        {/* 体积对比放在「导出」这张卡里，而不是文件名下面：
                            它回答的是「这次另存换来什么」，属于操作的结果，不是文件的身份 */}
                        <div className="flex items-baseline justify-between gap-3">
                          <span className="shrink-0 text-caption text-[var(--text-secondary)]">
                            预计体积
                          </span>
                          {previewData ? (
                            <span className="flex items-baseline gap-1.5 text-caption tabular-nums">
                              <span className="text-[var(--text-tertiary)] line-through">
                                {formatBytes(photo.size)}
                              </span>
                              <span className="text-[var(--text-quaternary)]" aria-hidden="true">
                                →
                              </span>
                              <span
                                className={`font-medium ${
                                  exportSavingPercent !== null && exportSavingPercent < 0
                                    ? 'text-[var(--accent-pink)]'
                                    : 'text-[var(--accent-green)]'
                                }`}
                              >
                                {formatBytes(previewData.size)}
                              </span>
                              {exportSavingPercent !== null && exportSavingPercent !== 0 && (
                                <span className="text-[var(--text-tertiary)]">
                                  {exportSavingPercent > 0
                                    ? `−${exportSavingPercent}%`
                                    : `+${Math.abs(exportSavingPercent)}%`}
                                </span>
                              )}
                            </span>
                          ) : (
                            <span className="text-caption text-[var(--text-tertiary)]">
                              {isGeneratingPreview ? '正在计算…' : '—'}
                            </span>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={
                            previewError
                              ? () => setExportSettings((settings) => ({ ...settings }))
                              : handleDownload
                          }
                          disabled={isGeneratingPreview || (!previewData && !previewError)}
                          className="w-full py-2 bg-[var(--accent-blue)] hover:bg-[var(--accent-blue-hover)] text-[var(--accent-contrast)] text-body font-medium rounded-md shadow-sm transition-all active:scale-[0.98] flex items-center justify-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed disabled:active:scale-100"
                        >
                          <svg
                            className="w-4 h-4"
                            fill="none"
                            stroke="currentColor"
                            viewBox="0 0 24 24"
                            aria-hidden="true"
                          >
                            <path
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              strokeWidth="2"
                              d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"
                            ></path>
                          </svg>
                          {isGeneratingPreview
                            ? '正在生成预览…'
                            : previewError
                              ? '重新生成预览'
                              : '保存图片'}
                        </button>
                        {previewError && (
                          <p
                            role="alert"
                            className="text-micro leading-5 text-[var(--color-signal-danger)]"
                          >
                            {previewError}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* 视频信息：时长 / 分辨率 / 容器只能由播放器读取后上报 */}
                {isVideo && (
                  <VideoInfoPanel
                    key={`video-${photo.id}`}
                    photo={photo}
                    videoStatus={videoStatus}
                    videoDuration={videoDuration}
                    videoExt={videoExt}
                    playbackOutlook={playbackOutlook}
                    onRevealInFinder={handleRevealInFinder}
                  />
                )}

                {isAudio && (
                  <AudioInfoPanel
                    key={`audio-${photo.id}`}
                    photo={photo}
                    tags={audioTags}
                    status={audioTagsStatus}
                    ext={extOfName(photo.name)}
                    playbackOutlook={audioPlaybackOutlook(photo.name)}
                    onRevealInFinder={handleRevealInFinder}
                  />
                )}

                <FileInfoPanel
                  key={`info-${photo.id}`}
                  photo={photo}
                  isVideo={isVideo}
                  showFormat={isImage}
                />
              </section>

              <section data-details-section="tags" aria-label="标签">
                {/* 用户标签：可编辑、参与搜索，也可作为筛选 / 智能相簿条件 */}
                <TagEditor
                  key={`tags-${photo.id}`}
                  tags={photo.tags ?? []}
                  tagInput={tagInput}
                  onTagInputChange={setTagInput}
                  onAddTag={handleAddTag}
                  onRemoveTag={handleRemoveTag}
                />
              </section>

              {/* AI 分析需要把整段内容读成 base64：视频与音频体积大且不在视觉模型的能力内 */}
              {isImage && (
                <section data-details-section="ai" aria-label="AI 分析">
                  <AnalyzePanel
                    photo={photo}
                    isAnalyzing={isAnalyzing}
                    onAnalyze={handleAnalyze}
                    onOpenAiSettings={onOpenAiSettings}
                  />
                </section>
              )}
            </div>
          )}

          {isMulti && (
            <div className="p-5 space-y-3">
              {batchTags && <BatchTagsPanel selectedPhotos={selectedPhotos} {...batchTags} />}
              <p className="text-body text-[var(--text-secondary)] leading-relaxed">
                其它批量操作用图库上方的操作条完成：收藏、重命名、移动到文件夹、导出或移入回收站。
              </p>
              <div className="mt-4 flex items-baseline justify-between border-t border-[var(--border-subtle)] pt-4">
                <span className="section-label">总大小</span>
                <span className="text-body font-medium tabular-nums text-[var(--text-primary)]">
                  {formatBytes(selectedPhotos.reduce((acc, p) => acc + p.size, 0))}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
      {resizeHandle}
    </div>
  );
};

export default DetailsPane;
