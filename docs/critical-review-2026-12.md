# 工程与架构批判性审查 · 2026-12

> **最后更新**：2026-12-11 · **适用版本**：0.7.5
> **事实源**：`electron/main/`、`electron/lib/`、`src/` 的当前实现 + 2026-12-11 本机数据目录快照
> **本文不回答**：功能清单与用法（→ [`README.md`](../README.md)）、展示与交互（→ [`design-review-2026-12.md`](./design-review-2026-12.md)）、排期与任务状态（→ [`ROADMAP.md`](../ROADMAP.md) §4 / §10）。
>
> 这是一次**对抗性**审查：只找「设计不合理、流程不合理、约束没必要」，不铺陈成绩。
> 每一条发现都附可复核的证据（文件 + 函数 / 常量、实测数字、口径）。**不接受「我觉得」。**
> 与设计审查不同，本文的判据不是「好不好看」，而是「会不会让用户丢东西、会不会在真实规模上失效、这笔工程开销值不值」。

---

## 0. 结论

**三句话：**

1. **工程纪律罕见，精力分配错位。** 三条数据完整性硬约束、完整链接去重、失败分流都是真实现；但用户每天做的「看图」这件事，缓存治理实测已失控——本机 7.8 GB，其中 7.2 GB 是看过的大图预览。
2. **几个被反复称作「100%」的信任锚，其实不是 100%。** 「完全重复」只比对了文件大小与头尾各 64 KB，中间像素不参与；「持久化只认内容指纹」在指纹算不出来时会静默降级成路径键。
3. **产品是「练习场」这个定位，已经反向决定了功能取舍。** 解冻标准里写着「可教（能作为某一级 agent 能力的真实练习）」，冻结清单里因此躺着用户价值明确的项。这不是错，但它与「公开测试分发」的定位需要显式对齐。

**评分（设计判断，非精确测量）：**

| 维度 | 现状 | 目标 | 主要差距 |
| --- | --- | --- | --- |
| 数据完整性 | 8 | 9 | 「完全重复」信任锚失真；fileId 降级路径 |
| 资源治理 | 4 | 8 | 缓存按数量而非字节淘汰；full 预览图无预算 |
| 可恢复性 | 7 | 9 | 移动不可撤销 |
| 架构内聚 | 5 | 8 | 无状态抽象；services 层被架空 |
| 约束可执行性 | 7 | 9 | 「回调必须稳定」靠人工；preferences 全量替换无守卫 |
| 文档与守卫 | 9 | 9 | 已达上限，成本开始反噬 |
| 定位一致性 | 5 | 8 | 产品优先级被 agent 阶梯绑架 |

---

## 1. 审查方法

- **读实现**：`electron/main/` 全部领域模块、`electron/lib/` 基础设施、`src/hooks/` 全部 48 个 hook、`src/App.tsx`、`src/lib/` 的关键算法（去重、指纹、持久化、授权）、`tests/` 的守卫实现。
- **读文档但不信文档**：以 [`AGENTS.md`](../AGENTS.md) §4 的不变式与 [`decisions.md`](./decisions.md) 的 ADR 作为「声称」，逐条到代码里核对「实现」。凡本文与文档冲突处，以代码与实测为准，并指出冲突本身。
- **实测数据目录**：直接测量本机 `~/Library/Application Support/PhotoMinder/` 的构成（见附录 A）。口径：2026-12-11 快照，单机、非代表性样本，但足以证伪「轻量」这类绝对表述。
- **静态统计**：扫描 `src/` 与 `electron/` 统计内部编号引用、IPC 直连点、hook 规模、测试文件构成。

> 口径声明：本文的绝对数字（GB、文件数、行数）都是**当日快照**，会随使用漂移。引用时应连同日期一起引用，不要把快照当常量写进别的文档。

---

## 2. 会伤到用户的缺陷（按危害排序）

### 2.1 「完全重复」的 100% 是假的

**证据**：`groupByIdenticalContent()` 按 `fileId` 分组，产出 `kind: 'identical'` 与 `minSimilarity: 100`（`src/lib/duplicate/duplicateDetection.ts`）。而 `fileId` 的算法是（`electron/lib/fingerprint.cjs`）：

```text
sha256( size + 头 64KB + 尾 64KB ) 截 128 bit
```

照片几乎都大于 128 KB，**中间的像素数据完全不参与哈希**。两张同相机、同参数、恰好 `size` 相同且头尾 64 KB 相同的连拍图，会被判成「100% 完全重复」并推荐删掉一张。

**为什么严重**：这是全应用唯一一个「不需要解码就能确定是同一份文件」的通道，注释与 ADR-014 都写着它是「唯一能 100% 确认」的证据。它其实只是「大小 + 头尾一致」。在一个以「敢删」为核心卖点的功能里，这是最危险的一处——用户会因为这个 100% 放心点删除。

**这不是边缘概率问题**：iPhone 连拍正是用户最可能拿来去重的场景，而连拍图的 EXIF 头与尾部缩略图高度一致，差异集中在中间。

**修法**（三选一，按成本递增）：
1. 把标签从「完全重复」改为「头尾一致」，不再暗示可放心删；
2. identical 组在删除前用中段采样二次确认（读中间一段字节并入哈希）；
3. 删除前对 identical 组跑一次全量 sha256（仅对已确认要删的，代价可接受）。

### 2.2 缩略图缓存按「文件数」淘汰，不按字节——实测 7.8 GB

**证据**：`pruneThumbCache()` 的触发条件是 `entries.length <= THUMB_CACHE_LIMIT`，`THUMB_CACHE_LIMIT` 是**文件数量**（当前值 20000），不是字节预算（`electron/main/media-pipeline.cjs`）。

本机实测（2026-12-11 快照）：

| 项 | 数值 |
| --- | --- |
| 文件总数 | 15,905（**未达 20000，从未触发清理**） |
| 总占用 | **7.8 GB** |
| `full-*.jpg`（HEIC / .livp 转码后的整图预览） | 2,758 个 / **7.2 GB**，平均 2.6 MB/张 |
| 普通缩略图 | 约 13,144 个 / 约 0.6 GB，平均 45 KB |

**两个结构性错误：**

1. **数量淘汰而非字节淘汰**：一个 6 MB 的整图预览和一个 45 KB 的缩略图，在淘汰策略里权重完全相同（都是 1 个计数单位）。数量没超限，字节早已爆炸。
2. **`full-` 不接入访问索引**：整图预览走 `pm://file` 而非 `pm://thumb`，不触发 `noteThumbAccess`，淘汰时只能拿 `mtime` 兜底。R7-16 修掉的「LRU 退化成 FIFO」，在整图预览上原样重现——常看的大图若 `mtime` 旧，会被当成「最久未访问」删掉。

**附带问题**：`THUMB_SIZE_STEPS` 有 7 个档位（320 到 1280），缩放滑块每进一档就多一份落盘副本，放大了缓存体积。

**为什么严重**：与「轻量本地工具」的定位直接矛盾。用户看到的「应用占用」里，最大一项是它自己生成的派生缓存，而清理入口需要显式触发、且一次删一半。

**修法**：按字节预算淘汰；`full-` 单独预算（它可再生但最贵）；整图预览也接入访问索引；`THUMB_SIZE_STEPS` 收敛到 3 档。

### 2.3 fileId 会静默降级成路径键，直接违背红线

**证据**：导入管线在指纹算不出来时，用路径冒充身份（`src/hooks/useIngestPipeline.ts`）：

```ts
const fileId = fileIds[info.path] || `path:${info.path}`;
```

**后果链**：

- 主进程算指纹失败（扫描后文件被移动、权限、竞态）时，`fileId` 变成 `path:<绝对路径>`；
- 同一文件日后指纹算成功，`fileId` 从 `path:xxx` 变成 `abc123…`，**之前按路径记的收藏 / 标签全部失联**；
- 迁移器不认识 `path:` 前缀，这些键会进 `orphans`——本机 config 里已有 5 条 `orphans`，就是这个症状。

**为什么严重**：`AGENTS.md` §4.3 与 ADR-003 都写着「持久化只认内容指纹，不要重新引入按路径记录」。这是文档红线与实现之间唯一一处公开矛盾。而守卫（`tests/unit/invariants.test.ts`）守的是「不重新引入 `rekeyPathData`」，**没有守「fileId 不能是路径」**——所以这个降级是活的，且静默。

**修法**：算不出指纹就不入库（明确告知「这张照片暂时无法建立身份」），或用 `size + mtime` 做临时身份并在成功后显式迁移，绝不把路径写进标注命名空间。同时补一条守卫：`favorites` / `tags` / `dateOverrides` 的键不得以 `path:` 开头。

### 2.4 扫描不是流式的，取消在 stat 阶段无效

**证据**：`scanDirectory()` 先遍历整棵树、把所有 stat 任务推进 `pending` 数组，最后一次性 `Promise.all(pending)`（`electron/main/media-pipeline.cjs`）。取消只在 `while` 遍历循环里检查 `isCancelled()`，**进入 `Promise.all` 之后发出的取消请求会被忽略**。

**为什么严重**：`AGENTS.md` §1 把「可取消、可恢复」列为核心目标，架构文档也写着「扫描 / 导入都有取消链路」。但在 3 万张的库上，用户点取消要等全部 stat 跑完（`statLimiter` 16 并发，实际是数秒到数十秒），期间界面只有「正在取消」。

**修法**：边遍历边分批回传（`pending` 每满 N 个就 `Promise.all` 一批并检查取消），或把取消信号传进 `statLimiter` 的任务体。顺带解决「首屏要等全部 stat 完成」的问题。

### 2.5 配置是「单一 JSON + 每次全量写 + 每次全量备份」

**证据**：`store.cjs` 的 `writeStore()` 每次写入都：`rotateConfigBackup()`（`copyFile` 整个文件）→ 写临时文件 → fsync → rename → fsync 目录。本机 `config.json` **270 KB**，其中 `videoMeta` **140 KB**（1586 条）。

**三个问题：**

1. **写放大**：每次收藏 / 标签 / 视频时长回写，都要序列化整个 270 KB 并复制一份 `.bak`。连续点赞就是连续 270 KB × 2 的同步 IO。
2. **可再生的东西进了配置**：`videoMeta` 是「时长 / 分辨率」，完全可以像 `metadata-size-cache.json`（图片尺寸，1.8 MB，单独文件）一样单独落盘。同一个「尺寸」概念走了两套存储。
3. **遗留垃圾**：数据目录里躺着 13 个 `.tmp` 文件（11-20 到 12-10，0 到 270 KB 不等）。`writeStore` 的 catch 会 unlink，但进程在 write 与 rename 之间被杀就留下垃圾，且**启动时不清理**。

**修法**：`videoMeta` 拆到独立文件（对齐 size-cache）；启动时清理超过一天的 `*.tmp`；热数据（收藏 / 标签）与冷数据（视图偏好）分文件，避免「改个缩放比例也要重写全部标注」。

### 2.6 移动不可撤销，而重命名可撤销

**证据**：重命名有「撤销本次改名」（`undoRenameBatch`），删除有回收站，**移动成功后没有任何撤销入口**——`doRunMove` 结尾只有一条 success Toast（`src/hooks/useFileOperations.ts`）。移到库外还会直接从列表移除条目。

**为什么严重**：这是全部破坏性操作里唯一不可撤销的一条，而它恰恰最容易点错目标文件夹。撤销能力的分布不对称，说明它不是一个统一的设计，而是逐个功能补上去的。

**修法**：移动复用重命名那套「操作日志 + 逆序回滚」，成功后给「撤销移动」；或至少在移到库外时要求二次确认。

---

## 3. 架构问题

### 3.1 没有状态管理抽象，性能正确性靠人工纪律

**证据**：`src/App.tsx` 2027 行、27 个 `useState`、63 个 `useMemo/useCallback`、48 个 hook 调用，全应用 **0 个 Context、0 个 store**。

组件层确实大量 `React.memo`（ImageGrid / ImageCard / Sidebar 等），但 memo 有效的前提是「每个回调都是稳定引用」——代码注释反复警告这一点。而 `useFileOperations` 返回的 6 个函数**全部是内联箭头函数，没有一个 `useCallback`**。

**为什么是问题**：这条纪律**不可执行**。没有任何测试能检测「某个回调引用不稳定」，它把性能正确性押在「每个人每次都记得」上——而这正是 `AGENTS.md` 自己反对的做法（「能通过代码表达的意图不要只写在文档里」）。项目对别的约束都做了守卫，唯独这条最影响手感的不变式只有注释。

**修法**（择一）：
1. `useFileOperations` 的返回值统一 `useCallback`，并补一条 lint 规则（返回对象里的函数必须是稳定引用）；
2. 引入最小状态层（Context + selector，或一个轻量 store），让「谁依赖谁」由结构表达，而不是靠 63 个手工 `useMemo`。

### 3.2 services 层被架空

**证据**：`src/services/` 三个文件共 144 行；而 `src/hooks/` 里直连 `window.electronAPI` 有 **93 处**（`useFaceRecognition` 18、`useAppMenuEvents` 13、`useFileOperations` 11、`useLibraryImport` 8、`useDragAndDrop` 9、`usePhotoActions` 8……）。

**为什么是问题**：`architecture.md` §2.3 把 services 定义为「跨进程用例」层，P4 被标为「已完成」。但 P4 完成的是字面目标（组件不直连 IPC），不是架构目标（统一用例层）。核心 hook 全部绕过 services，services 只剩 6 个组件在用，成了一个只服务少数路径的薄壳。后果是同一类 IPC 调用（如 `chooseDirectory`）在不同 hook 里各写一遍错误处理，规范化逻辑无法收口。

**修法**：要么承认「hooks 可以直连 IPC」并删掉 services 的架构宣称（降低文档与实现的落差），要么把 hooks 的 IPC 调用也收进 services（工作量大，但 P4 才算真完成）。**不要维持「文档说必须经 services、实现却大多直连」的中间态。**

### 3.3 持久化机制分裂

**证据**：27 处 `localStorage` 与 config.json 并存，两套生命周期：

| 能力 | config.json | localStorage |
| --- | --- | --- |
| 原子写 | ✅ | ❌ |
| 备份轮转 | ✅ | ❌ |
| 迁移 | ✅ | ❌ |
| 进诊断包 | ✅ | ❌ |
| 同步阻塞渲染层 | 否 | **是** |

本机 Local Storage 实测 **12 MB**。最刺眼的是 `src/lib/media/photoHash.ts` 把 dHash 索引（上限 4 万条 / 约 2 MB）放进 localStorage——一个接近配额的、同步序列化的、不参与任何备份的「重要可再生缓存」。

**说明**：`useThemeMode` 的 localStorage 是**刻意的首帧镜像**（避免浅色用户启动先闪一帧暗色），注释写清楚了，可以接受；代价是主题有两个真相源，两者不一致时会闪一帧。

**修法**：dHash 索引改落 userData 文件（对齐 `metadata-size-cache.json`）；其余 localStorage 项在文档里明确标注「不参与备份 / 迁移 / 诊断」的原因，避免用户以为换机后偏好会跟着走。

---

## 4. 过度工程与没必要的约束

### 4.1 授权模型对本地照片应用过重，且成本放错了位置

**证据**：5 个授权入口 + 每个文件类 IPC 入口 `isPathAuthorized()` + **每次 `pm://file` 请求都 `canonicalize()`**（内部 `fs.realpathSync.native`，同步文件系统调用），见 `electron/main/authorization.cjs` 与 `electron/main/protocol.cjs`。

**判断**：威胁模型是「用户自己目录里的一张 SVG 攻击用户自己」。边界本身是对的（内容级注入确实能构造 `pm://` 请求），但**成本被放在了看图这个热路径上**。路径在授权时已经 canonical 过，请求时完全可以只做字符串前缀比较，不必每次重新 realpath。

**修法**：授权时建立 canonical 前缀索引，请求时只比较字符串；保留「授权时 canonical」这条，去掉「每次请求都 realpath」。

### 4.2 228 处内部编号散在代码里

**证据**：`K19`、`F38`、`R7-17`、`P2-4`、`K27–K30` 这类编号在 `src/` 与 `electron/` 出现约 228 次。它们指向 ROADMAP / CHANGELOG 里的历史任务，但代码里没有定义。

**判断**：对维护者是「这个 bug 修过」的记号，对任何新读者（包括 agent）是**不可解析的噪音**。注释本应解释「为什么」，现在有一半在解释「这对应哪个工单」。这不是致命问题，但它让「新人只靠代码理解意图」变得更难——而这恰恰是项目最看重的目标。

**修法**：新增注释不再引用编号，直接写「为什么」；存量编号在下次触碰该文件时顺手改写。

### 4.3 文档体系在自我强化

**证据**：`docs/` 约 3500 行 + `AGENTS.md` 274 行 + `ROADMAP.md` 305 行；96 个测试文件里约 10 个是「守文档 / 守约定」（`docsConsistency`、`branding`、`designTokens`、`sidebarIA`、`dependencyHealth`、`nodeEngines`、`lintDisables`、`releaseChecklist`、`devServerConfig`）。

**判断**：单一事实源确实救了 agent coding，但成本已经开始反噬——**改一处代码要同步五处**，而这个同步成本本身正在成为「不敢改」的理由。文档从「帮 agent 理解」变成了「agent 必须先读完 3500 行」。这不是错，但它需要一个止损点：不是所有约定都值得写测试。

**修法**：给「守文档的测试」设一个预算（比如不超过总测试数的 10%），新增前先问「这条漂移会不会真的造成损失」。文档本身区分「必读」（AGENTS §4 + 任务卡）与「参考」（其余），不让通读成为默认。

### 4.4 「纯本地」这句话在用户侧已经不成立

**证据**：三条网络通道——AI 分析、可关闭的更新检查、人脸模型首次下载（约 15 MB，还优先走加速镜像）。口径在 [`privacy.md`](./privacy.md) 里写得很清楚，但**产品对外没有说清楚**。

**判断**：用户装的是一个「本地照片应用」，它会在你打开人像页时联网下载模型。文档内部解释得越清楚，越说明这个落差需要一个对外说法。这不是「不本地」，是「本地 + 三个可解释的例外」，但当前对外表达只有「本地」。

**修法**：README 与关于页用一句话说明三条通道；首次触发人脸下载时明确「需要联网下载模型，之后完全离线」。

### 4.5 符号链接目录静默跳过

**证据**：`scanDirectory()` 里 `entry.isSymbolicLink() → continue`。`~/Pictures/Photos -> /Volumes/外置盘/Photos` 是很常见的用法，扫描会**静默跳过整个目录**，照片「消失」却没有任何提示。

**判断**：对比之下，深度超限、读取失败都计数并回报了（`skippedDeepDirs` / `failedDirs`），唯独符号链接没有。理由（防环）成立，但不该以「静默」为代价。

**修法**：跳过符号链接目录时计数并随结果返回，界面说明「N 个符号链接目录未跟随，如需扫描请直接添加目标目录」。

---

## 5. 产品定位层面的根本矛盾

[`ROADMAP.md`](../ROADMAP.md) 写得很直白：

> 「**Agent 学习进阶 × 产品实用**——Agent 在真实代码库里逐级变强……产品是练习场与验收场。」
> 解冻标准第四条：「**可教**（能作为某一级 agent 能力的真实练习，不是纯体力活）。」

也就是说，**功能的优先级由「能否训练 agent」决定**，而不是「用户有多痛」。冻结清单（AI 批量、OCR、连拍、回忆、语义搜索、RAW、Windows）里的每一项，都因为「不是好的 agent 练习」或「成本闸门不过」被挡在门外。

**这不是错**——这个项目本来就是用来练 agent 的。但它与「公开测试分发」的定位存在张力：用户是练习场的观众。需要被显式回答的问题是：

> **当某个功能用户价值高、agent 训练价值低时，做不做？**

从冻结清单看，答案是不做。那么「公开分发」这个定位就需要重新表述，或者接受「产品实用」是副线。

**建议**：在 ROADMAP §3.1 的解冻标准里补一条冲突裁决规则——「当用户价值与 agent 训练价值冲突时，以用户价值优先，训练价值作为附加收益而非前置条件」。否则「产品实用」这条主线在决策时永远是输家。

---

## 6. 值得肯定（简短，不铺开）

- **三条数据完整性硬约束是真实现**：单实例锁、先校验后删源、读失败不覆盖（`store.cjs` 的 `loadFailures` 守卫是本文件里最扎实的一段）。
- **去重算法扎实**：完整链接成组从构造上消灭「组内相似度低于顶栏」的矛盾，多索引哈希用鸽巢原理保证不漏真对，`MAX_NEIGHBORS_PER_ENTRY` 给内存划了界。唯一小瑕疵：400 上限会静默丢边，超大「连拍家族」的组可能不完整（实际罕见）。
- **失败分流是真的**：`gonePhotos`（文件已不在）与 `retryPhotos`（可重试）分开处理，不把 ENOENT 塞进重试队列。
- **注释质量罕见**：大多数「为什么」都写了，而不是只写「是什么」。这是本文能逐条核对的前提。

---

## 7. 修复优先级

| 级别 | 事项 | 理由 |
| --- | --- | --- |
| **P0** | 「完全重复」删除前二次确认（2.1） | 唯一会造成不可逆数据损失的缺陷 |
| **P0** | 封死 fileId 降级成 `path:`（2.3） | 直接违背核心红线，且已有 `orphans` 症状 |
| **P1** | 缩略图按字节淘汰 + `full-` 单独预算（2.2） | 7.8 GB 是当前最大资源问题，修起来最直接 |
| **P1** | 扫描改流式、取消贯通 stat 阶段（2.4） | 「可取消」是核心承诺，当前不成立 |
| **P1** | `videoMeta` 拆出 config + 清理遗留 `.tmp`（2.5） | 降低写放大，止住垃圾累积 |
| **P2** | 移动撤销（2.6） | 恢复能力的对称性 |
| **P2** | `useFileOperations` 回调稳定化 / 状态层（3.1） | 手感与可维护性 |
| **P2** | services 定位二选一（3.2） | 消除文档与实现的落差 |
| **P3** | 授权热路径去掉重复 realpath（4.1） | 性能，非正确性 |
| **P3** | 符号链接计数回报（4.5） | 可用性 |
| **决策** | 解冻标准补冲突裁决规则（5） | 影响后续所有功能取舍 |

### 修复记录（2026-12-11）

P0 与 P1 已落地，实现位置与守卫如下 —— 引用本文时请连同这一节一起看，避免重复修一遍：

| 事项 | 落点 | 守卫 / 测试 |
| --- | --- | --- |
| 2.1 删除前二次确认 | 全文 sha256 校验通道 `verify-file-content` + `src/lib/duplicate/contentVerify.ts`；不一致的照片自动取消待删标记并告知；文案从「完全相同」改为「指纹一致」 | `tests/unit/duplicateContentVerify.test.ts`、`tests/main-process/content-hash.test.cjs`（造了一对「体积相同、头尾相同、中间不同」的文件，证明指纹会撞、全文哈希不会） |
| 2.3 fileId 降级 | `useIngestPipeline` 算不出指纹就不入库并提示；`assetKeyOf` 的路径分支只剩「未入库的临时条目」 | `tests/unit/invariants.test.ts`（禁止源码出现 `path:${...}` 形式的标注键） |
| 2.2 缩略图缓存 | 按字节预算淘汰（普通 1 GiB / 整图预览 1.5 GiB，砍到 80%）；`full-` / `livp-` 接入访问记账；落盘档位 7 → 3 | `tests/main-process/thumb-prune.test.cjs`、`tests/unit/thumbSizeSteps.test.ts`（渲染层与主进程档位表必须一致） |
| 2.4 扫描取消 | stat 按 256 一批落地，批次边界与任务体内都检查取消 | `tests/main-process/scan-cancel.test.cjs`（行为 + 源码结构双断言） |
| 2.5 videoMeta / 遗留 .tmp | `video-meta.json` 独立落盘（渲染层契约不变）；启动清理一天前的 `*.tmp` | `tests/main-process/store-video-meta.test.cjs` |

**第二批（P2 / P3，2026-12-11 同日落地）**：

| 事项 | 落点 | 守卫 / 测试 |
| --- | --- | --- |
| 2.6 移动撤销 | `move-files` 由主进程生成 `batch` 并写进操作日志；新增 `undo-move-batch`（逆序移回、绝不覆盖、原目录缺失明确失败）；成功 Toast 给「撤销移动」，库外移动撤销后条目随文件回到列表（等塌陷计时器跑完再加回，避开 200ms 竞态） | `tests/main-process/move-batch-undo.test.cjs`、`tests/main-process/ipc-contract.test.cjs`（通道进冻结清单） |
| 3.1 回调稳定化 | `useFileOperations` 对外 6 个函数全部 `useCallback`；`runRenameEntries` / `runDelete` / `runMove` 的递归重试改用 ref 转发，依赖表保持干净 | `tests/unit/callbackStability.test.ts`（返回对象里的函数必须都包了 `useCallback`）；依赖完整性由 `react/exhaustive-deps` 守 |
| 3.2 services 定位 | 选「承认 hooks 可直连」：新增 **ADR-029**，`docs/architecture.md` §2.1 / §2.3 的依赖表改成 hooks → services ✅，并写明 services 只承接复用与统一错误处理的用例；**不搬**那 93 处调用 | `tests/main-process/layering.test.cjs`（仍是「组件不得直连」的硬断言） |
| 4.1 授权热路径 | 已授权路径缓存：同一路径首次仍 realpath，之后只做字符串比对；负结果不缓存，授权集合变化时整表失效 | `tests/main-process/authorization-fastpath.test.cjs`（计数 realpath 调用次数 + 逃逸 / 符号链接语义不放松） |
| 4.5 符号链接目录 | `scanDirectory` 分类计数 `skippedSymlinkDirs`（只数目录链接，文件链接与断链不制造噪音）；导入与拖放提示补一句「如需扫描请直接添加目标目录」 | `tests/main-process/scan-symlink.test.cjs` |

**第三批（整理类 / 决策项，2026-12-11 同日落地）**：

| 事项 | 落点 | 守卫 / 测试 |
| --- | --- | --- |
| §5 定位冲突裁决 | `ROADMAP.md` §3.1 增「冲突裁决」段：**「可教」是附加收益，冲突时以用户价值优先**；固化为 **ADR-030**（含放弃的方案与后果） | `tests/unit/docsConsistency.test.ts`（§3.1 必须同时保留「可教」与「以用户价值优先」，且 `decisions.md` 里能查到 ADR-030） |
| §3.3 持久化分裂 | dHash 跨会话索引从渲染层 `localStorage`（约 2 MB、接近配额、同步序列化）迁到 `userData/hash-index.json`：新增 `load-hash-index` / `save-hash-index`，主进程写盘前过滤 `path:` 键与非法哈希、超上限保留最新；渲染层改为 `await loadHashIndex()` 后再接回 | `tests/main-process/hash-index-store.test.cjs`、`tests/unit/hashIndex.test.ts`、`ipc-contract.test.cjs`（两个通道进冻结清单）。其余 `localStorage` 项在 `data-model.md` 写明「不参与备份 / 迁移 / 诊断」的三条理由 |
| §4.4 三条联网通道对外说清 | 人像页首次下载与下载中状态写明「**需联网下载**（约 15MB），之后完全离线」；首启向导与关于页同步；README 两处补「需联网」 | 无新增测试：文案由 `PeopleView` / `aboutContent` 直接面向用户，口径与 `privacy.md` 一致 |
| §4.3 文档预算 | `quality.md` 增「文档 / 约定守卫有预算（棘轮）」：**不超过 12 个测试文件**，按条数而非比例；`docs/README.md` 增「必读与参考」分层与第 5 条铁律 | `docsConsistency.test.ts`（清单文件必须真实存在 + 条数不超预算，防「删守卫也算达标」） |
| §4.2 存量编号 | `src/` 与 `electron/` 的注释里 229 处 `K/F/P/R7/D/Q` 编号全部改写为「为什么」，不保留工单号；`AGENTS.md` §4.7 新增一条：注释里不写内部工单编号 | 无新增测试：约定写进 `AGENTS.md`，不为此再加一条守卫（正好是 §4.3 要防的那类「为约定写测试」） |

**仍未处理**：无。审查提出的 P0–P3 与 §3.3 / §4.2 / §4.3 / §4.4 / §5 均已落地；下一轮复审另起新文件，不修改本快照的实测数字。

---

## 附录 A：实测数据快照（2026-12-11）

```text
~/Library/Application Support/PhotoMinder/
  thumbnails/          7.8 GB   (15,905 文件；full-* 2,758 个 = 7.2 GB)
  Cache/               610 MB
  Code Cache/          170 MB
  faces/               64 MB
  models/              15 MB
  Local Storage/       12 MB
  faces.json           2.2 MB
  metadata-size-cache.json  1.8 MB
  backups/             948 KB
  config.json          270 KB  (videoMeta 140 KB / duplicateScan 56 KB / orphans 5 条)
  config.json.*.tmp    13 个遗留文件（0–270 KB，11-20 至 12-10）
```

> 口径：单机快照，不代表所有用户。但足以证伪「轻量」这类绝对表述；引用时请连同日期。

## 附录 B：本文不回答什么

- 展示与交互的审查（字号 / 对比度 / 信息架构）→ [`design-review-2026-12.md`](./design-review-2026-12.md)。
- 为什么是现在这样（历史取舍）→ [`decisions.md`](./decisions.md)。本文指出的是「声称与实现不符」或「取舍本身值得重议」，不重写 ADR。
- 排期与任务状态 → [`ROADMAP.md`](../ROADMAP.md) §4 / §10。本文的修复优先级是危害排序，不是排期。
