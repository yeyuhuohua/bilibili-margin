import { afterEach, expect, it, vi } from 'vitest';
import { ListeningPlayer } from '../../src/content/ui/listening-player';

vi.mock('../../src/content/modal-media', () => ({ findPrimaryVideo: (doc: { video: unknown }) => doc.video }));

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('waits for the requested part before starting a same-BV frame', async () => {
  vi.useFakeTimers();
  const base = 'https://www.bilibili.com/video/BV1mock00001/';
  const previousPart = { localName: 'video', readyState: 2, play: vi.fn(async () => {}) };
  const requestedPart = { ...previousPart, play: vi.fn(async () => {}) };
  const child = {
    URL: base + '?p=1', video: previousPart, createElement: () => ({}),
    documentElement: { append: vi.fn() }, addEventListener: vi.fn(),
  };
  const frame = { contentDocument: child, setAttribute: vi.fn(), remove: vi.fn(), style: {} };
  vi.stubGlobal('document', { createElement: () => frame, body: { append: vi.fn() } });
  vi.stubGlobal('window', { setTimeout });
  const player = new ListeningPlayer();
  const loading = player.load({ bvid: 'BV1mock00001', p: 2, t: 0, title: 'Second' }, .4, true, vi.fn());

  await vi.advanceTimersByTimeAsync(0);
  expect(previousPart.play).not.toHaveBeenCalled();
  expect(player.frame).toBeNull();
  child.URL = base + '?p=2';
  child.video = requestedPart;
  await vi.advanceTimersByTimeAsync(100);
  await expect(loading).resolves.toBe(true);
  expect(requestedPart.play).toHaveBeenCalledOnce();
  expect(requestedPart).toMatchObject({ volume: .4, muted: true });
  expect(player.item?.p).toBe(2);
  player.close();
  expect(frame.remove).toHaveBeenCalledOnce();
});
