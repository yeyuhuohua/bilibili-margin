import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('../../src/content/api/dyn', () => ({ followFeed: vi.fn() }));
vi.mock('../../src/content/api/history', () => ({ historyList: vi.fn(async () => ({ list: [], cursor: null })) }));

import { followFeed } from '../../src/content/api/dyn';
import { rerank, resetRank } from '../../src/content/rank';

beforeEach(() => {
  resetRank();
  vi.stubGlobal('chrome', { storage: { local: { get: async () => ({ 'margin:taste': { at: Date.now(), ups: { 42: 3 }, seen: [] } }), set: async () => {} } } });
});

it('does not let a completed request from the previous feed take the new feed inventory', async () => {
  type Response = Awaited<ReturnType<typeof followFeed>>;
  function deferred() {
    let resolve!: (response: Response) => void;
    const promise = new Promise<Response>(callback => { resolve = callback; });
    return { promise, resolve };
  }
  function reply(bvid: string): Response {
    return { list: [{ mid: 42, ts: Date.now() / 1000, author: '作者', face: '',
      video: { bvid, title: bvid, cover: '', dur: '01:30', play: '0' } }], offset: '' } as Response;
  }
  const old = deferred(), current = deferred();
  vi.mocked(followFeed).mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise);
  const previousBatch = rerank([], [], new Set());
  resetRank();
  const currentBatch = rerank([], [], new Set());

  current.resolve(reply('BV1new000001'));
  old.resolve(reply('BV1old000001'));
  const [before, after] = await Promise.all([previousBatch, currentBatch]);
  expect(before.map(video => video.bvid)).toEqual(['BV1old000001']);
  expect(after.map(video => video.bvid)).toEqual(['BV1new000001']);
  expect(await rerank([], [], new Set())).toEqual([]);
  expect(followFeed).toHaveBeenCalledTimes(2);
  const recommended = { ...after[0], bvid: 'BV1rec000001', reason: '' };
  const [ranked] = await rerank([recommended], [], new Set());
  expect(ranked).toBe(recommended);
  expect(ranked.reason).toBe('常看的 UP');
  vi.unstubAllGlobals();
});
