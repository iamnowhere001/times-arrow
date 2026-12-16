/**
 * 轻量拼音索引：把中文文本转成全拼串与首字母串，供搜索做拼音匹配。
 *
 * 只依赖 `pinyinData.ts`（系统音译生成的内置表），不引第三方依赖、不联网。
 * 多音字按表的默认读音；表里没有的字符（生僻字 / 非汉字）保留原字符，
 * 原 haystack 匹配仍然照常命中。
 */

import {
  PINYIN_INDEX_BASE64,
  PINYIN_RANGE_COUNT,
  PINYIN_RANGE_START,
  PINYIN_SYLLABLES,
} from './pinyinData';

let table: string[] | null = null;

/** 懒解码音节索引表（约 42KB，首次用到拼音时才付这份成本） */
function pinyinTable(): string[] {
  if (table) return table;
  const binary = atob(PINYIN_INDEX_BASE64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  const view = new DataView(bytes.buffer);
  const list: string[] = new Array<string>(PINYIN_RANGE_COUNT);
  for (let i = 0; i < PINYIN_RANGE_COUNT; i += 1) {
    const index = view.getUint16(i * 2, true);
    list[i] = index > 0 ? (PINYIN_SYLLABLES as readonly string[])[index - 1] : '';
  }
  table = list;
  return list;
}

/** 单个字符的拼音（无读音返回空串） */
export function pinyinOfChar(char: string): string {
  const code = char.codePointAt(0) ?? 0;
  if (code >= PINYIN_RANGE_START && code < PINYIN_RANGE_START + PINYIN_RANGE_COUNT) {
    return pinyinTable()[code - PINYIN_RANGE_START];
  }
  return '';
}

export interface PinyinSegment {
  /** 原始中文片段（用于「按拼音匹配：旅行」这类可解释提示） */
  text: string;
  /** 全拼串，如 lvxing 归一后为 luxing */
  full: string;
  /** 首字母串，如 lx */
  initials: string;
}

export interface PinyinIndex {
  /** 整段文本的全拼（含原样保留的字母 / 数字） */
  full: string;
  /** 整段文本的首字母（汉字取声母首字母，字母 / 数字原样保留） */
  initials: string;
  /** 连续中文片段：只在解释命中原因时遍历 */
  segments: PinyinSegment[];
}

/**
 * 归一化拼音查询：ü 在表里是 u（系统去声调后），用户常输入 v（lvxing），
 * 把 v 视为 u 才能让 lvxing / luxing 都命中「旅行」。
 */
export function normalizePinyinQuery(term: string): string {
  return term.replace(/v/g, 'u');
}

/** 是否是值得走拼音匹配的词：纯小写英文字母且至少 2 个字符 */
export function isPinyinTerm(term: string): boolean {
  return term.length >= 2 && /^[a-z]+$/.test(term);
}

/**
 * 把文本编成拼音索引。非字母数字字符视为分词边界（不进入串，也不打断中文片段的解释；
 * 标点 / 空白分隔的两个中文片段各自成为 segment）。
 */
export function buildPinyinIndex(text: string): PinyinIndex {
  let full = '';
  let initials = '';
  const segments: PinyinSegment[] = [];
  let runText = '';
  let runFull = '';
  let runInitials = '';

  const flushRun = () => {
    if (!runText) return;
    segments.push({ text: runText, full: runFull, initials: runInitials });
    runText = '';
    runFull = '';
    runInitials = '';
  };

  for (const char of text) {
    const pinyin = pinyinOfChar(char);
    if (pinyin) {
      runText += char;
      runFull += pinyin;
      runInitials += pinyin[0];
      full += pinyin;
      initials += pinyin[0];
      continue;
    }
    // 非汉字：字母 / 数字保留（英文名、标签里的英文仍可直接搜）
    if (/[a-z0-9]/i.test(char)) {
      flushRun();
      const lower = char.toLowerCase();
      full += lower;
      initials += lower;
    } else if (!/\s|[.,，。、_\-/\\()[\]{}:：]/.test(char)) {
      // 未知非汉字字符：保留原字符，保证不吞字
      flushRun();
      full += char.toLowerCase();
      initials += char.toLowerCase();
    } else {
      // 空白与常见标点：结束当前中文片段，也让「旅行 2024」这类混合词可分别命中
      flushRun();
    }
  }
  flushRun();
  return { full, initials, segments };
}
