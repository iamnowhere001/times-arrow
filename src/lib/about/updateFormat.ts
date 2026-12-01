/**
 * 「关于与更新」两处入口共用的展示格式化。
 *
 * 整页 AboutView 与菜单入口的 UpdateModal 展示同一份检查结果，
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
  isDownloaded: boolean;
  canInstall: boolean;
  hasUpdate: boolean;
  isUpToDate: boolean;
  isNoRelease: boolean;
  latestVersion?: string;
}

/**
 * 更新流程的一句话状态。整页与弹窗共用，避免两处各写一套判断后漂移。
 * 顺序必须与流程一致：检查中 → 下载中 → 已下载 → 有新版本 → 已是最新 → 无发布。
 * 尤其不能让「有新版本」盖住「下载中」，否则用户会看到一个不存在的下载入口。
 */
export function getUpdateStatusText(input: UpdateStatusInput): string {
  if (input.isChecking) return '正在从 GitHub Releases 获取版本信息…';
  if (input.isDownloading) {
    return input.latestVersion
      ? `正在下载更新包 ${input.latestVersion}，完成后会校验 SHA256。`
      : '正在下载更新包，完成后会校验 SHA256。';
  }
  if (input.isDownloaded) {
    return input.canInstall
      ? '更新包已下载并通过校验，点击「安装并重启」即可完成替换。'
      : '更新包已下载完成，请打开安装包手动完成安装。';
  }
  if (input.hasUpdate) {
    return input.latestVersion
      ? `发现新版本 ${input.latestVersion}，可先阅读更新说明再下载。`
      : '发现新版本，可先阅读更新说明再下载。';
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
