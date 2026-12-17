import React from 'react';

/**
 * 快捷键分组内容：弹层（ShortcutsOverlay）与「设置 · 快捷键」页共用同一份数据与渲染。
 * 纯展示层，不接管任何逻辑；数据与 README「快捷键」一节保持一致。
 */

/** 单个键位徽标，沿用全局 .kbd 样式，同一组合键内的键用 + 连接 */
const Key = ({ children }: { children: React.ReactNode }) => <kbd className="kbd">{children}</kbd>;

/**
 * 一行快捷键。
 *
 * `keys` 是「几种写法」的列表，内层数组是一组必须一起按下的键。
 * 早先只有一层数组、一律用 `+` 连接，于是「任一即可」被画成了「同时按下」：
 * 删除键显示成 `⌘ + ⌫ + Delete`，上一张显示成 `← + H + PgUp`，读起来是错的。
 * 现在外层用 `/`（任选其一），内层才用 `+`（组合键）。
 */
type ShortcutRow = { keys: string[][]; desc: string };
type ShortcutGroup = { title: string; rows: ShortcutRow[] };

/** 组合键写作一个整体（如 `⌘+`）：符号键单独成徽标时会被误读成三个键 */
const GROUPS: ShortcutGroup[] = [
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
      { keys: [['↑'], ['↓']], desc: '音量增减' },
      { keys: [['M']], desc: '静音切换' },
      { keys: [['双击画面']], desc: '全屏 / 退出全屏' },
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

/** 一行里的所有键位（含备选写法）拍平成一串，供搜索匹配 */
const rowText = (row: ShortcutRow): string =>
  `${row.desc} ${row.keys.flat().join(' ')}`.toLowerCase();

/**
 * 设置页里可带一段说明；弹层沿用原来的紧凑排版。
 * `query` 只给设置页的筛选框用：按说明文字或键位匹配，空字符串时保持原有完整列表。
 */
const ShortcutsContent: React.FC<{ compact?: boolean; query?: string }> = ({
  compact = false,
  query = '',
}) => {
  const keyword = query.trim().toLowerCase();
  const groups = keyword
    ? GROUPS.map((group) => ({
        ...group,
        rows: group.rows.filter((row) => rowText(row).includes(keyword)),
      })).filter((group) => group.rows.length > 0)
    : GROUPS;

  if (groups.length === 0) {
    return (
      <p className="py-10 text-center text-caption leading-relaxed text-[var(--text-quaternary)]">
        没有匹配「{query.trim()}」的快捷键
      </p>
    );
  }

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-4">
      {groups.map((g) => (
        <section key={g.title} className="min-w-0">
          <h3 className="text-micro font-semibold uppercase tracking-wider text-[var(--text-tertiary)] mb-1.5">
            {g.title}
          </h3>
          <div>
            {g.rows.map((r, i) => (
              <div
                key={i}
                className={`flex items-center justify-between gap-6 border-b border-[var(--border-subtle)] last:border-0 ${
                  compact ? 'py-2.5' : 'py-2'
                }`}
              >
                <span className="text-body text-[var(--text-secondary)]">{r.desc}</span>
                <span className="flex items-center gap-1 shrink-0">
                  {r.keys.map((combo, c) => (
                    <React.Fragment key={c}>
                      {/* 备选写法之间用 /：`← / H / PgUp` 才是「任选一个」 */}
                      {c > 0 && <span className="text-[var(--text-quaternary)]">/</span>}
                      {combo.map((k, n) => (
                        <React.Fragment key={n}>
                          {n > 0 && <span className="text-[var(--text-quaternary)]">+</span>}
                          <Key>{k}</Key>
                        </React.Fragment>
                      ))}
                    </React.Fragment>
                  ))}
                </span>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
};

export default ShortcutsContent;
