import React, { useCallback, useEffect, useRef, useState } from 'react';
import ModalShell from '@/components/common/ModalShell';
import { formatBytes } from '@/lib/format/format';
import {
  clearRuntimeCache,
  clearThumbCache,
  loadDataHealth,
  openCrashLogFile,
} from '@/lib/dataAssets/health';
import {
  cancelBackup,
  createConfigBackup,
  diagnosticsIssueDraft,
  exportConfig,
  exportDiagnostics,
  getOperationLog,
  getRelinkCandidates,
  importConfig,
  listConfigBackups,
  onBackupProgress,
  previewConfigBackup,
  relinkSource,
  restoreConfigBackup,
  startBackup,
  undoOperation,
} from '@/services/dataAssetsService';
import { chooseDirectory, copyText } from '@/services/fileService';
import { loadPerfSnapshot } from '@/lib/dataAssets/perf';
import { getRendererPerfReport } from '@/lib/perf/perfMetrics';

export type DataAssetsTab = 'operations' | 'relink' | 'backup' | 'config' | 'health';
type Notify = (message: string, type: 'success' | 'info' | 'error' | 'warning') => void;

interface DataAssetsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onNotify?: Notify;
  /** 打开时停在哪一页：来源不可用横幅会直接落到「路径重连」 */
  initialTab?: DataAssetsTab;
}

const PAGE_SIZE = 20;
const TYPE_LABEL: Record<string, string> = {
  rename: '重命名',
  delete: '删除',
  move: '移动',
  export: '导出',
};

const fmtTime = (ts: number): string => new Date(ts).toLocaleString('zh-CN', { hour12: false });
const fmtPerfStats = (stats: PerfStatsSummary | undefined): string =>
  stats && stats.count > 0
    ? `p50 ${stats.p50} ms · p95 ${stats.p95} ms · max ${stats.max} ms（${stats.count} 次）`
    : '暂无样本';
const PERF_PATH_LABEL: Record<string, string> = {
  startup: '启动 → 首屏可见',
  search: '搜索词变化 → 结果绘制',
  details: '选中 → 详情预览出图',
  quicklook: 'QuickLook 首帧',
};

const card = 'rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] px-4 py-3';
const smallBtn =
  'px-3 py-1.5 text-caption font-medium rounded-lg border border-[var(--border-default)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-glass-hover)] transition-all disabled:opacity-40 disabled:cursor-not-allowed';
const primaryBtn =
  'px-4 py-2 text-body-lg font-medium rounded-xl text-[var(--accent-contrast)] bg-[var(--accent-blue)] disabled:opacity-50 disabled:cursor-not-allowed';

/**
 * 「数据与备份」面板（菜单：文件 → 数据与备份…，⌘⇧D）。
 *
 * 把四件容易散落各处的收口集中到一个入口：配置导出 / 导入、路径重连、
 * 操作日志与撤销、按原目录增量备份。所有动作都走主进程 IPC，面板只负责展示与确认。
 */
const DataAssetsModal: React.FC<DataAssetsModalProps> = ({
  isOpen,
  onClose,
  onNotify,
  initialTab = 'operations',
}) => {
  const [tab, setTab] = useState<DataAssetsTab>(initialTab);
  const [busy, setBusy] = useState(false);

  // ---- 最近操作 ----
  const [entries, setEntries] = useState<OperationEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [filter, setFilter] = useState('all');

  const loadLog = useCallback(async () => {
    const res = await getOperationLog({ offset, limit: PAGE_SIZE, type: filter });
    if (!res) return;
    if (res.ok) {
      setEntries(res.data.entries);
      setTotal(res.data.total);
    } else onNotify?.(res.error, 'error');
  }, [offset, filter, onNotify]);

  // ---- 路径重连 ----
  const [candidates, setCandidates] = useState<
    { path: string; kind: string; available: boolean }[]
  >([]);
  const [orphanCount, setOrphanCount] = useState(0);

  const loadCandidates = useCallback(async () => {
    const res = await getRelinkCandidates();
    if (!res) return;
    if (res.ok) {
      setCandidates(res.data.sources);
      setOrphanCount(res.data.orphanCount);
    } else onNotify?.(res.error, 'error');
  }, [onNotify]);

  // ---- 增量备份 ----
  const [targetDir, setTargetDir] = useState('');
  const [progress, setProgress] = useState<BackupProgress | null>(null);
  const [backupRunning, setBackupRunning] = useState(false);
  const [summary, setSummary] = useState<BackupSummary | null>(null);

  // ---- 数据健康检查 ----
  const [health, setHealth] = useState<DataHealthReport | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);
  const [clearingCache, setClearingCache] = useState<'all' | 'corrupt' | null>(null);
  const [clearingRuntime, setClearingRuntime] = useState(false);
  const [fixingHealth, setFixingHealth] = useState(false);
  // ---- 本地性能读数（只读） ----
  const [perfSnapshot, setPerfSnapshot] = useState<PerfMetricsPayload | null>(null);
  const [perfLoading, setPerfLoading] = useState(false);

  // ---- 配置备份与恢复与诊断包----
  const [backups, setBackups] = useState<ConfigBackupItem[]>([]);
  const [backupsLoading, setBackupsLoading] = useState(false);
  const [diagExporting, setDiagExporting] = useState(false);
  const [draftCopying, setDraftCopying] = useState(false);
  /** 恢复前差异预览：只对当前展开的那一份快照生效 */
  const [backupPreview, setBackupPreview] = useState<ConfigBackupPreview | null>(null);
  const [previewLoadingId, setPreviewLoadingId] = useState<string | null>(null);
  /** 预览请求序号：只接受最后一次点击的结果，避免快点在后的旧响应覆盖新响应 */
  const previewSeqRef = useRef(0);

  const loadBackups = useCallback(async () => {
    setBackupsLoading(true);
    setBackupPreview(null);
    try {
      const res = await listConfigBackups();
      if (!res) return;
      if (res.ok) setBackups(res.data);
      else onNotify?.(res.error, 'error');
    } finally {
      setBackupsLoading(false);
    }
  }, [onNotify]);

  const loadHealth = useCallback(async () => {
    setHealthLoading(true);
    setHealthError(null);
    try {
      const res = await loadDataHealth();
      if (res.ok) setHealth(res.data);
      else setHealthError(res.error);
    } finally {
      setHealthLoading(false);
    }
  }, []);

  const loadPerf = useCallback(async () => {
    setPerfLoading(true);
    try {
      const res = await loadPerfSnapshot();
      if (res.ok) setPerfSnapshot(res.data);
    } finally {
      setPerfLoading(false);
    }
  }, []);

  const handleOpenCrashLog = async () => {
    const error = await openCrashLogFile();
    if (error) onNotify?.(error, 'error');
  };

  /** 清理缩略图缓存：主进程二次确认，取消时 data 为 null */
  const handleClearThumbCache = async (mode: 'all' | 'corrupt') => {
    setClearingCache(mode);
    try {
      const res = await clearThumbCache(mode);
      if (!res) return;
      if (!res.ok) {
        onNotify?.(res.error, 'error');
        return;
      }
      if (!res.data) return;
      const { removed, freedBytes } = res.data;
      onNotify?.(
        removed > 0
          ? `已清理 ${removed} 个缩略图，释放 ${formatBytes(freedBytes)}`
          : '没有需要清理的缩略图',
        removed > 0 ? 'success' : 'info'
      );
      await loadHealth();
    } finally {
      setClearingCache(null);
    }
  };

  /** 清理 Chromium 运行缓存：主进程二次确认，取消时 data 为 null */
  const handleClearRuntimeCache = async () => {
    setClearingRuntime(true);
    try {
      const res = await clearRuntimeCache();
      if (!res) return;
      if (!res.ok) {
        onNotify?.(res.error, 'error');
        return;
      }
      if (!res.data) return;
      onNotify?.('已清理运行缓存，下次打开界面时会按需重建', 'success');
      await loadHealth();
    } finally {
      setClearingRuntime(false);
    }
  };

  /** 健康检查里单条警告的对应动作：能修的当场修，需要人判断的跳到对应页 */
  const handleHealthWarningAction = async (action: HealthWarningAction) => {
    if (action.kind === 'clear-corrupt-thumbs') await handleClearThumbCache('corrupt');
    else if (action.kind === 'clear-all-thumbs') await handleClearThumbCache('all');
    else if (action.kind === 'open-relink') setTab('relink');
    else if (action.kind === 'open-config') setTab('config');
    else if (action.kind === 'open-crash-log') await handleOpenCrashLog();
  };

  /** 一键修复：串行执行所有 autoFixable 的警告动作（主进程确认框仍逐项把关） */
  const handleFixAllHealth = async () => {
    const actions = (health?.warningActions ?? []).filter((action) => action.autoFixable);
    if (actions.length === 0 || fixingHealth) return;
    setFixingHealth(true);
    try {
      for (const action of actions) {
        // eslint-disable-next-line no-await-in-loop — 每项都要等用户确认与落盘，不能并发
        await handleHealthWarningAction(action);
      }
      await loadHealth();
    } finally {
      setFixingHealth(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    return onBackupProgress((p) => setProgress(p));
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    if (tab === 'operations') void loadLog();
    if (tab === 'relink') void loadCandidates();
    if (tab === 'health') {
      void loadHealth();
      void loadPerf();
    }
    if (tab === 'config') void loadBackups();
  }, [isOpen, tab, loadLog, loadCandidates, loadHealth, loadPerf, loadBackups]);

  const rendererPerf = getRendererPerfReport();

  if (!isOpen) return null;

  // Chromium 运行缓存：有占用才给清理入口；界面偏好（Local Storage）不在其中
  const runtimeCacheItem = health?.storage.items.find((item) => item.key === 'runtime') ?? null;

  const pickDirectory = async (allowCreate: boolean): Promise<string | null> => {
    const res = await chooseDirectory({ allowCreate });
    if (!res) return null;
    if (!res.ok) {
      onNotify?.(res.error, 'error');
      return null;
    }
    return res.data;
  };

  const handleExport = async () => {
    setBusy(true);
    try {
      const res = await exportConfig();
      if (!res) return;
      if (!res.ok) onNotify?.(res.error, 'error');
      else if (res.data) onNotify?.(`配置已导出到 ${res.data.path}（不含 AI 密钥）`, 'success');
    } finally {
      setBusy(false);
    }
  };

  const handleImport = async () => {
    setBusy(true);
    try {
      const res = await importConfig();
      if (!res) return;
      if (!res.ok) onNotify?.(res.error, 'error');
      else if (res.data) {
        onNotify?.('配置已导入，请重启应用使设置生效；旧配置已备份为 config.json.bak', 'warning');
        void loadCandidates();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleUndo = async (id: string) => {
    setBusy(true);
    try {
      const res = await undoOperation(id);
      if (!res) return;
      if (res.ok) {
        onNotify?.('已撤销，文件已回到原路径', 'success');
        await loadLog();
      } else onNotify?.(res.error, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRelink = async (oldRoot: string) => {
    const newRoot = await pickDirectory(false);
    if (!newRoot) return;
    setBusy(true);
    try {
      const res = await relinkSource(oldRoot, newRoot);
      if (!res) return;
      if (!res.ok) onNotify?.(res.error, 'error');
      else {
        const { count, conflicts, unresolved } = res.data;
        onNotify?.(
          `已重连：续接 ${count} 条记录，冲突 ${conflicts} 条（保留现值），${unresolved} 条仍找不到文件`,
          unresolved > 0 ? 'warning' : 'success'
        );
        await loadCandidates();
        void onNotify?.('请重新导入新目录，标注会随内容指纹自动回到照片上', 'info');
      }
    } finally {
      setBusy(false);
    }
  };

  const handlePickTarget = async () => {
    const picked = await pickDirectory(true);
    if (picked) setTargetDir(picked);
  };

  const handleStartBackup = async () => {
    if (!targetDir) return;
    setBackupRunning(true);
    setProgress(null);
    setSummary(null);
    try {
      const res = await startBackup(targetDir);
      if (!res) return;
      if (!res.ok) onNotify?.(res.error, 'error');
      else {
        setSummary(res.data);
        const s = res.data;
        onNotify?.(
          `备份完成：复制 ${s.copied} 个、跳过 ${s.skipped} 个、失败 ${s.failed} 个${s.cancelled ? '（已取消）' : ''}`,
          s.failed > 0 || s.cancelled ? 'warning' : 'success'
        );
      }
    } finally {
      setBackupRunning(false);
    }
  };

  const handleCreateBackup = async () => {
    setBusy(true);
    try {
      const res = await createConfigBackup();
      if (!res) return;
      if (!res.ok) {
        onNotify?.(res.error, 'error');
        return;
      }
      const skippedNote =
        res.data.skipped.length > 0 ? `，${res.data.skipped.length} 个文件过大已跳过` : '';
      onNotify?.(`已保存配置快照（${res.data.reasonLabel}${skippedNote}）`, 'success');
      await loadBackups();
    } finally {
      setBusy(false);
    }
  };

  /**
   * 恢复配置。
   *
   * 主进程负责二次确认与「恢复前再备份」；这里只处理结果。
   * 恢复成功后必须重新加载窗口：内存里持有的收藏 / 标签 / 相簿都是旧值，
   * 继续用下去会在下一次自动保存时把刚恢复的配置盖回去。
   */
  const handleRestoreBackup = async (item: ConfigBackupItem) => {
    setBusy(true);
    try {
      const res = await restoreConfigBackup(item.id);
      if (!res) return;
      if (!res.ok) {
        onNotify?.(res.error, 'error');
        return;
      }
      // null = 用户在确认框里点了取消，不是失败
      if (!res.data) return;
      onNotify?.('配置已恢复，窗口即将重新加载；照片需要重新导入。', 'warning');
      window.setTimeout(() => window.location.reload(), 900);
    } finally {
      setBusy(false);
    }
  };

  /** 恢复前对比：只读，把快照规模与当前配置并排给用户看 */
  const handlePreviewBackup = async (id: string) => {
    // 每次点击都作废上一次：折叠或改点另一份时，旧请求即使晚到也不能覆盖最新结果
    const seq = ++previewSeqRef.current;
    if (backupPreview?.id === id) {
      setBackupPreview(null);
      setPreviewLoadingId(null);
      return;
    }
    setPreviewLoadingId(id);
    try {
      const res = await previewConfigBackup(id);
      if (seq !== previewSeqRef.current) return;
      if (!res) return;
      if (!res.ok) {
        onNotify?.(res.error, 'error');
        return;
      }
      if (res.data) setBackupPreview(res.data);
    } finally {
      if (seq === previewSeqRef.current) setPreviewLoadingId(null);
    }
  };

  /** 把诊断包压成 issue 草稿并复制到剪贴板，省去手抄环境信息 */
  const handleCopyIssueDraft = async () => {
    setDraftCopying(true);
    try {
      const res = await diagnosticsIssueDraft();
      if (!res) return;
      if (!res.ok) {
        onNotify?.(res.error, 'error');
        return;
      }
      const copied = await copyText(res.data);
      if (!copied || !copied.ok) {
        onNotify?.('复制失败，请重试', 'error');
        return;
      }
      onNotify?.(
        '已复制 issue 草稿（不含照片路径与密钥），粘贴到 issue 里补充复现步骤即可',
        'success'
      );
    } finally {
      setDraftCopying(false);
    }
  };

  const handleExportDiagnostics = async () => {
    setDiagExporting(true);
    try {
      const res = await exportDiagnostics();
      if (!res) return;
      if (!res.ok) {
        onNotify?.(res.error, 'error');
        return;
      }
      if (!res.data) return; // 取消
      const kb = Math.max(1, Math.round(res.data.bytes / 1024));
      onNotify?.(
        `诊断包已导出（${kb} KB，含 ${res.data.warnings} 条健康提示）；不含照片与密钥`,
        'success'
      );
    } finally {
      setDiagExporting(false);
    }
  };

  const tabs: { key: DataAssetsTab; label: string }[] = [
    { key: 'operations', label: '最近操作' },
    { key: 'relink', label: '路径重连' },
    { key: 'backup', label: '增量备份' },
    { key: 'config', label: '配置备份' },
    { key: 'health', label: '健康检查' },
  ];

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      zIndex={80}
      a11yDisabled={busy || backupRunning}
      ariaLabel="数据与备份"
      panelClassName="bg-[var(--bg-elevated)] rounded-2xl shadow-2xl w-[680px] max-w-[92vw] max-h-[86vh] overflow-hidden border border-[var(--border-default)] animate-scaleIn flex flex-col"
    >
      <div className="px-6 py-5 border-b border-[var(--border-subtle)] flex items-start justify-between gap-4">
        <div>
          <h3 className="text-lg font-semibold text-[var(--text-primary)]">数据与备份</h3>
          <p className="text-body-lg text-[var(--text-tertiary)] mt-1">
            配置、路径、操作记录与备份。所有处理都在本机完成。
          </p>
        </div>
        <div className="flex gap-2 shrink-0">
          <button className={smallBtn} disabled={busy} onClick={() => void handleExport()}>
            导出配置
          </button>
          <button className={smallBtn} disabled={busy} onClick={() => void handleImport()}>
            导入配置
          </button>
        </div>
      </div>

      <div className="px-6 pt-4 flex gap-2">
        {tabs.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`px-3 py-1.5 text-caption rounded-lg transition-all ${
              tab === t.key
                ? 'bg-[var(--bg-glass-hover)] text-[var(--text-primary)] font-medium'
                : 'text-[var(--text-tertiary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="px-6 py-4 flex-1 overflow-y-auto min-h-[260px] space-y-3">
        {tab === 'operations' && (
          <>
            <div className="flex items-center justify-between gap-3">
              <select
                value={filter}
                onChange={(e) => {
                  setFilter(e.target.value);
                  setOffset(0);
                }}
                className="px-3 py-1.5 text-caption rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] text-[var(--text-primary)]"
              >
                <option value="all">全部操作</option>
                <option value="rename">重命名</option>
                <option value="delete">删除</option>
                <option value="move">移动</option>
                <option value="export">导出</option>
              </select>
              <span className="text-caption text-[var(--text-tertiary)]">共 {total} 条</span>
            </div>

            {entries.length === 0 && (
              <div className={card}>
                <p className="text-caption text-[var(--text-tertiary)]">还没有文件操作记录。</p>
              </div>
            )}

            {entries.map((e) => (
              <div key={e.id} className={card}>
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="shrink-0 px-2 py-0.5 rounded-md text-micro bg-[var(--bg-glass-hover)] text-[var(--text-secondary)]">
                      {TYPE_LABEL[e.type] ?? e.type}
                    </span>
                    <span className="text-micro text-[var(--text-quaternary)] shrink-0">
                      {fmtTime(e.at)}
                    </span>
                    {e.undone && (
                      <span className="text-micro text-[var(--text-quaternary)]">已撤销</span>
                    )}
                  </div>
                  {(e.type === 'rename' || e.type === 'delete') && !e.undone && (
                    <button
                      className={smallBtn}
                      disabled={busy}
                      onClick={() => void handleUndo(e.id)}
                    >
                      撤销
                    </button>
                  )}
                </div>
                <p className="mt-2 text-caption font-mono text-[var(--text-secondary)] break-all">
                  {e.from ?? '—'}
                  {e.to ? ` → ${e.to}` : ''}
                </p>
              </div>
            ))}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                className={smallBtn}
                disabled={offset === 0 || busy}
                onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
              >
                上一页
              </button>
              <button
                className={smallBtn}
                disabled={offset + PAGE_SIZE >= total || busy}
                onClick={() => setOffset(offset + PAGE_SIZE)}
              >
                下一页
              </button>
            </div>
            <p className="text-micro leading-relaxed text-[var(--text-quaternary)]">
              撤销支持最近的重命名与删除。删除的文件需仍在废纸篓中；macOS
              上按文件名、体积与修改时间三重校验后取回，找不到或原位置已有同名文件时会明确提示，不会覆盖。
            </p>
          </>
        )}

        {tab === 'relink' && (
          <>
            <div className={card}>
              <p className="text-caption leading-relaxed text-[var(--text-secondary)]">
                配置已按内容指纹保存，文件改名、移动、删后重导入都会自动续上标注。
                若整个目录被搬到别处，可在这里「重新定位」；待续接的旧记录还有 <b>{orphanCount}</b>{' '}
                条。
              </p>
            </div>
            {candidates.length === 0 && (
              <div className={card}>
                <p className="text-caption text-[var(--text-tertiary)]">
                  还没有记录任何来源文件夹。
                </p>
              </div>
            )}
            {candidates.map((s) => (
              <div key={s.path} className={card}>
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-caption font-mono text-[var(--text-secondary)] break-all">
                      {s.path}
                    </p>
                    <p className="mt-1 text-micro text-[var(--text-quaternary)]">
                      {s.available ? '可用' : '不可用（目录可能已被移动或卷未挂载）'}
                    </p>
                  </div>
                  <button
                    className={smallBtn}
                    disabled={busy}
                    onClick={() => void handleRelink(s.path)}
                  >
                    重新定位
                  </button>
                </div>
              </div>
            ))}
          </>
        )}

        {tab === 'health' && (
          <>
            <div className="flex items-center justify-between gap-3">
              <p className="text-caption text-[var(--text-tertiary)]">
                只读取本机统计：配置与备份、来源、缩略图缓存、存储分布、迁移与崩溃记录。不上传任何内容。
              </p>
              <button
                className={smallBtn}
                disabled={healthLoading}
                onClick={() => {
                  void loadHealth();
                  void loadPerf();
                }}
              >
                {healthLoading ? '检查中…' : '重新检查'}
              </button>
            </div>

            {healthError && (
              <div className={card}>
                <p className="text-caption text-[var(--accent-pink)]">{healthError}</p>
              </div>
            )}

            {health && (
              <>
                {health.warnings.length === 0 ? (
                  <div className={card}>
                    <p className="text-caption text-[var(--text-secondary)]">
                      未发现需要处理的问题。配置有备份，标注没有待续接的旧记录，崩溃日志为空。
                    </p>
                  </div>
                ) : (
                  <div className="rounded-xl border border-[rgba(var(--accent-orange-rgb),0.35)] bg-[rgba(var(--accent-orange-rgb),0.1)] px-4 py-3">
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <p className="text-caption font-medium text-[var(--accent-orange)]">
                        需要注意 {health.warnings.length} 项
                      </p>
                      {health.warningActions.some((action) => action.autoFixable) && (
                        <button
                          className={smallBtn}
                          disabled={busy || !!clearingCache || fixingHealth}
                          onClick={() => void handleFixAllHealth()}
                        >
                          {fixingHealth ? '修复中…' : '一键修复'}
                        </button>
                      )}
                    </div>
                    <ul className="space-y-1">
                      {health.warnings.map((warning, index) => {
                        const action = health.warningActions[index];
                        return (
                          <li
                            key={`${index}-${warning}`}
                            className="flex items-start justify-between gap-2 text-micro leading-relaxed text-[var(--text-secondary)]"
                          >
                            <span className="min-w-0 flex-1">· {warning}</span>
                            {action && (
                              <button
                                className={`${smallBtn} shrink-0`}
                                disabled={busy || !!clearingCache || fixingHealth}
                                onClick={() => void handleHealthWarningAction(action)}
                              >
                                {action.label}
                              </button>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}

                <div className={card}>
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-caption font-medium text-[var(--text-secondary)]">
                      配置与备份
                    </p>
                    <p className="text-micro text-[var(--text-quaternary)]">
                      结构版本 v{health.config.version}
                    </p>
                  </div>
                  <div className="mt-2 space-y-1.5 text-micro text-[var(--text-tertiary)]">
                    <p>
                      config.json：
                      {health.config.exists
                        ? `${formatBytes(health.config.size)} · ${fmtTime(health.config.mtime ?? 0)}`
                        : '尚未写入'}
                      {health.config.parseOk === false ? ' · 无法解析' : ''}
                    </p>
                    {health.config.backups.map((backup) => (
                      <p
                        key={backup.name}
                        className={
                          backup.exists && backup.parseOk === false
                            ? 'text-[var(--accent-pink)]'
                            : undefined
                        }
                      >
                        {backup.name}：
                        {backup.exists
                          ? `${formatBytes(backup.size)} · ${fmtTime(backup.mtime ?? 0)}${
                              backup.parseOk === false ? ' · 无法解析' : ''
                            }`
                          : '不存在'}
                      </p>
                    ))}
                  </div>
                </div>

                <div className={`${card} grid grid-cols-2 gap-x-4 gap-y-3 text-micro`}>
                  <div>
                    <p className="text-[var(--text-quaternary)]">待路径重连</p>
                    <p className="mt-1 text-body-lg font-semibold tabular-nums text-[var(--text-primary)]">
                      {health.orphans} 条
                    </p>
                    {health.orphans > 0 && (
                      <button
                        className={`${smallBtn} mt-1.5`}
                        disabled={busy}
                        onClick={() => setTab('relink')}
                      >
                        去重连
                      </button>
                    )}
                  </div>
                  <div>
                    <p className="text-[var(--text-quaternary)]">缩略图缓存</p>
                    <p className="mt-1 text-body-lg font-semibold tabular-nums text-[var(--text-primary)]">
                      {health.thumbCache.files} 个 · {formatBytes(health.thumbCache.bytes)}
                    </p>
                    <p className="mt-0.5 text-micro text-[var(--text-quaternary)]">
                      预算 {formatBytes(health.thumbCache.budgetBytes)}，超出时按最久未访问自动修剪
                    </p>
                    {health.thumbCache.corrupt > 0 && (
                      <p className="mt-0.5 text-micro text-[var(--accent-orange)]">
                        {health.thumbCache.corrupt} 个空 / 无效文件
                      </p>
                    )}
                  </div>
                  <div>
                    <p className="text-[var(--text-quaternary)]">操作日志</p>
                    <p className="mt-1 text-body-lg font-semibold tabular-nums text-[var(--text-primary)]">
                      {health.operationLog.entries} 条
                    </p>
                    <p className="mt-0.5 text-micro text-[var(--text-quaternary)]">
                      {health.operationLog.lastAt
                        ? `最近 ${fmtTime(health.operationLog.lastAt)}`
                        : '还没有文件操作记录'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[var(--text-quaternary)]">崩溃日志</p>
                    <p className="mt-1 text-body-lg font-semibold tabular-nums text-[var(--text-primary)]">
                      {health.crashLog.entries} 条
                    </p>
                    <p className="mt-0.5 text-micro text-[var(--text-quaternary)]">
                      {health.crashLog.lastAt
                        ? `最近 ${fmtTime(health.crashLog.lastAt)}`
                        : '没有异常记录'}
                    </p>
                    {health.crashLog.entries > 0 && (
                      <button
                        className={`${smallBtn} mt-1.5`}
                        onClick={() => void handleOpenCrashLog()}
                      >
                        打开日志
                      </button>
                    )}
                  </div>
                </div>

                <div className={card}>
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-caption font-medium text-[var(--text-secondary)]">
                      来源文件夹
                    </p>
                    <p className="text-micro text-[var(--text-quaternary)] tabular-nums">
                      可用 {health.sources.available} / {health.sources.total}
                    </p>
                  </div>
                  {health.sources.total === 0 ? (
                    <p className="mt-2 text-micro text-[var(--text-tertiary)]">
                      还没有记录任何来源文件夹。
                    </p>
                  ) : health.sources.unavailable.length === 0 ? (
                    <p className="mt-2 text-micro text-[var(--text-tertiary)]">
                      所有来源都能访问。
                    </p>
                  ) : (
                    <div className="mt-2 space-y-2">
                      {health.sources.unavailable.map((source) => (
                        <div key={source.path} className="flex items-center justify-between gap-3">
                          <p className="min-w-0 text-micro font-mono text-[var(--text-secondary)] break-all">
                            {source.path}
                          </p>
                          <button
                            className={smallBtn}
                            disabled={busy}
                            onClick={() => setTab('relink')}
                          >
                            去重连
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className={card}>
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-caption font-medium text-[var(--text-secondary)]">
                      缩略图缓存
                    </p>
                    <p className="text-micro text-[var(--text-quaternary)] tabular-nums">
                      {health.thumbCache.files} 个 · {formatBytes(health.thumbCache.bytes)}
                    </p>
                  </div>
                  <p className="mt-1.5 text-micro leading-relaxed text-[var(--text-tertiary)]">
                    {health.thumbCache.corrupt > 0
                      ? `其中 ${health.thumbCache.corrupt} 个空或无效文件（${formatBytes(health.thumbCache.corruptBytes)}）。`
                      : '未发现空或无效的缩略图文件。'}
                    清理后会在浏览时按需重建，不影响照片与标注。
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button
                      className={smallBtn}
                      disabled={busy || clearingCache !== null || health.thumbCache.corrupt === 0}
                      onClick={() => void handleClearThumbCache('corrupt')}
                    >
                      {clearingCache === 'corrupt' ? '清理中…' : '清理损坏项'}
                    </button>
                    <button
                      className={smallBtn}
                      disabled={busy || clearingCache !== null || health.thumbCache.files === 0}
                      onClick={() => void handleClearThumbCache('all')}
                    >
                      {clearingCache === 'all' ? '清理中…' : '清理全部缩略图'}
                    </button>
                  </div>
                </div>

                <div className={card}>
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-caption font-medium text-[var(--text-secondary)]">
                      存储分布
                    </p>
                    <p className="text-micro text-[var(--text-quaternary)] tabular-nums">
                      合计 {formatBytes(health.storage.totalBytes)}
                    </p>
                  </div>
                  <p className="mt-1 text-micro text-[var(--text-quaternary)]">
                    统计应用自己的数据目录（配置、缓存、人物模型），不含你的照片。
                  </p>
                  {health.storage.items.length === 0 ? (
                    <p className="mt-2 text-micro text-[var(--text-tertiary)]">
                      还没有可统计的数据。
                    </p>
                  ) : (
                    <div className="mt-3 space-y-2">
                      {health.storage.items.map((item) => (
                        <div key={item.key}>
                          <div className="flex items-center justify-between gap-3 text-micro">
                            <span className="text-[var(--text-secondary)]">{item.label}</span>
                            <span className="tabular-nums text-[var(--text-tertiary)]">
                              {formatBytes(item.bytes)}
                              {item.files > 0 ? ` · ${item.files} 个文件` : ''}
                            </span>
                          </div>
                          <div className="mt-1 h-1 rounded-full bg-[var(--bg-glass-hover)] overflow-hidden">
                            <div
                              className="h-full bg-[var(--accent-blue)]"
                              style={{
                                width: `${
                                  health.storage.totalBytes
                                    ? Math.max(
                                        2,
                                        Math.round((item.bytes / health.storage.totalBytes) * 100)
                                      )
                                    : 0
                                }%`,
                              }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                  {runtimeCacheItem && (
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2.5">
                      <p className="text-micro text-[var(--text-quaternary)]">
                        其中界面渲染缓存可安全清理，界面偏好不在其中。
                      </p>
                      <button
                        className={smallBtn}
                        disabled={busy || clearingRuntime}
                        onClick={() => void handleClearRuntimeCache()}
                      >
                        {clearingRuntime ? '清理中…' : '清理运行缓存'}
                      </button>
                    </div>
                  )}
                  <p className="mt-2 text-micro leading-relaxed text-[var(--text-quaternary)]">
                    可回收的只有缩略图缓存与运行缓存。配置、人物索引与人物模型请通过备份或重新扫描找回，不要直接删除。
                  </p>
                </div>

                <div className={card}>
                  <p className="text-caption font-medium text-[var(--text-secondary)]">
                    最近一次启动迁移
                  </p>
                  {health.migration ? (
                    <p className="mt-2 text-micro leading-relaxed text-[var(--text-tertiary)]">
                      {fmtTime(health.migration.at)} ·{' '}
                      {health.migration.error
                        ? `失败：${health.migration.error}`
                        : health.migration.changed && health.migration.stats
                          ? `完成 v1 → v2：扫描 ${health.migration.stats.paths} 条路径，匹配 ${health.migration.stats.matched} 条，留下 ${health.migration.stats.orphans} 条记录待重连`
                          : '无需迁移（配置已是当前结构）'}
                    </p>
                  ) : (
                    <p className="mt-2 text-micro text-[var(--text-tertiary)]">还没有迁移记录。</p>
                  )}
                </div>

                <details className={card}>
                  <summary className="cursor-pointer text-caption font-medium text-[var(--text-secondary)]">
                    性能读数（本机，只读）
                  </summary>
                  <div className="mt-2 space-y-2 text-micro leading-relaxed text-[var(--text-tertiary)]">
                    <p className="text-[var(--text-quaternary)]">
                      只统计本机内存里的耗时 / 命中 / 读写字节与事件循环延迟，不含路径、不上传。
                      {perfLoading && !perfSnapshot ? ' 正在读取…' : ''}
                    </p>
                    <div>
                      <p className="text-[var(--text-quaternary)]">界面路径（渲染层，本次会话）</p>
                      {Object.entries(rendererPerf.paths).map(([key, stats]) => (
                        <p key={key} className="tabular-nums">
                          {PERF_PATH_LABEL[key] ?? key}：{fmtPerfStats(stats)}
                        </p>
                      ))}
                    </div>
                    {perfSnapshot && (
                      <>
                        <div>
                          <p className="text-[var(--text-quaternary)]">
                            主进程阶段（自启动累计，毫秒）
                          </p>
                          {Object.entries(perfSnapshot.main.phases)
                            .sort((a, b) => b[1].p95 - a[1].p95)
                            .slice(0, 8)
                            .map(([name, stats]) => (
                              <p key={name} className="tabular-nums">
                                {name}：p50 {stats.p50} · p95 {stats.p95} · max {stats.max}（
                                {stats.total} 次）
                              </p>
                            ))}
                          {Object.keys(perfSnapshot.main.phases).length === 0 && (
                            <p>还没有阶段样本。</p>
                          )}
                        </div>
                        <div>
                          <p className="text-[var(--text-quaternary)]">缓存与计数</p>
                          <p className="tabular-nums">
                            读盘 {perfSnapshot.main.bytes.readMB} MB · 写盘{' '}
                            {perfSnapshot.main.bytes.writtenMB} MB · 事件循环延迟 p95{' '}
                            {perfSnapshot.main.eventLoopDelayMs.p95} ms · 已运行{' '}
                            {Math.round(perfSnapshot.main.uptimeMs / 1000)} s
                          </p>
                          {Object.entries(perfSnapshot.main.counters).length > 0 && (
                            <p className="break-words tabular-nums text-[var(--text-quaternary)]">
                              {Object.entries(perfSnapshot.main.counters)
                                .map(([key, value]) => `${key}=${value}`)
                                .join(' · ')}
                            </p>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                </details>
              </>
            )}
          </>
        )}

        {tab === 'config' && (
          <>
            <div className={card}>
              <p className="text-caption leading-relaxed text-[var(--text-secondary)]">
                在配置结构升级或应用版本变更前，会自动把{' '}
                <span className="text-[var(--text-primary)]">收藏 / 标签 / 相簿 / 来源</span>{' '}
                打一份快照，保留最近 5 份。恢复前会先为当前状态再打一份 —— 恢复错了也能退回来。
              </p>
              <p className="mt-1.5 text-micro leading-relaxed text-[var(--text-quaternary)]">
                快照只含配置，不含照片；AI 密钥以加密形式保存，与磁盘上的存储方式一致。
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                className={smallBtn}
                disabled={busy}
                onClick={() => void handleCreateBackup()}
              >
                立即备份
              </button>
              <button
                className={smallBtn}
                disabled={diagExporting}
                onClick={() => void handleExportDiagnostics()}
              >
                {diagExporting ? '正在打包…' : '导出诊断包'}
              </button>
              <button
                className={smallBtn}
                disabled={draftCopying}
                onClick={() => void handleCopyIssueDraft()}
              >
                {draftCopying ? '生成中…' : '复制 issue 草稿'}
              </button>
              <button
                className={smallBtn}
                disabled={backupsLoading}
                onClick={() => void loadBackups()}
              >
                刷新
              </button>
              <span className="text-micro text-[var(--text-quaternary)]">
                诊断包用于排查问题：不含照片与密钥，家目录折叠为 ~
              </span>
            </div>

            {backupsLoading && backups.length === 0 && (
              <div className={card}>
                <p className="text-caption text-[var(--text-tertiary)]">正在读取备份…</p>
              </div>
            )}

            {!backupsLoading && backups.length === 0 && (
              <div className={card}>
                <p className="text-caption text-[var(--text-tertiary)]">
                  还没有配置快照。下次升级会自动创建，也可以现在手动打一份。
                </p>
              </div>
            )}

            {backups.map((item) => (
              <div key={item.id} className={card}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-caption font-medium text-[var(--text-primary)]">
                        {item.reasonLabel}
                      </span>
                      <span className="text-micro text-[var(--text-quaternary)] tabular-nums">
                        {fmtTime(item.at)}
                      </span>
                      <span className="text-micro text-[var(--text-quaternary)] tabular-nums">
                        {formatBytes(item.size)}
                      </span>
                      {item.appVersion && (
                        <span className="text-micro text-[var(--text-quaternary)]">
                          v{item.appVersion}
                        </span>
                      )}
                      {!item.parseOk && (
                        <span className="text-micro text-[var(--accent-pink)]">已损坏</span>
                      )}
                    </div>
                    <p className="mt-1 text-micro text-[var(--text-quaternary)] break-all">
                      {item.files.length > 0 ? item.files.join(' · ') : '未记录包含的文件'}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1.5">
                    <button
                      className={smallBtn}
                      disabled={busy || !item.parseOk || previewLoadingId === item.id}
                      onClick={() => void handlePreviewBackup(item.id)}
                    >
                      {previewLoadingId === item.id
                        ? '对比中…'
                        : backupPreview?.id === item.id
                          ? '收起差异'
                          : '对比当前'}
                    </button>
                    <button
                      className={smallBtn}
                      // 损坏的备份不能作为恢复来源：让按钮不可点，比点完再报错诚实
                      disabled={busy || !item.parseOk}
                      onClick={() => void handleRestoreBackup(item)}
                    >
                      恢复到这份
                    </button>
                  </div>
                </div>
                {backupPreview?.id === item.id && (
                  <div className="mt-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-micro leading-relaxed text-[var(--text-secondary)]">
                    {!backupPreview.hasConfig ? (
                      <p className="text-[var(--accent-orange)]">
                        这份快照里没有 config.json，恢复不会改动收藏 / 标签 / 相簿。
                      </p>
                    ) : backupPreview.changed.length === 0 ? (
                      <p>与当前配置的规模一致，恢复不会改变收藏 / 标签 / 相簿等数量。</p>
                    ) : (
                      <>
                        <p className="mb-1 text-[var(--text-tertiary)]">
                          恢复后与当前对比（当前 → 快照）：
                        </p>
                        <ul className="space-y-0.5">
                          {backupPreview.changed.map((diff) => {
                            const delta = diff.snapshot - diff.current;
                            return (
                              <li key={diff.key} className="tabular-nums">
                                {diff.label}：{diff.current} → {diff.snapshot}（
                                {delta > 0 ? `多 ${delta}` : `少 ${-delta}`}）
                              </li>
                            );
                          })}
                        </ul>
                        <p className="mt-1 text-[var(--text-quaternary)]">
                          数字是快照里的规模，恢复后以快照为准；磁盘上的照片文件不受影响。
                        </p>
                      </>
                    )}
                  </div>
                )}
              </div>
            ))}
          </>
        )}

        {tab === 'backup' && (
          <>
            <div className={card}>
              <p className="text-caption leading-relaxed text-[var(--text-secondary)]">
                按原目录结构把来源里的文件增量复制到备份盘。体积与修改时间一致即跳过，
                因此中断后重跑会接着上次继续，不会重复复制。区别于「导出」——这里不做格式转换。
              </p>
            </div>
            <div className="flex items-center gap-3">
              <button
                className={smallBtn}
                disabled={backupRunning}
                onClick={() => void handlePickTarget()}
              >
                选择备份目录…
              </button>
              <span className="text-caption font-mono text-[var(--text-tertiary)] break-all flex-1">
                {targetDir || '尚未选择'}
              </span>
            </div>

            {progress && (
              <div className={card}>
                <div className="flex justify-between text-caption text-[var(--text-secondary)]">
                  <span>
                    {progress.done} / {progress.total}
                  </span>
                  <span>
                    复制 {progress.copied} · 跳过 {progress.skipped} · 失败 {progress.failed}
                  </span>
                </div>
                <div className="mt-2 h-1.5 rounded-full bg-[var(--bg-glass-hover)] overflow-hidden">
                  <div
                    className="h-full bg-[var(--accent-blue)] transition-all"
                    style={{
                      width: `${progress.total ? Math.round((progress.done / progress.total) * 100) : 0}%`,
                    }}
                  />
                </div>
                <p className="mt-2 text-caption font-mono text-[var(--text-quaternary)] truncate">
                  {progress.current}
                </p>
              </div>
            )}

            {summary && (
              <div className={card}>
                <p className="text-caption text-[var(--text-secondary)]">
                  结果：共 {summary.total} 个，复制 {summary.copied}，跳过 {summary.skipped}
                  {summary.verified ? `（抽样校验 ${summary.verified} 个）` : ''}，失败{' '}
                  {summary.failed}
                  {summary.cancelled ? '（已取消）' : ''}
                </p>
              </div>
            )}

            <div className="flex gap-2">
              <button
                className={primaryBtn}
                disabled={!targetDir || backupRunning}
                onClick={() => void handleStartBackup()}
              >
                {backupRunning ? '备份中…' : '开始备份'}
              </button>
              <button
                className={smallBtn}
                disabled={!backupRunning}
                onClick={() => void cancelBackup()}
              >
                取消
              </button>
            </div>
          </>
        )}
      </div>

      <div className="px-6 py-4 border-t border-[var(--border-subtle)] flex items-center justify-between gap-3">
        <p className="text-micro text-[var(--text-quaternary)]">
          导出配置与诊断包都不含 AI 设置里的 API Key
        </p>
        <button onClick={onClose} disabled={backupRunning} className={smallBtn}>
          关闭
        </button>
      </div>
    </ModalShell>
  );
};

export default DataAssetsModal;
