/**
 * Shares the release-check result types, permission scope, release URLs, and version comparison.
 * The background release checker owns requests, cache, and rate-limit handling for its callers.
 */
export interface ReleaseInfo { at: number; tag: string; name?: string; url: string }
export type ReleaseCheckMode = 'popup' | 'manual' | 'page';
export type ReleaseCheckResult =
  | { status: 'current' | 'cached'; info: ReleaseInfo }
  | { status: 'limited' | 'unavailable'; info?: ReleaseInfo; retryAt?: number }
  | { status: 'disabled' | 'permission' };

export const RELEASE_PERMISSION = { origins: ['https://github.com/*'] };
export const RELEASE_LATEST = 'https://github.com/jiuyang5354/bilibili-margin/releases/latest';
export const RELEASE_MIRROR = 'https://gitee.com/jiuyang5354/bilibili-margin/releases';
const RELEASE_TAG = /^https:\/\/github\.com\/jiuyang5354\/bilibili-margin\/releases\/tag\/v?(\d+(?:\.\d+){1,3})$/;

export function releaseTag(url: unknown): string | undefined {
  return typeof url === 'string' ? RELEASE_TAG.exec(url)?.[1] : undefined;
}

export function newerRelease(tag: string, current: string): boolean {
  const a = tag.split('.').map(Number), b = current.split('.').map(Number);
  for (let i = 0; i < 4; i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  return false;
}

export async function requestReleaseCheck(mode: ReleaseCheckMode): Promise<ReleaseCheckResult> {
  return await chrome.runtime.sendMessage({ margin: 'check-release', mode }).catch(() => undefined)
    ?? { status: 'unavailable' };
}

export function releaseCheckMessage(result: ReleaseCheckResult, installed: string): string {
  if (result.status === 'disabled') return '外部服务已关闭，可在隐私分类开启。';
  if (result.status === 'permission') return '未授权，可直接查看官方发布页。';
  if (!('info' in result) || !result.info) {
    return releaseCheckProblem(result) + '没有缓存的正式版信息。';
  }
  const { info } = result;
  const label = info.name || `v${info.tag}`;
  if (result.status === 'limited' || result.status === 'unavailable') {
    return `${releaseCheckProblem(result)}上次确认的正式版为 ${label}（${new Date(info.at).toLocaleString()}）。`;
  }
  // An unpacked local build can append a fourth segment to the installed manifest.
  // Three-part stable tags describe the same release regardless of that build revision.
  const stableInstalled = info.tag.split('.').length === 3 ? installed.split('.').slice(0, 3).join('.') : installed;
  const version = newerRelease(info.tag, stableInstalled) ? `有新版本 ${label}`
    : newerRelease(stableInstalled, info.tag) ? '当前版本高于最新正式版' : '当前已是最新正式版';
  return result.status === 'cached' ? `最近一次检查：${version}。` : `${version}。`;
}

function releaseCheckProblem(result: ReleaseCheckResult): string {
  if (!('retryAt' in result) || !result.retryAt) return '暂时无法检查更新。';
  const reason = result.status === 'limited' ? 'GitHub 更新查询已限流' : '暂时无法检查更新';
  return `${reason}，可在 ${new Date(result.retryAt).toLocaleString()} 后重试。`;
}
