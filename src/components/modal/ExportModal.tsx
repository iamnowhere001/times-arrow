import React, { useState, useEffect, useRef, useCallback } from 'react';
import ModalShell from '@/components/common/ModalShell';
import { ExportSummary, Photo } from '@/types';
import { logger } from '@/lib/logger';
import { humanizeFsError, isFileGoneError } from '@/lib/fs/fileOperations';
import { chooseDirectory, copyFileUnique, writeFileUnique } from '@/services/fileService';
import { extractExifTiff, preserveExif } from '@/lib/export/exifPreserve';
import {
  EXPORT_PRESETS,
  relativeExportSubdir,
  scaledExportSize,
  type ExportFormat,
  type ExportPreset,
} from '@/lib/export/exportPresets';
import { finishActivity, reportActivity } from '@/lib/state/activity';

/** 单张导出的拍摄信息去向：便于汇总时如实告知，而不是静默丢掉 */
type ExifOutcome = 'kept' | 'lost' | 'none';

interface ExportModalProps {
  isOpen: boolean;
  /** 待导出的照片（通常是当前选中项） */
  photos: Photo[];
  onClose: () => void;
  /** 导出结束回调：计入成功 / 失败 / 取消与首个失败原因 */
  onFinish: (summary: ExportSummary) => void;
  /** 已知目录来源根：勾选「保留目录结构」时按它还原相对目录 */
  sourceRoots?: string[];
}

/**
 * 导出失败原因：已经是面向用户的中文说明（如「图片解码失败」）就原样保留，
 * 只有 fs 原始错误（ENOENT / ENOSPC…）才需要翻译。
 */
const describeExportError = (err: unknown): string => {
  const message = (err as Error)?.message ?? '';
  if (/[\u4e00-\u9fa5]/.test(message)) return message;
  return humanizeFsError(message);
};

/** 格式 → 扩展名 */
const extOf = (format: ExportFormat, originalName: string): string => {
  if (format === 'original') {
    const ext = originalName.includes('.') ? originalName.split('.').pop()! : 'jpg';
    return ext.toLowerCase();
  }
  if (format === 'image/png') return 'png';
  if (format === 'image/webp') return 'webp';
  return 'jpg';
};

/** 读源文件字节：只用于提取 EXIF，失败不影响导出本身 */
const readSourceBytes = async (photo: Photo): Promise<Uint8Array | null> => {
  try {
    const response = await fetch(photo.url);
    if (!response.ok) return null;
    return new Uint8Array(await response.arrayBuffer());
  } catch {
    return null;
  }
};

const bytesToBase64 = (bytes: Uint8Array): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string).split(',')[1]);
    reader.onerror = () => reject(new Error('读取转换结果失败'));
    // 复制到独立 ArrayBuffer：Blob 不接受带偏移的视图，也避免把整块内存留在 Blob 外
    const buffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength
    ) as ArrayBuffer;
    reader.readAsDataURL(new Blob([buffer]));
  });

/**
 * 单张导出：
 *  - original：主进程按字节复制落盘（不解码、不经过 base64，HEIC / 大文件也能导）
 *  - 转换格式：img → canvas → toBlob，并把源文件的 EXIF 写回输出
 * 同名冲突由主进程 writeFileUnique 自动追加序号。
 */
const exportOne = async (
  photo: Photo,
  format: ExportFormat,
  quality: number,
  targetDir: string,
  maxEdge: number | null,
  subDir: string
): Promise<ExifOutcome> => {
  const baseName = photo.name.includes('.')
    ? photo.name.substring(0, photo.name.lastIndexOf('.'))
    : photo.name;
  const fileName = `${baseName}.${extOf(format, photo.name)}`;

  if (!photo.path) {
    throw new Error('这张照片没有磁盘文件，无法导出');
  }

  if (format === 'original') {
    // 原格式交给主进程按字节复制：大文件不经过 base64，内存峰值与文件体积解耦
    const result = await copyFileUnique(photo.path, targetDir, fileName, subDir);
    // undefined = 通道缺失（不是用户取消）：目录早就选好了，此时只可能是连接断了
    if (!result) throw new Error('应用内部连接已断开，请退出应用后重新打开再试');
    if (!result.ok) throw new Error(result.error);
    // 原格式是逐字节复制，拍摄信息原样保留
    return 'kept';
  }

  // 格式转换路径
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('图片解码失败（HEIC 等格式请选择「原格式」导出）'));
    el.src = photo.url;
  });

  const canvas = document.createElement('canvas');
  const size = scaledExportSize(img.naturalWidth, img.naturalHeight, maxEdge);
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('导出功能不可用，请重试');
  // JPEG 无透明通道：白底填充避免透明区域变黑
  if (format === 'image/jpeg') {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, format, quality));
  canvas.width = 0;
  canvas.height = 0;
  if (!blob) throw new Error('格式转换失败');

  const raw = new Uint8Array(await blob.arrayBuffer());
  // WebP 明确不保留 EXIF（容器写入代价不成比例），不必为此多读一份源文件
  const source = format === 'image/webp' ? null : await readSourceBytes(photo);
  const hadExif = Boolean(source && extractExifTiff(source));
  // canvas 会把 EXIF 一起丢掉：这里从源文件搬回来，用户拿到的仍是「有拍摄信息的那张」
  const output = preserveExif(source, raw, format);
  const base64 = await bytesToBase64(output);

  const result = await writeFileUnique(targetDir, fileName, base64, subDir);
  if (!result) throw new Error('应用内部连接已断开，请退出应用后重新打开再试');
  if (!result.ok) throw new Error(result.error);

  if (!hadExif) return 'none';
  return output.length !== raw.length ? 'kept' : 'lost';
};

const ExportModal: React.FC<ExportModalProps> = ({
  isOpen,
  photos,
  onClose,
  onFinish,
  sourceRoots = [],
}) => {
  // 默认「原格式」：导出的第一语义是「复制一份」，转换格式必须由用户显式选择
  const [presetId, setPresetId] = useState<ExportPreset['id'] | 'custom'>('original');
  const [format, setFormat] = useState<ExportFormat>('original');
  const [quality, setQuality] = useState(0.95);
  const [maxEdge, setMaxEdge] = useState<number | null>(null);
  const [keepStructure, setKeepStructure] = useState(false);
  const [targetDir, setTargetDir] = useState<string | null>(null);

  // 导出进行中的状态
  const [isExporting, setIsExporting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [currentFile, setCurrentFile] = useState('');
  const cancelRef = useRef(false);

  useEffect(() => {
    if (isOpen) {
      setPresetId('original');
      setFormat('original');
      setQuality(0.95);
      setMaxEdge(null);
      setKeepStructure(false);
      setTargetDir(null);
      setIsExporting(false);
      setProgress(0);
      setCurrentFile('');
      cancelRef.current = false;
    }
  }, [isOpen]);

  const applyPreset = useCallback((preset: ExportPreset) => {
    setPresetId(preset.id);
    setFormat(preset.format);
    setQuality(preset.quality);
    setMaxEdge(preset.maxEdge);
    setKeepStructure(preset.keepStructure);
  }, []);

  // Esc：导出中视为取消请求；关闭与焦点管理交由 useModalA11y（disabled 时 Esc 不关闭）
  useEffect(() => {
    if (!isOpen || !isExporting) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        cancelRef.current = true;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, isExporting]);

  const pickDirectory = useCallback(async () => {
    const res = await chooseDirectory();
    if (!res) return;
    // 用户取消选择时 data 为 null，属正常结果，不提示
    if (res.ok && res.data) setTargetDir(res.data);
  }, []);

  const startExport = useCallback(async () => {
    if (!targetDir || photos.length === 0) return;
    setIsExporting(true);
    setProgress(0);
    cancelRef.current = false;
    reportActivity({
      id: 'export',
      kind: 'export',
      label: '导出照片',
      detail: photos[0]?.name,
      progress: 0,
      cancel: () => {
        cancelRef.current = true;
      },
    });

    let succeeded = 0;
    let failed = 0;
    let cancelled = false;
    let firstError: string | undefined;
    const gonePhotos: Photo[] = [];
    /** 拍摄信息的去向：不为「原格式」，就如实说明保留 / 丢失 */
    let exifKept = 0;
    let exifLost = 0;

    for (let i = 0; i < photos.length; i++) {
      if (cancelRef.current) {
        cancelled = true;
        break;
      }
      setCurrentFile(photos[i].name);
      try {
        const subDir = keepStructure ? relativeExportSubdir(photos[i].path ?? '', sourceRoots) : '';
        const outcome = await exportOne(photos[i], format, quality, targetDir, maxEdge, subDir);
        if (outcome === 'kept') exifKept += 1;
        else if (outcome === 'lost') exifLost += 1;
        succeeded++;
      } catch (err) {
        logger.error(`导出 ${photos[i].name} 失败:`, err);
        failed++;
        // 读取源文件时 ENOENT = 文件已被外部删除 / 移动：单独收集，由调用方剔除出列表
        if (isFileGoneError((err as Error)?.message)) gonePhotos.push(photos[i]);
        // 只留首个原因：汇总里带一句就够，逐条弹提示反而会被 Toast 队列顶掉
        firstError ??= describeExportError(err);
      }
      setProgress(i + 1);
      reportActivity({
        id: 'export',
        kind: 'export',
        label: '导出照片',
        detail: photos[i + 1]?.name ?? photos[i].name,
        progress: (i + 1) / photos.length,
        cancel: () => {
          cancelRef.current = true;
        },
      });
    }

    if (cancelled) {
      finishActivity('export', { state: 'cancelled' });
    } else if (succeeded === 0 && failed > 0) {
      finishActivity('export', { state: 'failed' });
    } else {
      finishActivity('export', {
        state: 'done',
        summary:
          failed > 0
            ? `导出完成：已导出 ${succeeded} 张，${failed} 张失败`
            : `已导出 ${succeeded} 张照片`,
      });
    }

    let exifNote: string | undefined;
    if (succeeded > 0 && format !== 'original') {
      if (format === 'image/webp') exifNote = 'WebP 不保留拍摄信息';
      else if (exifLost > 0) exifNote = `${exifLost} 张未保留拍摄信息（源文件里没有可读取的 EXIF）`;
      else if (exifKept > 0) exifNote = '拍摄信息已保留';
    }

    setIsExporting(false);
    onFinish({ succeeded, failed, cancelled, firstError, targetDir, gonePhotos, exifNote });
  }, [targetDir, photos, format, quality, maxEdge, keepStructure, sourceRoots, onFinish]);

  if (!isOpen) return null;

  const formatOptions: Array<{ value: ExportFormat; label: string; hint: string }> = [
    { value: 'original', label: '原格式', hint: '直接复制，不重新编码' },
    { value: 'image/jpeg', label: 'JPEG', hint: '通用兼容，保留拍摄信息' },
    { value: 'image/png', label: 'PNG', hint: '无损，保留拍摄信息' },
    { value: 'image/webp', label: 'WebP', hint: '更小体积，不保留拍摄信息' },
  ];
  const qualityFormats = format === 'image/jpeg' || format === 'image/webp';
  const percent = photos.length > 0 ? Math.round((progress / photos.length) * 100) : 0;

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      a11yDisabled={isExporting}
      panelClassName="bg-[var(--bg-elevated)] backdrop-blur-xl rounded-2xl shadow-2xl w-[440px] max-w-[90vw] overflow-hidden border border-[var(--border-subtle)] flex flex-col max-h-[90vh]"
    >
      <div className="px-6 py-5 border-b border-[var(--border-subtle)]">
        <h3 className="text-lg font-semibold text-[var(--text-primary)]">导出照片</h3>
        <p className="text-body-lg text-[var(--text-tertiary)] mt-1">
          {isExporting
            ? `正在导出 ${progress} / ${photos.length}`
            : `已选择 ${photos.length} 张照片`}
        </p>
      </div>

      <div className="p-6 space-y-5 overflow-y-auto">
        {/* 预设：只是参数组合，选完仍可逐项改 */}
        <div>
          <label className="block text-caption font-semibold uppercase tracking-wide text-[var(--text-tertiary)] mb-2.5">
            预设
          </label>
          <div className="grid grid-cols-3 gap-2">
            {EXPORT_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => applyPreset(preset)}
                disabled={isExporting}
                title={preset.hint}
                className={`px-2.5 py-2 rounded-lg border text-left transition-all disabled:opacity-60 ${
                  presetId === preset.id
                    ? 'border-[var(--accent-blue)] bg-[rgba(var(--accent-blue-rgb),0.12)]'
                    : 'border-[var(--border-subtle)] hover:border-[var(--border-hover)] bg-[var(--bg-input)]'
                }`}
              >
                <span
                  className={`block text-caption font-medium ${presetId === preset.id ? 'text-[var(--accent-blue)]' : 'text-[var(--text-primary)]'}`}
                >
                  {preset.label}
                </span>
                <span className="block text-micro text-[var(--text-quaternary)] mt-0.5 leading-snug">
                  {preset.hint}
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* 格式选择 */}
        <div>
          <label className="block text-caption font-semibold uppercase tracking-wide text-[var(--text-tertiary)] mb-2.5">
            输出格式
          </label>
          <div className="grid grid-cols-2 gap-2">
            {formatOptions.map((opt) => (
              <button
                key={opt.value}
                onClick={() => {
                  setFormat(opt.value);
                  setPresetId('custom');
                  if (opt.value === 'original') setMaxEdge(null);
                }}
                disabled={isExporting}
                className={`px-3 py-2.5 rounded-lg border text-left transition-all disabled:opacity-60 ${
                  format === opt.value
                    ? 'border-[var(--accent-blue)] bg-[rgba(var(--accent-blue-rgb),0.12)]'
                    : 'border-[var(--border-subtle)] hover:border-[var(--border-hover)] bg-[var(--bg-input)]'
                }`}
              >
                <span
                  className={`block text-body-lg font-medium ${format === opt.value ? 'text-[var(--accent-blue)]' : 'text-[var(--text-primary)]'}`}
                >
                  {opt.label}
                </span>
                <span className="block text-caption text-[var(--text-quaternary)] mt-0.5">
                  {opt.hint}
                </span>
              </button>
            ))}
          </div>
          {format !== 'original' && !isExporting && (
            <p className="mt-2 text-caption leading-relaxed text-[var(--text-quaternary)]">
              {format === 'image/webp'
                ? 'WebP 会重新压缩，且不保留拍摄时间 / 相机 / 位置。'
                : '会重新压缩；源文件里的拍摄时间 / 相机 / 位置会写入输出文件。'}
            </p>
          )}
        </div>
        {qualityFormats && (
          <div>
            <div className="flex justify-between items-center mb-2">
              <label className="text-caption font-semibold uppercase tracking-wide text-[var(--text-tertiary)]">
                质量
              </label>
              <span className="text-caption font-mono text-[var(--accent-cyan)]">
                {Math.round(quality * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0.5}
              max={1}
              step={0.05}
              value={quality}
              onChange={(e) => {
                setQuality(parseFloat(e.target.value));
                setPresetId('custom');
              }}
              disabled={isExporting}
              className="w-full accent-[var(--accent-blue)]"
            />
          </div>
        )}

        {/* 缩放与目录结构：两个可独立开关的参数 */}
        <div className="space-y-2">
          {format !== 'original' && (
            <label className="flex items-start gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2.5 text-body text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={maxEdge !== null}
                onChange={(e) => {
                  setMaxEdge(e.target.checked ? 1600 : null);
                  setPresetId('custom');
                }}
                disabled={isExporting}
                className="mt-0.5 accent-[var(--accent-blue)]"
              />
              <span>
                长边限制为 1600px
                <span className="block text-caption text-[var(--text-quaternary)]">
                  适合微信 / 邮件；小图不会被放大
                </span>
              </span>
            </label>
          )}
          <label className="flex items-start gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2.5 text-body text-[var(--text-secondary)]">
            <input
              type="checkbox"
              checked={keepStructure}
              onChange={(e) => {
                setKeepStructure(e.target.checked);
                setPresetId('custom');
              }}
              disabled={isExporting}
              className="mt-0.5 accent-[var(--accent-blue)]"
            />
            <span>
              保留来源目录结构
              <span className="block text-caption text-[var(--text-quaternary)]">
                目标目录下按原来源的子文件夹层级存放；不在来源内的照片直接放在目标目录
              </span>
            </span>
          </label>
        </div>

        {/* 目标目录 */}
        <div>
          <label className="block text-caption font-semibold uppercase tracking-wide text-[var(--text-tertiary)] mb-2.5">
            保存到
          </label>
          <button
            onClick={pickDirectory}
            disabled={isExporting}
            className="w-full flex items-center gap-3 px-4 py-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] hover:border-[var(--border-hover)] transition-all text-left disabled:opacity-60"
          >
            <svg
              className="w-5 h-5 shrink-0 text-[var(--accent-blue)]"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              strokeWidth="1.8"
            >
              <path
                d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"
                strokeLinecap="round"
                strokeLinejoin="round"
              ></path>
            </svg>
            <span className="min-w-0 flex-1">
              <span className="block text-body-lg text-[var(--text-primary)] truncate">
                {targetDir ? targetDir.split('/').pop() : '选择导出文件夹…'}
              </span>
              {targetDir && (
                <span className="block text-caption text-[var(--text-quaternary)] truncate">
                  {targetDir}
                </span>
              )}
            </span>
          </button>
        </div>

        {/* 进度 */}
        {isExporting && (
          <div className="space-y-2 animate-fadeIn">
            <div className="relative h-2 bg-[var(--bg-glass)] rounded-full overflow-hidden">
              <div
                className="absolute inset-y-0 left-0 bg-gradient-to-r from-[var(--accent-blue)] via-[var(--accent-cyan)] to-[var(--accent-purple)] rounded-full transition-all duration-240"
                style={{ width: `${Math.max(5, percent)}%` }}
              />
            </div>
            <div className="flex justify-between text-caption text-[var(--text-quaternary)]">
              <span className="truncate font-mono">{currentFile}</span>
              <span className="shrink-0 ml-2">{percent}%</span>
            </div>
          </div>
        )}
      </div>

      {/* 操作区 */}
      <div className="px-6 py-4 border-t border-[var(--border-subtle)] flex justify-end gap-3">
        {isExporting ? (
          <button
            onClick={() => {
              cancelRef.current = true;
            }}
            className="px-4 py-2 text-body-lg font-medium rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-glass-hover)] transition-colors"
          >
            取消导出
          </button>
        ) : (
          <>
            <button
              onClick={onClose}
              className="px-4 py-2 text-body-lg font-medium rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-glass-hover)] transition-colors"
            >
              取消
            </button>
            <button
              onClick={startExport}
              disabled={!targetDir || photos.length === 0}
              className="px-5 py-2 text-body-lg font-semibold rounded-lg text-[var(--accent-contrast)] bg-[var(--accent-blue)] shadow-lg transition-all duration-180 active:scale-[0.98] disabled:opacity-40 disabled:cursor-not-allowed disabled:shadow-none"
            >
              导出 {photos.length} 张
            </button>
          </>
        )}
      </div>
    </ModalShell>
  );
};

export default ExportModal;
