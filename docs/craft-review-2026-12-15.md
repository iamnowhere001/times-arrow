# 工艺与界面细节复审 · 2026-12-15

> **最后更新**：2026-12-15 · **适用版本**：0.7.8
> **事实源**：`src/components/`、`electron/main/menu.cjs`、`src/lib/ui/sectionScroll.ts` 的当前实现，以及 2026-12-15 本机真实 Electron 的截图与 DOM 实测
> **本文不回答**：工程与架构的对抗性审查（→ [`critical-review-2026-12-11.md`](./critical-review-2026-12-11.md)）、展示与交互的第一轮审查（→ [`design-review-2026-12.md`](./design-review-2026-12.md)）、版本排期（→ [`ROADMAP.md`](../ROADMAP.md) §4）。

一轮以「用户看得见、摸得着的那一层」为对象的复审：**上两轮修过的设计，在实际启动的窗口里还成不成立**，
以及最近三个版本（v0.7.6–v0.7.8 的设置重排、详情面板重构、音频入列）有没有留下新的毛边。
沿用前两轮的规矩：每条发现附可复核证据，修了的有守卫或截图复核，没修的写清为什么留到下一批。

---

## 0. 结论

**三句话：**

1. **大头是对的，坏的是「一等状态」之外的分支。** 详情面板固定预览 + 分区导航、设置 sheet 的排序与搜索、空状态的三条承诺、QuickLook 的媒体镀铬，放在 1440×900 下都有明确的设计判断；但同一套组件换到「正文不足一屏」「侧栏 + 详情同时开在 960×640」时，出了一条看得见的错（导航灯亮错段落）和一处明显的空间挤压。
2. **品牌口径在文档里闭合了，在系统菜单里没闭合。** 界面、窗口标题、Finder 名称都是「显影」，但应用菜单里的应用名读的是 Electron 的 `app.name` —— 开发态是 `Electron`、打包后是 `PhotoMinder`，菜单会出现「关于 Electron」「退出 PhotoMinder」。
3. **「可读性」的规则写进了对比度测试，但被新代码绕过了两处。** 关于页的 Gatekeeper 放行说明与设置通用页的隐私承诺用了 `quaternary` / `tertiary` —— 前者按约定只能给禁用态与占位符；这两处都是要读的正文。

**评分（设计判断，非精确测量）：**

| 维度 | 现状 | 目标 | 主要差距 |
| --- | --- | --- | --- |
| 视觉语言一致性 | 8 | 9 | 令牌阶梯之外仍有 `text-xs` / `text-sm` 两条并行标尺（§3.2） |
| 状态正确性（新发现） | 7 | 9 | 分区导航在正文不足一屏时亮末段（已修）；窄窗布局没有让位规则（§3.1） |
| macOS 平台礼节 | 8 | 9 | 应用菜单的应用名不是显示名（已修）；其余菜单结构与快捷键总览对得上 |
| 可读性 / 无障碍 | 8 | 9 | 两处说明文字对比度低于 AA（已修）；设置搜索结果缺上下键（§3.3） |
| 文案与标点 | 8 | 9 | 半角省略号、「添加照片后解锁」孤字（已修） |
| 首屏与空状态 | 8 | 9 | 空库三要点、投放区成立；解锁提示换行后孤字（已修） |
| 长时间使用的手感 | 8 | 9 | 窄窗并排开两栏时主区只剩 336 px（§3.1） |

---

## 1. 方法与局限

- **真实 Electron 截图**：临时 `appData` + 确定性样张（`tests/e2e/helpers/workspace.mjs` 的同一套夹具），
  不碰本机数据目录。覆盖：1440×900 深浅两套 ×（网格、选中详情、设置五页签、设置搜索、
  QuickLook、重复照片、时光画廊、空库）、960×640 选中详情、1100 / 1024 / 1280 宽度下的主区实测。
- **DOM 实测**：详情分区导航的 `aria-current` 与正文 `scrollTop` / `scrollHeight` / `clientHeight`；
  各窗口宽度下的 `.main-content`、`aside`、`[data-testid="details-pane"]` 计算宽度。
- **静态扫描**：全仓字号工具类分布、中文文案里的半角标点与 `...`、`app.name` 的引用点。
- **代码阅读**：`menu.cjs`、`SettingsView`、`DetailsPane` / `DetailsSectionNav` / `sectionScroll.ts`、
  `AboutView`、`GeneralPanel`、`ViewSection`、`PreviewSection`。

> **局限（必须连结论一起引用）**：本机没有屏幕录制权限，Playwright 截图的**透明区域不可信** ——
> 窗口是透明底 + 系统 vibrancy，截图在侧栏 / 毛玻璃那块抓到的是窗口背后的合成内容（仓库里的视觉基线
> `tests/e2e/__screenshots__/visual.spec.mjs/grid-dark.png` 同样是花屏）。因此**本轮不对侧栏与玻璃材质观感下判断**，
> 侧栏的结论只来自 DOM 与代码；主内容区（不透明）的截图可信。也没在本轮重跑 8 个可用性脚本与性能计时（F89）。

---

## 2. 本轮已修（7 项）

| # | 发现 | 证据 | 修法 | 验证 |
| --- | --- | --- | --- | --- |
| 1 | **详情分区导航在正文不足一屏时错误点亮末段** | 选中 `city-001.png` 后面板刚打开：正文 `scrollTop = 0`，导航 `aria-current` 却在「AI 分析」；截图里下划线也在 AI 分析下。根因：`atBottom` 的算式 `scrollTop + clientHeight >= scrollHeight - 2` 在 `scrollHeight <= clientHeight`（内容放得下、根本没得滚）时恒真；挂载瞬间预览尚未撑开高度就会命中，之后内容变高但没有滚动事件再测量，高亮就锁在末段 | `sectionScroll.ts` 新增 `isScrolledToBottom()`：可滚动空间 ≤ 2px 直接返回 false，交回锚点判定；`DetailsSectionNav` 改用它 | 新增 2 条单测（不可滚动不算到底、600 / 700 边界）；DOM 实测「顶部 → 信息」「滚到底 → AI 分析」 |
| 2 | **应用菜单的应用名读 `app.name`，不是显示名** | `menu.cjs` 的 `const appName = app.name || '显影'`；e2e 启动实测 `app.name === 'Electron'`，打包产物为 `PhotoMinder` —— 菜单项出现「关于 Electron / 隐藏 Electron / 退出 Electron」 | `appName` 写死为 `'显影'`，注释说明 `CFBundleName` 不能改的原因 | `branding.test.ts` 新增断言：菜单源码含字面量且不再引用 `app.name` |
| 3 | **设置面板「设置」出现两次，且同高相邻** | 设置截图：左栏顶部 h1「设置」与右侧顶栏「设置」并排在同一条水平线上（2026-12-14 重排把顶栏从「设置 / 通用」改为「设置」之后残留的重复） | 去掉左栏 h1；搜索框直接贴顶（与 macOS 系统设置的左栏同构）；`page` 形态的拖拽区挂到搜索框容器 | 截图复核：只剩顶栏一处「设置」，左栏从搜索框开始 |
| 4 | **关于页的 Gatekeeper 放行说明用了 `quaternary`** | `AboutView.tsx` 页脚（「最近检查」+「更新包未签名、未公证……右键选择『打开』」）是 `text-quaternary`（浅色对比度约 2.5:1，按对比度测试约定仅限禁用态 / 占位符） | 改 `--text-secondary`（浅色 4.56:1 / 深色 7.29:1），加 `text-pretty` | `npm run check`（对比度测试仍在） |
| 5 | **设置通用页的隐私承诺用了 `tertiary`，尾行孤字只剩「求。」** | 截图与 `GeneralPanel.tsx` 页脚 | 改 `--text-secondary` + `text-pretty` | 截图 / 静态 |
| 6 | **空库时侧栏解锁提示断在词中间** | `ViewSection.tsx`：「添加照片后解锁：按地点 · 人像 · 连拍挑选」在 196px 内容宽里被折成「连拍挑 / 选」 | 拆成两行：第一行「添加照片后解锁」，第二行三项（整项一行放得下） | 代码 + 宽度核算 |
| 7 | **用户可见文案里的半角省略号** | `AnalyzePanel.tsx`「分析中...」、`RenameModal.tsx`「正则表达式... / 要查找的文本... / （支持 $1, $2...）」 | 统一为中文省略号「…」 | 文案扫描归零（该模式） |

---

## 3. 未修：留给下一批的发现

### 3.1 窄窗没有让位规则，侧栏 + 详情同时开会把网格挤成一条（P1，需拍板）

**实测（详情面板打开、1440 起的同一个库，`sidebarWidth = 244`、`detailsPaneWidth = 380`）：**

| 窗口内容宽 | `.main-content` 宽 | 网格可见列数（目测） |
| --- | --- | --- |
| 1440 | 816 | 3 |
| 1280 | 656 | 2–3 |
| 1100 | 476 | 2 |
| 1024 | 400 | 2 |
| 960 | **336** | 约 1–2（截图 `w960` 与 960×640 选中态截图一致） |

**问题**：窗口 960×640 时（`window.cjs` 的最小尺寸，也是 §6.1 的验收尺寸「无裁切——通过」），
选中一张照片同时开侧栏与详情后，主区只剩 336 px（窗口宽的 35%）；顶部情境条里的批量动作（全选 / 挑片 /
收藏 / 加入相簿 / 重命名 / 移动到 / 导出 / 删除）只露出一部分，其余折进溢出菜单；网格只能放 1–2 张。
「无裁切」成立，但「用起来顺手」不成立。macOS 的原生应用（访达 / 邮件 / 照片）在窄窗会让侧栏或检查器让位，
而不是三栏平分一个 960 的窗口。

**可选方案（各有取舍，未擅自实施）：**

| 方案 | 做法 | 优点 | 代价 |
| --- | --- | --- | --- |
| **A（推荐）** 窄窗侧栏让位 | 窗口宽不足以同时容纳「侧栏 + 详情 + 最小网格 520px」时，侧栏自动收起（**派生状态，不写回偏好**）；详情关闭或窗口变宽后自动恢复。窄窗下点「显示侧栏」= 收起详情并显示侧栏（开关按钮的语义仍是「点一下看到侧栏」） | 改动集中在布局层；960 时主区回到 580 px；偏好不被隐式改写 | 侧栏的可见性要由 `leftPaneOpen` 变为派生值；Toolbar / 菜单 / Sidebar 三处按钮要共用同一个动作，否则会出现「点了没反应」 |
| B 详情面板改覆盖式抽屉 | 窄窗下详情不占布局宽度，浮在主区右侧（只在网格区之上，不盖顶栏与情境条） | 网格宽度不受影响 | 面板会盖住已选照片与右侧控件；需要把 `DetailsPane` 移进 `main` 内的网格容器，动结构 |
| C 提高最小窗宽到 ~1080 | 调 `window.cjs` 的 `minWidth` | 一行改动 | 放弃 §6.1 的 960×640 验收尺寸；小屏用户被挡在外面 |
| D 不处理 | — | — | 最小尺寸下并排开两栏不可用 |

**建议**：先 A（同时把 B 留作后续「重点看一张」的演进）。A 需要一个布局域的派生 hook（订阅 `windowWidth`、读
`sidebarWidth / detailsPaneWidth / leftPaneOpen / detailsPaneOpen`），并让 `Toolbar.tsx`、菜单的
`toggle-sidebar` 与 `Sidebar.tsx` 的宽度都消费它；`e2e` 补一条 960×640 的断言（主区 ≥ 560 或侧栏折叠）。

### 3.2 字号有两套并行标尺（P2，减债）

**证据**：设计审查（P2-1）用棘轮把 `text-[Npx]` 收到 5 处 / 4 种，并建了 6 级令牌（`text-micro / caption / body / title / display-sm / display`）。
但 Tailwind 默认工具类仍被大量使用：

```text
text-xs（12px）：263 处 / 54 个文件
text-sm（14px）：111 处 / 36 个文件
```

`text-caption` 也是 12px，`text-body` 是 13px —— `text-xs` 与 `text-caption` 名义不同、实际同值，
`text-sm` 则完全在 6 级阶梯之外。结果是「同一角色在不同页面分别用 12px 令牌 / 12px 默认类 / 14px 默认类」：
关于页里承诺说明是 `text-micro`、隐私说明是 `text-xs`、功能说明又是 `text-xs`（`AboutView.tsx`）。

**建议**：先定一件事 —— 6 级阶梯里要不要 14px 档（`body` 是 13、`title` 是 17）；定了之后在一个减债批里批量迁移
（`text-xs → text-caption`、`text-sm → 新令牌或 text-body`），并在 `designTokens.test.ts` 加一条只降不升的棘轮
（当前 374 处）防止新代码继续分流。不在本轮做：这是全仓批量替换，必须和视觉基线一起改，不该夹在审查修补里。

### 3.3 设置搜索结果没有键盘上下（P2，可访问性）

**证据**：`SettingsView.tsx` 的 `handleNavKeyDown` 开头 `if (trimmedQuery) return;` —— 非搜索态支持
`↑ / ↓ / Home / End` 在页签间移动，搜索态时同一处理函数直接返回，结果列表只能用 Tab 逐个走。
顶栏搜索已有键盘建议（`Toolbar.tsx` 的 `ArrowUp/Down/Enter`），两处交互不一致。

**建议**：搜索态沿用同一函数：`↑ / ↓` 在结果按钮间移动焦点并循环，`Home / End` 到首尾；输入框里按 `Enter`
跳到第一条结果。成本低，可与 §3.1 或下一次「礼节」批次一起做。

### 3.4 观察项：e2e 入口下的版本号显示为 Electron 版本（非产品缺陷）

用 `tests/e2e/launch.cjs` 启动（入口是 JS 文件而不是项目目录）时，`app.getVersion()` 取不到项目
`package.json`，返回 Electron 自己的版本 —— 设置页底栏会显示「显影 45.7.0」（截图可见）。正常
`electron .` 与打包产物显示 `0.7.8`。不影响用户；只影响 e2e 截图里的版本字样（当前视觉基线不含设置页）。
若以后把设置页加进视觉基线，需要在 `launch.cjs` 里或通过测试配置把版本号钉住。

### 3.5 同日收口补记（2026-12-15 后续批次）

上面 §3.1–§3.3 的三条已在同日后续批次落地，本文件保留原审查结论作为快照，状态以这里为准：

- **§3.1 窄窗让位**：采用方案 A，偏好与可见性分离（ADR-037）。`resolveEffectiveLayout()` 按「侧栏 + 详情 + 最小网格 520px」派生；960×640 下主区回到 580px，点「显示侧边栏」先收起详情。守卫：`tests/unit/effectiveLayout.test.ts` + `main-flows.spec.mjs` 的 960×640 用例。
- **§3.2 字号双轨**：新增 `--text-body-lg: 14px`，`text-xs` / `text-sm` 全量迁入令牌阶梯（ADR-038）；同时发现并修掉未分层旧 `.text-caption { font-size: 13px }` 把 12px 令牌压成 13px、与 `text-body` 撞档的问题。守卫：`designTokens.test.ts` 棘轮归零 + 视觉基线六张不变。
- **§3.3 设置搜索键盘**：搜索态沿用同一处理函数，`↑/↓/Home/End` 在结果间循环、输入框 `Enter` 跳第一条；纯逻辑在 `src/lib/ui/searchResultNav.ts`，守卫：`tests/unit/searchResultNav.test.ts`。

---

## 4. 看过、确认健康，未动

- **QuickLook**：深色固定镀铬、居中照片、底部工具栏与进度位；媒体上层的半透明白是「与照片内容无关」的正确用法。
- **设置 sheet**：860×640 居中、打开后主图库保持原样；左侧导航分组（应用 / 信息）、底部版本、
  页内卡片都在同一档圆角与阴影上；搜索为空时给出「试试：备份、缓存、主题、密钥」的出口。
- **空状态**：照片叠放插画、投放区、底部三条承诺（不改动原文件 / 删除进系统回收站 / 全部本地不联网），
  与首启向导「三屏封顶」的说明一致。
- **重复照片整页**：组列表、阈值、并排对比入口在 1440 下层级清楚；整页视图不渲染侧栏的规则在 DOM 上成立。
- **详情面板预览**：文件名可改、路径是通往 Finder 的按钮且带完整 `title`；「导出与压缩」默认关闭且不给彩色，
  与「彩色只给当前选择与结论」相合。导出开关副标题在开启态切到 `--accent-cyan`（见 §3 之外的备忘：
  与全站「彩色只给选中 / 结论」一致，保留）。
- **菜单结构**：应用 → 文件 → 编辑 → 显示 → 窗口 → 帮助，含「服务 / 隐藏其他 / 全部显示」；本地化标题与
  `ShortcutsContent` 对齐（除 §2 #2 的应用名外）。

---

## 5. 变更同步

- 代码：`src/lib/ui/sectionScroll.ts`、`src/components/detail/DetailsSectionNav.tsx`、
  `electron/main/menu.cjs`、`src/components/settings/SettingsView.tsx`、`src/components/settings/GeneralPanel.tsx`、
  `src/components/about/AboutView.tsx`、`src/components/layout/sidebar/ViewSection.tsx`、
  `src/components/detail/AnalyzePanel.tsx`、`src/components/modal/RenameModal.tsx`。
- 测试：`tests/unit/sectionScroll.test.ts`（+2）、`tests/unit/branding.test.ts`（+1）。
- 文档：本文件 + [`docs/README.md`](./README.md) 目录；`CHANGELOG.md` 的 `[Unreleased]` 条目。
- 视觉基线：已重跑 `npx playwright test tests/e2e/visual.spec.mjs --update-snapshots`（2/2 通过，6 张）。
  分区高亮那一小块的像素变化低于 1% 阈值，基线文件未改写；该回归由 `sectionScroll.test.ts` 的纯函数用例守。
