import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { checkRelease } from '../../src/background/release-check';
import { newerRelease, releaseCheckMessage, RELEASE_LATEST } from '../../src/shared/releases';
import { optionalFetch, PrivacyBlocked } from '../../src/shared/privacy';

vi.mock('../../src/shared/privacy', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/shared/privacy')>(),
  optionalFetch: vi.fn(),
}));

const minute = 60_000;
const start = Date.parse('2026-12-12T00:00:00Z');
const cache = 'margin:update-check';
const apiRetry = `${cache}:retry:api`;
const pageRetry = `${cache}:retry:page`;
const url = 'https://github.com/jiuyang5354/bilibili-margin/releases/tag/v0.60.75';
const release = { at: start, tag: '0.60.75', name: 'v0.6.75', url };
const data = { tag_name: 'v0.60.75', name: release.name, html_url: url, draft: false, prerelease: false };
const store: Record<string, unknown> = {};
const fetchMock = vi.mocked(optionalFetch);
const contains = vi.fn();

function pageResponse(address = url, status = 200): Response {
  const response = new Response(null, { status });
  Object.defineProperty(response, 'url', { value: address });
  return response;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(start);
  for (const key of Object.keys(store)) delete store[key];
  store['margin:settings'] = { enabled: true, privacyExternal: true };
  contains.mockResolvedValue(false);
  vi.stubGlobal('chrome', {
    storage: { local: {
      get: async (key: string | string[]) => Object.fromEntries([key].flat().map(k => [k, store[k]])),
      set: async (updates: Record<string, unknown>) => { Object.assign(store, updates); },
    } },
    permissions: { contains },
  });
  fetchMock.mockImplementation(async () => Response.json(data));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('正式版检查', () => {
  it('按内部数字版本比较，支持四段', () => {
    expect(newerRelease('0.60.75', '0.60.74')).toBe(true);
    expect(newerRelease('0.60.74', '0.60.74')).toBe(false);
    expect(newerRelease('0.60.74.1', '0.60.74')).toBe(true);
    expect(newerRelease('0.6.99', '0.60.74')).toBe(false);
  });

  it('本地修订仍视为同一个正式版，同时保留旧四段发布版本的排序', () => {
    const latest = (tag: string) => ({ status: 'current' as const, info: { ...release, tag, name: undefined } });
    expect(releaseCheckMessage(latest('0.70.55'), '0.70.55.4')).toBe('当前已是最新正式版。');
    expect(releaseCheckMessage(latest('0.70.56'), '0.70.55.4')).toBe('有新版本 v0.70.56。');
    expect(releaseCheckMessage(latest('0.70.54'), '0.70.55.4')).toBe('当前版本高于最新正式版。');
    expect(releaseCheckMessage(latest('0.70.55.5'), '0.70.55.4')).toBe('有新版本 v0.70.55.5。');
  });

  it('复用旧格式缓存，设置检查在五分钟后刷新，弹窗缓存期保持六小时', async () => {
    store[cache] = { at: start - 4 * minute, tag: release.tag, url };
    expect(await checkRelease('manual')).toMatchObject({ status: 'cached' });
    vi.setSystemTime(start + minute);
    expect(await checkRelease('popup')).toMatchObject({ status: 'cached' });
    expect(await checkRelease('manual')).toMatchObject({ status: 'current', info: { tag: release.tag } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(store[cache]).toEqual({ ...release, at: start + minute });
    vi.setSystemTime(start + 361 * minute);
    expect(await checkRelease('popup')).toMatchObject({ status: 'current' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('并发的弹窗、设置及提醒检查共享请求和写入', async () => {
    let fetchStarted!: () => void, respond!: (value: Response) => void;
    const started = new Promise<void>(resolve => { fetchStarted = resolve; });
    const response = new Promise<Response>(resolve => { respond = resolve; });
    fetchMock.mockImplementationOnce(() => { fetchStarted(); return response; });
    const results = Promise.all([checkRelease('popup'), checkRelease('manual'), checkRelease('manual')]);
    await started;
    respond(Response.json(data));
    expect(await results).toEqual(Array(3).fill({ status: 'current', info: release }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('弹窗复用旧缓存的同时，手动检查仍可刷新', async () => {
    store[cache] = { ...release, at: start - 10 * minute };
    const [popup, manual] = await Promise.all([checkRelease('popup'), checkRelease('manual')]);
    expect(popup.status).toBe('cached');
    expect(manual.status).toBe('current');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    { html_url: 'https://evil.test/' },
    { html_url: url.replace('0.60.75', '0.60.76') },
    { tag_name: 'v0.60.75-beta' },
    { prerelease: true },
    { draft: true },
    { draft: undefined },
  ])('无效数据 %j 不覆盖旧缓存', async patch => {
    const old = { ...release, at: start - 7 * 60 * minute };
    store[cache] = old;
    fetchMock.mockResolvedValue(Response.json({ ...data, ...patch }));
    expect(await checkRelease('manual')).toMatchObject({ status: 'unavailable', info: old });
    expect(store[cache]).toBe(old);
  });

  it('拒绝旧缓存里的标签与链接不匹配，以及无效 JSON', async () => {
    store[cache] = { ...release, tag: '9.0' };
    fetchMock.mockResolvedValue(new Response('<html>'));
    const result = await checkRelease('manual');
    expect(result).toMatchObject({ status: 'unavailable', info: undefined });
    expect(releaseCheckMessage(result, '0.60.70')).toContain('没有缓存的正式版信息');
  });
});

describe('退避、离线与恢复', () => {
  it.each([
    [403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String((start + 30 * minute) / 1000) }, 30 * minute],
    [429, { 'retry-after': '120' }, 2 * minute],
    [429, { 'retry-after': new Date(start + 10 * minute).toUTCString() }, 10 * minute],
    [403, { 'retry-after': '120', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String((start + 30 * minute) / 1000) }, 30 * minute],
    [403, {}, minute],
    [429, { 'retry-after': 'invalid' }, minute],
  ] as const)('HTTP %d 根据 %j 延迟重试并在到期后恢复', async (status, headers, delay) => {
    fetchMock.mockResolvedValueOnce(new Response(status === 403 && !Object.keys(headers).length ? 'secondary rate limit' : '', { status, headers }));
    expect(await checkRelease('popup')).toMatchObject({ status: 'limited', retryAt: start + delay });
    vi.setSystemTime(start + delay - 1);
    expect(await checkRelease('manual')).toMatchObject({ status: 'limited' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.setSystemTime(start + delay);
    expect(await checkRelease('manual')).toMatchObject({ status: 'current' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(store[apiRetry]).toBeNull();
  });

  it('成功返回同时耗尽配额时保留版本，并遵守下次配额重置', async () => {
    fetchMock.mockResolvedValueOnce(Response.json(data, { headers: {
      'x-ratelimit-remaining': '0',
      'x-ratelimit-reset': String((start + 40 * minute) / 1000),
    } }));
    expect(await checkRelease('manual')).toMatchObject({ status: 'current' });
    vi.setSystemTime(start + 6 * minute);
    expect(await checkRelease('manual')).toMatchObject({ status: 'limited', info: release, retryAt: start + 40 * minute });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('普通 403 与离线标为暂不可用，连续失败退避，保留旧结果', async () => {
    const old = { ...release, at: start - minute * 60 * 7 };
    store[cache] = old;
    fetchMock.mockResolvedValueOnce(new Response('Forbidden', { status: 403 }));
    fetchMock.mockRejectedValueOnce(new TypeError('offline'));
    expect(await checkRelease('manual')).toMatchObject({ status: 'unavailable', info: old, retryAt: start + minute });
    vi.setSystemTime(start + minute);
    const offline = await checkRelease('manual');
    expect(offline).toMatchObject({ status: 'unavailable', info: old, retryAt: start + 3 * minute });
    expect(releaseCheckMessage(offline, release.tag)).toContain('上次确认的正式版');
    expect(await checkRelease('popup')).toEqual(offline);
    expect(store[cache]).toBe(old);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('发布页授权与来源校验', () => {
  it('限流后明确发起授权查询，复用其结果且保留 API 冷却', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'retry-after': '3600' } }));
    expect(await checkRelease('manual')).toMatchObject({ status: 'limited' });
    expect(await checkRelease('page')).toEqual({ status: 'permission' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.setSystemTime(start + 1);
    contains.mockResolvedValue(true);
    fetchMock.mockResolvedValueOnce(pageResponse());
    const queries = await Promise.all([checkRelease('page'), checkRelease('page')]);
    expect(queries).toEqual(Array(2).fill({ status: 'current', info: { at: start + 1, tag: release.tag, url } }));
    expect(fetchMock).toHaveBeenLastCalledWith('release-page', RELEASE_LATEST, { method: 'HEAD', cache: 'no-store' });
    expect(await checkRelease('manual')).toMatchObject({ status: 'cached' });
    vi.setSystemTime(start + 6 * minute);
    expect(await checkRelease('manual')).toMatchObject({ status: 'limited', retryAt: start + 60 * minute });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    'https://github.com/other/repo/releases/tag/v9.0',
    `${url}-beta`,
    RELEASE_LATEST,
  ])('拒绝发布页结果 %s 并单独退避', async address => {
    contains.mockResolvedValue(true);
    fetchMock.mockResolvedValueOnce(pageResponse(address));
    expect(await checkRelease('page')).toMatchObject({ status: 'unavailable' });
    expect(await checkRelease('page')).toMatchObject({ status: 'unavailable' });
    expect(store[pageRetry]).toBeTruthy();
    expect(store[cache]).toBeUndefined();
    expect(await checkRelease('manual')).toMatchObject({ status: 'current' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('外部服务或扩展关闭时既不读取缓存结果也不联网', async () => {
    store[cache] = release;
    for (const settings of [{ privacyExternal: false }, { enabled: false, privacyExternal: true }]) {
      store['margin:settings'] = settings;
      for (const mode of ['popup', 'manual', 'page'] as const) {
        expect(await checkRelease(mode)).toEqual({ status: 'disabled' });
      }
    }
    expect(fetchMock).not.toHaveBeenCalled();
    expect(contains).not.toHaveBeenCalled();
  });

  it('隐私选项在请求期间关闭时不写失败退避', async () => {
    fetchMock.mockRejectedValue(new PrivacyBlocked());
    expect(await checkRelease('manual')).toEqual({ status: 'disabled' });
    expect(store[apiRetry]).toBeUndefined();
  });
});
