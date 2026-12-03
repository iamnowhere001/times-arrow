'use strict';

const fs = require('fs');
const path = require('path');

function createAiService({ store, logger, appPath, userDataDir, secretStore }) {
  const { STORE_AI_CONFIG, storeCache, mergeStore } = store;

  /**
   * 加密后的密钥字段（F37）。
   *
   * 为什么另起字段而不是给 `apiKey` 换个写法：旧版本已经在磁盘上写了明文
   * `apiKey`，两个字段并存才能表达「迁移中 / 未迁移」这两种状态 ——
   * 读取时以加密字段优先，明文只作为「尚未迁移」的兜底，迁移完成后立刻抹掉。
   */
  const API_KEY_ENC_FIELD = 'apiKeyEnc';

  // ---------------------------------------------------------------------------
  // 环境变量：主进程不经过 Vite，需要自行加载 .env。
  // AI 密钥只保留在主进程（不再注入渲染进程 bundle），避免进入前端产物。
  // 优先级：已存在的 process.env > 应用根 .env.local / .env > 当前工作目录 > userData/ai.env
  // ---------------------------------------------------------------------------
  function loadEnvFile(filePath) {
    let content;
    try {
      content = fs.readFileSync(filePath, 'utf8');
    } catch {
      return;
    }

    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
      if (!match) continue;

      const key = match[1];
      if (process.env[key] !== undefined) continue; // 真实环境变量优先
      let value = match[2].trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      process.env[key] = value;
    }
  }

  function loadEnvFiles() {
    const candidates = [
      path.join(appPath, '.env.local'),
      path.join(appPath, '.env'),
      path.join(process.cwd(), '.env.local'),
      path.join(process.cwd(), '.env'),
      path.join(userDataDir, 'ai.env'),
    ];

    const seen = new Set();
    for (const file of candidates) {
      if (seen.has(file)) continue;
      seen.add(file);
      loadEnvFile(file);
    }
  }

  try {
    loadEnvFiles();
  } catch (error) {
    logger.warn('Failed to load env files:', error.message);
  }

  // ---------------------------------------------------------------------------
  // AI 图片分析（DeepSeek 视觉模型）
  // 由主进程代理：渲染进程只发送 base64，API Key 不出主进程，
  // 同时规避渲染进程直连第三方接口时的 CORS 限制。
  // ---------------------------------------------------------------------------
  const DEEPSEEK_DEFAULT_BASE_URL = 'https://api.deepseek.com';
  const DEEPSEEK_DEFAULT_MODEL = 'deepseek-flash';
  /** 单次分析超时（毫秒） */
  const AI_REQUEST_TIMEOUT = 60_000;
  /** 「测试连接」的超时：只是校验密钥 / 地址，不必等满整轮分析 */
  const AI_TEST_TIMEOUT = 20_000;

  /**
   * 从 store 里取出密钥，并说明它是怎么存着的。
   *
   * 返回的 `storage` 会一路传到界面：'encrypted'（已加密）、'plaintext'
   * （旧配置尚未迁移）、'unreadable'（有加密字段但钥匙串解不开）。
   * 最后一种不能回退到明文 —— 迁移时明文已经清掉，回退只会拿到空串，
   * 反而掩盖「密钥需要重填」这个真实原因。
   */
  function readStoredKey(stored) {
    const encrypted =
      typeof stored?.[API_KEY_ENC_FIELD] === 'string' ? stored[API_KEY_ENC_FIELD].trim() : '';
    if (encrypted) {
      const decrypted = secretStore?.decrypt(encrypted) ?? '';
      return decrypted
        ? { key: decrypted, storage: 'encrypted' }
        : { key: '', storage: 'unreadable' };
    }

    const plain = typeof stored?.apiKey === 'string' ? stored.apiKey.trim() : '';
    if (plain) return { key: plain, storage: 'plaintext' };

    return { key: '', storage: 'none' };
  }

  /**
   * 解析最终生效的 AI 配置。
   * 优先级：应用内「AI 设置」保存的值 > 环境变量（.env.local / 系统环境变量 / userData/ai.env）> 内置默认值。
   * 应用内设置为空时自动回退到环境变量，便于「只想改模型，密钥仍走 .env.local」。
   */
  function resolveAiConfig() {
    const stored = storeCache.get(STORE_AI_CONFIG) ?? {};
    const { key: storedKey, storage: keyStorage } = readStoredKey(stored);
    const envKey = (process.env.DEEPSEEK_API_KEY || '').trim();

    const storedBaseUrl = typeof stored.baseUrl === 'string' ? stored.baseUrl.trim() : '';
    const storedModel = typeof stored.model === 'string' ? stored.model.trim() : '';

    return {
      apiKey: storedKey || envKey,
      baseUrl: (
        storedBaseUrl ||
        process.env.DEEPSEEK_BASE_URL ||
        DEEPSEEK_DEFAULT_BASE_URL
      ).replace(/\/+$/, ''),
      model: storedModel || process.env.DEEPSEEK_MODEL || DEEPSEEK_DEFAULT_MODEL,
      /** 密钥来源：应用内设置 / 环境变量 / 未配置 */
      keySource: storedKey ? 'settings' : envKey ? 'env' : 'none',
      /**
       * 密钥存储形态：encrypted / plaintext / unreadable / env / none。
       * 界面据此提示「已加密」「仍是明文，下次启动会迁移」或「需要重新填写」。
       */
      keyStorage: storedKey
        ? keyStorage
        : envKey
          ? 'env'
          : keyStorage === 'unreadable'
            ? 'unreadable'
            : 'none',
    };
  }

  /**
   * 首次启动迁移：把明文 apiKey 换成 safeStorage 密文并清除明文（F37 验收信号 1、2）。
   *
   * ## 为什么不写 .bak 再改
   *
   * 写 `.bak` 等于把明文又留一份在磁盘上，与「迁移后磁盘无明文」直接冲突。
   * 安全性由写入方式保证：`mergeStore` 走「临时文件 + rename」原子替换，
   * 磁盘上只可能是「旧明文」或「新密文」两种完整状态，不存在半截文件。
   * 加密在内存里算好，算不出来就一个字都不写 —— 配置保持原样，用户还能继续用。
   *
   * ## 加密不可用时不迁移
   *
   * 无法加密就清不掉明文；硬清等于丢密钥。此时保留原状并让 `ai-config-get`
   * 如实回报 `keyStorage: 'plaintext'`，界面提示用户「系统密钥串不可用，
   * 密钥仍以明文保存」—— 迁移是尽力而为，不是假装成功。
   */
  async function migrateStoredApiKey() {
    const stored = storeCache.get(STORE_AI_CONFIG) ?? {};
    const plain = typeof stored.apiKey === 'string' ? stored.apiKey.trim() : '';
    if (!plain) return { migrated: false, reason: 'nothing-to-migrate' };

    if (!secretStore?.isAvailable()) {
      logger.warn('[ai] 系统密钥串不可用，明文密钥未迁移；请提醒用户重新填写或检查钥匙串');
      return { migrated: false, reason: 'encryption-unavailable' };
    }

    const encrypted = secretStore.encrypt(plain);
    if (!encrypted) return { migrated: false, reason: 'encrypt-failed' };

    await mergeStore(STORE_AI_CONFIG, {
      [API_KEY_ENC_FIELD]: encrypted,
      // 置 undefined 后 JSON 序列化会彻底抹掉这个键（见 migrations.cjs 同类用法）
      apiKey: undefined,
      keyStorage: 'safeStorage',
    });
    logger.info('[ai] 明文 API Key 已迁移到系统密钥串');
    return { migrated: true };
  }

  /**
   * 只把密钥尾号交给界面，用于「确认当前用的是哪一把」，绝不回传完整值。
   *
   * 为什么改：过去「AI 设置」弹窗会直接读回整串填进输入框 —— 渲染进程因此
   * 能拿到完整密钥，与文档原先「渲染进程不接触密钥」的声明不符。
   * 改成只回掩码后，渲染层可以**写入**新密钥，但**读不回**已保存的旧值。
   * 磁盘侧的明文问题由 F37（safeStorage 迁移）解决，见 migrateStoredApiKey。
   */
  function maskApiKey(key) {
    if (!key) return '';
    // 太短时不暴露任何字符，避免掩码本身成为长度线索
    if (key.length <= 8) return '••••••••';
    return `••••••••${key.slice(-4)}`;
  }

  /** Prompt 必须包含 "json" 字样与格式示例，否则 json_object 模式可能不生效 */
  const AI_PROMPT = [
    'Analyze this image. Provide a concise description (max 2 sentences) and a list of 5 relevant tags.',
    'Respond with a JSON object only, following exactly this shape:',
    '{"description": "...", "tags": ["...", "...", "...", "...", "..."]}',
  ].join('\n');

  /** 从模型返回文本中提取描述与标签；宽容处理 ```json 围栏与多余前后缀 */
  function parseAnalysisContent(content) {
    let text = String(content ?? '').trim();
    const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text);
    if (fenced) text = fenced[1].trim();

    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      const start = text.indexOf('{');
      const end = text.lastIndexOf('}');
      if (start < 0 || end <= start) return null;
      try {
        parsed = JSON.parse(text.slice(start, end + 1));
      } catch {
        return null;
      }
    }

    const description =
      typeof parsed?.description === 'string' && parsed.description.trim()
        ? parsed.description.trim()
        : undefined;
    const tags = Array.isArray(parsed?.tags)
      ? parsed.tags.filter((tag) => typeof tag === 'string' && tag.trim()).map((tag) => tag.trim())
      : undefined;

    if (!description && (!tags || tags.length === 0)) return null;
    return { description, tags };
  }

  async function analyzeImageWithDeepSeek(base64, mimeType) {
    const { apiKey, baseUrl, model } = resolveAiConfig();
    if (!apiKey) {
      throw new Error(
        '未配置 DeepSeek API Key。请在详情面板「AI 设置」中填写，或通过 .env.local / 系统环境变量配置。'
      );
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), AI_REQUEST_TIMEOUT);
    try {
      const response = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: AI_PROMPT },
                {
                  type: 'image_url',
                  image_url: { url: `data:${mimeType};base64,${base64}`, detail: 'low' },
                },
              ],
            },
          ],
          response_format: { type: 'json_object' },
          max_tokens: 512,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        throw new Error(`DeepSeek 请求失败（${response.status}）：${detail.slice(0, 300)}`);
      }

      const payload = await response.json();
      const content = payload?.choices?.[0]?.message?.content;
      if (!content) throw new Error('DeepSeek 返回空内容');
      return parseAnalysisContent(content);
    } catch (error) {
      // 超时换成对用户更明确的文案，但保留原始错误作为 cause ——
      // 否则排查时只能看到「请求超时」，丢掉了是 AbortError 还是网络错误的线索
      if (error.name === 'AbortError') throw new Error('DeepSeek 请求超时', { cause: error });
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  // 渲染进程提交 base64，主进程完成请求并返回「描述 + 标签」
  /**
   * AI 分析单次上传上限（base64 字符数，约合 15MB 原图）。
   * 渲染层目前提交的是原图 base64，大图既会把主进程内存顶起来，
   * 也会被上游接口按体积拒绝 —— 在这里先拦下并给出可操作的提示，
   * 比让请求打到远端再失败更省时间、也更容易理解。
   */
  const MAX_AI_IMAGE_BASE64 = 20 * 1024 * 1024;

  function registerAiIpc({ handle, ok, fail }) {
    handle('ai-analyze', async (event, payload) => {
      const base64 = payload?.base64;
      const mimeType = payload?.mimeType;
      if (!base64 || typeof base64 !== 'string') {
        return fail('缺少图片数据');
      }
      if (base64.length > MAX_AI_IMAGE_BASE64) {
        const actualMb = (base64.length / 1024 / 1024).toFixed(1);
        const limitMb = (MAX_AI_IMAGE_BASE64 / 1024 / 1024).toFixed(0);
        return fail(
          `图片过大（约 ${actualMb}MB），AI 分析单次上限约 ${limitMb}MB。可先用「导出」转成较小的 JPEG 后再分析。`
        );
      }

      const result = await analyzeImageWithDeepSeek(
        base64,
        typeof mimeType === 'string' && mimeType ? mimeType : 'image/jpeg'
      );
      return ok(result);
    });

    // 读取当前生效的 AI 配置（供应用内「AI 设置」回显）
    // 密钥只回「是否已配置 + 尾号掩码」：渲染层能写入新值，但读不回旧值。
    handle('ai-config-get', async () => {
      const { apiKey, baseUrl, model, keySource, keyStorage } = resolveAiConfig();
      return ok({
        hasApiKey: Boolean(apiKey),
        maskedApiKey: maskApiKey(apiKey),
        baseUrl,
        model,
        keySource,
        keyStorage,
        defaults: { baseUrl: DEEPSEEK_DEFAULT_BASE_URL, model: DEEPSEEK_DEFAULT_MODEL },
      });
    });

    // 保存 AI 配置：只接受字符串字段，空串表示「清除该覆盖项，回退到环境变量 / 默认值」
    handle('ai-config-set', async (event, patch) => {
      const clean = {};
      if (patch && typeof patch.baseUrl === 'string') clean.baseUrl = patch.baseUrl.trim();
      if (patch && typeof patch.model === 'string') clean.model = patch.model.trim();

      if (patch && typeof patch.apiKey === 'string') {
        const key = patch.apiKey.trim();
        if (!key) {
          // 清空：两个字段一起抹掉，不能只删一个 —— 否则「以为删了、其实明文还在」
          clean.apiKey = undefined;
          clean[API_KEY_ENC_FIELD] = undefined;
          clean.keyStorage = 'none';
        } else {
          if (!secretStore?.isAvailable()) {
            return fail(
              '系统密钥串当前不可用，无法安全保存 API Key。请重启应用或检查 macOS 钥匙串后再试；原有密钥未受影响。'
            );
          }
          const encrypted = secretStore.encrypt(key);
          if (!encrypted) {
            return fail('API Key 加密失败，未保存。磁盘上的原有密钥未受影响。');
          }
          clean[API_KEY_ENC_FIELD] = encrypted;
          // 关键：不写明文。旧版本写的就是 apiKey，这里把它一并清掉
          clean.apiKey = undefined;
          clean.keyStorage = 'safeStorage';
        }
      }

      if (Object.keys(clean).length === 0) {
        return fail('没有可保存的内容');
      }

      await mergeStore(STORE_AI_CONFIG, clean);
      const { keySource } = resolveAiConfig();
      return ok({ keySource });
    });

    /**
     * 测试连接：用最省的一次对话请求校验「密钥 + 地址 + 模型」是否可用。
     * 支持传入尚未保存的草稿值，方便「先测通再保存」。
     */
    handle('ai-config-test', async (event, draft) => {
      const current = resolveAiConfig();
      const pick = (value, fallback) =>
        typeof value === 'string' && value.trim() ? value.trim() : fallback;

      const apiKey = pick(draft?.apiKey, current.apiKey);
      const baseUrl = pick(draft?.baseUrl, current.baseUrl).replace(/\/+$/, '');
      const model = pick(draft?.model, current.model);

      if (!apiKey) return fail('请先填写 API Key');

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), AI_TEST_TIMEOUT);
      try {
        const response = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model,
            messages: [{ role: 'user', content: 'ping' }],
            max_tokens: 1,
            stream: false,
          }),
          signal: controller.signal,
        });

        if (!response.ok) {
          const detail = await response.text().catch(() => '');
          return fail(`请求失败（${response.status}）：${detail.slice(0, 300)}`);
        }
        return ok({ model });
      } catch (error) {
        if (error.name === 'AbortError') return fail('连接超时');
        return fail(error.message);
      } finally {
        clearTimeout(timer);
      }
    });
  }

  return { resolveAiConfig, registerAiIpc, migrateStoredApiKey };
}

module.exports = { createAiService };
