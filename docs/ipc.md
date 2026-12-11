# 跨进程契约（IPC）

> **最后更新**：2026-12-09 · **适用版本**：0.7.5
> **事实源**：`electron/preload.cjs`（暴露面）、`src/types/global.d.ts`（类型）、主进程 `handle()` 注册、`tests/main-process/ipc-contract.test.cjs` 的 `CHANNELS` 冻结清单

## 本文负责什么

- 一个通道为什么必须五处同步，漏一处会出什么故障。
- 返回值的统一语义（尤其「用户取消」）。
- 哪些通道必须做路径授权。
- 新增通道的完整步骤。

**本文不回答**：通道名全表、参数与返回类型。**通道清单的唯一源是 `ipc-contract.test.cjs` 的 `CHANNELS`**——文档复制一份必然漂移，所以这里不复制。想知道有哪些通道，去读那份清单。

---

## 1. 一个通道 = 五处

| 位置 | 作用 | 漏改的后果 |
| --- | --- | --- |
| `electron/preload.cjs` | 暴露 `window.electronAPI.xxx` | 渲染层拿不到方法，调用即 undefined |
| `src/types/global.d.ts` | 类型声明 | 类型层看不见，`any` 悄悄渗入 |
| 主进程 `handle('channel', …)` | 真实实现 | 调用无响应（挂起而不是报错） |
| `tests/main-process/ipc-contract.test.cjs` 的 `CHANNELS` | 冻结清单 | 测试失败——这是刻意的变更成本，不是麻烦 |
| 调用点 `src/**` | 实际使用 | 白加了通道 |

**历史教训**：`moveFiles` 的 `priorTargets` 曾在 preload 漏传。后果不是报错，而是跨卷移动失败后点重试会**静默产生重复副本**。所以现在有专门的形参数量断言。

---

## 2. 返回值语义

统一 `IpcResult<T>`：

```text
{ ok: true, data: T }        // 成功
{ ok: false, error, code? }  // 失败，error 必须可读、可展示
```

两条容易搞错的地方：

1. **「用户取消」是成功**：返回 `{ ok: true, data: null }`，不是 `ok: false`。把取消当失败会让 UI 弹出无意义的错误。
2. **异常必须有兜底**：注册走项目封装的 `handle()`，不要直接 `ipcMain.handle`。封装提供异常捕获与重复注册检测。

---

## 3. 路径授权

任何**接收渲染层路径**的 handler，入口第一件事是 `isPathAuthorized()`；未授权直接拒绝，不要「先试试能不能读」。

只有 5 个入口能产生授权：清单以 `tests/main-process/authorization-boundary.test.cjs` 的白名单为准（新增入口必须显式登记并说明理由），规则说明见 [`AGENTS.md`](../AGENTS.md) §4.2。`check-paths` 是**只读探测**，不产生授权 —— 它接受任意字符串数组，若顺带授权就等于把白名单降级成「任何存在的路径」。另一侧（读路径的 handler 必须查白名单）由 `tests/main-process/handler-authz.test.cjs` 守。新增「隐式信任」的入口等于在安全边界上开洞——具体面见 [`architecture.md`](./architecture.md) §4.6 与 [`decisions.md`](./decisions.md) ADR-004。

`update-*` 类通道是例外：它们**不接收**渲染层路径，下载目录、安装路径与备份位置都由主进程决定，因此不走授权链。不要为了「方便」给它们加 path 参数。`update-install` 只返回 helper 已启动的事实；替换动作由 `electron/main/update-helper.cjs` 生成的脚本在应用退出后执行。

`face-scan-start` 接收一批候选（`{ path, fileId }`），执行时对**每个**路径逐个 `isPathAuthorized()`：未授权的单张记为失败并计入 `failed` 并写日志，不要改成「只校验第一项」；`face-model-*` 不接收渲染层路径。`pm://local/face/<basename>` 与 `pm://local/thumb/<basename>` 同类：只有 basename，解析后必须落在 `userData/faces/covers` 内。

`verify-file-content` 逐条授权，未授权 / 读不到的路径**不出现在结果里**。这是刻意的：它的用途是给「删除完全重复」提供证据，调用方必须把「查不到」当成「未通过校验」（宁可不删）。不要为了方便改成「未授权也返回空哈希」——那会让「没权限」和「内容相同」长得一样。

`config-backup-restore` 同属「不接收路径」一类：参数只有备份标识，且必须在主进程按 `config-backup-<ts>.json` 白名单正则校验后才拼路径（防穿越）。`export-diagnostics` 不接收任何参数，保存位置由主进程的保存对话框给出 —— 诊断包内容本身就是脱敏产物，别在渲染层再拼一次路径。

---

## 4. 两种方向，别混

| 方向 | 机制 | 契约位置 |
| --- | --- | --- |
| 渲染 → 主（请求 / 响应） | `ipcRenderer.invoke` ↔ `handle()` | 上面五处 |
| 主 → 渲染（事件推送） | `webContents.send` ↔ `ipcRenderer.on` | main 发送 / preload 转发 / `global.d.ts` 声明 / 调用点订阅，**同样四处对齐** |

事件不进入 `CHANNELS` 清单，但漏改同样是「菜单点了没反应且没有任何测试报错」。现有链路（如撤销上次操作）在 `ipc-contract.test.cjs` 里有逐点断言，新增事件请照抄那个写法。

---

## 5. 新增一个通道

1. `electron/preload.cjs` 暴露方法。
2. `src/types/global.d.ts` 声明方法（含参数与返回类型）。
3. `electron/main.cjs` 或 `electron/main/*.cjs` 用 `handle('channel', …)` 注册。
4. `tests/main-process/ipc-contract.test.cjs` 的 `CHANNELS` 加通道名。
5. 调用点接入。

**文件类通道额外要求**：入口 `isPathAuthorized()`；失败返回带可读 `error`；取消返回 `ok:true, data:null`。

重命名相关通道的特殊约定：

- `rename-file(oldPath, newPath, batchId?)`：`batchId` 由渲染层在一次批量里生成，写入操作日志的 `batch` 字段；单张改名可省略。仅大小写变化（同一 inode 且路径只差大小写）会真的执行 `rename`，不走 `reserveUniquePath`。
- `undo-rename-batch(batchId)`：按批次逆序改回，返回 `{ restored, failed }`。部分失败必须如实回传，界面不得显示为全部成功。

移动相关通道的特殊约定：

- `move-files(filePaths, targetDir, priorTargets?)`：批次标识由**主进程**生成并在 `data.batch` 回传（渲染层不需要传，少一个参数就少一处两端口径漂移），每条成功记录写进操作日志的 `batch` 字段。
- `undo-move-batch(batchId)`：按批次逆序移回，返回 `{ restored, failed }`。与重命名同一套口径 —— 原位置已有同名文件、原文件夹已不存在都明确失败，绝不覆盖、绝不凭空重建目录。

---

## 6. 守卫

| 测试 | 锁住什么 |
| --- | --- |
| `tests/main-process/ipc-contract.test.cjs` | preload / d.ts / 调用点 / 注册四处一致，通道数与冻结清单相同，`pm` handler 唯一 |
| `tests/main-process/ipc-security.test.cjs` | 未授权路径被拒、`pm://` 403、五条授权链路、`check-paths` 不授权、体积闸门 |
| `tests/main-process/handler-authz.test.cjs` | 每个读路径的 handler 体里都有 `isPathAuthorized()`；授权入口写白名单；`check-paths` 两者都不做；形参带路径语义的新通道必须先归类 |
| `tests/unit/devServerConfig.test.ts` | dev server 只监听回环（IPC 的前置面：渲染层不该被外部页面加载） |
