/**
 * 重命名模板引擎。
 *
 * ## 为什么单独成一个纯模块
 *
 * 模板要同时服务三件事：实时预览、落盘执行、预设保存。三者只要有一处各写一份，
 * 就会出现「预览 `2026-01-02_照片_001`、落盘 `2026-01-02_照片_001-1`」这类漂移 ——
 * 这正是上一次修冲突时留下的教训。因此这里只做**纯字符串计算**，不读 window、不碰磁盘，
 * 由 `renamePlan.ts` 统一编排，RenameModal 与执行链都只消费它的结果。
 *
 * ## 日期语义
 *
 * 模板的 `{date}` / `{time}` 等日期类占位符必须由一个确定的时间戳渲染。
 * 用户可选三种来源，且每种都有自己的回退链：
 *
 * | 来源 | 回退链 | 适用 |
 * | --- | --- | --- |
 * | 拍摄时间 | 拍摄 → 修改 | 「这张照片是什么时候拍的」 |
 * | 创建时间 | 创建 → 拍摄 → 修改 | 拷贝件也想按原始落盘时间排序 |
 * | 修改时间 | 修改 | 明确要按文件系统时间整理 |
 *
 * 回退发生时返回 `fellBack: true`，由预览逐行标注 —— 让用户知道这一行的日期
 * 不是来自 EXIF，而不是悄悄填一个看起来可信的时间。
 */

import type { Photo, RenameDateSource, RenameTemplateOptions } from '@/types';
import { photoTakenTime } from '@/lib/media/photoTime';

/** 模板可用的占位符；顺序即 UI 里的展示顺序 */
export const RENAME_TOKENS = [
  { token: 'name', label: '原文件名', sample: 'IMG_2639', note: '不含扩展名' },
  { token: 'ext', label: '扩展名', sample: 'JPG', note: '不含点号' },
  { token: 'date', label: '日期', sample: '2026-01-05', note: '按所选来源' },
  { token: 'time', label: '时间', sample: '143000', note: '时分秒' },
  { token: 'year', label: '年', sample: '2026', note: '4 位' },
  { token: 'month', label: '月', sample: '01', note: '2 位' },
  { token: 'day', label: '日', sample: '05', note: '2 位' },
  { token: 'camera', label: '相机', sample: 'SONY', note: 'EXIF 厂商' },
  { token: 'model', label: '机型', sample: 'ILCE-7M4', note: 'EXIF 机型' },
  { token: 'seq', label: '序号', sample: '001', note: '位数可调' },
] as const;

export type RenameTokenName = (typeof RENAME_TOKENS)[number]['token'];

const TOKEN_NAMES = new Set<string>(RENAME_TOKENS.map((item) => item.token));

/** 模板里所有 `{xxx}` 形式的占位符名（含未知的），用于报错与「用到了哪些」判断 */
export function tokensInTemplate(template: string): string[] {
  const out: string[] = [];
  // 转义的 `{{` 不是占位符，先剔除，避免把 `{{name}` 里的 name 误判成 token
  const source = String(template ?? '').replace(/\{\{/g, '');
  for (const match of source.matchAll(/\{([^{}]*)\}/g)) {
    const name = match[1].trim();
    if (name) out.push(name);
  }
  return out;
}

/** 模板里不认识的占位符（去重，保持出现顺序） */
export function unknownTokens(template: string): string[] {
  return [...new Set(tokensInTemplate(template).filter((name) => !TOKEN_NAMES.has(name)))];
}

/** 模板是否用到了某一类 token（用于「保留原文件名」是否重复追加的判断） */
export const templateUsesToken = (template: string, token: RenameTokenName): boolean =>
  tokensInTemplate(template).includes(token);

/** EXIF 片段里的非法字符（含 C0 控制字符与 DEL），统一换成空格 */
// eslint-disable-next-line no-control-regex -- 这条规则就是用来匹配控制字符的
const SEGMENT_ILLEGAL_CHARS_RE = /[<>:"/\\|?*\u0000-\u001f\u007f]/g;

/**
 * 把 EXIF 里的相机 / 机型值变成可落盘的片段。
 *
 * EXIF 是外部数据：可能带 `/`（`NIKON/COOLPIX`）、可能带首尾空格、可能超长。
 * 这里只做「能用」级别的清洗，真正的合法性仍由 `validateFilename` 兜底 ——
 * 两处职责不同，不要合并。
 */
const cameraSegment = (value: string | undefined): string => {
  if (!value) return '';
  return value.replace(SEGMENT_ILLEGAL_CHARS_RE, ' ').replace(/\s+/g, ' ').trim();
};

const pad = (value: number, width: number): string => String(value).padStart(width, '0');

/** 解析后的日期上下文：时间戳 + 是否发生了回退 + 是否压根没有可用时间 */
export interface RenameDateContext {
  timestamp: number;
  fellBack: boolean;
  missing: boolean;
}

/**
 * 按所选来源解析时间戳。
 *
 * `missing` 为真表示连回退链末端都拿不到时间 —— 这时日期类 token 渲染为空串，
 * 由调用方在预览里明确标成「无时间」，绝不拿「当前时间」冒充（那会让每次预览结果都变）。
 */
export function resolveRenameDate(photo: Photo, source: RenameDateSource): RenameDateContext {
  const taken = photo.dateTaken || 0;
  const created = photo.dateCreated || 0;
  const modified = photo.lastModified || 0;

  if (source === 'modified') {
    return { timestamp: modified, fellBack: false, missing: modified <= 0 };
  }
  if (source === 'created') {
    if (created > 0) return { timestamp: created, fellBack: false, missing: false };
    if (taken > 0) return { timestamp: taken, fellBack: true, missing: false };
    return { timestamp: modified, fellBack: true, missing: modified <= 0 };
  }
  // taken：面向展示的语义，与网格分组 / 时间线共用同一个回退链
  if (taken > 0) return { timestamp: taken, fellBack: false, missing: false };
  const fallback = photoTakenTime(photo);
  return { timestamp: fallback, fellBack: true, missing: fallback <= 0 };
}

export interface RenderTemplateContext {
  photo: Photo;
  date: RenameDateContext;
  seq: number;
  seqPadding: number;
}

export interface RenderTemplateResult {
  /** 渲染结果（未加扩展名，未做空格替换之外的清理） */
  text: string;
  /** 是否用到了日期类 token 且时间缺失 */
  dateMissing: boolean;
  /** 是否用到了日期类 token 且发生了回退 */
  dateFellBack: boolean;
}

/** 日期类 token：只要模板用到其中任意一个，就需要一个有效时间戳 */
const DATE_TOKENS = new Set(['date', 'time', 'year', 'month', 'day']);

/**
 * 渲染模板。未知占位符原样保留（`{foo}` 留在结果里），由校验层报错 ——
 * 静默删掉会让用户以为模板生效了，实际少了半段规则。
 */
export function renderRenameTemplate(
  template: string,
  ctx: RenderTemplateContext
): RenderTemplateResult {
  const { photo, date } = ctx;
  const stamp = date.timestamp;
  const hasDate = stamp > 0;
  const d = hasDate ? new Date(stamp) : null;
  const ext = extOf(photo.name);

  const usedDateToken = tokensInTemplate(template).some((name) => DATE_TOKENS.has(name));

  const values: Record<string, string> = {
    name: stemOf(photo.name),
    ext,
    date: d ? `${d.getFullYear()}-${pad(d.getMonth() + 1, 2)}-${pad(d.getDate(), 2)}` : '',
    time: d ? `${pad(d.getHours(), 2)}${pad(d.getMinutes(), 2)}${pad(d.getSeconds(), 2)}` : '',
    year: d ? String(d.getFullYear()) : '',
    month: d ? pad(d.getMonth() + 1, 2) : '',
    day: d ? pad(d.getDate(), 2) : '',
    camera: cameraSegment(photo.exif?.make),
    model: cameraSegment(photo.exif?.model),
    seq: pad(ctx.seq, Math.max(1, ctx.seqPadding)),
  };

  // `{{` / `}}` 是字面量花括号的转义；用不可见占位符中转，最后还原
  const ESC_OPEN = '\u0001';
  const ESC_CLOSE = '\u0002';
  let text = String(template ?? '')
    .replace(/\{\{/g, ESC_OPEN)
    .replace(/\}\}/g, ESC_CLOSE);

  text = text.replace(/\{([^{}]*)\}/g, (whole, rawName: string) => {
    const name = rawName.trim();
    if (!TOKEN_NAMES.has(name)) return whole;
    return values[name] ?? '';
  });

  text = text.replace(new RegExp(ESC_OPEN, 'g'), '{').replace(new RegExp(ESC_CLOSE, 'g'), '}');

  return {
    text,
    dateMissing: usedDateToken && !hasDate,
    dateFellBack: usedDateToken && hasDate && date.fellBack,
  };
}

/** 取出扩展名（含点）；无扩展名返回空串。与 pathUtils 的 extOfName 语义不同（那里去点） */
export const extWithDot = (name: string): string => {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot) : '';
};

/** 取出主名（不含扩展名） */
export const stemOf = (name: string): string => {
  const ext = extWithDot(name);
  return ext ? name.slice(0, name.length - ext.length) : name;
};

/** 取扩展名（不含点、保留原大小写） */
export const extOf = (name: string): string => extWithDot(name).replace(/^\./, '');

/**
 * 把渲染结果整理成可用的文件名主体：
 * - 空格 / 制表符按用户选择替换（默认保留）；
 * - 折叠连续分隔符、去掉首尾分隔符 —— 缺失 token（如没有 EXIF 机型）会留下 `__` 或末尾 `-`，
 *   不整理就会得到 `2026-01-05_-_001` 这类一眼可见的坏名字；
 * - 去首尾空白与点号。
 */
export function normalizeRenderedStem(text: string, options: RenameTemplateOptions): string {
  let out = String(text ?? '');

  if (options.spaceReplacement !== 'keep') {
    out = out.replace(/[ \t\u3000]+/g, options.spaceReplacement);
  }

  // 折叠重复分隔符：中文名里的 `__` 几乎都是缺失 token 留下的空洞
  out = out
    .replace(/_{2,}/g, '_')
    .replace(/-{2,}/g, '-')
    .replace(
      /[ _-]{2,}/g,
      (match) =>
        // 混合分隔符时保留第一个字符，避免把 `_` 和 `-` 揉成一个不认识的符号
        match.trim()[0] ?? '_'
    );

  out = out.replace(/^[\s._-]+/, '').replace(/[\s._-]+$/, '');
  return out;
}

/**
 * 一条模板规则产出最终文件名。
 *
 * 「保留原文件名」的实现口径：模板里已经写了 `{name}` 就不再重复追加 ——
 * 否则 `{name}_{seq}` + 保留原名会变成 `IMG_1_IMG`，用户不可能想要这个。
 */
export function buildTemplateFileName(
  photo: Photo,
  options: RenameTemplateOptions,
  seq: number,
  date: RenameDateContext
): { name: string; dateMissing: boolean; dateFellBack: boolean; unknown: string[] } {
  const rendered = renderRenameTemplate(options.template, {
    photo,
    date,
    seq,
    seqPadding: options.seqPadding,
  });

  let stem = normalizeRenderedStem(rendered.text, options);
  if (options.keepOriginalName && !templateUsesToken(options.template, 'name')) {
    const original = normalizeRenderedStem(stemOf(photo.name), options);
    stem = stem ? `${stem}_${original}` : original;
  }

  const originalExt = extOf(photo.name);
  const ext = options.lowerExtension ? originalExt.toLowerCase() : originalExt;

  return {
    name: stem ? (ext ? `${stem}.${ext}` : stem) : '',
    dateMissing: rendered.dateMissing,
    dateFellBack: rendered.dateFellBack,
    unknown: unknownTokens(options.template),
  };
}

/** 默认的模板选项：日期 + 序号，覆盖「一批照片按时间整理」这个最常见的诉求 */
export const DEFAULT_TEMPLATE_OPTIONS: RenameTemplateOptions = {
  template: '{date}_{seq}',
  dateSource: 'taken',
  seqOrder: 'taken',
  seqStart: 1,
  seqPadding: 3,
  keepOriginalName: false,
  lowerExtension: false,
  spaceReplacement: 'keep',
};
