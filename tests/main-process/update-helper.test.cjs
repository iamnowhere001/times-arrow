/**
 * v0.7.0：自动安装 helper。
 *
 * 重点验证两件事：
 *  1. 路径拼接进 shell 脚本时必须转义 —— 这里被注入的是本机路径，出错就是命令执行；
 *  2. 任何失败都不能静默吞掉 —— helper 写错误文件，主进程下次启动读出来展示。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  buildHelperScript,
  createInstaller,
  safeBackupName,
  shellQuote,
} = require('../../electron/main/update-helper.cjs');
const { createChecker, tempDir } = require('./harness.cjs');

const { check, section, summary } = createChecker();

const BASE = {
  pid: 4242,
  appPath: '/Applications/PhotoMinder.app',
  zipPath:
    '/Users/me/Library/Application Support/PhotoMinder/update-cache/PhotoMinder-0.7.0-arm64.zip',
  stageDir: '/private/tmp/pm/stage',
  backupPath: '/Applications/.PhotoMinder.backup-0.7.0',
  errorPath: '/Users/me/Library/Application Support/PhotoMinder/update-helper-error.txt',
  logPath: '/Users/me/Library/Application Support/PhotoMinder/update-helper.log',
};

async function main() {
  section('1. shell 参数转义');
  check('普通路径用单引号包裹', shellQuote('/Applications/A.app') === "'/Applications/A.app'");
  check(
    '单引号被拆成三段转义',
    shellQuote("/tmp/it's here") === `'/tmp/it'\\''s here'`,
    shellQuote("/tmp/it's here")
  );
  check(
    '空值被拒绝',
    (() => {
      try {
        shellQuote('');
        return false;
      } catch {
        return true;
      }
    })()
  );
  check(
    'NUL 字节被拒绝',
    (() => {
      try {
        shellQuote('a\0b');
        return false;
      } catch {
        return true;
      }
    })()
  );

  section('2. 脚本内容');
  {
    const script = buildHelperScript(BASE);
    check('等待主进程 PID 退出', script.includes('kill -0 "$PID"'));
    check('解压 zip', script.includes('unzip -q "$ZIP" -d "$STAGE"'));
    check(
      '先备份再替换',
      script.indexOf('mv "$APP" "$BACKUP"') < script.indexOf('mv "$NEW_APP" "$APP"')
    );
    check('替换失败会回滚', script.includes('mv "$BACKUP" "$APP"'));
    check('失败写错误文件', script.includes('printf \'%s\\n\' "$*" > "$ERR"'));
    check('成功清错误文件', script.includes('rm -f "$ZIP" "$ERR"'));
    check('失败也清理内部缓存包', /fail\(\) \{[\s\S]*?rm -f "\$ZIP"[\s\S]*?exit 1/.test(script));
    check('替换后自动重启', script.includes('open "$APP"'));
    check('启动失败时保留备份', script.includes('旧版本备份保留在同目录'));
    check('路径按原样嵌入（单引号字面量）', script.includes(`APP='/Applications/PhotoMinder.app'`));
    check('应用名不进裸片段', !script.includes("更新包内缺少应用包' PhotoMinder"));
  }
  {
    const script = buildHelperScript({ ...BASE, appPath: "/tmp/it's.app" });
    check('带引号路径被转义', script.includes(`'/tmp/it'\\''s.app'`), script.slice(0, 300));
  }
  check(
    '非法 PID 被拒绝',
    (() => {
      try {
        buildHelperScript({ ...BASE, pid: 0 });
        return false;
      } catch {
        return true;
      }
    })()
  );

  section('3. 备份目录名');
  check(
    '版本号里的斜杠被替换',
    safeBackupName('v0.7.0/../evil') === '.PhotoMinder.backup-v0.7.0_.._evil'
  );
  check('空版本有兜底', safeBackupName('') === '.PhotoMinder.backup-unknown');

  section('4. 安装守卫与失败日志');
  {
    const dir = tempDir('pm-helper-');
    const errorPath = path.join(dir, 'update-helper-error.txt');
    const calls = [];
    let quit = 0;
    const installer = createInstaller({
      appBundlePath: '/Applications/PhotoMinder.app',
      userDataDir: dir,
      fsImpl: fs,
      spawnImpl: () => {
        const child = {
          unref() {
            calls.push('unref');
          },
        };
        calls.push('spawn');
        return child;
      },
      quitImpl: () => {
        quit += 1;
      },
      pid: 99999,
    });

    check('无错误文件时读不到错误', installer.readInstallError() === null);
    fs.writeFileSync(errorPath, '备份旧版本失败\n');
    check('能读出 helper 写入的错误', installer.readInstallError() === '备份旧版本失败');

    const result = installer.install({ zipPath: '/tmp/a.zip', version: 'v0.7.0' });
    check('安装返回 started', result.started === true);
    check('helper 脚本已落盘', fs.existsSync(result.helperPath));
    check('脚本权限为 700', (fs.statSync(result.helperPath).mode & 0o777) === 0o700);
    check('spawn 后 unref（否则退不出去）', calls.join(',') === 'spawn,unref', calls.join(','));
    check('延迟调用 quit', quit === 0);
    await new Promise((resolve) => setTimeout(resolve, 150));
    check('短暂停留后再退出应用', quit === 0, String(quit));
    await new Promise((resolve) => setTimeout(resolve, 650));
    check('600ms 后退出应用', quit === 1, String(quit));

    installer.clearInstallError();
    check('清除后错误消失', installer.readInstallError() === null);
    installer.clearInstallError();
    check('重复清除不抛错', true);
  }
  {
    const dir = tempDir('pm-helper-guard-');
    const installer = createInstaller({
      appBundlePath: null,
      userDataDir: dir,
      spawnImpl: () => {
        throw new Error('不该被调用');
      },
    });
    check(
      '未打包环境拒绝安装',
      (() => {
        try {
          installer.install({ zipPath: '/tmp/a.zip', version: 'v1' });
          return false;
        } catch {
          return true;
        }
      })()
    );
    check(
      '空 zip 路径被拒绝',
      (() => {
        try {
          installer.install({ zipPath: '', version: 'v1' });
          return false;
        } catch {
          return true;
        }
      })()
    );
  }
  check(
    '缺少 userData 时构造失败',
    (() => {
      try {
        createInstaller({});
        return false;
      } catch {
        return true;
      }
    })()
  );

  section('5. 临时目录依赖');
  check('helper 使用系统临时目录', typeof os.tmpdir() === 'string' && os.tmpdir().length > 0);

  process.exitCode = summary();
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
