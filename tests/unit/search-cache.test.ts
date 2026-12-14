import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const getWbi = vi.hoisted(() => vi.fn());
vi.mock('../../src/content/api/http', () => ({ getWbi }));

const ttl = 5 * 60_000;
const trending = (keyword: string) => ({ trending: { list: [{ keyword }] } });

beforeEach(() => {
  vi.resetModules();
  getWbi.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('keeps expired trending searches out of the synchronous cache while refresh fails and retries', async () => {
  const now = vi.spyOn(Date, 'now').mockReturnValue(1);
  const fallback = vi.fn().mockRejectedValue(new Error('offline'));
  vi.stubGlobal('fetch', fallback);
  getWbi.mockResolvedValueOnce(trending('过期热搜')).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(trending('新热搜'));
  const { hotSearch, peekHotSearch } = await import('../../src/content/api/search');

  await hotSearch();
  expect(peekHotSearch()?.[0].keyword).toBe('过期热搜');
  now.mockReturnValue(ttl + 1);
  const refresh = hotSearch();
  expect(hotSearch()).toBe(refresh);
  expect(peekHotSearch()).toBeNull();
  await expect(refresh).resolves.toEqual([]);
  expect(peekHotSearch()).toBeNull();
  await hotSearch();
  expect(peekHotSearch()?.[0].keyword).toBe('新热搜');
  expect(fallback).toHaveBeenCalledTimes(1);
});

it('does not let an older response replace a newer cache value', async () => {
  const now = vi.spyOn(Date, 'now').mockReturnValue(1);
  let complete!: (result: ReturnType<typeof trending>) => void;
  getWbi.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }))
    .mockResolvedValueOnce(trending('新热搜'));
  const { hotSearch, peekHotSearch } = await import('../../src/content/api/search');

  const first = hotSearch();
  now.mockReturnValue(ttl + 1);
  await hotSearch();
  complete(trending('旧热搜'));
  await first;

  expect(peekHotSearch()?.[0].keyword).toBe('新热搜');
});
