# 更新日志独立页签

> 目标版本：v0.7.x（未发布） ｜ 规模：S ｜ 依赖：无
> 来源：2026-12-11 北洛直接交办「把关于里的更新记录拆成单独的更新日志」；不写入 `ROADMAP.md` §10 的任务状态。

## 目标

- 「设置 · 关于」里按时间线铺开的「更新记录」从关于页移除，改由侧栏独立的「更新日志」页签承载。
- 更新日志按版本倒序列出全部记录：当前版本一眼可见，其余版本逐条展开查看。
- 关于页保留一个通向更新日志的入口，不丢用户的去路。

## 改动面（白名单）

- `src/lib/about/aboutContent.ts` —— 版本记录从关于内容里移出
- `src/lib/about/changelogContent.ts` —— 新增：版本记录的唯一静态数据源
- `src/components/about/AboutView.tsx` —— 移除更新记录时间线，加入跳转入口
- `src/components/about/ChangelogView.tsx` —— 新增：可展开的版本列表
- `src/components/settings/SettingsView.tsx` —— 新增页签、搜索项与渲染分支
- `src/types/global.d.ts` —— 设置落点联合类型同步
- `tests/unit/aboutContent.test.ts` —— 版本号护栏指向新数据源，增加关于 / 日志分工守卫
- `tests/unit/aboutUpdateFlow.test.ts` —— 关于页入口与页签渲染守卫
- `docs/tasks/README.md` —— 任务索引

## 开工必读

- `AGENTS.md` §4.7 / §5：设计令牌、唯一入口、任务收口
- `src/components/about/AboutView.tsx`：现有更新记录的呈现与关于页结构

## 不变量 / 禁区

- 不新增 IPC、不改版本号、不引入网络请求、不改数据模型（见 `AGENTS.md` §9）。
- 版本静态数据仍只有一份；关于页与更新日志不得各自维护一份列表。
- 保留「第一条记录 = package.json 版本」的发布护栏。
- 不做旧版本回滚：当前应用没有旧安装包与回滚链路，不能放一个点不动的按钮。
- 不改 `ROADMAP.md` 的版本主题与优先级。

## 验证

```bash
npm run test:unit -- about
npm run check
```

## 验收信号

- [ ] 打开「设置」，侧栏出现「更新日志」，位于「关于」上方；点击后标题为「更新日志」，列出全部版本。
- [ ] 当前版本带「当前版本」标记且默认展开，其余版本点击展开 / 收起，键盘可操作。
- [ ] 「设置 · 关于」不再出现逐版的更新记录时间线，但有一个「查看更新日志」按钮能落到新页签。
- [ ] 搜索「更新日志」能直接落到新页签；「更新记录」仍命中关于页入口。
- [ ] `npm run check` 全绿。

## 收尾

- 文档同步：`docs/tasks/README.md` 索引；交付事实留在 CHANGELOG 的未发布段（发布时再写，本任务不改版本号）。
