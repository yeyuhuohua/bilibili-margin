import { formatCaptionText, formatSrt, type CaptionLine } from '../../shared/captions';
import { getJSON, getWbi } from '../api/http';
import { h, fmtDuration } from '../dom';
import { sponsorChapterList } from '../sponsor-skip';

export function exportFile(name: string, data: string, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([data], { type: type + ';charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = name;
  a.click(); setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export function findPrimaryUpId(): string | undefined {
  for (const selector of [
    '.up-panel-container a[href*="space.bilibili.com/"]',
    '.membersinfo-upcard a[href*="space.bilibili.com/"]',
    '.upinfo-staff a[href*="space.bilibili.com/"]',
  ]) {
    const mid = document.querySelector<HTMLAnchorElement>(selector)?.href.match(/space\.bilibili\.com\/(\d+)/)?.[1];
    if (mid) return mid;
  }
  return undefined;
}

export async function hasUpPlayerPreference(): Promise<boolean> {
  const up = findPrimaryUpId();
  if (!up) return false;
  const key = 'margin:player:' + up;
  const saved = (await chrome.storage.local.get(key))[key] as { rate?: number } | undefined;
  return typeof saved?.rate === 'number' && saved.rate >= 0.1 && saved.rate <= 16;
}

interface TrackSource {
  id: string;
  label: string;
  load: () => Promise<CaptionLine[]>;
}

async function fetchBiliSubtitle(rawUrl: string): Promise<CaptionLine[]> {
  const url = new URL(rawUrl, 'https://www.bilibili.com');
  if (url.protocol !== 'https:' || !/^(?:aisubtitle|i\d+)\.hdslb\.com$/.test(url.hostname)) return [];
  const res = await fetch(url, { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(10000) });
  const rows: { from: number; to?: number; content: string }[] = (await res.json()).body;
  return rows
    .filter(r => typeof r.content === 'string' && Number.isFinite(r.from))
    .map(r => ({ text: r.content, at: r.from, ...(typeof r.to === 'number' && Number.isFinite(r.to) ? { end: r.to } : {}) }));
}

async function captionTracks(v: HTMLVideoElement, video: string, p: number): Promise<TrackSource[]> {
  const tracks: TrackSource[] = [];
  for (const [index, t] of Array.from(v.textTracks).entries()) {
    const rows = Array.from(t.cues ?? [])
      .filter(c => 'text' in c)
      .map(c => ({ at: c.startTime, end: c.endTime, text: (c as VTTCue).text.replace(/<[^>]+>/g, '') }));
    if (rows.length) {
      tracks.push({
        id: `native:${index}`,
        label: t.label || t.language || `播放器字幕 ${tracks.length + 1}`,
        load: async () => rows,
      });
    }
  }
  if (!video.startsWith('BV')) return tracks;
  const view = await getJSON<{ pages: { cid: string | number }[] }>('/x/web-interface/view', { bvid: video });
  const cid = view.pages?.[p - 1]?.cid;
  if (!cid) return tracks;
  const data = await getWbi<{ subtitle?: { subtitles: { lan?: string; lan_doc?: string; subtitle_url: string }[] } }>('/x/player/wbi/v2', { bvid: video, cid });
  for (const [index, sub] of (data.subtitle?.subtitles ?? []).entries()) {
    if (!sub?.subtitle_url) continue;
    tracks.push({
      id: `bili:${index}`,
      label: sub.lan_doc || sub.lan || `在线字幕 ${index + 1}`,
      load: () => fetchBiliSubtitle(sub.subtitle_url),
    });
  }
  return tracks;
}

let sleep = 0, sleepEndsAt = 0, timer = 0;
export interface LoopControl { start: number | null; end: number | null; set: (from?: number, to?: number) => void }
export function studyTools(v: HTMLVideoElement, video: string, page: number, dialog: HTMLDialogElement, status: HTMLElement, loop: LoopControl) {
  const number = (name: string, time: number) => h('input', { type: 'number', min: 0, step: 1, value: Math.floor(time), 'aria-label': name });
  const a = number('起点秒数', loop.start ?? v.currentTime);
  const b = number('终点秒数', loop.end ?? Math.min(v.currentTime + 20, v.duration || Infinity));
  const play = h('button', { type: 'button', 'aria-pressed': String(loop.end !== null) }, loop.end !== null ? '停止循环' : '区间循环');
  play.onclick = () => {
    if (play.getAttribute('aria-pressed') === 'true') {
      loop.set(); play.textContent = '区间循环'; play.setAttribute('aria-pressed', 'false'); return;
    }
    const start = a.valueAsNumber, end = b.valueAsNumber;
    if (!(start >= 0 && end > start && end <= v.duration)) { status.textContent = '请检查起止秒数和视频时长'; return; }
    loop.set(start, end);
    v.currentTime = start; void v.play().catch(() => {}); dialog.close();
  };

  const timeout = h('select', { 'aria-label': '定时停止' }, ...['关闭', '15 分钟', '30 分钟', '60 分钟', '本集结束'].map((name, i) => h('option', { value: i }, name))) as HTMLSelectElement;
  const sleepStatus = h('small', { class: 'study-sleep-state' });
  const cancelSleep = h('button', { type: 'button', hidden: true }, '取消定时') as HTMLButtonElement;
  const syncSleepUi = () => {
    timeout.value = String(sleep);
    if (sleep === 4) {
      sleepStatus.textContent = '本集播完暂停';
      cancelSleep.hidden = false;
    } else if (sleep > 0 && sleepEndsAt > Date.now()) {
      sleepStatus.textContent = '剩余 ' + fmtDuration(Math.max(1, Math.ceil((sleepEndsAt - Date.now()) / 1000)));
      cancelSleep.hidden = false;
    } else {
      sleepStatus.textContent = '';
      cancelSleep.hidden = true;
    }
  };
  const stopSleep = () => {
    clearTimeout(timer); timer = 0; sleep = 0; sleepEndsAt = 0;
    syncSleepUi();
  };
  cancelSleep.onclick = () => { stopSleep(); status.textContent = '已取消定时停止'; };
  timeout.onchange = () => {
    clearTimeout(timer); timer = 0;
    sleep = Number(timeout.value);
    if (sleep > 0 && sleep < 4) {
      const ms = [0, 15, 30, 60][sleep] * 60000;
      sleepEndsAt = Date.now() + ms;
      timer = window.setTimeout(() => {
        (document.querySelector<HTMLVideoElement>('.bpx-player-video-wrap video, .bpx-player-video-wrap bwp-video') ?? v).pause();
        stopSleep();
      }, ms);
    } else {
      sleepEndsAt = 0;
    }
    syncSleepUi();
    status.textContent = '定时停止：' + timeout.selectedOptions[0].text;
  };
  syncSleepUi();
  const countdownTimer = window.setInterval(syncSleepUi, 1000);
  dialog.addEventListener('close', () => clearInterval(countdownTimer), { once: true });

  const focus = h('button', { type: 'button' }, document.documentElement.classList.contains('margin-focus') ? '退出专注' : '专注模式');
  focus.onclick = () => { document.documentElement.classList.toggle('margin-focus'); dialog.close(); };

  const q = h('input', { type: 'search', placeholder: '搜索字幕', 'aria-label': '搜索字幕' });
  const results = h('div');
  const load = h('button', { type: 'button' }, '读取字幕');
  const trackSelect = h('select', { 'aria-label': '字幕轨道', hidden: true }) as HTMLSelectElement;
  const exportSrt = h('button', { type: 'button', hidden: true }, '导出 SRT') as HTMLButtonElement;
  const exportTxt = h('button', { type: 'button', hidden: true }, '导出 TXT') as HTMLButtonElement;
  let tracks: TrackSource[] = [];
  let lines: CaptionLine[] = [];

  const paint = () => {
    const hits = lines.filter(l => l.text.toLowerCase().includes(q.value.trim().toLowerCase()));
    results.replaceChildren();
    exportSrt.hidden = exportTxt.hidden = !lines.length;
    let cursor = 0;
    const more = h('button', { type: 'button' }, '显示更多');
    const next = () => {
      more.remove();
      for (const l of hits.slice(cursor, cursor + 80)) results.append(h('div', { class: 'lib-row' },
        h('span', {}, l.text), h('button', { type: 'button', onclick: () => { v.currentTime = l.at; dialog.close(); } }, fmtDuration(Math.floor(l.at)))));
      cursor += 80;
      if (cursor < hits.length) results.append(more);
    };
    more.onclick = next; next();
    status.textContent = lines.length ? '匹配 ' + hits.length + ' 条' : '当前视频暂无可用字幕';
  };

  const selectTrack = async (index: number) => {
    const target = tracks[index];
    if (!target) { lines = []; paint(); return; }
    lines = await target.load();
    paint();
  };

  load.onclick = async () => {
    load.disabled = true;
    try {
      tracks = await captionTracks(v, video, page);
      trackSelect.replaceChildren(...tracks.map((track, i) => new Option(track.label, String(i))));
      trackSelect.hidden = tracks.length <= 1;
      await selectTrack(0);
    } catch {
      status.textContent = '无法读取字幕，请重试';
    } finally {
      load.disabled = false;
    }
  };
  trackSelect.onchange = async () => {
    trackSelect.disabled = true;
    try { await selectTrack(Number(trackSelect.value)); }
    catch { status.textContent = '字幕切换失败，请重试'; }
    finally { trackSelect.disabled = false; }
  };
  exportSrt.onclick = () => {
    if (lines.length) exportFile(`${video || 'captions'}-P${page}.srt`, formatSrt(lines), 'application/x-subrip');
  };
  exportTxt.onclick = () => {
    if (lines.length) exportFile(`${video || 'captions'}-P${page}.txt`, formatCaptionText(lines), 'text/plain');
  };

  q.oninput = () => { if (lines.length) paint(); };
  q.onkeydown = e => { if (e.key === 'Enter' && !lines.length) load.click(); };

  const up = findPrimaryUpId();
  const remember = h('button', { type: 'button', disabled: !up }, '记住此 UP 的倍速、音量和专注模式');
  const forget = h('button', { type: 'button', disabled: !up }, '清除偏好');
  remember.onclick = async () => {
    await chrome.storage.local.set({ ['margin:player:' + up]: { rate: v.playbackRate, volume: v.volume, focus: document.documentElement.classList.contains('margin-focus') } });
    document.dispatchEvent(new CustomEvent('margin:up-speed', { detail: v.playbackRate }));
    status.textContent = '已记住播放偏好';
  };
  forget.onclick = async () => {
    await chrome.storage.local.remove('margin:player:' + up);
    status.textContent = '已清除播放偏好';
  };

  const adChapters = sponsorChapterList();
  const adChapterRow = adChapters.length
    ? h('div', { class: 'lib-tools' },
        h('small', {}, `检测到 ${adChapters.length} 段广告章节：`),
        ...adChapters.map(c => h('button', {
          type: 'button',
          onclick: () => { v.currentTime = c.start; dialog.close(); },
        }, `${c.title || '广告'} ${fmtDuration(Math.floor(c.start))}–${fmtDuration(Math.floor(c.end))}`)))
    : null;

  return h('details', { class: 'study-tools' }, h('summary', {}, '字幕与播放工具'),
    h('div', { class: 'lib-tools' }, q, load, trackSelect, exportSrt, exportTxt),
    h('div', { class: 'lib-tools' }, 'A', a, 'B', b, play),
    h('div', { class: 'lib-tools' }, '定时停止', timeout, sleepStatus, cancelSleep, focus),
    h('div', { class: 'lib-tools' }, remember, forget),
    adChapterRow,
    results);
}

export function installStudy(player: () => HTMLVideoElement | null | undefined) {
  document.addEventListener('keydown', e => { if (e.key === 'Escape') document.documentElement.classList.remove('margin-focus'); });
  document.addEventListener('ended', e => {
    if (sleep !== 4 || e.target !== player()) return;
    sleep = 0; sleepEndsAt = 0; e.stopPropagation();
    (e.target as HTMLVideoElement).pause();
  }, true);
  const restore = async () => {
    const target = player();
    const up = findPrimaryUpId();
    if (!target || !up) return;
    const key = 'margin:player:' + up;
    const saved = (await chrome.storage.local.get(key))[key] as { rate: number; volume: number; focus?: boolean } | undefined;
    if (saved && player() === target && saved.rate >= 0.1 && saved.rate <= 16 && saved.volume >= 0 && saved.volume <= 1) {
      target.defaultPlaybackRate = saved.rate;
      target.playbackRate = saved.rate;
      target.volume = saved.volume;
      document.documentElement.classList.toggle('margin-focus', !!saved.focus);
      document.dispatchEvent(new CustomEvent('margin:up-speed', { detail: saved.rate }));
    }
  };
  document.addEventListener('loadedmetadata', e => { if (e.target === player()) void restore().catch(() => {}); }, true);
  void restore().catch(() => {});
}
