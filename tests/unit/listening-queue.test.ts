import { beforeEach, describe, expect, it, vi } from 'vitest';
import { editQueue, exportListeningLibrary, readListeningLibrary, readQueue, recordListeningProgress, saveQueueAsPlaylist } from '../../src/content/listening-queue';

const local = new Map<string, string>();
const extension = new Map<string, unknown>();

describe('聆听队列与本地库写入', () => {
  beforeEach(() => {
    local.clear(); extension.clear();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => local.get(key) ?? null,
      setItem: (key: string, value: string) => { local.set(key, value); },
    });
    vi.stubGlobal('navigator', { locks: { request: async <T>(_name: string, callback: () => T | Promise<T>) => await callback() } });
    vi.stubGlobal('window', { dispatchEvent: vi.fn() });
    vi.stubGlobal('chrome', { storage: { local: {
      get: async (key: string) => extension.has(key) ? { [key]: extension.get(key) } : {},
      set: async (values: Record<string, unknown>) => { for (const [key, value] of Object.entries(values)) extension.set(key, value); },
    } } });
  });

  it('加入队列、保存歌单、记录续播并导出同一份本地数据', async () => {
    const track = { bvid: 'BV1mock00001', p: 2, t: 0, title: '测试歌曲' };
    expect(await editQueue(track)).toBe('已加入聆听列表');
    expect(readQueue()).toEqual([track]);
    await saveQueueAsPlaylist('夜间');
    await recordListeningProgress({ ...track, t: 123 }, true);
    await exportListeningLibrary();
    const data = await readListeningLibrary();
    expect(data.playlists[0]).toMatchObject({ name: '夜间', items: [track] });
    expect(data.resume['BV1mock00001:2']?.t).toBe(123);
    expect(data.recent[0].item.t).toBe(123);
    expect(data.queue[0].t).toBe(123);
  });

  it('重复视频和空歌单名称不会写入', async () => {
    const track = { bvid: 'BV1mock00001', p: 1, t: 0, title: '测试歌曲' };
    await editQueue(track);
    expect(await editQueue(track)).toBe('已在聆听列表中');
    await expect(saveQueueAsPlaylist(' ')).rejects.toThrow('请输入歌单名称');
    expect(readQueue()).toHaveLength(1);
  });
});
