import { describe, it, expect, beforeEach } from 'vitest';
import { buildWatchShareUrl } from '../../src/shared/video-modal';
import { parseDirectTarget } from '../../src/content/ui/command-direct';
import { panLimits, clampPan, zoomAtPoint } from '../../src/content/ui/lightbox-zoom';
import { ModalPlayback } from '../../src/content/modal-media';
import { compileFilter, compileDynFilter } from '../../src/content/filter';
import { DEFAULTS, loadSettings, sanitizeSettings, saveSettings } from '../../src/shared/settings';
import { applyCustomPreset, BUILTIN_PRESETS, sanitizeCustomPresets } from '../../src/shared/presets';
import { packSyncPayload, unpackSyncPayload } from '../../src/shared/sync';

describe('buildWatchShareUrl（保留分 P、去追踪参数、带进度链接）', () => {
  it('去掉追踪参数并保留大于 1 的分 P', () => {
    expect(buildWatchShareUrl('https://www.bilibili.com/video/BV1mdxN68E7F/?spm_id_from=333&p=3&vd_source=abc'))
      .toBe('https://www.bilibili.com/video/BV1mdxN68E7F/?p=3');
    expect(buildWatchShareUrl('https://www.bilibili.com/video/BV1mdxN68E7F/?p=1&spm_id_from=333'))
      .toBe('https://www.bilibili.com/video/BV1mdxN68E7F/');
  });

  it('附加取整后的当前播放秒数', () => {
    expect(buildWatchShareUrl('https://www.bilibili.com/video/BV1mdxN68E7F/?p=2&spm=1', 95.8))
      .toBe('https://www.bilibili.com/video/BV1mdxN68E7F/?p=2&t=95');
    expect(buildWatchShareUrl('https://www.bilibili.com/video/BV1mdxN68E7F/', 0))
      .toBe('https://www.bilibili.com/video/BV1mdxN68E7F/');
  });
});

describe('parseDirectTarget（命令面板直达解析）', () => {
  it('识别裸 BV 号并提供直达与页内播放两项', () => {
    const actions = parseDirectTarget('bv1mdxN68E7F');
    expect(actions).toHaveLength(2);
    expect(actions[0]).toMatchObject({ kind: 'video', url: 'https://www.bilibili.com/video/BV1mdxN68E7F/' });
    expect(actions[1]).toMatchObject({ kind: 'modal', modal: { bvid: 'BV1mdxN68E7F', p: 1, t: 0 } });
  });

  it('识别完整视频链接并保留分 P 与时间戳', () => {
    const actions = parseDirectTarget('https://www.bilibili.com/video/BV1mdxN68E7F/?p=4&t=120');
    expect(actions).toHaveLength(2);
    expect(actions[0].url).toBe('https://www.bilibili.com/video/BV1mdxN68E7F/?p=4&t=120');
    expect(actions[1].modal).toMatchObject({ bvid: 'BV1mdxN68E7F', p: 4, t: 120 });
  });

  it('识别 av / ep / ss / cv / uid / live 与空间直播链接', () => {
    expect(parseDirectTarget('av170001')[0]).toMatchObject({ kind: 'video', url: 'https://www.bilibili.com/video/av170001/' });
    expect(parseDirectTarget('ep12345')[0]).toMatchObject({ kind: 'bangumi', url: 'https://www.bilibili.com/bangumi/play/ep12345' });
    expect(parseDirectTarget('SS999')[0]).toMatchObject({ kind: 'bangumi', url: 'https://www.bilibili.com/bangumi/play/ss999' });
    expect(parseDirectTarget('cv54321')[0]).toMatchObject({ kind: 'article', url: 'https://www.bilibili.com/read/cv54321' });
    expect(parseDirectTarget('uid:123456')[0]).toMatchObject({ kind: 'space', url: 'https://space.bilibili.com/123456' });
    expect(parseDirectTarget('https://space.bilibili.com/654321/dynamic')[0]).toMatchObject({ kind: 'space', url: 'https://space.bilibili.com/654321' });
    expect(parseDirectTarget('live:21452505')[0]).toMatchObject({ kind: 'live', url: 'https://live.bilibili.com/21452505' });
  });

  it('支持从粘贴分享文案中提取 B 站链接、移动端链接、图文/动态链接与内嵌 BV', () => {
    const share = parseDirectTarget('【黑神话实机演示】 https://www.bilibili.com/video/BV1mdxN68E7F/?p=2&t=45&spm_id_from=333');
    expect(share).toHaveLength(2);
    expect(share[0]).toMatchObject({ kind: 'video', url: 'https://www.bilibili.com/video/BV1mdxN68E7F/?p=2&t=45' });
    expect(share[1].modal).toMatchObject({ bvid: 'BV1mdxN68E7F', p: 2, t: 45 });

    expect(parseDirectTarget('快看这个 https://m.bilibili.com/video/BV1mdxN68E7F?t=12')[0])
      .toMatchObject({ kind: 'video', url: 'https://www.bilibili.com/video/BV1mdxN68E7F/?t=12' });
    expect(parseDirectTarget('分享一条动态 https://t.bilibili.com/987654321012345678')[0])
      .toMatchObject({ kind: 'dynamic', url: 'https://t.bilibili.com/987654321012345678' });
    expect(parseDirectTarget('https://www.bilibili.com/opus/123456789012345678?spm_id_from=1')[0])
      .toMatchObject({ kind: 'dynamic', url: 'https://www.bilibili.com/opus/123456789012345678' });
    expect(parseDirectTarget('opus:123456789')[0])
      .toMatchObject({ kind: 'dynamic', url: 'https://www.bilibili.com/opus/123456789' });
    expect(parseDirectTarget('https://www.bilibili.com/bangumi/play/ep12345?from=search')[0])
      .toMatchObject({ kind: 'bangumi', url: 'https://www.bilibili.com/bangumi/play/ep12345' });
    expect(parseDirectTarget('https://www.bilibili.com/read/cv54321')[0])
      .toMatchObject({ kind: 'article', url: 'https://www.bilibili.com/read/cv54321' });
    expect(parseDirectTarget('https://live.bilibili.com/h5/21452505')[0])
      .toMatchObject({ kind: 'live', url: 'https://live.bilibili.com/21452505' });
    expect(parseDirectTarget('推荐一个好视频 BV1mdxN68E7F 强烈安利')[0])
      .toMatchObject({ kind: 'video', url: 'https://www.bilibili.com/video/BV1mdxN68E7F/' });
  });

  it('普通关键词不误判为直达', () => {
    expect(parseDirectTarget('黑神话悟空')).toEqual([]);
    expect(parseDirectTarget('BV123')).toEqual([]);
  });
});

describe('lightbox-zoom 旋转边界', () => {
  it('旋转 90° 后宽高互换计算平移边界', () => {
    const bounds = { baseW: 900, baseH: 300, stageW: 1000, stageH: 600 };
    expect(panLimits(1, bounds, false)).toEqual({ maxX: 0, maxY: 0 });
    expect(panLimits(1, bounds, true)).toEqual({ maxX: 0, maxY: 150 });
    expect(clampPan(50, 200, 1, bounds, true)).toEqual({ x: 0, y: 150 });
    const zoomed = zoomAtPoint({ scale: 1, x: 0, y: 0 }, 2, 0, 0, bounds, true);
    expect(zoomed.scale).toBe(2);
    expect(panLimits(2, bounds, true)).toEqual({ maxX: 0, maxY: 600 });
  });
});

describe('ModalPlayback.toggle（迷你栏播放暂停切换）', () => {
  it('在暂停与播放状态之间正确切换且不被 keepPaused 阻塞', () => {
    const media = {
      paused: false,
      ended: false,
      currentSrc: 'https://www.bilibili.com/fixture.mp4',
      pause() { this.paused = true; },
      play() { this.paused = false; return Promise.resolve(); },
    };
    const playback = new ModalPlayback();
    playback.pause(media, 'BV1/1');
    expect(media.paused).toBe(true);
    playback.toggle(media);
    expect(media.paused).toBe(false);
    playback.keepPaused(media);
    expect(media.paused).toBe(false);
    playback.toggle(media);
    expect(media.paused).toBe(true);
  });
});

describe('内容过滤增强：隐藏充电专属与直播卡片', () => {
  const base = { keywords: [], ups: [], minViews: 0, minDuration: 0 };

  it('compileFilter 过滤充电专属与直播卡片', () => {
    const hideCharging = compileFilter({ ...base, hideCharging: true });
    expect(hideCharging({ title: '充电视频', charging: true })).toBe(false);
    expect(hideCharging({ title: '普通视频' })).toBe(true);

    const hideLive = compileFilter({ ...base, hideLive: true });
    expect(hideLive({ title: '直播中', live: true })).toBe(false);
    expect(hideLive({ title: '普通视频' })).toBe(true);
  });

  it('compileDynFilter 穿透转发的原动态过滤充电与直播', () => {
    const pCharge = compileDynFilter({ ...base, hideCharging: true });
    expect(pCharge({ author: 'up', mid: 1, blocked: { charging: true } })).toBe(false);
    expect(pCharge({ author: 'up', mid: 1, orig: { author: 'orig', mid: 2, badge: '充电专属' } })).toBe(false);
    expect(pCharge({ author: 'up', mid: 1, text: '普通动态' })).toBe(true);

    const pLive = compileDynFilter({ ...base, hideLive: true });
    expect(pLive({ author: 'up', mid: 1, live: { on: true } })).toBe(false);
    expect(pLive({ author: 'up', mid: 1, orig: { author: 'orig', mid: 2, live: { on: true } } })).toBe(false);
  });
});

describe('新增设置、预设与跨设备差量同步', () => {
  const store = new Map<string, unknown>();
  beforeEach(() => {
    store.clear();
    (globalThis as Record<string, unknown>).chrome = {
      storage: {
        local: {
          get: async (key: string) => (store.has(key) ? { [key]: store.get(key) } : {}),
          set: async (obj: Record<string, unknown>) => { for (const [k, v] of Object.entries(obj)) store.set(k, v); },
        },
        onChanged: { addListener: () => {} },
      },
    };
  });

  it('commentLocation / commentSailing 默认开启、syncSettings / rememberSpeed / hideCharging / hideLive 默认关闭且严格校验', async () => {
    expect(DEFAULTS.commentLocation).toBe(true);
    expect(DEFAULTS.commentSailing).toBe(true);
    expect(DEFAULTS.syncSettings).toBe(false);
    expect(DEFAULTS.rememberSpeed).toBe(false);
    expect(DEFAULTS.filters.hideCharging).toBe(false);
    expect(DEFAULTS.filters.hideLive).toBe(false);

    expect(sanitizeSettings({ commentLocation: 'false', commentSailing: 'false', syncSettings: 'true', rememberSpeed: 'true', filters: { hideCharging: 1, hideLive: 'yes' } }))
      .toMatchObject({ commentLocation: true, commentSailing: true, syncSettings: false, rememberSpeed: false, filters: { hideCharging: false, hideLive: false } });

    await saveSettings({ commentLocation: false, commentSailing: false, syncSettings: true, rememberSpeed: true, filters: { hideCharging: true, hideLive: true } });
    expect(await loadSettings()).toMatchObject({
      commentLocation: false, commentSailing: false, syncSettings: true, rememberSpeed: true, filters: { hideCharging: true, hideLive: true },
    });
  });

  it('内置预设结构有效，自定义预设应用时保留当前隐私与本机设置', () => {
    expect(BUILTIN_PRESETS.length).toBe(3);
    const cleaned = sanitizeCustomPresets([
      { id: 'p1', name: '夜间模式', savedAt: 1700000000000, settings: { theme: 'dark', privacyExternal: true, syncSettings: true, cdn: 'upos-sz-mirrorcos.bilivideo.com' } },
      { id: '', name: 'bad', savedAt: 1, settings: {} },
    ]);
    expect(cleaned).toHaveLength(1);
    const current = { ...DEFAULTS, privacyExternal: false, syncSettings: false, cdn: 'upos-sz-mirrorali.bilivideo.com' };
    const applied = applyCustomPreset(cleaned[0], current);
    expect(applied.theme).toBe('dark');
    expect(applied.privacyExternal).toBe(false);
    expect(applied.syncSettings).toBe(false);
    expect(applied.cdn).toBe('upos-sz-mirrorali.bilivideo.com');
  });

  it('sync 仅打包非默认差量，剔除本机 cdn / syncSettings / image 背景并安全解包', () => {
    const source = {
      ...DEFAULTS,
      theme: 'dark' as const,
      watchHdLayout: true,
      syncSettings: true,
      cdn: 'upos-sz-mirrorali.bilivideo.com',
      bg: { ...DEFAULTS.bg, mode: 'image' as const, intensity: 0.4 },
      filters: { ...DEFAULTS.filters, keywords: ['剧透'], hideCharging: true },
    };
    const { payload, bytes } = packSyncPayload(source, 1700000000000);
    expect(bytes).toBeLessThan(500);
    expect(payload.diff).toEqual({
      theme: 'dark',
      watchHdLayout: true,
      bg: { intensity: 0.4 },
      filters: { keywords: ['剧透'], hideCharging: true },
    });
    expect(payload.diff).not.toHaveProperty('cdn');
    expect(payload.diff).not.toHaveProperty('syncSettings');

    const localTarget = {
      ...DEFAULTS,
      syncSettings: true,
      cdn: 'upos-sz-mirrorcos.bilivideo.com',
      bg: { ...DEFAULTS.bg, mode: 'image' as const },
    };
    const unpacked = unpackSyncPayload(payload, localTarget)!;
    expect(unpacked.updatedAt).toBe(1700000000000);
    expect(unpacked.settings).toMatchObject({
      theme: 'dark',
      watchHdLayout: true,
      syncSettings: true,
      cdn: 'upos-sz-mirrorcos.bilivideo.com',
      bg: { mode: 'image', intensity: 0.4 },
      filters: { keywords: ['剧透'], hideCharging: true },
    });
  });
});
