import React, { useEffect, useState } from 'react';
import ModalShell from '@/components/common/ModalShell';
import type { AiConfigPatch, AiKeySource, AiKeyStorage } from '@/types';
import { getAiConfig, hasAiConfigApi, setAiConfig, testAiConfig } from '@/services/aiService';
import Glyph from '@/components/common/Glyph';

interface AiSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** 通知回调（保存成功 / 测试结果等） */
  onNotify?: (message: string, type: 'success' | 'info' | 'error' | 'warning') => void;
}

const EyeIcon = ({ off }: { off?: boolean }) => (
  <Glyph size={16} strokeWidth={1.9}>
    <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"></path>
    <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"></path>
    <path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"></path>
    {off && <line x1="1" y1="1" x2="23" y2="23"></line>}
  </Glyph>
);

/**
 * 把 IPC 异常转成可读提示。
 * 「No handler registered」只在主进程未加载对应 handler 时出现，
 * 典型场景是改完 electron/main.cjs 后只热更新了渲染层（Vite HMR 不重启主进程）。
 */
const describeIpcError = (error: unknown): string => {
  const message = (error as Error)?.message ?? '';
  if (/No handler registered/i.test(message)) {
    // 开发时这个提示多半意味着「只热更新了渲染层，主进程没重启」；
    // 但打包版用户不该读到 npm 命令，统一说成「重开一次」。
    return 'AI 设置服务尚未就绪，请退出应用后重新打开再试。';
  }
  return message || '操作失败';
};

/**
 * AI 分析设置：在应用内配置兼容 OpenAI 协议的接口地址 / 模型 / API Key。
 *
 * 配置由主进程读取并代理请求；密钥用系统密钥串（safeStorage）加密后
 * 写入 userData/ai-config.json，磁盘上没有明文。
 * 读取接口只返回 hasApiKey + 尾号掩码，界面回显不到完整密钥：
 * 输入框留空 = 保持现有密钥不变，要清除请勾选下方选项。
 * 留空的接口地址 / 模型会回退到环境变量（.env.local / 系统环境变量 / userData/ai.env）
 * 或内置默认值。
 */
const AiSettingsModal: React.FC<AiSettingsModalProps> = ({ isOpen, onClose, onNotify }) => {
  /** 本次输入的新密钥。刻意不回显已保存的值 —— 读取方向只有掩码 */
  const [apiKey, setApiKey] = useState('');
  const [hasApiKey, setHasApiKey] = useState(false);
  const [maskedApiKey, setMaskedApiKey] = useState('');
  /** 显式勾选才清除已保存的密钥，避免「打开后直接保存」误清 */
  const [clearKeyOnSave, setClearKeyOnSave] = useState(false);
  const [baseUrl, setBaseUrl] = useState('');
  const [model, setModel] = useState('');
  const [defaults, setDefaults] = useState({
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-flash',
  });
  const [keySource, setKeySource] = useState<AiKeySource>('none');
  /** 密钥在磁盘上的存储形态：用于如实告知「已加密 / 仍是明文 / 需要重填」 */
  const [keyStorage, setKeyStorage] = useState<AiKeyStorage>('none');
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  /** 配置读取失败（通常是主进程未重启，IPC handler 还不存在） */
  const [loadError, setLoadError] = useState<string | null>(null);

  // 每次打开都重新拉取最新配置，避免回显上一次编辑的草稿
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setTestResult(null);
    setLoadError(null);
    setShowKey(false);
    setApiKey('');
    setClearKeyOnSave(false);

    if (!hasAiConfigApi()) {
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    getAiConfig()
      .then((response) => {
        if (cancelled) return;
        if (!response.ok) {
          setLoadError(response.error);
          setIsLoading(false);
          return;
        }
        const config = response.data;
        setHasApiKey(config.hasApiKey === true);
        setMaskedApiKey(config.maskedApiKey ?? '');
        setBaseUrl(config.baseUrl ?? '');
        setModel(config.model ?? '');
        setKeySource(config.keySource);
        setKeyStorage(config.keyStorage ?? 'none');
        if (config.defaults) setDefaults(config.defaults);
        setIsLoading(false);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setLoadError(describeIpcError(error));
        setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const electronReady = hasAiConfigApi();

  const handleTest = async () => {
    if (!hasAiConfigApi()) return;
    setIsTesting(true);
    setTestResult(null);
    try {
      // apiKey 留空时主进程会回退到当前生效的密钥，因此不填也能测通
      const result = await testAiConfig({
        apiKey: apiKey.trim(),
        baseUrl: baseUrl.trim(),
        model: model.trim(),
      });
      setTestResult(
        result.ok
          ? {
              ok: true,
              message: `连接成功，模型：${result.data.model || model.trim() || defaults.model}`,
            }
          : { ok: false, message: result.error }
      );
    } catch (error) {
      setTestResult({ ok: false, message: describeIpcError(error) });
    } finally {
      setIsTesting(false);
    }
  };

  const handleSave = async () => {
    if (!hasAiConfigApi()) return;
    setIsSaving(true);
    try {
      // 不带 apiKey 字段 = 保持现有密钥不变。只有明确填了新值或勾选清除才动它，
      // 这样「打开弹窗什么都不填直接保存」不会误把密钥清掉。
      const patch: AiConfigPatch = {
        baseUrl: baseUrl.trim(),
        model: model.trim(),
      };
      if (clearKeyOnSave) patch.apiKey = '';
      else if (apiKey.trim()) patch.apiKey = apiKey.trim();

      const result = await setAiConfig(patch);
      if (result.ok) {
        setKeySource(result.data.keySource ?? 'none');
        // 保存成功后本地状态跟着走：新值一定走加密路径（不可用时主进程直接拒绝），
        // 清除则回到 none。否则下次打开还可能显示上一次的「明文」提示。
        if (typeof patch.apiKey === 'string') {
          setKeyStorage(patch.apiKey.trim() ? 'encrypted' : 'none');
        }
        onNotify?.('AI 设置已保存', 'success');
        onClose();
      } else {
        onNotify?.(result.error, 'error');
      }
    } catch (error) {
      onNotify?.(describeIpcError(error), 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const statusStyles: Record<AiKeySource, string> = {
    settings:
      'border-[rgba(var(--accent-green-rgb),0.3)] bg-[rgba(var(--accent-green-rgb),0.1)] text-[var(--accent-green)]',
    env: 'border-[rgba(var(--accent-blue-rgb),0.3)] bg-[rgba(var(--accent-blue-rgb),0.1)] text-[var(--accent-blue)]',
    none: 'border-[rgba(var(--accent-pink-rgb),0.3)] bg-[rgba(var(--accent-pink-rgb),0.1)] text-[var(--accent-pink)]',
  };
  const statusText: Record<AiKeySource, string> = {
    settings: '已保存到应用设置，优先于环境变量生效。界面只显示尾号掩码，读不回完整密钥。',
    env: '当前使用 .env.local / 环境变量中的密钥；填写新值保存后将以其为准。',
    none: '尚未配置 API Key，AI 分析不可用。',
  };

  /**
   * 存储形态提示。只在「不是正常加密」时出现 —— 一切正常时多说一句
   * 只是噪音，异常时不说明才是问题。
   */
  const storageNotice: Record<AiKeyStorage, string | null> = {
    encrypted: null,
    plaintext:
      '这把密钥仍是明文保存（系统密钥串不可用或尚未完成迁移）。重新填写一次会以加密形式保存。',
    unreadable: '密钥已加密，但当前系统解不开（换了登录用户或钥匙串被重置）。请重新填写。',
    env: null,
    none: null,
  };

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      zIndex={80}
      a11yDisabled={isLoading || isSaving || isTesting}
      ariaLabel="AI 分析设置"
      panelClassName="bg-[var(--bg-elevated)] backdrop-blur-xl rounded-2xl shadow-2xl w-[480px] max-w-[90vw] overflow-hidden border border-[var(--border-default)] animate-scaleIn flex flex-col"
    >
      <div className="px-6 py-5 border-b border-[var(--border-subtle)]">
        <h3 className="text-lg font-semibold text-[var(--text-primary)]">AI 分析设置</h3>
        <p className="text-body-lg text-[var(--text-tertiary)] mt-1">
          配置兼容 OpenAI 协议的视觉模型接口，用于生成图片描述与标签。
        </p>
      </div>

      <div className="p-6 space-y-5">
        {!electronReady && (
          <div className="rounded-xl border border-[rgba(var(--accent-pink-rgb),0.3)] bg-[rgba(var(--accent-pink-rgb),0.1)] px-4 py-3">
            <p className="text-caption leading-relaxed text-[var(--accent-pink)]">
              当前环境无法读写配置（仅 Electron 桌面端支持）。请通过{' '}
              <code className="font-mono">.env.local</code> 配置 API Key（变量名见 README）。
            </p>
          </div>
        )}

        {loadError && (
          <div className="rounded-xl border border-[rgba(var(--accent-pink-rgb),0.3)] bg-[rgba(var(--accent-pink-rgb),0.1)] px-4 py-3">
            <p className="text-caption leading-relaxed text-[var(--accent-pink)]">{loadError}</p>
          </div>
        )}

        {!loadError && (
          <div className={`rounded-xl border px-4 py-3 ${statusStyles[keySource]}`}>
            <p className="text-caption leading-relaxed">{statusText[keySource]}</p>
            {hasApiKey && maskedApiKey && (
              <p className="mt-1 text-caption leading-relaxed font-mono">
                当前生效密钥：{maskedApiKey}
              </p>
            )}
            {keySource === 'settings' && storageNotice[keyStorage] && (
              <p className="mt-1.5 text-caption leading-relaxed">{storageNotice[keyStorage]}</p>
            )}
            {keySource === 'settings' && keyStorage === 'encrypted' && (
              <p className="mt-1.5 text-micro leading-relaxed opacity-80">
                磁盘上以系统密钥串加密保存，没有明文。
              </p>
            )}
          </div>
        )}

        <div>
          <div className="flex items-baseline justify-between mb-1.5">
            <label className="block text-caption font-medium text-[var(--text-tertiary)]">
              API Key
            </label>
            <span className="text-micro text-[var(--text-quaternary)]">不修改请留空</span>
          </div>
          <div className="relative">
            <input
              type={showKey ? 'text' : 'password'}
              value={isLoading ? '' : apiKey}
              disabled={!electronReady || isLoading}
              onChange={(e) => {
                setApiKey(e.target.value);
                setTestResult(null);
              }}
              placeholder={isLoading ? '读取中…' : '填写新密钥以替换当前值'}
              autoComplete="off"
              spellCheck={false}
              className="w-full pl-4 pr-11 py-2.5 bg-[var(--bg-input)] border border-[var(--border-default)] rounded-xl text-body-lg font-mono text-[var(--text-primary)] placeholder-[var(--text-quaternary)] outline-hidden focus:border-[var(--accent-blue)] focus:ring-2 focus:ring-[rgba(var(--accent-blue-rgb),0.25)] transition-all disabled:opacity-60"
            />
            <button
              type="button"
              onClick={() => setShowKey((v) => !v)}
              title={showKey ? '隐藏密钥' : '显示密钥'}
              aria-label={showKey ? '隐藏密钥' : '显示密钥'}
              disabled={!electronReady}
              className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center justify-center w-7 h-7 rounded-lg text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-glass-hover)] transition-all disabled:opacity-40"
            >
              <EyeIcon off={showKey} />
            </button>
          </div>
          {hasApiKey && keySource === 'settings' && (
            <label className="mt-2 flex items-center gap-2 text-micro text-[var(--text-tertiary)] cursor-pointer">
              <input
                type="checkbox"
                checked={clearKeyOnSave}
                onChange={(e) => {
                  setClearKeyOnSave(e.target.checked);
                  setTestResult(null);
                }}
                disabled={!electronReady || isSaving}
                className="accent-[var(--accent-blue)]"
              />
              清除已保存的密钥，回退到环境变量
            </label>
          )}
          <p className="mt-1.5 text-micro leading-relaxed text-[var(--text-quaternary)]">
            留空表示保持现有密钥不变。密钥以明文保存在本机{' '}
            <code className="font-mono">userData/ai-config.json</code>，
            仅由主进程读取并代理请求；界面只显示尾号掩码，不会读回完整密钥。
          </p>
        </div>

        <div>
          <label className="block text-caption font-medium text-[var(--text-tertiary)] mb-1.5">
            接口地址
          </label>
          <input
            type="text"
            value={isLoading ? '' : baseUrl}
            disabled={!electronReady || isLoading}
            onChange={(e) => {
              setBaseUrl(e.target.value);
              setTestResult(null);
            }}
            placeholder="留空使用内置默认接口（兼容 OpenAI 协议）"
            autoComplete="off"
            spellCheck={false}
            className="w-full px-4 py-2.5 bg-[var(--bg-input)] border border-[var(--border-default)] rounded-xl text-body-lg font-mono text-[var(--text-primary)] placeholder-[var(--text-quaternary)] outline-hidden focus:border-[var(--accent-blue)] focus:ring-2 focus:ring-[rgba(var(--accent-blue-rgb),0.25)] transition-all disabled:opacity-60"
          />
        </div>

        <div>
          <label className="block text-caption font-medium text-[var(--text-tertiary)] mb-1.5">
            模型
          </label>
          <input
            type="text"
            value={isLoading ? '' : model}
            disabled={!electronReady || isLoading}
            onChange={(e) => {
              setModel(e.target.value);
              setTestResult(null);
            }}
            placeholder="留空使用内置默认模型"
            autoComplete="off"
            spellCheck={false}
            className="w-full px-4 py-2.5 bg-[var(--bg-input)] border border-[var(--border-default)] rounded-xl text-body-lg font-mono text-[var(--text-primary)] placeholder-[var(--text-quaternary)] outline-hidden focus:border-[var(--accent-blue)] focus:ring-2 focus:ring-[rgba(var(--accent-blue-rgb),0.25)] transition-all disabled:opacity-60"
          />
          <p className="mt-1.5 text-micro text-[var(--text-quaternary)]">
            需要支持图像输入的模型；留空使用内置默认值。
          </p>
        </div>

        {testResult && (
          <div
            className={`rounded-xl border px-4 py-2.5 text-caption leading-relaxed ${
              testResult.ok
                ? 'border-[rgba(var(--accent-green-rgb),0.3)] bg-[rgba(var(--accent-green-rgb),0.1)] text-[var(--accent-green)]'
                : 'border-[rgba(var(--accent-pink-rgb),0.3)] bg-[rgba(var(--accent-pink-rgb),0.1)] text-[var(--accent-pink)]'
            }`}
          >
            {testResult.message}
          </div>
        )}
      </div>

      <div className="px-6 py-4 border-t border-[var(--border-subtle)] flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={handleTest}
          disabled={!electronReady || isTesting || isLoading || (!apiKey.trim() && !hasApiKey)}
          className="px-4 py-2.5 text-body-lg font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-default)] hover:bg-[var(--bg-glass-hover)] rounded-xl transition-all duration-200 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2"
        >
          {isTesting && (
            <span className="w-3.5 h-3.5 rounded-full border-2 border-current border-t-transparent animate-spin" />
          )}
          {isTesting ? '测试中…' : '测试连接'}
        </button>
        <div className="flex items-center gap-3">
          <button
            onClick={onClose}
            className="px-5 py-2.5 text-body-lg font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] border border-[var(--border-default)] rounded-xl transition-all duration-200"
          >
            取消
          </button>
          <button
            onClick={handleSave}
            disabled={!electronReady || isSaving || isLoading}
            className="px-6 py-2.5 text-body-lg font-semibold rounded-xl transition-all duration-200 text-[var(--accent-contrast)] bg-[linear-gradient(135deg,var(--accent-blue),var(--accent-blue-hover))] shadow-lg shadow-[rgba(var(--accent-blue-rgb),0.3)] active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
          >
            {isSaving && (
              <span className="w-3.5 h-3.5 rounded-full border-2 border-white/30 border-t-white animate-spin" />
            )}
            保存
          </button>
        </div>
      </div>
    </ModalShell>
  );
};

export default AiSettingsModal;
