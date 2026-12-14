import { optionalFetch, PrivacyBlocked } from '../shared/privacy';
import {
  RELEASE_LATEST, RELEASE_PERMISSION, releaseTag,
  type ReleaseCheckMode, type ReleaseCheckResult, type ReleaseInfo,
} from '../shared/releases';
import { loadSettings } from '../shared/settings';

const API = 'https://api.github.com/repos/jiuyang5354/bilibili-margin/releases/latest';
const CACHE = 'margin:update-check';
const MINUTE = 60_000;
// 提醒周期最短为一小时。设置与提醒只复用最近五分钟的结果，弹窗沿用六小时缓存。
const FRESH_FOR = { popup: 360 * MINUTE, manual: 5 * MINUTE, page: 5 * MINUTE };

type Source = 'api' | 'page';
interface RetryState {
  at: number;
  until: number;
  failures: number;
  status: 'limited' | 'unavailable';
}

let pending: { source: Source; result: Promise<ReleaseCheckResult> } | undefined;

function validCache(value: unknown, now: number): value is ReleaseInfo {
  if (!value || typeof value !== 'object') return false;
  const record = value as ReleaseInfo;
  return Number.isFinite(record.at) && record.at >= 0 && record.at <= now &&
    typeof record.tag === 'string' && releaseTag(record.url) === record.tag &&
    (record.name === undefined || typeof record.name === 'string');
}

function readRetry(value: unknown, now: number): RetryState | undefined {
  if (!value || typeof value !== 'object') return;
  const state = value as RetryState;
  if (Number.isFinite(state.at) && state.at <= now && Number.isFinite(state.until) && state.until > state.at &&
    Number.isSafeInteger(state.failures) && state.failures >= 0 &&
    (state.status === 'limited' || state.status === 'unavailable')) return state;
}

function retryDeadline(headers: Headers, now: number): number {
  const retryAfter = headers.get('retry-after')?.trim();
  const retry = !retryAfter ? 0 : /^\d+$/.test(retryAfter) ? now + Number(retryAfter) * 1000 : Date.parse(retryAfter);
  const reset = headers.get('x-ratelimit-reset')?.trim();
  const quota = headers.get('x-ratelimit-remaining') === '0' && reset && /^\d+$/.test(reset) ? Number(reset) * 1000 : 0;
  const validDeadline = (time: number) => Number.isFinite(time) && time > now && time <= 8.64e15 ? time : 0;
  return Math.max(validDeadline(retry), validDeadline(quota));
}

async function fetchRelease(source: Source): Promise<Response> {
  return source === 'page'
    ? optionalFetch('release-page', RELEASE_LATEST, { method: 'HEAD', cache: 'no-store' })
    : optionalFetch('update', API, { headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store' });
}

async function parseRelease(response: Response, source: Source): Promise<ReleaseInfo | undefined> {
  const at = Date.now();
  if (source === 'page') {
    const tag = releaseTag(response.url);
    return tag ? { at, tag, url: response.url } : undefined;
  }
  const data = await response.json();
  if (!data || typeof data.tag_name !== 'string' || data.draft !== false || data.prerelease !== false) return;
  const info = { at, tag: data.tag_name.replace(/^v/, ''), url: data.html_url, name: typeof data.name === 'string' ? data.name : undefined };
  if (validCache(info, at)) return info;
}

async function lookup(mode: ReleaseCheckMode, source: Source): Promise<ReleaseCheckResult> {
  const retryKey = `${CACHE}:retry:${source}`;
  const stored = await chrome.storage.local.get([CACHE, retryKey]);
  const now = Date.now();
  const raw = stored[CACHE];
  const cached = validCache(raw, now) ? raw : undefined;
  const retry = readRetry(stored[retryKey], now);
  const failedAfterCache = cached && retry && retry.failures > 0 && retry.at >= cached.at;
  if (cached && !failedAfterCache && now - cached.at < FRESH_FOR[mode]) {
    return { status: 'cached', info: cached };
  }
  if (retry && now < retry.until) return { status: retry.status, info: cached, retryAt: retry.until };

  let status: RetryState['status'] = 'unavailable';
  let deadline = 0;
  let info: ReleaseInfo | undefined;
  try {
    const response = await fetchRelease(source);
    deadline = retryDeadline(response.headers, Date.now());
    if (response.ok) {
      if (response.headers.get('x-ratelimit-remaining') === '0') status = 'limited';
      info = await parseRelease(response, source);
    } else if (response.status === 429 || (response.status === 403 &&
      (response.headers.get('x-ratelimit-remaining') === '0' || response.headers.has('retry-after') ||
        /rate limit/i.test(await response.text())))) status = 'limited';
  } catch (error) {
    if (error instanceof PrivacyBlocked) return { status: 'disabled' };
  }
  const settings = await loadSettings();
  if (!settings.enabled || !settings.privacyExternal) return { status: 'disabled' };
  if (source === 'page' && !await chrome.permissions.contains(RELEASE_PERMISSION)) return { status: 'permission' };

  const at = Date.now();
  if (info) {
    const cooldown: RetryState | null = status === 'limited'
      ? { at: info.at, until: deadline || at + MINUTE, status, failures: 0 } : null;
    await chrome.storage.local.set({ [CACHE]: info, [retryKey]: cooldown });
    return { status: 'current', info };
  }
  const failures = retry?.status === status ? Math.min(retry.failures + 1, 7) : 1;
  const delay = Math.min(status === 'limited' ? 60 : 15, 2 ** (failures - 1)) * MINUTE;
  const until = deadline || at + delay;
  const state: RetryState = { at, until, status, failures };
  await chrome.storage.local.set({ [retryKey]: state });
  return { status, info: cached, retryAt: until };
}

export async function checkRelease(mode: ReleaseCheckMode): Promise<ReleaseCheckResult> {
  const settings = await loadSettings();
  if (!settings.enabled || !settings.privacyExternal) return { status: 'disabled' };
  const source = mode === 'page' ? 'page' : 'api';
  if (source === 'page' && !await chrome.permissions.contains(RELEASE_PERMISSION)) return { status: 'permission' };
  if (pending) {
    const active = pending;
    const result = await active.result;
    // A popup may have accepted older cached data before a manual check arrived.
    if ((active.source !== source && result.status !== 'current') ||
      (result.status === 'cached' && Date.now() - result.info.at >= FRESH_FOR[mode])) return checkRelease(mode);
    return result;
  }
  const result = lookup(mode, source).finally(() => { pending = undefined; });
  pending = { source, result };
  return result;
}
