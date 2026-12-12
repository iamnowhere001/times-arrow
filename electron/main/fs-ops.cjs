/**
 * 文件落盘工具：不覆盖、原子占位、跨卷移动。
 *
 * 这些函数是本项目「不丢数据」承诺最底层的实现，因此集中在一处：
 * 重命名、移动、导出三条写盘链路必须用**同一套**同名探测与占位语义，
 * 各写一份迟早会在某条链路上退化成「先 exists 再写」的 TOCTOU。
 *
 * 全部只依赖 `fs` / `path` 与日志器，不感知 IPC —— 调用方负责授权与返回协议。
 */
const fs = require('fs');
const path = require('path');
const logger = require('../lib/logger.cjs');

/** 同名文件的重试上限：超过这个数量说明不是正常场景（多半是逻辑出错），直接报错而不是空转 */
const UNIQUE_NAME_MAX_ATTEMPTS = 100;

/**
 * 生成候选文件名序列：原名 → base-1.ext → base-2.ext …
 * 预览（probe）与落盘（reserve）必须用同一序列，否则「预览名 ≠ 落盘名」。
 */
function uniqueNameCandidates(fileName) {
  const ext = path.extname(fileName);
  const base = path.basename(fileName, ext);
  return Array.from({ length: UNIQUE_NAME_MAX_ATTEMPTS }, (_, attempt) =>
    attempt === 0 ? fileName : `${base}-${attempt}${ext}`
  );
}

/**
 * 原子地占用一个不冲突的目标路径，同名时依次追加 -1、-2 …
 * 用于「重命名」「移动」与「导出写盘」，绝不静默覆盖用户已有文件。
 *
 * 为什么不能用「existsSync 探测 + 再写」：那是典型的 TOCTOU ——
 * 探测与真正落盘之间存在窗口，并发的两次导出（或另一个进程）可能探测到同一个空闲名字，
 * 后落盘的一方就静默覆盖了先落盘的一方。照片导出最不能接受的就是静默丢数据。
 *
 * 这里改用 `open(candidate, 'wx')`：'wx' 的语义是「独占创建，已存在则失败」，
 * 由内核保证原子性。成功即代表这个名字归本次调用所有；EEXIST 说明被别人抢先，
 * 递增序号重试即可。其余错误（EACCES / ENOENT / EROFS）重试没有意义，直接抛出。
 *
 * 返回占用成功的完整路径。占位用的文件句柄在这里立即关闭 —— 名字一旦被内核判给
 * 本次调用，就不会再被别的进程抢走，后续用普通写入打开它是安全的。
 * 调用方**必须**负责：若最终决定不使用这个路径，调用 `discardReservedPath()` 清掉占位
 * 文件，否则会在用户目录里留下一个空文件。
 */
async function reserveUniquePath(dir, fileName) {
  for (const candidateName of uniqueNameCandidates(fileName)) {
    const candidate = path.join(dir, candidateName);
    let handle;
    try {
      // eslint-disable-next-line no-await-in-loop
      handle = await fs.promises.open(candidate, 'wx');
    } catch (error) {
      if (error.code === 'EEXIST') continue;
      throw error;
    }
    // eslint-disable-next-line no-await-in-loop
    await handle.close();
    return candidate;
  }
  throw new Error(`同名文件过多，无法生成不冲突的文件名（已尝试 ${UNIQUE_NAME_MAX_ATTEMPTS} 次）`);
}

/** 丢弃一个已占位但最终没有使用的路径。best-effort：清理失败只记日志，不掩盖主流程的错误 */
async function discardReservedPath(reservedPath) {
  try {
    await fs.promises.unlink(reservedPath);
  } catch (error) {
    logger.warn(`Failed to clean up reserved placeholder ${reservedPath}:`, error.message);
  }
}

/**
 * 两个路径是否指向同一个文件（比较 inode）。
 * 用于区分「仅修改大小写」的重命名与真正的同名冲突
 * （macOS 默认大小写不敏感，仅比较字符串会误判为冲突）。
 */
function isSameFile(a, b) {
  try {
    const sa = fs.statSync(a);
    const sb = fs.statSync(b);
    return sa.dev === sb.dev && sa.ino === sb.ino;
  } catch {
    return false;
  }
}

/**
 * 两个路径是否指向同一个目录（比较 inode）。
 * 用于「移动到文件夹」时识别源文件已在目标目录中（stat 跟随符号链接，
 * /var 与 /private/var 这类差异也能正确判同）。
 */
function isSameDirectory(a, b) {
  try {
    const sa = fs.statSync(a);
    const sb = fs.statSync(b);
    return sa.isDirectory() && sb.isDirectory() && sa.dev === sb.dev && sa.ino === sb.ino;
  } catch {
    return path.resolve(a) === path.resolve(b);
  }
}

/**
 * 跨磁盘 / 跨卷移动：rename 抛 EXDEV 时退化为「复制成功后再删源文件」。
 *
 * 目标路径已由 reserveUniquePath 原子占位，因此这里用**普通** copyFile 覆写自己的
 * 占位文件即可 —— 不需要 COPYFILE_EXCL（那会因为占位文件已存在而必然失败），
 * 也不会与并发的另一次移动互相覆盖（名字已被我们独占）。
 *
 * 源文件删除失败（如只读卷）不再整体抛错——副本已落盘，返回 partial 中间态，
 * 由渲染层提示并可通过 priorTargets 幂等重试，绝不重复复制。
 *
 * ## 为什么删源之前必须 fsync + 校验
 *
 * `copyFile` 返回只代表数据交给了内核页缓存，不代表已落盘；而 `unlink` 是元数据操作，
 * APFS 会先提交它。若此刻断电 / 拔盘，可能出现「源已删、副本只写了一部分」——
 * 这是本项目唯一一处「先销毁、后验证」的写盘路径，必须把顺序扳回来：
 *   复制 → fsync 副本 → 比对头尾字节 → 才允许删源。
 * 校验失败时删掉不可信的副本、保留源，并明确报错（不是 partial：partial 的前提是副本可用）。
 */
async function moveAcrossDevices(srcPath, destPath) {
  await fs.promises.copyFile(srcPath, destPath);

  await fsyncPath(destPath);

  if (!(await copiesMatch(srcPath, destPath))) {
    // 副本不可信：删掉它（源是完好的，删副本不损失数据），让调用方拿到失败
    await fs.promises.unlink(destPath).catch(() => {});
    throw new Error('跨卷复制校验失败（内容不一致），已保留源文件');
  }

  try {
    await fs.promises.unlink(srcPath);
  } catch (error) {
    return { to: destPath, partial: true, error: error.message };
  }
  return { to: destPath, partial: false };
}

/**
 * 补删跨卷移动残留的源文件（重试入口）。
 * 副本必须**内容一致**才删源：只比体积会放过「长度相同但被截断」的坏副本。
 * 任一 stat / 读取失败或内容不一致返回 null（无法安全续删，走正常移动流程）；
 * 源已不存在视为移动已完成。
 */
async function resumePartialMove(srcPath, copiedPath) {
  let matched;
  try {
    matched = await copiesMatch(srcPath, copiedPath);
  } catch {
    return null;
  }
  if (!matched) return null;

  try {
    // 续删前再刷一次：上一次进程可能没等到数据落盘就被杀掉了
    await fsyncPath(copiedPath);
  } catch {
    // fsync 失败不阻断续删判定 —— 内容已经比对过；但也不能因此假装成功
    return null;
  }

  try {
    await fs.promises.unlink(srcPath);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

/** 头尾各取多少字节做内容比对：与内容指纹同一套取样思路，够用且便宜 */
const COPY_SAMPLE_BYTES = 64 * 1024;

async function readSample(filePath, position, length) {
  const handle = await fs.promises.open(filePath, 'r');
  try {
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, position);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

/**
 * 两个文件是否「内容一致」：体积相同 + 头尾各 64KB 逐字节相同。
 *
 * 为什么不用全文件哈希：跨卷移动的代价本来就在 IO 上，再读一遍全文件等于把
 * 移动耗时翻倍。头尾采样能抓住截断、零填充、写错块这三类真实故障，
 * 且与 `fingerprint.cjs` 的口径一致。
 */
async function copiesMatch(aPath, bPath) {
  const [aStat, bStat] = await Promise.all([fs.promises.stat(aPath), fs.promises.stat(bPath)]);
  if (aStat.size !== bStat.size) return false;
  if (aStat.size === 0) return true;

  const headLength = Math.min(COPY_SAMPLE_BYTES, aStat.size);
  const tailLength = Math.min(COPY_SAMPLE_BYTES, aStat.size);
  const tailPosition = aStat.size - tailLength;

  const [aHead, bHead, aTail, bTail] = await Promise.all([
    readSample(aPath, 0, headLength),
    readSample(bPath, 0, headLength),
    readSample(aPath, tailPosition, tailLength),
    readSample(bPath, tailPosition, tailLength),
  ]);

  return aHead.equals(bHead) && aTail.equals(bTail);
}

/**
 * 把文件内容刷到稳定存储。
 *
 * 为什么需要它：`writeFile` / `copyFile` 返回只代表数据进了页缓存。
 * `rename` / `unlink` 是元数据操作，可能先于数据块落盘 —— 断电后会出现
 * 「文件名在、内容为空」这种最难解释的损坏。fsync 是唯一能约束顺序的手段。
 */
async function fsyncPath(target) {
  const handle = await fs.promises.open(target, 'r+');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/** 对目录 fsync：保证 rename 这个「名字变更」本身也落了盘 */
async function fsyncDirectory(dirPath) {
  let handle;
  try {
    handle = await fs.promises.open(dirPath, 'r');
    await handle.sync();
  } catch {
    // 部分平台 / 文件系统不支持对目录 fsync。它只是加固，不该阻断主流程。
  } finally {
    await handle?.close().catch(() => {});
  }
}

/**
 * 写入文件并确保落盘。用于「临时文件 + rename」的原子写：
 * 只有先 fsync 临时文件，rename 之后的内容才是完整的。
 */
async function writeFileDurable(target, data, encoding) {
  const handle = await fs.promises.open(target, 'w');
  try {
    await handle.writeFile(data, encoding ? { encoding } : undefined);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/**
 * 按字节复制一个文件，并确认已经落盘。
 *
 * 导出「原格式」时不要绕 base64：一张 50 MB 的原图在渲染层要经历
 * Buffer → base64 字符串 → IPC 结构化克隆 → Buffer，峰值内存是文件体积的数倍。
 * 直接在主进程复制既省内存，也不会改变任何字节（HEIC / RAW / 视频都能原样带走）。
 */
async function copyFileDurable(source, target) {
  await fs.promises.copyFile(source, target);
  await fsyncPath(target);
}

/**
 * 目标目录是否可写：只读卷（DMG 挂载、写保护的外置盘）在真正落盘时会抛 EROFS，
 * 但那时可能已经占位 / 复制了一半。写操作入口先问一次，能给出可读的原因。
 *
 * 返回 null 表示可写；否则返回面向用户的中文说明。
 */
async function ensureWritableDir(dirPath) {
  try {
    await fs.promises.access(dirPath, fs.constants.W_OK);
    return null;
  } catch {
    return '目标位置所在磁盘是只读的（或在系统里没有写入权限），无法写入';
  }
}

module.exports = {
  UNIQUE_NAME_MAX_ATTEMPTS,
  uniqueNameCandidates,
  reserveUniquePath,
  discardReservedPath,
  isSameFile,
  isSameDirectory,
  moveAcrossDevices,
  resumePartialMove,
  copiesMatch,
  fsyncPath,
  fsyncDirectory,
  writeFileDurable,
  copyFileDurable,
  ensureWritableDir,
};
