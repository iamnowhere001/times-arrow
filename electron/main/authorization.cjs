'use strict';

const fs = require('fs');
const path = require('path');

function createAuthorization() {
  // ---------------------------------------------------------------------------
  // 会话级路径授权（安全边界）
  // ---------------------------------------------------------------------------
  // 渲染进程能访问的磁盘路径必须来自「用户主动选择」：系统对话框里选中的文件 / 文件夹、
  // 拖放进窗口的文件，或应用自己持久化后在启动时恢复的来源。其余一律拒绝。
  //
  // 为什么需要这一层：
  //   1. pm:// 注册为 standard + secure + corsEnabled + bypassCSP 的特权协议，
  //      原图 / 原视频都经由 pm://file/<base64url> 流式返回。若不设白名单，
  //      任意一段 base64 就是「读取本机任意文件」的完整原语 ——
  //      一旦渲染层出现内容级注入（被当作图片加载的 SVG、将来引入的远程内容等），
  //      <img src="pm://local/file/…"> 就能把文件读进页面。
  //   2. 文件类 IPC（read / write / delete / rename / move / open）同理：
  //      它们直接作用于磁盘，不应接受渲染层任意指定的路径。
  //
  // 边界说明：这层防的是「内容级攻击」（无法调用 IPC 的注入内容），
  // 而不是「渲染进程被完全攻破」——后者天然拥有全部 IPC 能力，无法在 IPC 层拦住。
  const authorizedRoots = new Set();
  const authorizedFiles = new Set();

  /**
   * 已判定「授权通过」的路径缓存（raw 键 → 规范键）。
   *
   * 为什么需要：`isPathAuthorized` 位于看图热路径上 —— 每一次 `pm://file` 请求
   * （含视频的每一段 Range 请求、同一张大图的重复加载）都会走一遍 `canonicalize`，
   * 而后者是 `fs.realpathSync.native` 同步文件系统调用。实测这是主进程里最贵的
   * 一次「纯校验」开销，且 99% 的请求是同一个路径的重复。
   *
   * 安全性：只缓存**已通过**的结果，负结果一律不缓存（授权集合只增不减，
   * 缓存拒绝会在新增授权后变成错误拒绝）。授权集合发生任何变化时整表失效。
   * 代价：同一路径在一次会话内只 realpath 一次 —— 若之后库里某个文件被替换成
   * 指向授权范围之外的符号链接，这一条仍会按「授权通过」放行。判定为可接受：
   * 能改写库内文件的本地进程本就有权读取这些文件，不构成新的越权路径；
   * 而扫描阶段对符号链接目录一律不跟随（见 media-pipeline 的 skippedSymlinkDirs）。
   */
  const AUTH_PATH_CACHE_LIMIT = 50000;
  const authorizedPathCache = new Map();

  function rememberAuthorized(raw, canonical) {
    // FIFO 淘汰：Map 的插入顺序就是访问顺序的近似，不做真正的 LRU（成本不值）
    if (authorizedPathCache.size >= AUTH_PATH_CACHE_LIMIT) {
      const oldest = authorizedPathCache.keys().next().value;
      if (oldest !== undefined) authorizedPathCache.delete(oldest);
    }
    authorizedPathCache.set(raw, canonical);
  }

  /**
   * 取规范路径：优先解析符号链接（realpath）。
   *
   * 为什么不能「realpath 失败就简单退回 path.resolve」：
   * 目标可能**尚不存在** —— 「重命名到新名字」「导出为新文件」的目标路径本来就不在磁盘上，
   * realpath 必然抛 ENOENT。此时若退化成 path.resolve，拿到的是**未解析符号链接**的形式，
   * 而授权根目录里存的是解析后的形式，两者一比就永远不相等。
   * 在 macOS 上这不是边缘情况：/var 与 /tmp 都是指向 /private/var、/private/tmp 的符号链接，
   * 于是「临时目录下的合法目标」会被整体判为未授权，重命名与导出直接失败。
   *
   * 正确做法：向上找到**最深的已存在祖先**做 realpath，再把剩余的不存在部分原样拼回去。
   * 这样 `…/lib/new-name.jpg` 与授权根 `…/lib` 落在同一套规范形式上，比较才有意义。
   */
  function canonicalize(target) {
    if (typeof target !== 'string' || !target) return '';
    let resolved;
    try {
      resolved = path.resolve(target);
    } catch {
      return '';
    }

    try {
      return fs.realpathSync.native(resolved);
    } catch {
      // 目标不存在：继续向上找已存在的祖先
    }

    const tail = [path.basename(resolved)];
    let ancestor = path.dirname(resolved);
    // 到根目录为止（path.dirname('/') === '/'）
    while (ancestor !== path.dirname(ancestor)) {
      try {
        return path.join(fs.realpathSync.native(ancestor), ...tail);
      } catch {
        tail.unshift(path.basename(ancestor));
        ancestor = path.dirname(ancestor);
      }
    }
    // 连根都解析不了（极罕见）：退回 resolve 的结果，至少保持绝对路径语义
    return resolved;
  }

  /** 比较用路径：Windows 文件系统大小写不敏感，统一小写 */
  function comparable(target) {
    const canonical = canonicalize(target);
    if (!canonical) return '';
    return process.platform === 'win32' ? canonical.toLowerCase() : canonical;
  }

  /**
   * 只做 `path.resolve` 的键（不碰文件系统）。
   * 作为缓存键：同一个字符串请求第二次命中，`canonicalize` 完全不必执行。
   */
  function rawKey(target) {
    if (typeof target !== 'string' || !target) return '';
    let resolved;
    try {
      resolved = path.resolve(target);
    } catch {
      return '';
    }
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  }

  /** 规范路径是否落在已授权根目录下（或本身是已授权文件） */
  function matchesAuthorized(target) {
    if (!target) return false;
    if (authorizedFiles.has(target)) return true;
    for (const root of authorizedRoots) {
      if (target === root) return true;
      const rel = path.relative(root, target);
      // rel 为空 = 同一路径（上面已判）；以 .. 开头或为绝对路径 = 在根目录之外。
      // 用 path.relative 而非字符串前缀比较，避免 /a/bc 被误判为在 /a/b 之下。
      if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return true;
    }
    return false;
  }

  /** 授权集合变化：任何新增授权都可能让此前的负结果变正，缓存整表失效 */
  function invalidatePathCache() {
    authorizedPathCache.clear();
  }

  function authorizeRoot(dirPath) {
    const key = comparable(dirPath);
    if (key) authorizedRoots.add(key);
    invalidatePathCache();
  }

  function authorizeFile(filePath) {
    const key = comparable(filePath);
    if (key) authorizedFiles.add(key);
    invalidatePathCache();
  }

  /**
   * 批量授权：目录进 roots（其下所有内容随之可访问），文件进 files。
   * 路径当前不存在时按「有无扩展名」猜测形态 —— 恢复来源时目标目录可能临时不可用
   * （外接卷未挂载），此时仍要授权，否则卷挂载后整库都读不到。
   */
  function authorizePaths(paths) {
    if (!Array.isArray(paths)) return;
    for (const target of paths) {
      if (typeof target !== 'string' || !target) continue;
      let isDir;
      try {
        isDir = fs.statSync(target).isDirectory();
      } catch {
        isDir = !path.extname(target);
      }
      if (isDir) authorizeRoot(target);
      else authorizeFile(target);
    }
  }

  /** 目标路径是否落在某个已授权根目录之下（或本身就是已授权的单个文件） */
  function isPathAuthorized(targetPath) {
    const raw = rawKey(targetPath);
    if (!raw) return false;

    // 热路径：本次会话已经判定通过的同一路径，直接拿规范结果比对，不再碰文件系统
    const cached = authorizedPathCache.get(raw);
    if (cached !== undefined) return matchesAuthorized(cached);

    const canonical = comparable(targetPath);
    if (!matchesAuthorized(canonical)) return false;
    rememberAuthorized(raw, canonical);
    return true;
  }

  /** 统一的拒绝文案：不区分「不存在」与「未授权」，避免变成路径探测接口 */
  const UNAUTHORIZED_ERROR = '未授权的路径（该路径不在本次会话已打开的图库范围内）';

  return {
    UNAUTHORIZED_ERROR,
    authorizeRoot,
    authorizeFile,
    authorizePaths,
    isPathAuthorized,
  };
}

module.exports = { createAuthorization };
