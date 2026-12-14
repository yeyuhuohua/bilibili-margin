import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const historyList = vi.hoisted(() => vi.fn());
const getJSON = vi.hoisted(() => vi.fn());
vi.mock('../../src/content/api/dyn', () => ({ followFeed: async () => ({ list: [] }) }));
vi.mock('../../src/content/api/history', () => ({ historyList }));
vi.mock('../../src/content/api/http', () => ({ getJSON }));

const store: Record<string, unknown> = {};
beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('chrome', { storage: { local: {
    get: async () => structuredClone(store),
    set: async (patch: object) => { Object.assign(store, structuredClone(patch)); },
  } } });
  for (const k in store) delete store[k];
  historyList.mockReset().mockResolvedValue({ list: [], cursor: null });
  getJSON.mockReset();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

async function run() {
  const { rerank } = await import('../../src/content/rank');
  return rerank([], [], new Set());
}

it('shares one renewal after six hours', async () => {
  await run();
  vi.setSystemTime(Date.now() + 6 * 3600_000 - 1);
  await run();
  expect(historyList).toHaveBeenCalledTimes(1);
  vi.setSystemTime(Date.now() + 1);
  await Promise.all([run(), run()]);
  expect(historyList).toHaveBeenCalledTimes(2);
});

it('never persists partial history after transient failure', async () => {
  historyList.mockResolvedValueOnce({ list: [], cursor: {} }).mockRejectedValueOnce(new Error('offline'));
  await run();
  expect(store['margin:taste']).toBeUndefined();
  await run();
  expect(historyList).toHaveBeenCalledTimes(3);
});

it('merges newer tags from another tab at save time', async () => {
  const { ensureTags, cachedTags } = await import('../../src/content/tags');
  getJSON.mockResolvedValue([{ tag_name: 'old' }]);
  await Promise.all([ensureTags('x'), ensureTags('x')]);
  expect(getJSON).toHaveBeenCalledTimes(1);
  store['margin:tag-cache'] = { x: { at: Date.now() + 1000, t: ['new'] } };
  await vi.advanceTimersByTimeAsync(2500);
  expect(cachedTags('x')).toEqual(['new']);
  expect(store['margin:tag-cache']).toMatchObject({ x: { t: ['new'] } });
});

it('does not retain tag cooldown across backward clock adjustment', async () => {
  const { ensureTags } = await import('../../src/content/tags');
  getJSON.mockRejectedValueOnce(new Error('offline')).mockResolvedValue([{ tag_name: 'ok' }]);
  await ensureTags('x');
  await ensureTags('x');
  expect(getJSON).toHaveBeenCalledTimes(1);
  vi.setSystemTime(Date.now() - 86400000);
  expect(await ensureTags('x')).toEqual(['ok']);
});
