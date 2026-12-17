/**
 * 设置页搜索索引与匹配。
 *
 * 原先索引与匹配逻辑内嵌在 `SettingsView.tsx` 里：只能做「整句子串包含」，
 * 输入「备份 快照」或「beifen」都命中不了；也没有任何测试盯着「索引里的页签
 * 是否还存在」。拆到 lib 之后，匹配规则（多词 AND、拼音全拼 / 首字母）可单测，
 * 页签合法性由 `tests/unit/settingsSearch.test.ts` 守住。
 *
 * 搜索是「导航过滤」而不是「就地过滤」：命中项只负责把用户送到所在页，
 * 所以索引的粒度是「用户会找的那件事」，不是每个控件。
 */

import { buildPinyinIndex, isPinyinTerm, normalizePinyinQuery } from '@/lib/filter/pinyin';
import type { PinyinIndex } from '@/lib/filter/pinyin';
import type { SettingsTab } from './tabs';

export interface SettingsSearchEntry {
  tab: SettingsTab;
  label: string;
  meta: string;
  keywords: string;
}

/** 扁平检索表：让「搜索设置」直接命中某一项，而不是只匹配五个分栏名 */
export const SETTINGS_SEARCH_ENTRIES: SettingsSearchEntry[] = [
  {
    tab: 'general',
    label: '数据与备份',
    meta: '导入导出 · 快照 · 重连 · 日志',
    keywords:
      '数据 备份 快照 恢复 导入 导出 配置 路径 重连 操作日志 撤销 诊断包 脱敏 崩溃日志 来源 重扫',
  },
  {
    tab: 'general',
    label: 'AI 分析',
    meta: 'AI 接口 · API Key',
    keywords:
      'ai 分析 密钥 key 配置 openai 兼容 接口 联网 描述 标签 模型 deepseek 环境变量 密文 加密',
  },
  {
    tab: 'general',
    label: '缓存管理',
    meta: '缩略图 · AI 结果 · 运行缓存',
    keywords: '缓存 清理 清空 缩略图 ai 结果 运行缓存 网页 脚本 存储 空间 释放 占用 预算 损坏',
  },
  {
    tab: 'appearance',
    label: '主题模式',
    meta: '浅色 · 深色 · 跟随系统',
    keywords: '外观 主题 浅色 深色 暗黑 明亮 跟随系统 颜色 相纸 暖石墨 暗房',
  },
  {
    tab: 'appearance',
    label: '网格间距',
    meta: '舒适 · 紧凑',
    keywords: '网格 间距 留白 密度 紧凑 舒适 照片 大小 缝隙',
  },
  {
    tab: 'appearance',
    label: '减少透明度',
    meta: '玻璃材质 · 实色底',
    keywords: '透明度 减少透明度 玻璃 毛玻璃 材质 实色 对比度 辅助功能 降低透明度',
  },
  {
    tab: 'shortcuts',
    label: '快捷键',
    meta: '主视图 · 预览 · 播放',
    keywords: '快捷键 键盘 按键 组合键 操作 shift esc space 总览',
  },
  {
    tab: 'about',
    label: '版本与更新',
    meta: '检查 · 下载 · 安装',
    keywords: '关于 版本 更新 升级 检查 下载 安装 重启 发布 github 自动检查 发布页',
  },
  {
    tab: 'changelog',
    label: '更新日志',
    meta: '全部版本 · 逐版要点',
    keywords: '更新日志 更新记录 版本 变化 变更 历史 release changelog',
  },
  {
    tab: 'about',
    label: '功能与特色',
    meta: '主要功能 · 操作技巧',
    keywords: '功能 特色 技巧 介绍 隐私 联网 定位 承诺',
  },
];

interface IndexedEntry {
  entry: SettingsSearchEntry;
  haystack: string;
  pinyin: PinyinIndex;
}

let indexed: IndexedEntry[] | null = null;

const getIndex = (): IndexedEntry[] => {
  if (indexed) return indexed;
  indexed = SETTINGS_SEARCH_ENTRIES.map((entry) => {
    const haystack = `${entry.label} ${entry.meta} ${entry.keywords}`.toLowerCase();
    return { entry, haystack, pinyin: buildPinyinIndex(haystack) };
  });
  return indexed;
};

/** 单个词是否命中：原文子串优先；纯字母词再走拼音全拼 / 首字母 */
const matchesToken = (item: IndexedEntry, token: string): boolean => {
  if (item.haystack.includes(token)) return true;
  if (!isPinyinTerm(token)) return false;
  const query = normalizePinyinQuery(token);
  return item.pinyin.full.includes(query) || item.pinyin.initials.includes(query);
};

/**
 * 按查询返回命中的设置项。
 *
 * 空白把查询拆成多个词，每个词都必须命中（AND）—— 与快捷键筛选、图库搜索
 * 同一套口径。空查询返回空数组（调用方用 `trimmedQuery` 判断是否处于搜索态）。
 */
export function searchSettings(query: string): SettingsSearchEntry[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  return getIndex()
    .filter((item) => tokens.every((token) => matchesToken(item, token)))
    .map((item) => item.entry);
}
