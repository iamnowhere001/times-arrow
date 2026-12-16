'use strict';

/**
 * 自动安装的落地环节（v0.7.0）。
 *
 * 为什么需要一个独立 helper：macOS 不允许替换正在运行的应用 bundle
 * （可执行文件已被映射到内存）。所以下载与校验完成后，由这里 spawn 一个
 * 脱离父进程的 /bin/sh 脚本，等主进程退出后再做「备份 → 替换 → 重启」。
 *
 * 不做的事：
 *  - 不接收任何渲染层路径。zip 路径、应用路径、备份位置全部由主进程推导。
 *  - 不签名、不公证。zip 内的 app 已在 afterPack 阶段做过 ad-hoc 签名，
 *    解压不会破坏 Mach-O 内的签名；应用内 fetch 下载也不带 quarantine 属性。
 *  - 不静默吞错。helper 把失败写进 userData/update-helper-error.txt，
 *    下次启动时由 updater 读取并在界面上反馈。
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

/** 等待主进程退出的轮询上限：150 × 0.2s = 30s */
const QUIT_WAIT_TICKS = 150;
/** 给界面留出「正在重启完成更新」反馈的短暂停留，随后主进程退出 */
const QUIT_DELAY_MS = 600;

/**
 * 把值包成 POSIX shell 的单引号字面量。
 * 路径可能含空格、引号甚至 `$`，直接拼接会被 shell 当成命令 —— 必须转义。
 */
function shellQuote(value) {
  if (typeof value !== 'string' || !value) {
    throw new Error('helper 参数必须是非空字符串');
  }
  if (value.includes('\0')) throw new Error('helper 参数含有非法字符');
  return `'${value.replace(/'/g, "'\\''")}'`;
}

/**
 * 生成安装脚本。参数全部经过 shellQuote，不接受未转义的原始片段。
 *
 * 脚本自己负责回滚：mv 旧 app 到备份位之后，替换失败会立刻把备份移回。
 * 成功时删除错误文件；失败时写入错误文件，供下次启动展示。
 */
function buildHelperScript({
  pid,
  appPath,
  zipPath,
  stageDir,
  backupPath,
  errorPath,
  logPath,
  appName = 'PhotoMinder',
  waitTicks = QUIT_WAIT_TICKS,
}) {
  if (!Number.isInteger(pid) || pid <= 0) throw new Error('helper PID 无效');
  const q = shellQuote;
  const newAppPath = path.join(stageDir, `${appName}.app`);

  return `#!/bin/sh
# 由显影生成：等主进程退出后替换应用包并重启。请勿手动修改。
set -u

PID=${q(String(pid))}
APP=${q(appPath)}
ZIP=${q(zipPath)}
STAGE=${q(stageDir)}
BACKUP=${q(backupPath)}
NEW_APP=${q(newAppPath)}
ERR=${q(errorPath)}
LOG=${q(logPath)}

log() { printf '%s %s\\n' "$(date '+%H:%M:%S')" "$*" >> "$LOG"; }
# 内部缓存包无论成功失败都不留在本机：失败时下次重试重新下载，避免残留安装包
fail() {
  log "安装失败: $*"
  rm -f "$ZIP" 2>/dev/null || true
  printf '%s\\n' "$*" > "$ERR"
  exit 1
}

i=0
while kill -0 "$PID" 2>/dev/null; do
  i=$((i + 1))
  [ "$i" -ge ${waitTicks} ] && fail '等待应用退出超时'
  sleep 0.2
done

log '主进程已退出，开始替换应用'
rm -rf "$STAGE" 2>/dev/null || true
mkdir -p "$STAGE" || fail '无法创建暂存目录'
unzip -q "$ZIP" -d "$STAGE" || fail '解压更新包失败'
[ -d "$NEW_APP" ] || fail '更新包内缺少应用包'
[ -d "$APP" ] || fail '当前应用路径不存在'

rm -rf "$BACKUP" 2>/dev/null || true
mv "$APP" "$BACKUP" || fail '备份旧版本失败'
if ! mv "$NEW_APP" "$APP"; then
  mv "$BACKUP" "$APP" 2>/dev/null || true
  fail '替换应用失败，已尝试回滚'
fi

if ! open "$APP"; then
  # 启动失败时保留备份：用户仍可手动移回旧版本，不留死无对证的半成品。
  rm -f "$ZIP" 2>/dev/null || true
  printf '%s\\n' '新版本已就位但自动启动失败，请手动打开应用；旧版本备份保留在同目录' > "$ERR"
  log '自动启动失败，请手动打开应用'
  exit 1
fi
rm -rf "$STAGE" "$BACKUP" 2>/dev/null || true
rm -f "$ZIP" "$ERR" 2>/dev/null || true
log '安装完成'
`;
}

/** 从 process.execPath 反推 .app bundle 路径；开发模式（非打包）返回 null */
function resolveAppBundlePath() {
  if (process.platform !== 'darwin') return null;
  const execPath = process.execPath;
  const bundle = path.resolve(execPath, '..', '..', '..');
  return path.extname(bundle) === '.app' && fs.existsSync(bundle) ? bundle : null;
}

/** 备份目录名只保留安全字符，避免 tag 里的奇怪内容进入 shell 路径 */
function safeBackupName(version) {
  const cleaned = String(version || 'unknown').replace(/[^A-Za-z0-9._-]/g, '_');
  return `.PhotoMinder.backup-${cleaned}`;
}

function createInstaller({
  appBundlePath = resolveAppBundlePath(),
  userDataDir,
  spawnImpl = spawn,
  fsImpl = fs,
  quitImpl = () => {},
  pid = process.pid,
}) {
  if (!userDataDir) throw new Error('缺少 userData 目录，无法记录安装结果');

  const errorPath = path.join(userDataDir, 'update-helper-error.txt');
  const logPath = path.join(userDataDir, 'update-helper.log');

  /** 上次安装的失败原因；成功安装后 helper 会删除该文件 */
  function readInstallError() {
    try {
      const text = fsImpl.readFileSync(errorPath, 'utf8').trim();
      return text || null;
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  }

  function clearInstallError() {
    try {
      fsImpl.unlinkSync(errorPath);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }

  /**
   * 启动安装并退出当前应用。
   * @returns {{ started: boolean, appPath: string, helperPath: string }}
   */
  function install({ zipPath, version }) {
    if (!appBundlePath) throw new Error('只有打包后的桌面应用支持自动安装');
    if (typeof zipPath !== 'string' || !zipPath) throw new Error('更新包路径无效');

    const workDir = path.join(os.tmpdir(), `photominder-update-${pid}`);
    const helperPath = path.join(workDir, 'install.sh');
    const stageDir = path.join(workDir, 'stage');
    const backupPath = path.join(path.dirname(appBundlePath), safeBackupName(version));

    fsImpl.mkdirSync(workDir, { recursive: true });
    const script = buildHelperScript({
      pid,
      appPath: appBundlePath,
      zipPath,
      stageDir,
      backupPath,
      errorPath,
      logPath,
    });
    fsImpl.writeFileSync(helperPath, script, { mode: 0o700 });

    const child = spawnImpl('/bin/sh', [helperPath], {
      detached: true,
      stdio: 'ignore',
    });
    // helper 必须活过父进程；不 unref 会让Electron一直等子进程而退不出去
    child.unref?.();

    // 给 IPC 返回与界面反馈留一点时间，再让主进程退出
    setTimeout(() => quitImpl(), QUIT_DELAY_MS);
    return { started: true, appPath: appBundlePath, helperPath };
  }

  return {
    install,
    readInstallError,
    clearInstallError,
    getPaths: () => ({ errorPath, logPath }),
  };
}

module.exports = {
  QUIT_DELAY_MS,
  QUIT_WAIT_TICKS,
  buildHelperScript,
  createInstaller,
  resolveAppBundlePath,
  safeBackupName,
  shellQuote,
};
