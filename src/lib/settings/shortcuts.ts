/**
 * 快捷键清单与筛选匹配（设置页「快捷键」页签与快捷键总览共用）。
 *
 * 数据从 `components/common/ShortcutsContent.tsx` 下沉到这里：设置搜索要在
 * 「输入一个词就能找到对应快捷键」时复用同一份匹配规则，纯逻辑放在 lib 才能被
 * 单测覆盖，也避免 lib 反向依赖组件。
 */

/**
 * 一行快捷键。
 *
 * `keys` 是「几种写法」的列表，内层数组是一组必须一起按下的键。
 * 早先只有一层数组、一律用 `+` 连接，于是「任一即可」被画成了「同时按下」：
 * 删除键显示成 `⌘ + ⌫ + Delete`，上一张显示成 `← + H + PgUp`，读起来是错的。
 * 现在外层用 `/`（任选其一），内层才用 `+`（组合键）。
 */
export type ShortcutRow = { keys: string[][]; desc: string };
export type ShortcutGroup = { title: string; rows: ShortcutRow[] };

/** 组合键写作一个整体（如 `⌘+`）：符号键单独成徽标时会被误读成三个键 */
export const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    title: '主视图',
    rows: [
      { keys: [['⌘', 'A']], desc: '全选当前视图' },
      { keys: [['⌘', 'F']], desc: '聚焦搜索框' },
      { keys: [['⌘', '⇧', 'F']], desc: '批量收藏 / 取消收藏' },
      { keys: [['C']], desc: '进入挑片（逐张过片）' },
      { keys: [['⌘', 'O']], desc: '导入文件 / 文件夹' },
      { keys: [['Space']], desc: '打开预览' },
      { keys: [['←'], ['→'], ['↑'], ['↓']], desc: '移动单张选择' },
      { keys: [['Home'], ['End']], desc: '跳到第一张 / 最后一张' },
      { keys: [['⇧', '点击']], desc: '连选区间' },
      { keys: [['⌘', '点击']], desc: '加选 / 减选单张' },
      { keys: [['⌘', 'Z']], desc: '撤销上一次文件操作（输入框内为文本撤销）' },
      { keys: [['⌥', '⌘', 'Z']], desc: '撤销上一次文件操作（显式入口）' },
      { keys: [['⌘', '⌫'], ['Delete']], desc: '删除选中项' },
      { keys: [['Esc']], desc: '关闭菜单 / 清除选择' },
    ],
  },
  {
    title: '视图与菜单',
    rows: [
      { keys: [['⌃', '⌘', 'S']], desc: '显示 / 隐藏侧栏' },
      { keys: [['⌘', 'I']], desc: '显示 / 隐藏详情面板' },
      { keys: [['⌘+']], desc: '放大网格' },
      { keys: [['⌘−']], desc: '缩小网格' },
      { keys: [['⌘', '0']], desc: '网格恢复实际大小' },
      { keys: [['⌘', ',']], desc: '打开设置' },
      { keys: [['⌘', '⇧', 'D']], desc: '数据与备份（配置 / 重连 / 日志 / 备份）' },
    ],
  },
  {
    title: '预览（QuickLook）',
    rows: [
      { keys: [['→'], ['PgDn']], desc: '下一张' },
      { keys: [['←'], ['H'], ['PgUp']], desc: '上一张' },
      { keys: [['G']], desc: '胶片条开关（滚到当前张）' },
      { keys: [['T']], desc: '标签输入（含建议与撤销）' },
      { keys: [['I']], desc: 'EXIF 与直方图浮层' },
      { keys: [['按住', 'C']], desc: '与上一张并排对比' },
      { keys: [['+'], ['-']], desc: '放大 / 缩小（滚轮亦可）' },
      { keys: [['0']], desc: '重置缩放与旋转' },
      { keys: [['R']], desc: '顺时针旋转（⇧R 逆时针）' },
      { keys: [['F']], desc: '收藏 / 取消收藏' },
      { keys: [['Space']], desc: '图片：幻灯片播放 / 暂停' },
      { keys: [['Tab']], desc: '显示隐藏的控制条' },
      { keys: [['Esc'], ['Q']], desc: '关闭预览' },
    ],
  },
  {
    title: '挑片模式',
    rows: [
      { keys: [['←'], ['→']], desc: '上一张 / 下一张' },
      { keys: [['F']], desc: '收藏 / 取消收藏' },
      { keys: [['X']], desc: '标记待删并前进' },
      { keys: [['⇧', 'X']], desc: '标记当前到所在日期 / 连拍组末尾' },
      { keys: [['Z']], desc: '撤销当前待删标记' },
      {
        keys: [
          ['⌘', '→'],
          ['⌘', '←'],
        ],
        desc: '跳到下一组 / 上一组（日期 / 连拍）',
      },
      { keys: [['⌘', '⌫']], desc: '删除全部标记' },
      { keys: [['Esc']], desc: '退出挑片' },
    ],
  },
  {
    title: '视频播放',
    rows: [
      { keys: [['Space'], ['K']], desc: '播放 / 暂停' },
      { keys: [['J']], desc: '快退 10 秒' },
      { keys: [['L']], desc: '快进 10 秒' },
      { keys: [['<'], ['>']], desc: '降低 / 提高播放速度' },
      { keys: [[','], ['.']], desc: '上一帧 / 下一帧（先暂停再逐帧）' },
      { keys: [['↑'], ['↓']], desc: '音量增减' },
      { keys: [['M']], desc: '静音切换' },
      { keys: [['双击画面']], desc: '全屏 / 退出全屏' },
      { keys: [['双击左右两侧']], desc: '快退 / 快进 10 秒' },
    ],
  },
  {
    title: '地点',
    rows: [
      { keys: [['方向键']], desc: '平移地图' },
      { keys: [['+'], ['-'], ['0']], desc: '缩放 / 复位视野' },
      { keys: [['PgUp'], ['PgDn']], desc: '选择上一个 / 下一个地点' },
      { keys: [['Home'], ['End']], desc: '选择首个 / 末个地点' },
      { keys: [['Enter']], desc: '查看当前地点照片' },
    ],
  },
  {
    title: '时光画廊',
    rows: [
      { keys: [['↓'], ['J']], desc: '下一站（更早的月份）' },
      { keys: [['↑'], ['K']], desc: '上一站（更新的月份）' },
      { keys: [['Home']], desc: '回到最近' },
      { keys: [['End']], desc: '去最早' },
      { keys: [['Enter'], ['Space']], desc: '预览当前月份第一张' },
      { keys: [['1'], ['2'], ['3']], desc: '卡片大小：紧凑 / 适中 / 沉浸' },
    ],
  },
  {
    title: '重复检测',
    rows: [
      { keys: [['J'], ['↓']], desc: '下一个组' },
      { keys: [['K'], ['↑']], desc: '上一个组' },
      { keys: [['Enter']], desc: '展开 / 收起当前组' },
      { keys: [['L']], desc: '当前组保留按当前规则推荐的那张，其余标为待删' },
      { keys: [['C']], desc: '并排对比当前组' },
      { keys: [['PgUp'], ['PgDn']], desc: '并排对比里切换上一组 / 下一组' },
      { keys: [['Space']], desc: '并排对比里把当前焦点设为保留' },
      { keys: [['+'], ['-'], ['0']], desc: '并排对比缩放 / 复位' },
      { keys: [['Esc']], desc: '关闭对比或返回图库' },
    ],
  },
  {
    title: '通用',
    rows: [
      { keys: [['⇧', '/']], desc: '打开本快捷键总览' },
      { keys: [['Esc']], desc: '关闭本总览' },
    ],
  },
];

/**
 * 键位符号的英文 / 中文别名。
 *
 * 界面上写的是 `⌘`、`⇧` 这类符号，但用户搜索时会敲 `cmd`、`shift`、`空格`。
 * 不补别名的话，筛选框对「cmd + a」这类查询永远零结果。
 */
const KEY_ALIASES: Record<string, string> = {
  '⌘': 'cmd command',
  '⇧': 'shift',
  '⌥': 'option alt',
  '⌃': 'ctrl control',
  '⌫': 'delete backspace',
  Esc: 'escape',
  Space: 'space 空格',
  Enter: 'enter return',
  Tab: 'tab',
  PgUp: 'pgup pageup',
  PgDn: 'pgdn pagedown',
  '←': 'left',
  '→': 'right',
  '↑': 'up',
  '↓': 'down',
  Home: 'home',
  End: 'end',
};

/** 一行里的所有键位（含备选写法）拍平成一串，供搜索匹配；符号键位同时带上英文别名 */
const rowText = (row: ShortcutRow): string => {
  const keys = row.keys.flat();
  const aliases: string[] = [];
  for (const key of keys) {
    for (const [symbol, words] of Object.entries(KEY_ALIASES)) {
      if (key.includes(symbol)) aliases.push(words);
    }
  }
  return `${row.desc} ${keys.join(' ')} ${aliases.join(' ')}`.toLowerCase();
};

/**
 * 匹配规则：按空白拆成多个词，每个词都要命中（AND）。
 *
 * 与设置搜索保持同一套口径：输入「cmd 全选」能命中「⌘ A 全选当前视图」，
 * 而不是要求把整句写成一个连续子串。
 */
const matchesQuery = (row: ShortcutRow, tokens: string[]): boolean => {
  if (tokens.length === 0) return true;
  const text = rowText(row);
  return tokens.every((token) => text.includes(token));
};

const tokenize = (query: string): string[] =>
  query.trim().toLowerCase().split(/\s+/).filter(Boolean);

/** 按查询过滤分组；空查询返回完整清单（保持原引用语义的等价拷贝） */
export function filterShortcutGroups(query: string): ShortcutGroup[] {
  const tokens = tokenize(query);
  if (tokens.length === 0) return SHORTCUT_GROUPS;
  return SHORTCUT_GROUPS.map((group) => ({
    ...group,
    rows: group.rows.filter((row) => matchesQuery(row, tokens)),
  })).filter((group) => group.rows.length > 0);
}

/** 查询命中的快捷键行数（设置搜索用它决定是否给出「去快捷键页筛选」入口） */
export function countShortcutMatches(query: string): number {
  const tokens = tokenize(query);
  if (tokens.length === 0) return 0;
  let count = 0;
  for (const group of SHORTCUT_GROUPS) {
    for (const row of group.rows) {
      if (matchesQuery(row, tokens)) count += 1;
    }
  }
  return count;
}
