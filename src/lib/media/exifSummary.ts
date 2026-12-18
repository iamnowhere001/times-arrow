import type { ExifData } from '@/types';

/**
 * EXIF 展示字段的纯格式化。
 *
 * 原始 EXIF 串往往只给数值（如 `2.8`、`1/250`），直接把字段名和值拼起来
 * 会出现「光圈 2.8」「快门 0.004」这种半成品；这里统一补上单位，无值的字段
 * 直接省略而不是显示「未知」占位。
 */

export interface ExifField {
  key: 'camera' | 'lens' | 'shutter' | 'aperture' | 'iso' | 'focalLength';
  label: string;
  value: string;
}

/**
 * EXIF 值按契约都是字符串，但少数解码结果和历史缓存会给出数值；
 * 这里先转成字符串再 trim，避免偶发的 `.trim is not a function`。
 */
const clean = (value?: string): string => String(value ?? '').trim();

export function formatCamera(exif?: ExifData): string {
  const make = clean(exif?.make);
  const model = clean(exif?.model);
  if (!make && !model) return '';
  if (make && model) {
    // 机型通常已包含厂商名（如 Apple iPhone 15 Pro），去掉重复前缀
    return model.toLowerCase().startsWith(make.toLowerCase()) ? model : `${make} ${model}`;
  }
  return model || make;
}

export function formatShutter(exposureTime?: string): string {
  const raw = clean(exposureTime);
  if (!raw) return '';
  if (/s$/i.test(raw)) return raw;
  const numeric = Number(raw);
  if (Number.isFinite(numeric) && numeric > 0 && numeric < 1) {
    const denominator = Math.round(1 / numeric);
    if (denominator > 1) return `1/${denominator} s`;
  }
  return `${raw} s`;
}

export function formatAperture(fNumber?: string): string {
  const raw = clean(fNumber);
  if (!raw) return '';
  if (/^f\//i.test(raw)) return raw;
  return `f/${raw}`;
}

export function formatIso(iso?: string): string {
  const raw = clean(iso);
  if (!raw) return '';
  return /^iso\b/i.test(raw) ? raw.toUpperCase() : `ISO ${raw}`;
}

export function formatFocalLength(focalLength?: string): string {
  const raw = clean(focalLength);
  if (!raw) return '';
  if (/mm$/i.test(raw)) return raw;
  return `${raw} mm`;
}

/** 按「机型 → 镜头 → 快门 → 光圈 → ISO → 焦距」的阅读顺序列出可用字段 */
export function formatExifFields(exif?: ExifData): ExifField[] {
  if (!exif) return [];
  const fields: Array<ExifField | null> = [
    (() => {
      const value = formatCamera(exif);
      return value ? { key: 'camera', label: '机型', value } : null;
    })(),
    (() => {
      const value = clean(exif.lensModel);
      return value ? { key: 'lens', label: '镜头', value } : null;
    })(),
    (() => {
      const value = formatShutter(exif.exposureTime);
      return value ? { key: 'shutter', label: '快门', value } : null;
    })(),
    (() => {
      const value = formatAperture(exif.fNumber);
      return value ? { key: 'aperture', label: '光圈', value } : null;
    })(),
    (() => {
      const value = formatIso(exif.iso);
      return value ? { key: 'iso', label: 'ISO', value } : null;
    })(),
    (() => {
      const value = formatFocalLength(exif.focalLength);
      return value ? { key: 'focalLength', label: '焦距', value } : null;
    })(),
  ];
  return fields.filter((field): field is ExifField => field !== null);
}
