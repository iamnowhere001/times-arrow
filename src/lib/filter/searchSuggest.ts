/**
 * 搜索框的「建议层」。
 *
 * 解析器（`parseSearchQuery`）已经认 `camera:iphone` 与 `2024-06`，但这份能力只写在
 * 输入框的 placeholder 里：用户要么记住两个例子，要么永远只用自由文本。本模块把同一份
 * 语法反过来讲给用户 —— 看清「正在输入的是哪个词」，就着它给可点的候选。
 *
 * 三个刻意的边界：
 *
 * 1. **只提示解析器真认识的东西。** 未实现的 `tag:` / `size:` 一律不做入口：
 *    点下去没反应的候选，比没有候选更伤信任。
 * 2. **不认识的前缀要说出来。** `tag:海边` 目前会退化成一次搜不到结果的自由文本匹配，
 *    静默失败是最难自查的一类体验，所以 `unknownPrefix` 必须能被界面读走。
 * 3. **历史只在会话内。** 每次写 `config.json` 都会轮转备份链（`store.cjs` 的
 *    `rotateConfigBackup`），为一次输入去写盘，代价远大于收益。刷新即清空。
 */

export type SearchSuggestionKind = 'prefix' | 'camera' | 'date' | 'history';

export interface SearchSuggestion {
  /** 稳定 key，供 React 列表与键盘高亮使用 */
  id: string;
  kind: SearchSuggestionKind;
  /** 主文案 */
  label: string;
  /** 副文案：这条会做什么。教学项没有 insert，因此点不动 */
  hint?: string;
  /** 应用时替换的目标文本；缺省表示「只是说明，不可应用」 */
  insert?: string;
  /** 应用后是否补一个空格：前缀补全不补（用户还要继续填值），整词补全要补 */
  appendSpace?: boolean;
}

export interface SearchDraftAnalysis {
  /** 正在输入的那个词（最后一个空白之后）；空串表示刚敲完空格或光标在开头 */
  fragment: string;
  /** 形如 `tag:` 但解析器不认识的前缀；null 表示没有 */
  unknownPrefix: string | null;
  /** 按优先级排好的候选，已截断到 limit */
  suggestions: SearchSuggestion[];
}

/** 解析器当前支持的前缀。新增 token 时这里与 `parseSearchQuery` 必须同步 */
const KNOWN_PREFIXES = new Set(['camera']);

const SESSION_HISTORY_LIMIT = 8;
const DEFAULT_SUGGESTION_LIMIT = 6;
const DATE_TEACHING_INSERT = '2024-06';

/** 会话内的搜索历史：最新在前，去重，不落盘 */
const sessionHistory: string[] = [];

/** 记录一次「真正生效的搜索」；空白与重复项被忽略 */
export function recordSearchTerm(term: string): void {
  const value = term.trim();
  if (!value) return;
  const existing = sessionHistory.indexOf(value);
  if (existing >= 0) sessionHistory.splice(existing, 1);
  sessionHistory.unshift(value);
  if (sessionHistory.length > SESSION_HISTORY_LIMIT) sessionHistory.length = SESSION_HISTORY_LIMIT;
}

/** 当前会话搜过的词（副本，调用方随便改） */
export function recentSearchTerms(): string[] {
  return [...sessionHistory];
}

/** 测试与「清空列表」共用；界面上的搜索历史没有独立入口 */
export function resetSearchHistory(): void {
  sessionHistory.length = 0;
}

/** 把输入拆成「前面已成词的部分」与「正在输入的词」 */
function splitFragment(draft: string): { head: string; fragment: string } {
  const match = /\S*$/.exec(draft);
  const fragment = match ? match[0] : '';
  return { head: draft.slice(0, draft.length - fragment.length), fragment };
}

/**
 * 应用一条候选，返回新的输入内容。
 *
 * 历史项替换整段输入（它是一条完整条件），其余只替换最后那个词 ——
 * 在 `camera:"iPhone 15" 海边` 里补全机型，不该把后面的「海边」冲掉。
 */
export function applySearchSuggestion(draft: string, suggestion: SearchSuggestion): string {
  if (suggestion.insert === undefined) return draft;
  if (suggestion.kind === 'history') return suggestion.insert;
  const { head } = splitFragment(draft);
  const next = `${head}${suggestion.insert}`;
  return suggestion.appendSpace ? `${next} ` : next;
}

/** 相机值是否已经带引号写过：含空格或已有引号时提示用户加引号 */
const cameraInsertOf = (camera: string): string => {
  const value = camera.trim();
  return /\s/.test(value) ? `camera:"${value}"` : `camera:${value.toLowerCase()}`;
};

/**
 * 就当前输入给出候选。
 *
 * @param draft 输入框里的完整内容
 * @param options.cameras 库中出现的机型（`buildFilterFacets` 的结果）
 * @param options.history 覆盖会话历史；不传则读模块内记录
 */
export function analyzeSearchDraft(
  draft: string,
  options: { cameras?: string[]; history?: string[]; limit?: number } = {}
): SearchDraftAnalysis {
  const limit = Math.max(1, options.limit ?? DEFAULT_SUGGESTION_LIMIT);
  const history = options.history ?? recentSearchTerms();
  const { fragment } = splitFragment(draft);
  const trimmed = draft.trim();

  const prefixMatch = /^([a-zA-Z]+):(.*)$/.exec(fragment);
  const unknownPrefix =
    prefixMatch && !KNOWN_PREFIXES.has(prefixMatch[1].toLowerCase())
      ? prefixMatch[1].toLowerCase()
      : null;

  const suggestions: SearchSuggestion[] = [];
  const push = (suggestion: SearchSuggestion) => {
    if (suggestions.length >= limit) return;
    if (suggestions.some((item) => item.id === suggestion.id)) return;
    suggestions.push(suggestion);
  };

  // 1. 已经在填某个前缀的值：优先按库里的真实机型补全
  if (prefixMatch && prefixMatch[1].toLowerCase() === 'camera') {
    const value = prefixMatch[2].replace(/^"|"$/g, '').trim().toLowerCase();
    for (const camera of options.cameras ?? []) {
      if (value && !camera.toLowerCase().includes(value)) continue;
      push({
        id: `camera:${camera}`,
        kind: 'camera',
        label: camera,
        hint: '按机型筛选',
        insert: cameraInsertOf(camera),
        appendSpace: true,
      });
    }
    // 一个都没匹配上时不留空面板：说明「这个前缀要填机型名」
    if (suggestions.length === 0) {
      push({
        id: 'camera-prefix-hint',
        kind: 'prefix',
        label: 'camera:',
        hint: '后面填机型名，含空格时用引号包起来',
        insert: 'camera:',
      });
    }
    return { fragment, unknownPrefix: null, suggestions };
  }

  // 2. 未知前缀：明确告诉用户它不会被当成条件
  if (unknownPrefix) {
    return {
      fragment,
      unknownPrefix,
      suggestions: [
        {
          id: 'unknown-prefix-hint',
          kind: 'prefix' as const,
          label: `「${unknownPrefix}:」不是搜索条件`,
          hint: '会当作普通关键词匹配文件名与标签',
        },
      ],
    };
  }

  // 3. 输入了「cam」这类半截前缀：补全成 camera:
  if (fragment && 'camera'.startsWith(fragment.toLowerCase()) && fragment.length >= 2) {
    push({
      id: 'camera-prefix',
      kind: 'prefix',
      label: 'camera:',
      hint: '按机型筛选',
      insert: 'camera:',
    });
  }

  // 4. 刚开了个头（空输入或空词）：教一遍两个条件，再给历史
  const atWordStart = fragment.length === 0;
  if (atWordStart) {
    push({
      id: 'camera-prefix',
      kind: 'prefix',
      label: 'camera:',
      hint: '按机型筛选，如 camera:iphone',
      insert: 'camera:',
    });
    for (const term of history) {
      if (term === trimmed) continue;
      push({ id: `history:${term}`, kind: 'history', label: term, hint: '最近搜索', insert: term });
    }
    push({
      id: 'date-teaching',
      kind: 'date',
      label: DATE_TEACHING_INSERT,
      hint: '直接输入年月即可按拍摄时间筛选',
    });
  }

  // 5. 四位数年份：把「加月份」这一步教到位
  if (/^\d{4}$/.test(fragment)) {
    push({
      id: 'date-month',
      kind: 'date',
      label: `${fragment}-06`,
      hint: '加上月份就按整月筛选',
    });
  }

  return { fragment, unknownPrefix, suggestions };
}
