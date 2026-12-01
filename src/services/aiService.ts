import { fileToBase64 } from '@/utils';
import { logger } from '@/lib/logger';
import type { AiConfigPatch } from '@/types';

/** 分析结果：图片描述 + 标签 */
export interface ImageAnalysis {
  description: string;
  tags: string[];
}

/**
 * 走主进程代理调用 DeepSeek 视觉模型。
 * 渲染进程只负责提供 base64：API Key 保留在主进程，
 * 同时规避渲染进程直连第三方接口时的 CORS 限制。
 */
export const analyzeImageFromBase64 = async (
  base64Data: string,
  mimeType: string
): Promise<ImageAnalysis | null> => {
  const api = window.electronAPI;
  if (!api?.analyzeImage) {
    throw new Error('AI 分析依赖 Electron 主进程，当前环境不可用');
  }

  const response = await api.analyzeImage({ base64: base64Data, mimeType });
  if (!response.ok) {
    logger.error('DeepSeek 分析失败:', response.error);
    throw new Error(response.error);
  }
  const result = response.data;
  if (!result) return null;

  return {
    description: result.description ?? '',
    tags: Array.isArray(result.tags) ? result.tags : [],
  };
};

/** 浏览器降级路径：以 File 对象输入（拖放且无磁盘路径时） */
export const analyzeImage = async (file: File): Promise<ImageAnalysis | null> => {
  const base64Data = await fileToBase64(file);
  return analyzeImageFromBase64(base64Data, file.type || 'image/jpeg');
};

/** AI 设置接口是否已由主进程加载（热更新只刷了渲染层时为 false） */
export const hasAiConfigApi = (): boolean => Boolean(window.electronAPI?.getAiConfig);

/** 读取当前生效的 AI 配置；密钥只回掩码，不回明文 */
export const getAiConfig = async (): Promise<IpcResult<import('@/types').AiConfigSnapshot>> => {
  const api = window.electronAPI;
  if (!api?.getAiConfig) throw new Error('AI 设置接口不可用');
  return api.getAiConfig();
};

/** 保存 AI 配置；不带 apiKey 字段表示保持现有密钥不变 */
export const setAiConfig = async (
  patch: AiConfigPatch
): Promise<IpcResult<{ keySource: import('@/types').AiKeySource }>> => {
  const api = window.electronAPI;
  if (!api?.setAiConfig) throw new Error('AI 设置接口不可用');
  return api.setAiConfig(patch);
};

/** 用草稿值试连，未保存也能验证密钥 / 地址 / 模型 */
export const testAiConfig = async (
  draft?: AiConfigPatch
): Promise<IpcResult<{ model: string }>> => {
  const api = window.electronAPI;
  if (!api?.testAiConfig) throw new Error('AI 设置接口不可用');
  return api.testAiConfig(draft);
};
