import { useState, useEffect } from 'react';
import type { Photo } from '@/types';
import {
  analyzeImage,
  analyzeImageFromBase64,
  getAiConfig,
  hasAiConfigApi,
} from '@/services/aiService';
import { readFileAsBase64 } from '@/services/fileService';
import { logger } from '@/lib/logger';

export interface UsePhotoAnalysisOptions {
  photo: Photo;
  isMulti: boolean;
  onUpdatePhoto: (id: string, data: Partial<Photo>) => void;
  onNotify?: (message: string, type: 'success' | 'info' | 'error' | 'warning') => void;
  /** 未配置密钥时引导到「AI 设置」 */
  onOpenAiSettings?: () => void;
}

export interface PhotoAnalysis {
  isAnalyzing: boolean;
  handleAnalyze: () => Promise<void>;
}

/**
 * 单张照片的 AI 分析流程（v0.7.x 从 DetailsPane 抽出）。
 *
 * 分析中的状态跟着切图复位：否则切到下一张后新照片的按钮会卡在「分析中…」，
 * 让人以为正在分析新照片（实际上跑的是上一张）。
 */
export function usePhotoAnalysis({
  photo,
  isMulti,
  onUpdatePhoto,
  onNotify,
  onOpenAiSettings,
}: UsePhotoAnalysisOptions): PhotoAnalysis {
  const [isAnalyzing, setIsAnalyzing] = useState(false);

  useEffect(() => {
    setIsAnalyzing(false);
  }, [photo?.id]);

  const handleAnalyze = async () => {
    if (isMulti) return;

    // 未配置密钥时直接引导到「AI 设置」，而不是等请求失败再报错
    if (hasAiConfigApi()) {
      try {
        const configRes = await getAiConfig();
        if (configRes.ok && !configRes.data.hasApiKey) {
          onNotify?.('尚未配置 DeepSeek API Key，请在「AI 设置」中填写。', 'warning');
          onOpenAiSettings?.();
          return;
        }
      } catch {
        /* 读取配置失败时继续走分析流程，由后续错误提示兜底 */
      }
    }

    setIsAnalyzing(true);
    try {
      // 优先走磁盘路径（Photo.file 已不再填充）：
      // 主进程读出 base64 后代理请求 DeepSeek，避免渲染进程持有 File 对象
      let result;
      if (photo.path && hasAiConfigApi()) {
        const readRes = await readFileAsBase64(photo.path);
        if (!readRes || !readRes.ok) {
          onNotify?.(`读取图片失败：${readRes?.error ?? '当前环境不支持读取文件'}`, 'error');
          return;
        }
        const mimeType = photo.type || 'image/jpeg';
        result = await analyzeImageFromBase64(readRes.data, mimeType);
      } else if (photo.file) {
        result = await analyzeImage(photo.file);
      } else {
        onNotify?.('该照片没有磁盘路径，无法进行 AI 分析', 'warning');
        return;
      }

      if (result) {
        onUpdatePhoto(photo.id, {
          aiDescription: result.description,
          aiTags: result.tags,
        });
        onNotify?.('AI 分析完成', 'success');
      } else {
        onNotify?.('AI 分析未能生成结果', 'warning');
      }
    } catch (e) {
      logger.error('AI分析失败:', e);
      const detail = e instanceof Error && e.message ? e.message : '';
      onNotify?.(
        detail || 'AI 分析失败，请检查「AI 设置」中的 DeepSeek 配置与图片格式是否受支持。',
        'error'
      );
    } finally {
      setIsAnalyzing(false);
    }
  };

  return { isAnalyzing, handleAnalyze };
}
