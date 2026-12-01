/**
 * 导航守卫与权限拒绝（R7-03）。
 *
 * 背景：CSP 管不住顶层导航，而 Electron 的 window.open 默认继承 preload。
 * 一次导航 = 把 window.electronAPI 的 80 个方法交给外部页面，白名单随之外泄。
 * 这里验证三件事：
 *   1. 判据函数对「自家 / 外部」的划分正确；
 *   2. will-navigate 拦下外部地址、放行自家地址；
 *   3. window.open 一律 deny，权限请求一律 false。
 */
const path = require('path');
const { loadMainProcess, createChecker, waitForMainWindow, APP_ROOT } = require('./harness.cjs');
const { isAllowedAppUrl } = require('../../electron/main/navigation.cjs');

const check = createChecker();

/* -------------------------------------------------------------------------- */
/* 1. 判据：纯函数，直接喂 URL                                                 */
/* -------------------------------------------------------------------------- */
check.section('1. isAllowedAppUrl 判据');

const FILE_APP = `file://${path.join(APP_ROOT, 'dist', 'index.html')}`;

check.check('生产入口自身放行', isAllowedAppUrl(FILE_APP, FILE_APP));
check.check('生产入口 + hash 放行', isAllowedAppUrl(`${FILE_APP}#/photos`, FILE_APP));
check.check('生产入口 + query 放行', isAllowedAppUrl(`${FILE_APP}?a=1`, FILE_APP));
check.check(
  '同目录其它文件拒绝',
  !isAllowedAppUrl(`file://${path.join(APP_ROOT, 'dist', 'evil.html')}`, FILE_APP)
);
check.check('外部 https 拒绝', !isAllowedAppUrl('https://evil.example.com/', FILE_APP));
check.check('file:// 指向用户目录拒绝', !isAllowedAppUrl('file:///etc/passwd', FILE_APP));
check.check('data: 拒绝', !isAllowedAppUrl('data:text/html,<script>1</script>', FILE_APP));
check.check('javascript: 拒绝', !isAllowedAppUrl('javascript:alert(1)', FILE_APP));
check.check(
  '空串 / 非字符串拒绝',
  !isAllowedAppUrl('', FILE_APP) && !isAllowedAppUrl(null, FILE_APP)
);
check.check('非法 URL 拒绝', !isAllowedAppUrl('http://[', FILE_APP));

const DEV_APP = 'http://127.0.0.1:3000';
check.check('开发：同源放行', isAllowedAppUrl('http://127.0.0.1:3000/index.html', DEV_APP));
check.check(
  '开发：同源 HMR 路径放行',
  isAllowedAppUrl('http://127.0.0.1:3000/@vite/client', DEV_APP)
);
check.check('开发：不同端口拒绝', !isAllowedAppUrl('http://127.0.0.1:3001/', DEV_APP));
check.check('开发：外部域名拒绝', !isAllowedAppUrl('http://evil.example.com/', DEV_APP));

/* -------------------------------------------------------------------------- */
/* 2. 接线：守卫真的装到了 webContents 上                                      */
/* -------------------------------------------------------------------------- */
(async () => {
  const app = loadMainProcess();
  // 守卫装在建窗回调里，必须等窗口建出来（固定 setTimeout 在负载下会假失败）
  await waitForMainWindow(app);

  check.section('2. 守卫已安装');

  const openHandler = app.getWindowOpenHandler();
  check.check('安装了 setWindowOpenHandler', typeof openHandler === 'function');

  const navigateHandlers = app.webContentsEvents['will-navigate'] ?? [];
  check.check(
    '安装了 will-navigate',
    navigateHandlers.length === 1,
    `count=${navigateHandlers.length}`
  );

  check.section('3. 行为');

  if (openHandler) {
    const result = openHandler({ url: 'https://evil.example.com/' });
    check.check(
      'window.open 返回 deny',
      result && result.action === 'deny',
      JSON.stringify(result)
    );
  }

  const fire = (url) => {
    let prevented = false;
    const event = {
      preventDefault: () => {
        prevented = true;
      },
    };
    for (const fn of navigateHandlers) fn(event, url);
    return prevented;
  };

  check.check('外部地址被 preventDefault', fire('https://evil.example.com/'));
  check.check('自家地址不被拦截', !fire(FILE_APP));
  // 兼容 Electron 新版把第二参换成 details 对象的形状
  let preventedDetails = false;
  for (const fn of navigateHandlers) {
    fn({ preventDefault: () => (preventedDetails = true) }, { url: 'https://evil.example.com/' });
  }
  check.check('details 形状同样被拦截', preventedDetails);

  check.section('4. 权限一律拒绝');

  const permissionHandler = app.getPermissionHandler();
  check.check('安装了 setPermissionRequestHandler', typeof permissionHandler === 'function');
  if (permissionHandler) {
    for (const permission of ['media', 'geolocation', 'notifications', 'clipboard-read']) {
      let granted = null;
      permissionHandler({}, permission, (value) => {
        granted = value;
      });
      check.check(`拒绝 ${permission}`, granted === false, String(granted));
    }
  }

  const permissionCheck = app.getPermissionCheckHandler();
  check.check('安装了 setPermissionCheckHandler', typeof permissionCheck === 'function');
  if (permissionCheck)
    check.check('同步权限查询返回 false', permissionCheck({}, 'media', '') === false);

  process.exit(check.summary() > 0 ? 1 : 0);
})();
