/**
 * 文件类 IPC：重命名 / 删除 / 移动 / 导出 / 系统开放。
 *
 * 这个模块只做三件事：参数校验、路径授权、把结果翻译成 `IpcResult`。
 * 真正的写盘语义（不覆盖、原子占位、跨卷移动、partial 中间态）在 `../fs-ops.cjs`，
 * 预览与落盘共用同一套候选名序列 —— 拆开写必然漂移。
 *
 * 所有接收路径的 handler 入口都必须 `isPathAuthorized()`：
 * 渲染层能构造任意路径字符串，授权才是边界，参数校验不是。
 */
const { shell, clipboard, nativeImage, app } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { promisify } = require('util');

const {
  uniqueNameCandidates,
  reserveUniquePath,
  discardReservedPath,
  isSameFile,
  isSameDirectory,
  moveAcrossDevices,
  resumePartialMove,
  writeFileDurable,
  copyFileDurable,
  ensureWritableDir,
} = require('../fs-ops.cjs');
// 全文哈希：只用于「删除前证明这两份文件逐字节相同」，与导入用的内容指纹是两件事
const { computeFileContentHashes } = require('../../lib/fingerprint.cjs');

const rename = promisify(fs.rename);
const stat = promisify(fs.stat);

/** 单次批量预演的条目上限：超过说明不是正常场景，避免一次 IPC 拖死主进程 */
const RENAME_PROBE_MAX = 500;

/**
 * 一次拖出最多携带的文件数。
 * 系统拖放面板对超长列表没有收益 —— 拖影只会卡顿，接受方也通常只要一两张。
 * 上限之外的直接截断（而不是报错）：用户拖 300 张出去，拿到前 20 张比拿到一句失败更有用。
 */
const DRAG_MAX_FILES = 20;

/**
 * 最后一级兜底图标：96×96 暖灰实心 PNG。
 *
 * macOS 要求 `startDrag` 的图标非空，否则整个拖放会话不启动；而
 * `createThumbnailFromPath` 与 `getFileIcon` 都可能在某些损坏文件上返回空图。
 * 这张图只在内存里解一次（下面 memo 住），不落盘、不依赖任何资源文件。
 */
const DRAG_FALLBACK_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAYAAADimHc4AAAAn0lEQVR42u3RMQ0AAAjAMLzy8eD/AhkkpMcMrNGVo7vCBAAABACAAAAQAAACAEAAAAgAAAEAIAAABACAAAAQAAACAEAAAAgAAAEAIAAABACAAAAQAAACAEAAAAgAAAEAIAAABACAAAAQAAACAEAAAAgAAAEAAMAEAAAEAIAAABAAAAIAQAAACAAAAQAgAAAEAIAAABAAAAIAQAAACMCHFqL8ULGGsnLIAAAAAElFTkSuQmCC';

let fallbackDragIcon = null;

/** 兜底拖影图标：解一次就缓存，避免每次拖出都重新解 PNG */
function dragFallbackIcon() {
  if (!fallbackDragIcon) {
    fallbackDragIcon = nativeImage.createFromBuffer(Buffer.from(DRAG_FALLBACK_PNG, 'base64'));
  }
  return fallbackDragIcon;
}

/**
 * 给拖出会话准备一张图标，按「信息量从高到低」三级降级：
 *
 * 1. `createThumbnailFromPath` —— 系统缩略图，是用户认得的那张照片本身。
 *    刻意不用 `createFromPath` 解码原图：一张 50MB 的 RAW 会让主进程卡住半秒，
 *    而拖影只有 96px。
 * 2. `app.getFileIcon` —— 系统文件图标（视频、损坏文件、无预览的格式走这里），
 *    比一张灰方块更能说明「你正拖着一个文件」。
 * 3. 静态占位图 —— 前两者都返回空图时的保险，保证拖放会话一定能启动。
 */
async function resolveDragIcon(filePath) {
  try {
    const thumbnail = await nativeImage.createThumbnailFromPath(filePath, {
      width: 96,
      height: 96,
    });
    if (!thumbnail.isEmpty()) return thumbnail;
  } catch {
    // 取不到缩略图不是错误，继续降级
  }
  try {
    const fileIcon = await app.getFileIcon(filePath, { size: 'normal' });
    if (!fileIcon.isEmpty()) return fileIcon;
  } catch {
    // 与上面的缩略图降级同理：取不到图标不是错误
  }
  return dragFallbackIcon();
}

/**
 * 注册文件类通道。
 *
 * @param {object} deps
 * @param {(channel: string, handler: Function) => void} deps.handle 统一注册器（含异常兜底）
 * @param {(data?: unknown) => object} deps.ok
 * @param {(message: unknown, code?: string) => object} deps.fail
 * @param {object} deps.logger
 * @param {(p: string) => boolean} deps.isPathAuthorized
 * @param {string} deps.UNAUTHORIZED_ERROR
 * @param {(entry: object) => Promise<void>} deps.recordOperation 操作日志（撤销的依据）
 * @param {(p: string) => boolean} deps.isHeicFile
 * @param {(p: string) => Promise<Buffer>} deps.readHeicAsJpeg 带磁盘缓存的 HEIC 转换
 * @param {(p: string) => boolean} deps.isLivpFile
 * @param {(p: string) => Promise<Buffer>} deps.readLivpAsJpeg .livp 包内主图转 JPEG
 */
function createFileIpc({
  handle,
  ok,
  fail,
  logger,
  isPathAuthorized,
  UNAUTHORIZED_ERROR,
  recordOperation,
  isHeicFile,
  readHeicAsJpeg,
  isLivpFile,
  readLivpAsJpeg,
}) {
  // 重命名：目标不存在直接改；目标已存在（且不是自身）时自动追加序号，绝不覆盖
  // batchId 由渲染层在一次批量重命名里生成，日志据此把多条 rename 聚成一组（撤销的依据）
  handle('rename-file', async (event, oldPath, newPath, batchId) => {
    if (!oldPath || !newPath || typeof oldPath !== 'string' || typeof newPath !== 'string') {
      return fail('无效的文件路径');
    }
    // 源与目标都必须在已授权范围内：目标由 dirname(源) + 新文件名推出，
    // 正常路径必然通过；若渲染层传入越界的 newPath，则在此拦下。
    if (!isPathAuthorized(oldPath) || !isPathAuthorized(newPath)) {
      return fail(UNAUTHORIZED_ERROR);
    }
    const batch = typeof batchId === 'string' && batchId ? batchId : undefined;

    // 完全相同的路径：无需任何落盘操作
    if (oldPath === newPath) {
      return ok({ path: newPath, conflicted: false });
    }

    // 只读卷 / 无写权限：先给可读原因，不在占位或半途失败
    const renameDenied = await ensureWritableDir(path.dirname(newPath));
    if (renameDenied) return fail(renameDenied);

    /**
     * 仅大小写变化（`IMG_001.JPG` → `img_001.jpg`）。
     *
     * 新旧路径指向同一个 inode，不能走 reserveUniquePath —— 那会把「自己」判成占用，
     * 于是返回 `img_001-1.jpg`，用户看到的是一个莫名其妙的序号。
     * 但也不能像旧实现那样直接返回：`isSameFile` 只说明「同一份文件」，
     * 不代表磁盘上的名字已经改了 —— 直接返回会让界面显示小写、磁盘仍是大写，
     * 重启后名字变回去。APFS 支持一次 rename 完成仅大小写变更，照做即可。
     */
    if (isSameFile(oldPath, newPath) && oldPath.toLowerCase() === newPath.toLowerCase()) {
      await rename(oldPath, newPath);
      logger.debug(`Renamed file (case only): ${oldPath} -> ${newPath}`);
      await recordOperation({ type: 'rename', batch, from: oldPath, to: newPath });
      return ok({ path: newPath, conflicted: false });
    }

    // 同一份文件的其他别名（符号链接 / 硬链接）：不改名，避免把链接拆散
    if (isSameFile(oldPath, newPath)) {
      return ok({ path: newPath, conflicted: false });
    }

    // 原子占位目标名：并发的两次重命名不会拿到同一个路径，也就不会互相覆盖。
    // 这里刻意不再用 existsSync 预判 —— 预判与 rename 之间的窗口正是竞态所在。
    const reservedPath = await reserveUniquePath(path.dirname(newPath), path.basename(newPath));
    const conflicted = reservedPath !== newPath;

    try {
      // POSIX 的 rename 会原子地替换已存在的目标 —— 而那个目标正是我们刚占下的占位文件，
      // 替换它是预期行为，不是覆盖用户数据。
      await rename(oldPath, reservedPath);
    } catch (error) {
      // 落盘失败：清掉占位文件，别在用户目录里留下空文件
      await discardReservedPath(reservedPath);
      throw error;
    }

    if (conflicted) {
      logger.debug(`Rename conflict: ${newPath} exists, using ${reservedPath}`);
    }
    logger.debug(`Renamed file: ${oldPath} -> ${reservedPath}`);
    await recordOperation({ type: 'rename', batch, from: oldPath, to: reservedPath });
    return ok({ path: reservedPath, conflicted });
  });

  /**
   * 只读预演一组重命名的最终文件名。
   *
   * 预览阶段不能调 reserveUniquePath —— 那会真的创建占位文件（用户每改一次前缀就留一堆空文件）。
   * 这里按**完全相同**的候选名序列（原名 → base-1.ext → base-2.ext…）做只读 stat 探测，
   * 并把「批内已分配的名字」当作虚拟占用，得到与落盘一致的结论。
   *
   * 顺序语义：批量重命名是按 rows 顺序逐条落盘的，前一条改名后它的旧路径即腾空。
   * 用 freed 模拟这一点，否则「A 改成 B 的旧名」这类链式改名会预演出多余的 -1。
   *
   * 安全：源与目标路径都必须已授权，任一越界整体拒绝；不写盘、不返回目录列表，
   * 只回最终文件名，不能把这个接口当成「探测任意目录」的入口。
   */
  handle('probe-rename-targets', async (event, entries) => {
    if (!Array.isArray(entries)) return fail('无效的重命名预演参数');
    if (entries.length === 0) return ok([]);
    if (entries.length > RENAME_PROBE_MAX) return fail('待重命名的项目过多，无法预演');

    const plans = [];
    for (const entry of entries) {
      if (
        !entry ||
        typeof entry.oldPath !== 'string' ||
        typeof entry.desiredPath !== 'string' ||
        !entry.oldPath ||
        !entry.desiredPath
      ) {
        return fail('无效的重命名预演参数');
      }
      if (!isPathAuthorized(entry.oldPath) || !isPathAuthorized(entry.desiredPath)) {
        return fail(UNAUTHORIZED_ERROR);
      }
      plans.push(entry);
    }

    // macOS 默认大小写不敏感，占用集合统一按小写比较
    const reserved = new Set();
    const freed = new Set();
    const results = [];

    for (const { oldPath, desiredPath } of plans) {
      const dir = path.dirname(desiredPath);
      const fileName = path.basename(desiredPath);
      let finalName = fileName;
      let conflicted = false;

      // 目标就是源自身（含仅大小写变化）：rename-file 会直接返回，不算冲突
      if (desiredPath.toLowerCase() === oldPath.toLowerCase()) {
        results.push({ finalName, conflicted: false });
        reserved.add(desiredPath.toLowerCase());
        freed.add(oldPath.toLowerCase());
        continue;
      }

      for (const candidateName of uniqueNameCandidates(fileName)) {
        const candidate = path.join(dir, candidateName);
        const key = candidate.toLowerCase();
        // 与源自身同名的仅大小写变体，视为可用
        if (key === oldPath.toLowerCase()) {
          finalName = candidateName;
          break;
        }
        if (reserved.has(key)) {
          conflicted = true;
          continue;
        }
        let occupied = false;
        if (!freed.has(key)) {
          try {
            // eslint-disable-next-line no-await-in-loop
            await stat(candidate);
            occupied = true;
          } catch {
            occupied = false;
          }
        }
        if (occupied) {
          conflicted = true;
          continue;
        }
        finalName = candidateName;
        break;
      }

      reserved.add(path.join(dir, finalName).toLowerCase());
      freed.add(oldPath.toLowerCase());
      results.push({ finalName, conflicted: conflicted || finalName !== fileName });
    }

    return ok(results);
  });

  /**
   * 全文内容校验：给「完全重复」的删除动作提供**证据**，而不是靠内容指纹推断。
   *
   * 背景：`fileId` 只哈希 `size + 头尾各 64KB`，照片几乎都大于 128KB，
   * 中间像素不参与 —— 同相机同参数、恰好体积相同的连拍图会落到同一个 fileId 上。
   * 拿它当「同一份文件」的唯一证据，就可能让用户放心删掉一张真正的原图。
   *
   * 所以删除前单独问一次：这批路径的全文 sha256 各是什么，由渲染层比对。
   * 只对「已经确认要删的那几张 + 同组的保留项」调用，代价是一次顺序读盘。
   *
   * 逐条授权：未授权 / 读不到的路径不出现在结果里 —— 调用方必须把「查不到」
   * 当成「未通过校验」处理（宁可少删，不可误删）。
   */
  handle('verify-file-content', async (event, filePaths) => {
    if (!Array.isArray(filePaths)) return fail('无效的路径列表');
    const allowed = filePaths.filter((p) => typeof p === 'string' && p && isPathAuthorized(p));
    if (allowed.length === 0) return ok({});
    return ok(await computeFileContentHashes(allowed, 2));
  });

  handle('delete-file', async (event, filePath) => {
    if (!filePath || typeof filePath !== 'string') {
      return fail('无效的文件路径');
    }
    if (!isPathAuthorized(filePath)) {
      return fail(UNAUTHORIZED_ERROR);
    }

    // 先记下体积与修改时间：撤销时要靠它们从 ~/.Trash 里认出同一份文件
    const stat = await fs.promises.stat(filePath).catch(() => null);
    // Electron 官方废纸篓 API：跨平台、无 shell 注入风险
    await shell.trashItem(filePath);
    await recordOperation({
      type: 'delete',
      from: filePath,
      size: stat?.size,
      mtime: stat?.mtimeMs,
    });
    return ok(true);
  });

  /**
   * 批量移动文件到指定文件夹（整理图库用）。
   * - 源文件已在目标目录 → 跳过（skipped + reason='same-directory'）
   * - 目标已存在同名文件 → 自动追加序号（conflicted=true），绝不覆盖
   * - 跨磁盘 / 跨卷 → 复制后删除源文件；删源失败返回 partial 中间态，
   *   渲染层重试时回传 priorTargets（源路径 → 已落盘副本路径），只补删源、绝不重复复制
   * 逐个串行执行：前一个落盘后后一个才能探测同名，避免批内互相覆盖。
   * 返回整体错误 + 每个文件独立结果，失败项由渲染进程组织重试。
   */
  handle('move-files', async (event, filePaths, targetDir, priorTargets) => {
    if (!Array.isArray(filePaths) || typeof targetDir !== 'string' || !targetDir) {
      return fail('无效的参数');
    }

    let targetStat;
    try {
      targetStat = await fs.promises.stat(targetDir);
    } catch {
      return fail('目标文件夹不存在');
    }
    if (!targetStat.isDirectory()) {
      return fail('目标位置不是文件夹');
    }
    // 目标目录必须已授权（来自「选择文件夹」对话框）；
    // 越界时整批拒绝，避免半批移动后才发现问题。
    if (!isPathAuthorized(targetDir)) {
      return fail(UNAUTHORIZED_ERROR);
    }
    // 只读卷整批拒绝：避免一半文件已经复制、另一半才发现写不进去
    const moveDenied = await ensureWritableDir(targetDir);
    if (moveDenied) return fail(moveDenied);

    const results = [];
    // 这个循环**必须**串行：每一项都要先原子占位、落盘之后，下一项才能正确探测同名。
    // 改成并发会让批内同名文件互相抢名字（也正是旧实现静默覆盖的成因之一）。
    /* eslint-disable no-await-in-loop */
    for (const srcPath of filePaths) {
      if (typeof srcPath !== 'string' || !srcPath) {
        results.push({ from: String(srcPath ?? ''), error: '无效的文件路径' });
        continue;
      }
      if (!isPathAuthorized(srcPath)) {
        results.push({ from: srcPath, error: UNAUTHORIZED_ERROR });
        continue;
      }

      // 重试幂等：上次「复制成功但删源失败」的残留副本优先补删源
      const priorTo =
        priorTargets && typeof priorTargets === 'object' ? priorTargets[srcPath] : null;
      if (typeof priorTo === 'string' && priorTo) {
        const resumed = await resumePartialMove(srcPath, priorTo);
        if (resumed) {
          if (resumed.ok) {
            logger.debug(`Resumed partial move: removed source ${srcPath}`);
            results.push({ from: srcPath, to: priorTo, success: true, resumed: true });
          } else {
            results.push({ from: srcPath, to: priorTo, partial: true, error: resumed.error });
          }
          continue;
        }
        // 副本缺失 / 体积不一致：残留副本不可信，回退正常移动流程
      }

      try {
        if (isSameDirectory(path.dirname(srcPath), targetDir)) {
          results.push({ from: srcPath, skipped: true, reason: 'same-directory' });
          continue;
        }

        const fileName = path.basename(srcPath);
        // 原子占位目标名：批内多个同名文件、或并发的另一次移动，都不会拿到同一路径。
        const destPath = await reserveUniquePath(targetDir, fileName);
        const conflicted = destPath !== path.join(targetDir, fileName);
        let finalDest = destPath;
        let partialMove = null;
        try {
          // 目标是我们刚占下的占位文件，POSIX rename 会原子替换它
          await rename(srcPath, destPath);
        } catch (err) {
          if (err.code === 'EXDEV') {
            // 跨卷：占位文件仍在，moveAcrossDevices 用普通 copyFile 覆写它
            partialMove = await moveAcrossDevices(srcPath, destPath);
            finalDest = partialMove.to;
          } else {
            // 其他失败：清掉占位文件，避免留下空文件
            await discardReservedPath(destPath);
            throw err;
          }
        }
        logger.debug(`Moved file: ${srcPath} -> ${finalDest}`);
        if (partialMove?.partial) {
          // 副本已落盘但源未删除：条目留在原位（源仍在），渲染层提示可重试
          results.push({ from: srcPath, to: finalDest, partial: true, error: partialMove.error });
          continue;
        }
        results.push({
          from: srcPath,
          to: finalDest,
          success: true,
          conflicted,
        });
      } catch (error) {
        logger.error('Error moving file:', error);
        results.push({ from: srcPath, error: error.message });
      }
    }
    /* eslint-enable no-await-in-loop */

    // 批次标识：同一次移动的多条记录共享它，撤销按批回滚（与重命名同一套语义）。
    // 这里由主进程生成而不是让渲染层传 —— 移动结果的批次对渲染层没有意义，
    // 少一个参数就少一处「两端口径漂移」的可能。
    const batch = crypto.randomUUID();

    await Promise.all(
      results
        .filter((r) => r.success && r.to)
        .map((r) => recordOperation({ type: 'move', batch, from: r.from, to: r.to }))
    );
    return ok({ results, batch });
  });

  // 在访达 / 资源管理器中定位文件
  handle('show-in-folder', async (event, filePath) => {
    if (!filePath || typeof filePath !== 'string') {
      return fail('无效的文件路径');
    }
    if (!isPathAuthorized(filePath)) {
      return fail(UNAUTHORIZED_ERROR);
    }
    shell.showItemInFolder(filePath);
    return ok(true);
  });

  /**
   * 把文件交给系统拖放会话：调用后由 macOS 接管，用户可以拖到访达、邮件、
   * 聊天窗口或任何接受文件的 App。
   *
   * 三条约束：
   * 1. **只传已授权路径** —— 拖出等于把这些路径交给外部应用，是明确的信任边界；
   *    未授权的整批拒绝，不做「能拖几个算几个」。
   * 2. **图标必须非空**（macOS 硬要求），由 `resolveDragIcon` 三级降级保证。
   * 3. 一次最多 `DRAG_MAX_FILES` 个，超出截断。
   */
  handle('start-drag', async (event, paths) => {
    if (!Array.isArray(paths) || paths.length === 0) {
      return fail('没有可拖出的文件');
    }
    const unauthorized = paths.filter((p) => typeof p !== 'string' || !isPathAuthorized(p));
    if (unauthorized.length > 0) {
      return fail(UNAUTHORIZED_ERROR);
    }
    const files = paths.slice(0, DRAG_MAX_FILES);
    const icon = await resolveDragIcon(files[0]);
    event.sender.startDrag({ files, icon });
    return ok(true);
  });

  // 复制图片到系统剪贴板（HEIC 先转 JPEG）
  handle('copy-image', async (event, filePath) => {
    if (!filePath || typeof filePath !== 'string') {
      return fail('无效的文件路径');
    }
    if (!isPathAuthorized(filePath)) {
      return fail(UNAUTHORIZED_ERROR);
    }
    let image = nativeImage.createFromPath(filePath);
    if (image.isEmpty() && isHeicFile(filePath)) {
      image = nativeImage.createFromBuffer(await readHeicAsJpeg(filePath));
    } else if (image.isEmpty() && isLivpFile(filePath)) {
      image = nativeImage.createFromBuffer(await readLivpAsJpeg(filePath));
    }
    if (image.isEmpty()) {
      return fail('无法读取图片');
    }
    clipboard.writeImage(image);
    return ok(true);
  });

  // 复制纯文本（如文件路径）到系统剪贴板
  handle('copy-text', async (event, text) => {
    if (!text || typeof text !== 'string') {
      return fail('无效的文本');
    }
    clipboard.writeText(text);
    return ok(true);
  });

  // 用系统默认应用 / 外部编辑器打开文件
  handle('open-path', async (event, filePath) => {
    if (!filePath || typeof filePath !== 'string') {
      return fail('无效的文件路径');
    }
    if (!isPathAuthorized(filePath)) {
      return fail(UNAUTHORIZED_ERROR);
    }
    const openError = await shell.openPath(filePath);
    if (openError) {
      return fail(openError);
    }
    return ok(true);
  });

  /**
   * 导出目标子目录：把「保留来源目录结构」的相对目录安全地落到已授权的目标目录内。
   * 拒绝绝对路径与 `..` 段；创建目录后返回实际目录，失败返回 null。
   */
  async function resolveExportDir(targetDir, subDir) {
    if (subDir === undefined || subDir === null || subDir === '') return targetDir;
    if (typeof subDir !== 'string') return null;
    const normalized = subDir.replace(/\\/g, '/');
    if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) return null;
    const segments = normalized.split('/').filter(Boolean);
    if (segments.some((segment) => segment === '.' || segment === '..')) return null;
    const resolvedTarget = path.resolve(targetDir);
    const resolvedDir = path.resolve(resolvedTarget, ...segments);
    if (resolvedDir !== resolvedTarget && !resolvedDir.startsWith(resolvedTarget + path.sep)) {
      return null;
    }
    try {
      await fs.promises.mkdir(resolvedDir, { recursive: true });
      return resolvedDir;
    } catch {
      return null;
    }
  }

  // 写入二进制文件（base64）。同名冲突时自动追加序号，返回最终写入路径。
  // 用于批量导出：渲染进程 canvas 完成格式转换后落盘。
  handle('write-file-unique', async (event, targetDir, fileName, base64, subDir) => {
    if (!targetDir || !fileName || typeof base64 !== 'string') {
      return fail('无效的参数');
    }
    if (!isPathAuthorized(targetDir)) {
      return fail(UNAUTHORIZED_ERROR);
    }
    const outDir = await resolveExportDir(targetDir, subDir);
    if (!outDir) return fail('无效的子目录');
    // 只读卷：导出会一张张失败并在目录里留下占位文件，先给出可读原因
    const writeDenied = await ensureWritableDir(outDir);
    if (writeDenied) return fail(writeDenied);
    await fs.promises.access(outDir);

    // 只取文件名部分：否则 ../ 前缀能让 path.join 把文件写到授权目录之外
    const safeName = path.basename(fileName);
    if (!safeName || safeName === '.' || safeName === '..') {
      return fail('无效的文件名');
    }

    // 原子占位：并发导出同名文件时不会互相覆盖（名字一旦占下就是本次调用独有的）
    const finalPath = await reserveUniquePath(outDir, safeName);
    try {
      // 导出是「用户以为已经拿到」的动作：必须确认内容落盘，不能只交给页缓存
      await writeFileDurable(finalPath, Buffer.from(base64, 'base64'));
    } catch (error) {
      // 写入失败：清掉占位文件，否则用户会看到一个 0 字节的「导出成功」
      await discardReservedPath(finalPath);
      throw error;
    }
    await recordOperation({ type: 'export', to: finalPath });
    return ok({ path: finalPath });
  });

  // 按字节复制文件（原格式导出）。与 write-file-unique 共用同一套授权 / 占位 / 不覆盖语义，
  // 但大文件不再绕 base64：一张 50 MB 的原图不必在渲染层与主进程之间来回编码。
  handle('copy-file-unique', async (event, sourcePath, targetDir, fileName, subDir) => {
    if (!sourcePath || !targetDir || !fileName) {
      return fail('无效的参数');
    }
    if (!isPathAuthorized(sourcePath) || !isPathAuthorized(targetDir)) {
      return fail(UNAUTHORIZED_ERROR);
    }
    const outDir = await resolveExportDir(targetDir, subDir);
    if (!outDir) return fail('无效的子目录');
    const writeDenied = await ensureWritableDir(outDir);
    if (writeDenied) return fail(writeDenied);
    await fs.promises.access(outDir);

    const safeName = path.basename(fileName);
    if (!safeName || safeName === '.' || safeName === '..') {
      return fail('无效的文件名');
    }

    const finalPath = await reserveUniquePath(outDir, safeName);
    try {
      await copyFileDurable(sourcePath, finalPath);
    } catch (error) {
      await discardReservedPath(finalPath);
      throw error;
    }
    await recordOperation({ type: 'export', to: finalPath });
    return ok({ path: finalPath });
  });
}

module.exports = { createFileIpc };
