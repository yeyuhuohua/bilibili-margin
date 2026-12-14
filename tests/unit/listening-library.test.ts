import { describe, expect, it } from 'vitest';
import { emptyListeningLibrary, resumeKey, sanitizeListeningLibrary } from '../../src/shared/listening-library';

const track = (bvid = 'BV1mock00001', p = 1, t = 0) => ({ bvid, p, t, title: '测试歌曲' });

describe('聆听本地库', () => {
  it('兼容空数据并校验队列、歌单、最近播放和续播位置', () => {
    expect(sanitizeListeningLibrary(null)).toEqual(emptyListeningLibrary());
    const data = sanitizeListeningLibrary({
      queue: [track(), track()],
      playlists: [{ id: 'playlist-1', name: '夜间', createdAt: 1, items: [track()] }],
      recent: [{ playedAt: 20, item: track() }, { playedAt: 10, item: track('BV1mock00002') }],
      resume: { [resumeKey(track())]: track('BV1mock00001', 1, 123), invalid: track() },
    });
    expect(data.queue).toHaveLength(1);
    expect(data.playlists[0]).toMatchObject({ name: '夜间', items: [track()] });
    expect(data.recent[0].playedAt).toBe(20);
    expect(data.resume[resumeKey(track())]?.t).toBe(123);
    expect(data.resume.invalid).toBeUndefined();
  });

  it('丢弃非法视频、重复歌单和超范围时间', () => {
    const data = sanitizeListeningLibrary({
      queue: [{ bvid: 'bad' }],
      playlists: [{ id: 'a', name: 'A', items: [] }, { id: 'a', name: '重复', items: [] }],
      resume: { [resumeKey(track())]: track('BV1mock00001', 1, -10) },
    });
    expect(data.queue).toEqual([]);
    expect(data.playlists).toHaveLength(1);
    expect(data.resume).toEqual({});
  });
});
