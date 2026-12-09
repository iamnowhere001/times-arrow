import path from 'path';
import { createRequire } from 'module';
import { defineConfig, normalizePath, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// 主进程是 CommonJS，这里用 createRequire 取同一份 CSP 定义，
// 保证「响应头下发的策略」与「构建期写进 index.html 的 meta」逐字一致。
// 变量名刻意避开 `require`：配置文件可能被以 CJS 形式求值，重名会直接报错。
const nodeRequire = createRequire(import.meta.url);
// 用 META 变体：`frame-ancestors` 在 <meta> 中被规范忽略，带上去只会多一条控制台告警
const { CSP_PROD_META } = nodeRequire('./electron/lib/csp.cjs') as { CSP_PROD_META: string };

/**
 * 主进程与渲染层共用的那份 CommonJS 模块的路径。
 * 与 `src/lib/media/photoHash.ts` 里的相对导入指向同一个文件。
 */
const SHARED_CJS_PATH = normalizePath(path.resolve(import.meta.dirname, 'electron/lib/dhash.cjs'));

/**
 * 把主进程那份 CommonJS 的共享模块（`electron/lib/dhash.cjs`）转成 ESM，供渲染层具名导入。
 *
 * ## 为什么必须有这个插件
 *
 * Vite 的 CJS 互操作只覆盖 `node_modules` 里的依赖（走依赖预构建）；
 * **项目源码里的 `.cjs` 会被原样发给浏览器**。浏览器按 ESM 解析它，
 * 而文件里一条 `export` 都没有，于是 `import { HASH_WIDTH } from '.../dhash.cjs'`
 * 在链接阶段直接失败：`does not provide an export named 'HASH_WIDTH'`。
 * （注意 URL 上的 `?import` 只是 Vite 的请求标记，不代表它做了 CJS→ESM 转换；
 * 也不能靠给 `esbuild.include` 加 `.cjs` 解决 —— 那一步不做模块格式转换。）
 *
 * ## 为什么不直接把 dhash 改写成 ESM
 *
 * 主进程是 CommonJS，`require()` 一份 ESM 要额外依赖 Node 的 `require(esm)`
 * （多一个运行时版本约束）；而「同一算法只有一份实现」是本项目刻意守住的约束
 * （见 `tests/unit/dhash.test.ts` 的跨入口一致性断言）。所以这里选择
 * 在构建期做一次机械转换，而不是把实现拆成两份。
 *
 * ## 转换方式
 *
 * 把原始 CJS 源码原封不动地包进一个提供 `module` / `exports` 的 IIFE
 * （纯粹搬壳，不含任何算法知识），再按 `module.exports` 的**实际键名**生成具名导出。
 * 键名在配置求值时由 Node 直接 `require` 该文件得到，因此实现里增删导出项
 * 不需要同步改这里，也就不会出现「声明与实现漂移」。
 *
 * 前置约束：被包裹的模块不能有 `require()` 调用 —— dhash.cjs 是纯函数模块，没有依赖。
 *
 * ## 为什么只作用于 dev（`apply: 'serve'`）
 *
 * 生产构建走 rolldown，它**自带** CJS 互操作（按扩展名识别 `.cjs` 并解析具名导出），
 * 根本不需要转换；反过来，若在构建期也注入 `export`，rolldown 会按扩展名把该文件
 * 判定为 CJS 模块，然后报「Cannot use export statement outside a module」。
 * 所以两边各用各的原生能力：dev 靠本插件，build 靠 rolldown。
 */
function sharedCjsAsEsm(): Plugin {
  // 配置求值时先 require 一次：既拿到导出键名，也让实现本身出错时在启动阶段就暴露
  const exportNames = Object.keys(nodeRequire(SHARED_CJS_PATH) as Record<string, unknown>).filter(
    (name) => name !== '__esModule' && /^[A-Za-z_$][\w$]*$/.test(name)
  );

  const namedExports = exportNames
    .map((name) => `export const ${name} = sharedModule.exports.${name};`)
    .join('\n');

  return {
    name: 'photominder-shared-cjs-as-esm',
    // 只在 dev 生效：构建期由 rolldown 自带的 CJS 互操作负责（见上方注释）
    apply: 'serve',
    // 必须 pre：否则会先被其它插件按「没有 ESM 导出的模块」处理掉
    enforce: 'pre',
    transform(source, id) {
      // 只认这一个文件；id 可能带 `?import` / `?t=` 等查询串
      if (normalizePath(id.split('?')[0]) !== SHARED_CJS_PATH) return null;

      return [
        '// 由 vite.config.mts 的 sharedCjsAsEsm 插件生成，请勿手改',
        'const sharedModule = { exports: {} };',
        '(function (module, exports) {',
        source,
        '})(sharedModule, sharedModule.exports);',
        namedExports,
        'export default sharedModule.exports;',
      ].join('\n');
    },
  };
}

/**
 * 生产构建时把 CSP 写进 index.html 的 `<meta http-equiv>`。
 *
 * 为什么主进程已经下发响应头了还要 meta：响应头依赖 `onHeadersReceived` 这条链路，
 * 一旦将来更换加载方式（改成 `loadFile`、或把渲染层挪到自定义协议上），头部策略
 * 有可能被漏掉，而 meta 是随文档走的、不依赖主进程。两者同时存在时浏览器取交集，
 * 因此 meta 只需覆盖生产场景 —— 开发环境交给主进程按环境下发（dev 需要放行 Vite）。
 *
 * 只用 `apply: 'build'`：dev 模式由主进程的 CSP_DEV 负责，注入 CSP_PROD 会白屏。
 */
function injectCspMeta(): Plugin {
  return {
    name: 'photominder-inject-csp-meta',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace(
        /<head(\s[^>]*)?>/i,
        (match) =>
          `${match}\n    <meta http-equiv="Content-Security-Policy" content="${CSP_PROD_META}" />`
      );
    },
  };
}

export default defineConfig({
  base: './',
  server: {
    // 只监听回环地址：这个应用的核心承诺是「纯本地」，dev server 没有理由出现在局域网里。
    // 2026-11-20 复核发现此处曾被设为 0.0.0.0 + allowedHosts: true（自 Electron 44 迁移起），
    // 与文档声明的「已改回 127.0.0.1」不符；现复位并加静态守卫（tests/unit/devServerConfig.test.ts）。
    // 需要本机以外的设备访问时，请临时用 `npm run dev -- --host <ip>`，不要改这里的默认值。
    host: '127.0.0.1',
    port: 3000,
    strictPort: true,
    // 启动时先转译入口及其静态依赖，首屏请求不必再排队等冷转译
    warmup: { clientFiles: ['./src/main.tsx'] },
  },
  // 渲染层只跑在 Electron 里，不需要为旧浏览器降级。默认 target 会按
  // 「广泛可用浏览器」把可选链、类字段等降级成更长的写法，白付体积与解析成本。
  // 这里的版本必须跟 Electron 内置 Chromium 对齐（Electron 44.10.2 → Chromium 152）。
  // 升级 Electron 后同步改这两行；`npx electron -e "console.log(process.versions.chrome)"` 可查。
  build: {
    target: 'chrome152',
    cssTarget: 'chrome152',
    // 压缩体积统计要对整包跑一遍 gzip，本地应用不需要这份报表；关掉省一次全量压缩。
    reportCompressedSize: false,
    // 拆包口径见下：入口只带首屏必需的代码，整页视图与重弹层各自成 chunk
    // （见 components/layout/AppViews.tsx 与 AppOverlays.tsx 的 lazy 说明）。
    // 冷启动的解析量因此从 ~974 kB 降到 ~600 kB；单 chunk 告警阈值按最大的
    // 那条 chunk 留出余量即可，默认 500 kB 在这里是噪音。
    chunkSizeWarningLimit: 700,
  },
  optimizeDeps: {
    // 预打包首屏必用的依赖，避免 dev 首次请求时才发现、触发整页 reload
    include: ['react', 'react-dom', 'react-dom/client'],
  },
  plugins: [react(), tailwindcss(), sharedCjsAsEsm(), injectCspMeta()],
  resolve: {
    alias: {
      // AI 密钥等敏感配置一律由主进程读取 .env，不再注入渲染进程
      '@': path.resolve(import.meta.dirname, 'src'),
    },
  },
});
