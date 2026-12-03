import React, { useEffect, useRef, useState } from 'react';
import ModalShell from '@/components/common/ModalShell';

interface OnboardingModalProps {
  isOpen: boolean;
  /** 关掉向导（跳过 / 完成后关闭）；调用方负责把「已完成」落盘 */
  onClose: () => void;
  /** 用户选择「开始导入」：向导关闭并进入选择文件夹 */
  onPickFolder: () => void;
}

/**
 * 首次启动向导（F38）。
 *
 * ## 为什么现在需要它
 *
 * 作者知道「先选文件夹再谈别的」，陌生人不知道。他打开应用看到的是一片空白，
 * 唯一能点的是工具栏上的「导入」—— 而在点下去之前，他真正想确认的是
 * 「这东西会不会动我的照片、会不会上传」。
 *
 * ## 设计约束
 *
 * - **三屏封顶**：三件事 → 联网通道 → 开始。再长就变成免责声明，没人读。
 * - **可以跳过**：不强制引导（ROADMAP 的退出标准）。跳过 = 永久不再出现，
 *   而不是下次启动再打扰一次。
 * - **不承诺做不到的事**：免费分发没有签名与公证，所以这里不写「双击即开」，
 *   首次打开的放行说明放在 README / 关于页，由用户按需查。
 */
const STEPS = ['它会碰你哪些文件', '联网只有三条', '从哪里开始'] as const;

const Dot = ({ active }: { active: boolean }) => (
  <span
    className={`h-1.5 rounded-full transition-all ${
      active ? 'w-4 bg-[var(--accent-blue)]' : 'w-1.5 bg-[var(--border-default)]'
    }`}
    aria-hidden="true"
  />
);

const Item = ({ title, desc }: { title: string; desc: string }) => (
  <div className="flex gap-3">
    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent-blue)]" />
    <div>
      <p className="text-sm font-medium text-[var(--text-primary)]">{title}</p>
      <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-secondary)]">{desc}</p>
    </div>
  </div>
);

const OnboardingModal: React.FC<OnboardingModalProps> = ({ isOpen, onClose, onPickFolder }) => {
  const [step, setStep] = useState(0);
  const primaryRef = useRef<HTMLButtonElement>(null);

  // 每次重新打开都从第一屏开始：向导是被打断的一次性流程，不该记住上次停在哪
  useEffect(() => {
    if (isOpen) setStep(0);
  }, [isOpen]);

  // 焦点落在主操作上：键盘用户不必先 Tab 找按钮
  useEffect(() => {
    if (isOpen) primaryRef.current?.focus();
  }, [isOpen, step]);

  if (!isOpen) return null;

  const isLast = step === STEPS.length - 1;

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      ariaLabel="首次使用向导"
      panelClassName="bg-[var(--bg-modal)] backdrop-blur-xl rounded-2xl shadow-2xl w-[520px] max-w-[92vw] overflow-hidden border border-[var(--border-subtle)] animate-scaleIn flex flex-col"
    >
      <div className="flex items-center justify-between px-6 pt-5">
        <div className="flex items-center gap-1.5">
          {STEPS.map((label, index) => (
            <Dot key={label} active={index === step} />
          ))}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="text-micro text-[var(--text-quaternary)] hover:text-[var(--text-secondary)] transition-colors"
        >
          跳过
        </button>
      </div>

      <div className="px-6 py-5 min-h-[268px] flex flex-col">
        <h3 className="text-base font-semibold text-[var(--text-primary)]">{STEPS[step]}</h3>

        {step === 0 && (
          <div className="mt-4 space-y-3.5">
            <Item
              title="不改动原文件"
              desc="导入只是读取与建立索引。改名、移动、删除都只在你明确操作后发生。"
            />
            <Item
              title="删除进系统回收站"
              desc="不直接擦除。误删可以立刻撤销，也可以去「废纸篓」里取回。"
            />
            <Item
              title="照片、标签、人脸只留在这台机器"
              desc="没有账号、没有云同步、没有埋点；数据目录在 ~/Library/Application Support/PhotoMinder。"
            />
          </div>
        )}

        {step === 1 && (
          <div className="mt-4 space-y-3.5">
            <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
              整个应用只有三条联网通道，全部可以在设置里核对或关闭：
            </p>
            <Item
              title="AI 图片分析（默认关闭）"
              desc="只有你点击「AI 分析」时，才把那一张图发往你填写的接口；不填密钥就完全不联网。"
            />
            <Item
              title="更新检查（可关闭）"
              desc="只向 GitHub 请求公开的版本信息，不上报任何使用数据。"
            />
            <Item
              title="人像模型首次下载"
              desc="首次启用本地人像时下载模型，写入前校验 SHA256；之后推理全在本机。"
            />
            <p className="text-micro leading-relaxed text-[var(--text-quaternary)]">
              照片本身永远不会被上传 —— 这是「纯本地」的定义。
            </p>
          </div>
        )}

        {step === 2 && (
          <div className="mt-4 space-y-3.5">
            <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
              选一个放照片的文件夹开始。之后可以在左侧栏随时加更多文件夹或单独的文件；
              几万张也能用，导入过程中可以取消。
            </p>
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-glass)] px-4 py-3">
              <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                不确定选哪个？先选「图片」或「下载」里一个不太大的文件夹试试，
                整理方式随时可以换，文件不会被移动。
              </p>
            </div>
          </div>
        )}

        <div className="mt-auto pt-6 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setStep((s) => Math.max(0, s - 1))}
            disabled={step === 0}
            className="text-xs font-medium text-[var(--text-tertiary)] hover:text-[var(--text-primary)] transition-colors disabled:opacity-0"
          >
            上一步
          </button>

          <div className="flex items-center gap-2">
            {!isLast && (
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-2 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-glass-hover)] rounded-lg transition-colors"
              >
                稍后再说
              </button>
            )}
            <button
              ref={primaryRef}
              type="button"
              onClick={() => {
                if (isLast) onPickFolder();
                else setStep((s) => s + 1);
              }}
              className="px-4 py-2 text-sm font-semibold rounded-lg text-[var(--accent-contrast)] bg-[linear-gradient(135deg,var(--accent-blue),var(--accent-blue-hover))] transition-all active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-[rgba(var(--accent-blue-rgb),0.55)]"
            >
              {isLast ? '选择照片文件夹' : '继续'}
            </button>
          </div>
        </div>
      </div>
    </ModalShell>
  );
};

export default OnboardingModal;
