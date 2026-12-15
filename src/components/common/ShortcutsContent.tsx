import React from 'react';

/**
 * 快捷键分组内容：弹层（ShortcutsOverlay）与「设置 · 快捷键」页共用同一份数据与渲染。
 * 纯展示层，不接管任何逻辑；数据与 README「快捷键」一节保持一致。
 */

/** 单个键位徽标，沿用全局 .kbd 样式，多键组合用 + 连接 */
const Key = ({ children }: { children: React.ReactNode }) => <kbd className="kbd">{children}</kbd>;

type ShortcutRow = { keys: string[]; desc: string };
type ShortcutGroup = { title: string; rows: ShortcutRow[] };

const GROUPS: ShortcutGroup[] = [
  {
    title: '主视图',
    rows: [
      { keys: ['⌘', 'A'], desc: '全选当前视图' },
      { keys: ['⌘', 'F'], desc: '聚焦搜索框' },
      { keys: ['⌘', '⇧', 'F'], desc: '批量收藏 / 取消收藏' },
      { keys: ['C'], desc: '进入挑片（逐张过片）' },
      { keys: ['⌘', 'O'], desc: '导入图片 / 文件夹' },
      { keys: ['Space'], desc: '打开预览' },
      { keys: ['←', '→', '↑', '↓'], desc: '移动单张选择' },
      { keys: ['Home', 'End'], desc: '跳到第一张 / 最后一张' },
      { keys: ['⇧', '点击'], desc: '连选区间' },
      { keys: ['⌘', '点击'], desc: '加选 / 减选单张' },
      { keys: ['⌘', 'Z'], desc: '撤销上一次文件操作（输入框内为文本撤销）' },
      { keys: ['⌥', '⌘', 'Z'], desc: '撤销上一次文件操作（显式入口）' },
      { keys: ['⌘', '⌫', 'Delete'], desc: '删除选中项' },
      { keys: ['Esc'], desc: '关闭菜单 / 清除选择' },
    ],
  },
  {
    title: '视图与菜单',
    rows: [
      { keys: ['⌃', '⌘', 'S'], desc: '显示 / 隐藏侧栏' },
      { keys: ['⌘', 'I'], desc: '显示 / 隐藏详情面板' },
      { keys: ['⌘', '+'], desc: '放大网格' },
      { keys: ['⌘', '−'], desc: '缩小网格' },
      { keys: ['⌘', '0'], desc: '网格恢复实际大小' },
      { keys: ['⌘', ','], desc: '打开设置' },
      { keys: ['⌘', '⇧', 'D'], desc: '数据与备份（配置 / 重连 / 日志 / 备份）' },
    ],
  },
  {
    title: '预览（QuickLook）',
    rows: [
      { keys: ['→', 'PgDn'], desc: '下一张' },
      { keys: ['←', 'H', 'PgUp'], desc: '上一张' },
      { keys: ['+', '-'], desc: '放大 / 缩小（滚轮亦可）' },
      { keys: ['0'], desc: '重置缩放与旋转' },
      { keys: ['R'], desc: '顺时针旋转（⇧R 逆时针）' },
      { keys: ['F'], desc: '收藏 / 取消收藏' },
      { keys: ['Space'], desc: '图片：幻灯片播放 / 暂停' },
      { keys: ['Tab'], desc: '显示隐藏的控制条' },
      { keys: ['Esc', 'Q'], desc: '关闭预览' },
    ],
  },
  {
    title: '挑片模式',
    rows: [
      { keys: ['←', '→'], desc: '上一张 / 下一张' },
      { keys: ['F'], desc: '收藏 / 取消收藏' },
      { keys: ['X'], desc: '标记待删并前进' },
      { keys: ['Z'], desc: '撤销当前待删标记' },
      { keys: ['⌘', '⌫'], desc: '删除全部标记' },
      { keys: ['Esc'], desc: '退出挑片' },
    ],
  },
  {
    title: '视频播放',
    rows: [
      { keys: ['Space', 'K'], desc: '播放 / 暂停' },
      { keys: ['J'], desc: '快退 10 秒' },
      { keys: ['L'], desc: '快进 10 秒' },
      { keys: ['↑', '↓'], desc: '音量增减' },
      { keys: ['M'], desc: '静音切换' },
      { keys: ['双击画面'], desc: '全屏 / 退出全屏' },
    ],
  },
  {
    title: '按地点',
    rows: [
      { keys: ['方向键'], desc: '平移地图' },
      { keys: ['+', '-', '0'], desc: '缩放 / 复位视野' },
      { keys: ['PgUp', 'PgDn'], desc: '选择上一个 / 下一个地点' },
      { keys: ['Home', 'End'], desc: '选择首个 / 末个地点' },
      { keys: ['Enter'], desc: '查看当前地点照片' },
    ],
  },
  {
    title: '重复检测',
    rows: [{ keys: ['Esc'], desc: '返回图库' }],
  },
  {
    title: '通用',
    rows: [
      { keys: ['⇧', '/'], desc: '打开本快捷键总览' },
      { keys: ['Esc'], desc: '关闭本总览' },
    ],
  },
];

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
        rows: group.rows.filter(
          (row) =>
            row.desc.toLowerCase().includes(keyword) ||
            row.keys.join(' ').toLowerCase().includes(keyword)
        ),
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
                  {r.keys.map((k, n) => (
                    <React.Fragment key={n}>
                      {n > 0 && <span className="text-[var(--text-quaternary)]">+</span>}
                      <Key>{k}</Key>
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
