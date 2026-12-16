/**
 * 「关于与更新」的展示格式化。
 *
 * 设置 · 关于页与常驻更新胶囊展示同一份检查结果，
 * 单位换算 / 日期格式各写一份会在改动时漂移，因此收在这里。
 */

/** 字节数转可读体积；无有效大小时返回空串，由调用点决定是否展示 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  const mb = bytes / (1024 * 1024);
  return `${mb >= 100 ? Math.round(mb) : mb.toFixed(1)} MB`;
}

/** ISO 时间转本地日期；Release 的 publishedAt 可能缺失或非法 */
export function formatPublishedAt(value?: string): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('zh-CN');
}

export interface UpdateStatusInput {
  isChecking: boolean;
  isDownloading: boolean;
  isInstalling: boolean;
  hasUpdate: boolean;
  canAutoUpdate: boolean;
  isUpToDate: boolean;
  isNoRelease: boolean;
  latestVersion?: string;
}

/**
 * 更新流程的一句话状态。整页与弹窗共用，避免两处各写一套判断后漂移。
 * 顺序必须与流程一致：检查中 → 下载中 → 安装中 → 有新版本 → 已是最新 → 无发布。
 * 尤其不能让「有新版本」盖住「下载中」，否则用户会看到一个不存在的下载入口。
 */
export function getUpdateStatusText(input: UpdateStatusInput): string {
  if (input.isChecking) return '正在从 GitHub Releases 获取版本信息…';
  if (input.isDownloading) {
    return input.latestVersion
      ? `正在下载更新 ${input.latestVersion}，校验通过后自动重启完成更新。`
      : '正在下载更新，校验通过后自动重启完成更新。';
  }
  if (input.isInstalling) return '校验通过，正在重启应用完成更新…';
  if (input.hasUpdate) {
    if (!input.canAutoUpdate) {
      return input.latestVersion
        ? `发现新版本 ${input.latestVersion}，该版本不支持应用内直接更新，请前往发布页下载。`
        : '发现新版本，该版本不支持应用内直接更新，请前往发布页下载。';
    }
    return input.latestVersion
      ? `发现新版本 ${input.latestVersion}，点击「立即更新」即可自动完成下载、校验与重启。`
      : '发现新版本，点击「立即更新」即可自动完成下载、校验与重启。';
  }
  if (input.isUpToDate) return '已是最新版本。只读取 GitHub Releases，不上报任何使用信息。';
  if (input.isNoRelease) return 'GitHub 上还没有发布任何版本，暂时无法检查更新。';
  return '尚未检查更新。只读取 GitHub Releases，不上报任何使用信息。';
}

/**
 * 检查时间：同一天只显示时刻，跨天补日期。没有时间戳返回空串，
 * 让界面区分「这次会话检查过」与「从上次启动恢复的结果」，不谎报新鲜度。
 */
export function formatCheckedAt(value: number | null | undefined, now = Date.now()): string {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const current = new Date(now);
  const sameDay =
    date.getFullYear() === current.getFullYear() &&
    date.getMonth() === current.getMonth() &&
    date.getDate() === current.getDate();
  const time = date.toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  return sameDay ? `今天 ${time}` : `${date.getMonth() + 1}月${date.getDate()}日 ${time}`;
}
