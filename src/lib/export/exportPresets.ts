/**
 * 导出预设与目录结构还原。
 *
 * 预设只是参数组合，不新增概念：选「微信 / 邮件」等于把格式、质量、长边一次设好，
 * 之后仍可逐项改；「保留目录结构」按来源根把照片相对子目录搬到目标目录下，
 * 让交付归档的层级与来源一致。任何相对路径都会逐段清洗，不允许 `..` 越出目标目录。
 */

export type ExportFormat = 'original' | 'image/jpeg' | 'image/png' | 'image/webp';

export interface ExportPreset {
  id: 'original' | 'share' | 'archive';
  label: string;
  hint: string;
  format: ExportFormat;
  /** 0–1，仅 JPEG / WebP 生效 */
  quality: number;
  /** 长边上限（px）；null 表示不缩放 */
  maxEdge: number | null;
  keepStructure: boolean;
}

export const EXPORT_PRESETS: readonly ExportPreset[] = [
  {
    id: 'original',
    label: '原样复制',
    hint: '不重新编码，保持原格式与文件名',
    format: 'original',
    quality: 0.95,
    maxEdge: null,
    keepStructure: false,
  },
  {
    id: 'share',
    label: '微信 / 邮件',
    hint: 'JPEG · 长边 1600px · 质量 80%',
    format: 'image/jpeg',
    quality: 0.8,
    maxEdge: 1600,
    keepStructure: false,
  },
  {
    id: 'archive',
    label: '交付归档',
    hint: '原格式 + 保留来源目录结构',
    format: 'original',
    quality: 0.95,
    maxEdge: null,
    keepStructure: true,
  },
];

export const findExportPreset = (id: ExportPreset['id']): ExportPreset =>
  EXPORT_PRESETS.find((preset) => preset.id === id) ?? EXPORT_PRESETS[0];

/** 按长边上限等比缩放；不放大、不返回 0 像素 */
export function scaledExportSize(
  width: number,
  height: number,
  maxEdge: number | null
): { width: number; height: number } {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return { width: 0, height: 0 };
  }
  if (!maxEdge || maxEdge <= 0) return { width, height };
  const longEdge = Math.max(width, height);
  if (longEdge <= maxEdge) return { width, height };
  const scale = maxEdge / longEdge;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

const normalizePath = (value: string): string => value.replace(/\\/g, '/').replace(/\/+$/, '');

/** 逐段清洗相对目录：去掉空段、`.` 与 `..`，确保只能往目标目录里面走 */
export function sanitizeRelativeSubdir(raw: string): string {
  return raw
    .split(/[\\/]+/)
    .filter((segment) => segment && segment !== '.' && segment !== '..')
    .join('/');
}

/**
 * 照片在来源根下的相对目录；不在任何已知来源内、或就在来源根时返回空串。
 * 来源根按最深的那个匹配，避免「来源套来源」时被外层根截断层级。
 */
export function relativeExportSubdir(photoPath: string, sourceRoots: readonly string[]): string {
  if (!photoPath) return '';
  const file = normalizePath(photoPath);
  let bestRoot = '';
  for (const root of sourceRoots) {
    const normalized = normalizePath(root);
    if (!normalized) continue;
    if (
      file !== normalized &&
      file.startsWith(`${normalized}/`) &&
      normalized.length > bestRoot.length
    ) {
      bestRoot = normalized;
    }
  }
  if (!bestRoot) return '';
  const relative = file.slice(bestRoot.length + 1);
  const slash = relative.lastIndexOf('/');
  if (slash <= 0) return '';
  return sanitizeRelativeSubdir(relative.slice(0, slash));
}
