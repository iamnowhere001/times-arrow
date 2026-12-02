import React from 'react';
import type { Photo } from '@/types';

export interface AnalyzePanelProps {
  photo: Photo;
  isAnalyzing: boolean;
  onAnalyze: () => void;
  /** 打开「AI 分析设置」弹窗（配置 DeepSeek API Key 等） */
  onOpenAiSettings?: () => void;
}

/**
 * DeepSeek AI 分析区块：设置入口 + 分析按钮 + 结果展示。
 * 分析本身的状态与请求流程在 `usePhotoAnalysis` 里。
 */
export const AnalyzePanel: React.FC<AnalyzePanelProps> = ({
  photo,
  isAnalyzing,
  onAnalyze,
  onOpenAiSettings,
}) => {
  return (
    <div className="rounded-xl p-4 border border-[var(--border-subtle)] bg-[var(--bg-glass)]">
      <div className="flex items-center justify-between mb-3">
        <label className="text-xs font-semibold text-[var(--text-secondary)] flex items-center gap-1">
          ✨ DeepSeek AI 分析
        </label>
        <button
          type="button"
          onClick={() => onOpenAiSettings?.()}
          title="AI 设置（配置 API Key / 接口地址 / 模型）"
          aria-label="打开 AI 设置"
          className="flex items-center justify-center w-6 h-6 rounded-lg text-[var(--text-quaternary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-glass-hover)] transition-all duration-200"
        >
          <svg
            className="w-3.5 h-3.5"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <circle cx="12" cy="12" r="3"></circle>
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6h.09A1.65 1.65 0 0 0 10.6 3V3a2 2 0 1 1 4 0v.09A1.65 1.65 0 0 0 16.09 4.6a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 20.4 9v.09A1.65 1.65 0 0 0 21.6 10.6H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path>
          </svg>
        </button>
      </div>

      {!photo.aiDescription && !photo.aiTags && (
        <button
          onClick={onAnalyze}
          disabled={isAnalyzing}
          className="w-full py-2.5 bg-[linear-gradient(135deg,var(--accent-blue),var(--accent-blue-hover))] hover:brightness-110 text-[var(--accent-contrast)] text-sm font-medium rounded-xl shadow-lg shadow-[rgba(var(--accent-blue-rgb),0.25)] transition-all duration-200 active:scale-[0.98] disabled:opacity-70 disabled:cursor-not-allowed flex justify-center items-center gap-2"
        >
          {isAnalyzing ? (
            <>
              <div className="w-4 h-4 rounded-full border-2 border-[color-mix(in_srgb,var(--accent-contrast)_30%,transparent)] border-t-[var(--accent-contrast)] animate-spin"></div>
              分析中...
            </>
          ) : (
            '分析图片'
          )}
        </button>
      )}

      {(photo.aiDescription || photo.aiTags) && (
        <div className="bg-[var(--bg-input)] rounded-xl p-4 border border-[var(--border-subtle)] animate-fadeInUp">
          {photo.aiDescription && (
            <p className="text-sm text-[var(--text-primary)] italic mb-3 leading-relaxed">
              “{photo.aiDescription}”
            </p>
          )}
          {photo.aiTags && (
            <div className="flex flex-wrap gap-1.5">
              {photo.aiTags.map((tag) => (
                <span
                  key={tag}
                  className="px-2.5 py-0.5 bg-[rgba(var(--accent-cyan-rgb),0.15)] text-[var(--accent-cyan)] border border-[rgba(var(--accent-cyan-rgb),0.25)] rounded-full text-xs font-medium"
                >
                  #{tag}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
