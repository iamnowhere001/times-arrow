# 关键决策（ADR）

> **最后更新**：2026-11-30 · **适用版本**：0.6.8
> **事实源**：各条 ADR 的「守卫」列指向的测试文件
>
> 记录「为什么是现在这样」，避免后续 agent 在不知道约束的情况下推翻既有取舍。
> 每条包含：决策、理由、后果、守卫。**决策变更时先改这里，再改代码。**

---

## 索引

| 编号 | 决策 | 状态 | 守卫 |
| --- | --- | --- | --- |
| ADR-001 | 个人自用、纯本地优先 | ✅ 生效 | 代码审查 / 依赖审查 |
| ADR-002 | 品牌双轨：显示名「显影」（原「时光画框」），标识保留 `PhotoMinder` | ✅ 生效 | `branding.test.ts` |
| ADR-003 | 持久化主键用内容指纹 `fileId`，不用路径 | ✅ 生效 | 迁移守卫 / 数据资产测试 |
| ADR-004 | 会话级路径授权，只有 6 个入口能产生授权 | ✅ 生效 | `ipc-security.test.cjs` |
| ADR-005 | 沙箱默认开启 + CSP 唯一定义 + 读取前体积闸门 | ✅ 生效 | `ipc-security.test.cjs` / 冒烟 |
| ADR-006 | dHash 只保留一份 CommonJS 实现，构建期转换给渲染层 | ✅ 生效 | `dhash.test.ts` |
| ADR-007 | AI 密钥只在主进程，读取只回掩码 | ✅ 生效 | `ai-config-privacy.test.cjs` |
| ADR-008 | 分层依赖 + 棘轮基线 | ✅ 生效 | `layering.test.cjs` |
| ADR-009 | 文档单一事实源，数字不写死 | ✅ 生效 | `docsConsistency.test.ts` |
| ADR-010 | 主进程按域模块化，`main.js` 只做组合根 | 🔶 进行中 | `ipc-contract.test.cjs` |
| ADR-011 | 明确不做：CI、签名公证、云同步、静默安装 | ✅ 生效 | 产品边界 |
| ADR-012 | 人脸模型不进 DMG，首次使用按需下载；前后处理与聚类自实现 | ✅ 生效 | `face-algorithms.test.cjs` |
| ADR-013 | 核心主线优先于 AI：浏览 → 去重 → 重命名 → 可托付 | ✅ 生效 | `ROADMAP.md` §4 / `aboutContent.test.ts` |

---

## ADR-001 · 个人自用、纯本地优先

**决策**：产品定位是维护者个人自用的 macOS 本地照片整理工作台，不对外分发。
除用户显式触发的 AI 分析、可关闭的更新检查、人像页首次使用的模型下载外，不引入任何网络能力。

**理由**：个人自用意味着不需要账号、遥测、云同步、多端协作；把复杂度留给真正影响「不丢数据」的地方。

**后果**：不接第三方 SDK、不上报、不拉远程配置；新增依赖前先问是否破坏纯本地与 DMG 体积。

---

## ADR-002 · 品牌双轨

**决策**：用户看得见的名字统一为「显影」（副标题「本地照片整理工作台」）；
`productName` / `appId` / 数据目录 / DMG 文件名 / 导出文件的 `payload.app` 一律保留 `PhotoMinder`。

具体拆分（2026-11-21 起）：

| 面向 | 取值 | 落点 |
| --- | --- | --- |
| 界面文案、窗口标题、导出对话框 | 显影 | `index.html`、`Sidebar.tsx`、`data-assets.cjs` |
| Finder / Dock 下的名字 | 显影 | `mac.extendInfo.CFBundleDisplayName`（**只这一处**） |
| `.app` 文件名、DMG 文件名、升级身份 | PhotoMinder | `productName` / `appId` |
| Helper 进程名 | PhotoMinder | `CFBundleName`（**不要覆盖**） |
| 数据目录 | PhotoMinder（钉死） | `electron/main.js` 的 `app.setPath('userData', ...)` |
| 导出格式标识 | PhotoMinder | `payload.app` |

**理由**：`CFBundleDisplayName` 一改，Electron 的 `app.name` 就跟着变中文，`userData`
默认会迁到 `Application Support/显影/`，现有收藏 / 标签 / 相簿全部失联。
把 `userData` 显式钉死之后，「显示什么名字」与「数据存哪里」不再耦合，
这才敢把 Finder 里的名字也换成中文。改 `payload.app` 则会切断旧备份的导入链路。

**`CFBundleName` 是雷区**：Electron 用它拼 Helper 进程名（`<CFBundleName> Helper.app`）。
2026-11-21 实测把它也改成「时光画框」后，应用启动直接
`FATAL: electron_main_delegate_mac.mm:66 Unable to find helper app` 崩溃 ——
磁盘上只有 `PhotoMinder Helper.app`。所以中文名只写 `CFBundleDisplayName`，
系统菜单栏的应用名仍沿用英文，属受控例外。

**后果**：`.app` 文件名与 DMG 文件名仍是英文（`PhotoMinder.app`、`PhotoMinder-x.y.z-arm64.dmg`），
这是受控例外 —— 终端路径与更新清单都依赖它稳定。

**更名记录（2026-11-30）**：显示名由「时光画框」改为「显影」，走的是最轻的那一档 ——
只改 `CFBundleDisplayName` 与界面 / 对话框文案。`productName` / `appId` / `.app` 文件名 /
DMG 文件名 / `payload.app` / 数据目录一律不动，所以不需要任何迁移，历史备份照常导入。
换名的理由是「画框」暗示装框展示，而这款工具真正在做的是把散在硬盘里的影像**显出来**；
「显影」本身是暗房术语，与库内已有的暗房色板、时光画廊、离线地图共用一套语汇。
下面那段 `CFBundleName` 雷区里写的「时光画框」是 2026-11-21 当时的实测记录，按事实保留。

**守卫**：`tests/unit/branding.test.ts` 断言显示名、`productName` / `appId`、
`userData` 钉死位置、`CFBundleName` 未被覆盖、以及图标单一源。

---

## ADR-003 · 内容指纹做持久化主键

**决策**：`Photo.fileId = sha256(size + 头尾各 64KB) 截 128 bit`，收藏 / 标签 / 时间修正 / 智能相簿 / AI 结果都按 `fileId` 记录。
`Photo.id` 只做会话内唯一 id，不用于持久化。

**理由**：文件重命名、移动、删除后重新导入，标注仍能续上；按路径记录会在改名 / 挪目录后全部失联。

**后果**：需要迁移器把旧路径键换算成指纹；不可达记录进 `orphans`，供「路径重连」使用。
不要重新引入 `rekeyPathData` / `dropPathData` 那条补丁链。

**守卫**：`migration-version-guard.test.cjs`、`data-assets.test.cjs`。

---

## ADR-004 · 会话级路径授权

**决策**：主进程维护会话级 `authorizedRoots` / `authorizedFiles`。
只有 6 个入口能产生授权：导入对话框、选择目录、扫描目录、监听目录、路径探测、拖放授权。
任何接收渲染层路径的 IPC handler 入口必须 `isPathAuthorized()`；`pm://` 每次请求都校验，未授权 403。

**理由**：渲染进程可能加载被当作图片的内容（如 SVG），必须假设它能构造请求但不能越权。
「隐式信任」的入口每多一个，安全边界就薄一层。

**后果**：新增路径类 IPC 必须走授权入口，不能为了「方便」加白名单。

**守卫**：`ipc-security.test.cjs`（未授权拒绝、六条链路、体积闸门）。

---

## ADR-005 · 沙箱 + CSP + 体积闸门

**决策**：沙箱默认开启，仅未打包且显式 `PHOTOMINDER_DISABLE_SANDBOX=1` 时关闭；
CSP 唯一定义在 `electron/lib/csp.cjs`，响应头与构建期 `<meta>` 共用；
读取体积闸门放在读取之前（`read-file` 64MB、`ai-analyze` 20MB）。

**理由**：Electron 默认配置偏松；这三项是内容级攻击与内存耗尽的主要收敛点。

**后果**：打包产物永远强制开启沙箱；新增读取入口先 `stat` 再决定是否读。

**守卫**：`ipc-security.test.cjs`、Electron 冒烟（CSP 违规 0）。

---

## ADR-006 · dHash 单一实现

**决策**：算法本体只在 `electron/lib/dhash.cjs`；渲染层通过 Vite 插件在 dev 期做 CJS→ESM 机械转换，构建期用 rolldown 自带互操作。
渲染层只在主进程解不了时降级使用。

**理由**：同一算法两份实现必然漂移；主进程是 CommonJS，渲染层是 ESM，直接共享需要构建期处理。
插件只搬壳，不含算法知识；导出键名由 Node 直接 `require` 得到，避免声明与实现漂移。

**后果**：不要复制算法到 `src/`；改算法只改一处并跑跨入口一致性测试。

**守卫**：`tests/unit/dhash.test.ts`。

---

## ADR-007 · AI 密钥只在主进程

**决策**：密钥由主进程读取本机明文配置（`ai-config.json`）并代理请求；
`ai-config-get` 只返回 `hasApiKey` + 尾号掩码，渲染层可以写入新密钥但读不回旧值；
导出配置不包含密钥；日志与错误信息不出现明文。

**理由**：渲染进程是攻击面更大的一侧；即使被攻破，也不应直接拿到长期密钥。
明文落盘是「个人自用、单机本地」定位下的既定取舍（[`ROADMAP.md`](../ROADMAP.md) §10.5 X1），不是遗漏。

**后果**：设置弹窗只能显示掩码；新增 AI 能力必须经主进程。

**守卫**：`ai-config-privacy.test.cjs`。

---

## ADR-008 · 分层依赖 + 棘轮基线

**决策**：用静态测试把「谁可以 import 谁」变成可执行断言；
无法一次清零的历史违规用「基线 + 只降不升」的棘轮管理。

**理由**：口头约定会漂移；一次性大重构风险高。棘轮让债务可见、可还、不可新增。

**后果**：新增文件不在基线内，出现即失败；修完一处要下调基线并记录日期。

**守卫**：`layering.test.cjs`。

---

## ADR-009 · 文档单一事实源

**决策**：同一事实只允许一个地方说「算数」：
版本号认 `package.json`，任务状态认 `ROADMAP.md` §10，方向认 `ROADMAP.md` §4，已交付认 `CHANGELOG.md`，技术结论认 `docs/archive/CODE_REVIEW.md`，架构认 `docs/architecture.md`。
测试数量、文件行数等易漂移数字不写进文档正文，以命令输出为准。

**理由**：agent coding 最怕「四份文档互相矛盾」，模型会随机选一份执行。
把事实源固定下来，冲突时才有裁决顺序。

**后果**：历史快照保留原文并标注时间；新增文档先登记到 `docs/README.md`。

**守卫**：`tests/unit/docsConsistency.test.ts`（版本一致、链接可解析、模块清单不遗漏）。

---

## ADR-010 · 主进程按域模块化

**决策**：`electron/main.js` 只做组合根（窗口 / 菜单 / 协议 / IPC 注册 / 生命周期）；
领域逻辑放 `electron/main/*.cjs`；基础设施放 `electron/lib/*.cjs`。
模块不得反向 `require` 入口。

**理由**：单文件承载全部 IPC 与文件操作会让启动路径难以测试、改动互相牵连。

**后果**：继续按域拆分（见 `docs/architecture.md` §7），每次行为零变化、单独提交。

**守卫**：`layering.test.cjs`（主进程无反向依赖）、`ipc-contract.test.cjs`。

---

## ADR-011 · 明确不做

| 事项 | 理由 |
| --- | --- |
| CI | 个人自用 + 本机环境限制；用 `npm run verify` 一条命令替代 |
| 签名 / 公证 | 不对外分发；ad-hoc 签名只为让瘦身后的包能被系统加载，不做 Developer ID 与公证 |
| 静默自动安装 | 更新可自动下载 + 校验，但**替换必须用户显式点「安装并重启」**；不后台偷偷替换正在运行的应用 |
| 云同步 / 账号 / 协作 | 与纯本地定位冲突 |
| 遥测 / 崩溃上报 | 隐私承诺；崩溃日志只留本机 |
| 视频转码 / 图片编辑 | 系统工具已够用，依赖与体积不划算 |

**更新的落地方式（2026-11-30 补充）**：Release 同时发布 DMG 与 `.app.zip`；主进程下载 zip 后校验
SHA256（来自 GitHub `asset.digest` 或随包上传的 `SHA256SUMS.txt`），校验通过后由用户点「安装并重启」。
真正的替换由一个脱离父进程的 shell helper 完成：等主进程退出 → 备份旧 app → 放入新 app → 重新打开；
失败回滚并把原因写进 `userData/update-helper-error.txt`，下次启动在界面上反馈。

不选 `electron-updater`：它在 macOS 走 Squirrel.Mac，要求 Developer ID 签名，与 `identity: null` 冲突。
不选 Sparkle：要引入 framework 与 appcast，工程量和产物体积都不划算。自研 helper 不联网、不签名、
不增加运行时依赖，且复用已有的 GitHub Release 检查链路。macOS 不允许替换运行中的应用 bundle，
所以「退出 → 替换 → 重启」这一步无法省掉，只能自动化到用户无感。

---

## ADR-012 · 人像：模型不进 DMG、前后处理自实现

**决策**：人脸识别用 `onnxruntime-node` + InsightFace **buffalo_sc**（SCRFD 检测 + ArcFace 特征）。
DMG 只带原生运行时（`asarUnpack`），约 15MB 的模型在用户首次进入「人像」并确认后，由主进程下载、校验 SHA256 再解压到 `userData/models/`。
下载优先走 GitHub 加速镜像（`ghproxy.net` / `ghfast.top`），失败再回落官方 Release；镜像只是传输通道，**SHA256 是唯一信任锚**。
SCRFD 后处理、五点对齐、ArcFace 归一化与余弦聚类全部用 JS 实现，不引 Python 科学计算栈。

**理由**：
- 模型不进包，安装包保持干净，模型也能独立更新；代价只是首次多一次下载。
- InsightFace 是 Python 库，Node 不能直接 `require`；与其引入 Python 运行时或重量级移植，不如只移植确定性的前后处理（解码 / 对齐 / 归一化）。
- 相册量大时原生 onnxruntime 在 Apple Silicon 上比 JS 后端更快、更稳，内存峰值也更可控。

**后果**：
- 原生库必须解包（`onnxruntime_binding.node` 与 `.dylib` 进 `asarUnpack`），否则打包后加载失败；非 macOS 二进制与冗余 dylib 在打包时裁掉。
- 检测 / 对齐复用已按 EXIF 摆正的缩略图，不直接读原图，避免方向错误并利用缩略图缓存。
- 封面裁成 160×160 JPEG 走 `pm://local/face`，特征向量只留在主进程的 `faces.json`，渲染层只拿人物摘要与 `fileId`。
- 聚类阈值定在余弦相似度 **0.36**：测试人像上同人约 `0.35`、异人低于 `0.14`；阈值偏保守，宁可多分一组（可合并）也不把两个人并到一起。
- 失败语义：模型下载失败、路径未授权、推理失败都要在页面上可见，不静默跳过；扫描串行执行，可取消。
- 下载线路：国内网络会把 `release-assets.githubusercontent.com` 解析到不可用地址，因此镜像优先、官方回落；单条线路失败（含 SHA256 不匹配）自动换下一条，全部失败时提示「无法连接下载服务器，请检查网络后重试」。

**守卫**：`tests/main-process/face-algorithms.test.cjs`（张量、三 stride 解码、NMS、对齐、归一化、聚类、索引键）、`tests/main-process/face-model-store.test.cjs`（下载线路顺序、错误文案、目录布局）。

---

## ADR-013 · 核心主线优先于 AI（2026-11-30）

**决策**：版本主线收敛为「浏览 → 去重 → 重命名 → 可托付」。
AI 相关能力（批量分析队列、「未分析」筛选、AI 标签云 / 消费出口、AI 自动成组、元数据写回）全部延后，不排期；
现有单张 DeepSeek 分析保持可用，但只维护、不再作为版本目标，也不在核心版本里新增 AI 入口。
手动相簿、未整理收件箱、标签管理放到 1.0 之后的 v1.1，按需推进，不阻塞 1.0。

**理由**：

- 产品的主价值是本地文件操作：看得清、去得掉、改得顺、退得回。AI 不解决这三件事的缺口——浏览缺文件夹树与框选，去重缺组内一致与并排对比，重命名缺模板与冲突处理。
- AI 引入网络依赖、成本、密钥与隐私面；在核心体验没做硬之前投入，会继续稀释主线。
- 2026-11-30 复核：原 v0.7.0 同时装批量标签、手动相簿、文件夹树、AI 出口、收件箱，是典型的「能力清单式生长」；重排后每个版本只回答一个问题。

**后果**：

- v0.7.0 只做浏览；v0.8.0 只做去重；v0.9.0 只做重命名；v1.0.0 只做可托付。不跳版本。
- AI 的已知缓存问题（K7 / K8）随 AI 线延后，不阻塞核心版本；如果出现数据错误或安全问题，单独修，不借机扩范围。
- 手动相簿 / 收件箱 / 标签管理不再阻塞 1.0；1.0 的定义是「核心三件事走通 + 可托付」，不是「功能齐全」。
- 如果日后重启 AI，先单独评估模型、成本、隐私与出口，不直接塞进核心版本。

**守卫**：`ROADMAP.md` §4 的版本退出标准 + `tests/unit/aboutContent.test.ts`（关于页计划与版本号一致）。本 ADR 不新增代码守卫，靠版本评审执行。

---

## 待决策

| 事项 | 现状 | 需要什么才能拍板 |
| --- | --- | --- |
| 开启 `strictNullChecks` | `noImplicitAny` 已 0 新增错误；`strictNullChecks` 仍需专项 | 分目录评估工作量与回归风险 |
| 手动相簿 | 只有智能相簿（保存筛选条件） | 已定：不阻塞 1.0，放 v1.1.0（2026-11-30） |
| AI 批量分析 / 消费出口 | 单张分析可用，批量与出口未做 | 已定：延后不排期，核心三件事 + 1.0 完成后再评估（ADR-013） |
| 多步撤销 | 只支持最近一次重命名 / 删除 | IPC 契约改动（按批分组）与收益评估；v0.9.0 再定 |
| 移除 `no-sandbox` 开发逃生口 | 本机环境需要 | 换一台能初始化沙箱的开发机 |
