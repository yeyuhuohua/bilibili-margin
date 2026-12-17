/**
 * 足迹心跳（入口脚本里运行，所有 B 站页面）：
 * 页面活跃时每 15 秒把「上次心跳 → 现在」这段时间报给后台 service worker，由它统一累计。
 * 活跃 = 正在播放视频（标签页在后台也算，比如只听声音），或页面可见且 90 秒内有操作。
 * 后台标签页的计时器会被浏览器节流到约 1 分钟一次，所以每次报的是「上次心跳 → 现在」整段（最长 70 秒）。
 */
import { dayKey, type FpMessage } from '../../shared/activity';
import { loadSettings, onSettingsChange } from '../../shared/settings';
import { every } from '../sched';

const BEAT = 15_000;

function watchTopics(): string[] {
  if (typeof location === 'undefined' || typeof document === 'undefined') return [];
  if (location.hostname !== 'www.bilibili.com' || !/^\/(?:video|bangumi\/play)\//.test(location.pathname)) return [];
  const text = (selectors: string) => {
    for (const selector of selectors.split(',')) {
      const node = document.querySelector<HTMLElement>(selector);
      const value = node?.textContent?.trim().replace(/\s+/g, ' ').slice(0, 80);
      if (value) return value;
    }
    return '';
  };
  const author = text('.up-name, .up-detail .up-name, .up-info .up-name, .author-name, [class*="up-name"]');
  const category = text('.video-info-detail .category, .video-breadcrumb .item.current, .breadcrumb-item.current, .bpx-player-breadcrumb .current');
  return [...(author ? [`UP:${author}`] : []), ...(category ? [`分区:${category}`] : [])];
}

function timeNotice(seconds: number, limit: number, continuous=false): void {
  const key = `${dayKey(new Date())}:${limit}`;
  if (!continuous) try { if (localStorage.getItem('margin:time-notice') === key) return; localStorage.setItem('margin:time-notice', key); } catch { /* 当前标签仍可提示 */ }
  const note = document.createElement('div');
  note.dataset.marginExt = ''; note.setAttribute('role', 'status');
  note.style.cssText = 'position:fixed;right:20px;bottom:20px;z-index:2147483647;padding:12px 16px;border-radius:14px;background:#17181a;color:#fff;font:13px/1.5 system-ui,"PingFang SC",sans-serif;box-shadow:0 8px 30px rgb(0 0 0/.25)';
  note.textContent = continuous ? `连续播放已达 ${limit} 分钟，休息一下吧。` : `今日 B 站停留已达 ${limit} 分钟。休息一下，或稍后再继续。`;
  const close = document.createElement('button'); close.type = 'button'; close.textContent = '知道了';
  close.style.cssText = 'margin-left:12px;border:0;border-radius:99em;padding:5px 10px;cursor:pointer';
  close.onclick = () => note.remove();
  note.append(close); document.body.append(note);
  setTimeout(() => note.remove(), 12_000);
}

export function startTracking(): void {
  let lastInput = Date.now(), dailyLimit = 0, interval = 0, watched = 0;
  const limits = (settings:Awaited<ReturnType<typeof loadSettings>>) => {
    dailyLimit = settings.enabled ? settings.dailyLimitMinutes : 0;
    interval = settings.enabled ? settings.breakMinutes : 0;
  };
  void loadSettings().then(limits).catch(() => {});
  if (chrome.storage?.onChanged) onSettingsChange(limits);
  const send = (m: FpMessage) => {
    try {
      chrome.runtime.sendMessage(m).then(reply => {
        if (!reply?.ok || m.op !== 'beat' || !dailyLimit || reply.today < dailyLimit * 60) return;
        timeNotice(reply.today, dailyLimit);
      }).catch(() => {});
    } catch { /* 扩展更新后旧页面的 chrome.* 会失效，忽略 */ }
  };

  // B 站播放器在部分浏览器上用 <bwp-video>（自定义元素，接口和 HTMLMediaElement 一致）
  const playing = (audible: boolean) => [...document.querySelectorAll<HTMLMediaElement>('video, bwp-video')]
    .some((v) => !v.paused && !v.ended && v.readyState > 2 && (!audible || (!v.muted && v.volume > 0)));
  const active = () => document.visibilityState === 'visible'
    ? Date.now() - lastInput < 90_000 || playing(false)
    : playing(true);
  for (const t of ['pointermove', 'keydown', 'wheel', 'pointerdown', 'scroll'])
    addEventListener(t, () => { lastInput = Date.now(); }, { passive: true, capture: true });

  let last = active() ? Date.now() : 0;
  const beat = () => {
    const now = Date.now();
    if (interval && playing(false) && last && now-last<=70000) {
      watched += now-last;
      if (watched >= interval*60000) { timeNotice(watched/1000,interval,true); watched = 0; }
    } else watched = 0;
    if (!active()) { last = 0; return; }
    const from = last && now - last <= 70_000 ? last : now - BEAT;
    last = now;
    send({ margin: 'fp', op: 'beat', from, to: now, ...(watchTopics().length ? { topics: watchTopics() } : {}) });
  };
  const open = () => { if (document.visibilityState === 'visible') send({ margin: 'fp', op: 'open', at: Date.now() }); };
  const flush = () => {
    const now = Date.now();
    if (last && now > last && now - last <= 70_000 && (now - lastInput < 90_000 || playing(false)))
      send({ margin: 'fp', op: 'beat', from: last, to: now, ...(watchTopics().length ? { topics: watchTopics() } : {}) });
    last = 0;
  };
  open();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
    else { last = active() ? Date.now() : 0; open(); }
  });
  addEventListener('pagehide', flush);
  addEventListener('pageshow', (event: PageTransitionEvent) => {
    if (event.persisted) { last = active() ? Date.now() : 0; open(); }
  });
  every(BEAT, beat, { hidden: true });
}
