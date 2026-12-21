/**
 * Dyn home page FeedApp (t.bilibili.com): magazine single-column dyn feed + category tabs, with MARGIN side rails
 * on both sides (my profile card, now-live, trending search); a "new updates" pill pops when polling finds new dyns; exported by pages/feed.ts.
 */
import { positiveId, type BiliId } from '../../shared/json';
import { attachPreview } from './preview';
import { saveSettings, type Settings } from '../../shared/settings';
import { nav } from '../api/http';
import { account, accountStat, onPersonalDispose } from '../api/account';
import { followFeed, followFeedUpdates, followings, followingLive, portal, searchFollowing, type Dyn, type FeedType, type LiveUp, type Up } from '../api/dyn';
import { hotSearch } from '../api/search';
import { dynCard, dynData } from './dyn';
import { compileDynFilter } from '../filter';
import { cachedTags } from '../tags';
import { fmtCount, h, icon, ICONS } from '../dom';
import { HEADER_ICONS } from './header-icons';
import { PageShell } from './shell';
import { targetOfDyn } from '../filter-targets';
import { uiReducedMotion as reducedMotion } from '../motion';
import { toast } from './controls';
import { every } from '../sched';
import { attachTabsIndicator } from './tabs-indicator';
import { FeedLibrary } from './feed-library';
import { attachUserCard } from './user-card';

type FeedTab = FeedType | 'posts';
const TYPES: [FeedTab, string][] = [['all', '全部'], ['posts', '图文'], ['video', '视频投稿'], ['pgc', '追番追剧'], ['article', '专栏']];
const TAB_LABEL = Object.fromEntries(TYPES) as Record<FeedTab, string>;
function matchesTab(d: Dyn, tab: FeedTab): boolean {
  if (tab === 'all') return true;
  if (tab === 'posts') return ['DYNAMIC_TYPE_WORD', 'DYNAMIC_TYPE_DRAW', 'DYNAMIC_TYPE_ARTICLE'].includes(d.type);
  if (tab === 'video') return d.type === 'DYNAMIC_TYPE_AV';
  if (tab === 'pgc') return d.type.startsWith('DYNAMIC_TYPE_PGC') || d.type === 'DYNAMIC_TYPE_BANGUMI';
  return d.type === 'DYNAMIC_TYPE_ARTICLE';
}
const ext = { target: '_blank', rel: 'noopener' };
const face = (src: string, cls: string, w = 96) => h('img', { class: cls, src: src ? `${src}@${w}w_${w}h_1c.webp` : '', alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' });
const FEED_FILTERS_KEY = 'margin:feed-filters';

function readFeedFilters(mid: BiliId): { repost: boolean; reserve: boolean } {
  try {
    const raw = localStorage.getItem(FEED_FILTERS_KEY + ':' + mid);
    if (!raw) return { repost: false, reserve: false };
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return { repost: parsed?.repost === true, reserve: parsed?.reserve === true };
  } catch {
    return { repost: false, reserve: false };
  }
}

function writeFeedFilters(mid: BiliId, repost: boolean, reserve: boolean): void {
  try {
    if (!mid) return;
    const key = FEED_FILTERS_KEY + ':' + mid;
    if (!repost && !reserve) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify({ repost, reserve }));
  } catch {}
}

/**
 * 动态首页（t.bilibili.com）：和个人空间的动态 tab 用同一张杂志单栏卡（ui/dyn.ts），
 * 两侧是映间的侧栏——左：我的名片 + 正在直播；右：热搜。
 * 结构参考 21st「SocialPostCard」(ruixen.ui, 2652) 的作者行 / 正文 / 媒体 / 操作分层，以及「Activity Timeline」(28340) 的头像条。
 */
export class FeedApp {
  readonly shell: PageShell;
  private type: FeedTab;
  private host: BiliId = 0;
  private meMid: BiliId = 0;
  private offset = '';
  private done = false;
  private readonly seen = new Set<string>();
  private emptyPages = 0;
  private loading = false;
  private gen = 0;
  private baseline = '';
  private readKey = '';
  private library = new FeedLibrary(() => this.applyLocalFilters());
  private lastRead = '';
  private currentRead = '';
  private resume = h('button', {
    type: 'button', class: 'fd-resume', hidden: true, title: '回到上次阅读', 'aria-label': '回到上次阅读',
    onclick: () => void this.seekRead(),
  }, icon(ICONS.book), '上次阅读');
  private marker = h('div', { class: 'fd-read-marker' }, '上次看到这里');
  private updateRequest: AbortController | null = null;
  private readonly lifetime = new AbortController();
  private fillFrame = 0;
  private newPill!: HTMLButtonElement;
  private newLabel!: HTMLElement;
  private autoButton!: HTMLButtonElement;
  private rightAside!: HTMLElement;
  private hotBox: HTMLElement | null = null;
  private list!: HTMLElement;
  private status!: HTMLElement;
  private sentinel!: HTMLElement;
  private strip!: HTMLElement;
  private tabs!: HTMLElement;
  private followParent?: HTMLElement;
  private followingStarted = false;
  private hideRepost = false;
  private hideCharging = false;
  private hideReserve = false;
  private feedQuery = '';
  private feedChargingBtn?: HTMLButtonElement;
  private filterMeta?: HTMLElement;
  private filterCount?: HTMLElement;

  constructor(settings: Settings) {
    this.shell = new PageShell(settings, 'feed');
    this.shell.app.style.setProperty('--margin-dfs', `${settings.dynamicSize}px`);
    const t = new URLSearchParams(location.search).get('tab');
    this.type = t === 'posts' || t === 'video' || t === 'pgc' || t === 'article' ? t : 'all';
    const signal = this.lifetime.signal;
    const dispose = () => {
      this.gen++;
      this.updateRequest?.abort();
      cancelAnimationFrame(this.fillFrame);
      this.lifetime.abort();
    };
    onPersonalDispose(dispose, { once: true, signal });
    addEventListener('pagehide', e => { if (!e.persisted) dispose(); }, { signal });
    this.render();
  }

  update(s: Settings): void {
    if (this.lifetime.signal.aborted) return;
    this.shell.update(s);
    this.shell.app.style.setProperty('--margin-dfs', `${s.dynamicSize}px`);
    this.autoButton.setAttribute('aria-checked', String(s.feedAutoRefresh));
    this.hideCharging = Boolean(s.filters.hideCharging);
    this.feedChargingBtn?.setAttribute('aria-pressed', String(this.hideCharging));
    this.applyLocalFilters();
    this.syncHot();
    this.applyLayout();
    const box = this.shell.app.querySelector<HTMLElement>('.fd-follows');
    if (box) box.hidden = !s.feedFollowList || s.feedLayout === 'sidebar';
    else if (s.feedFollowList && this.followParent) void this.renderFollowList(this.followParent);
  }

  private applyLayout(): void {
    const app = this.shell.app;
    const sidebar = this.shell.settings.feedLayout === 'sidebar';
    app.classList.toggle('fd-sidebar', sidebar);
    const left = app.querySelector('.fd-left');
    const bar = app.querySelector('.fd-bar');
    if (sidebar) { if (this.strip.parentElement !== left) left?.append(this.strip); }
    else if (this.strip.nextElementSibling !== bar) bar?.before(this.strip);
    const live = app.querySelector('.fd-live');
    const follows = app.querySelector<HTMLElement>('.fd-follows');
    const firstFollow = sidebar ? this.strip : follows;
    if (live && left && (live.parentElement !== left || (firstFollow && live.nextElementSibling !== firstFollow))) left.insertBefore(live, firstFollow);
    if (follows) follows.hidden = sidebar || !this.shell.settings.feedFollowList;
  }

  private render(): void {
    const s = this.shell;
    const left = h('aside', { class: 'fd-side fd-left' });
    this.rightAside = h('aside', { class: 'fd-side fd-right' });
    this.strip = h('div', { class: 'fd-ups' });
    this.tabs = h('div', { class: 'tabs fd-tabs', role: 'tablist' }, ...TYPES.map(([id, label]) => {
      const b = h('button', { class: 'tab', role: 'tab', type: 'button', 'aria-selected': String(id === this.type), onclick: () => this.setType(id) }, label);
      b.dataset.tab = id;
      return b;
    }));
    const refresh = h('button', { class: 'fd-refresh-btn', type: 'button', title: '刷新动态', disabled: true, onclick: () => this.reload() }, icon(ICONS.refresh), '刷新');
    this.autoButton = h('button', { class: 'fd-auto-btn', type: 'button', role: 'switch', 'aria-checked': String(s.settings.feedAutoRefresh) }, '自动刷新');
    this.autoButton.addEventListener('click', async () => {
      this.autoButton.disabled = true;
      try { await saveSettings({ feedAutoRefresh: !s.settings.feedAutoRefresh }); }
      catch { toast(s.app, '自动刷新设置保存失败，请重试'); }
      finally { this.autoButton.disabled = false; }
    });
    this.newLabel = h('span');
    this.newPill = h('button', { class: 'fd-new-pill', type: 'button', hidden: true, onclick: () => {
      s.app.scrollTo({ top: 0, behavior: reducedMotion() ? 'instant' : 'smooth' });
      this.reload();
    } }, icon(ICONS.arrowUp), h('i', { 'aria-hidden': 'true' }), this.newLabel);
    const filterChip = (label: string, getVal: () => boolean, onToggle: () => void) => {
      const b = h('button', { type: 'button', class: 'fd-fchip', 'aria-pressed': String(getVal()) }, icon(ICONS.check), label);
      b.addEventListener('click', () => { onToggle(); b.setAttribute('aria-pressed', String(getVal())); this.applyLocalFilters(); });
      return b;
    };

    this.hideCharging = Boolean(s.settings.filters.hideCharging);
    const repostBtn = filterChip('隐藏转发', () => this.hideRepost, () => {
      this.hideRepost = !this.hideRepost;
      writeFeedFilters(this.meMid, this.hideRepost, this.hideReserve);
    });
    const chargingBtn = filterChip('隐藏充电', () => this.hideCharging, () => {
      this.hideCharging = !this.hideCharging;
      void saveSettings({ filters: { hideCharging: this.hideCharging } }).catch(() => {});
    });
    this.feedChargingBtn = chargingBtn;
    const reserveBtn = filterChip('隐藏预约', () => this.hideReserve, () => {
      this.hideReserve = !this.hideReserve;
      writeFeedFilters(this.meMid, this.hideRepost, this.hideReserve);
    });
    const qIn = h('input', {
      type: 'search', class: 'fd-q-in', placeholder: '筛选当前动态…',
      'aria-label': '筛选当前动态', autocomplete: 'off', spellcheck: 'false',
    }) as HTMLInputElement;
    qIn.addEventListener('input', () => { this.feedQuery = qIn.value.trim().toLowerCase(); this.applyLocalFilters(); });
    qIn.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && qIn.value) { e.stopPropagation(); qIn.value = ''; this.feedQuery = ''; this.applyLocalFilters(); }
    });
    this.filterCount = h('span', { class: 'fd-fcount' });
    const resetBtn = h('button', {
      type: 'button',
      class: 'fd-freset',
      onclick: () => {
        this.hideRepost = false;
        this.hideReserve = false;
        this.library.reset();
        this.feedQuery = '';
        qIn.value = '';
        writeFeedFilters(this.meMid, false, false);
        repostBtn.setAttribute('aria-pressed', 'false');
        reserveBtn.setAttribute('aria-pressed', 'false');
        if (this.hideCharging) {
          this.hideCharging = false;
          chargingBtn.setAttribute('aria-pressed', 'false');
          void saveSettings({ filters: { hideCharging: false } }).catch(() => {});
        }
        this.applyLocalFilters();
      },
    }, '重置');
    this.filterMeta = h('span', { class: 'fd-fmeta', hidden: true }, this.filterCount, resetBtn);
    const filterBar = h('div', { class: 'fd-filters', role: 'region', 'aria-label': '动态快捷筛选' },
      h('div', { class: 'fd-foptions' }, repostBtn, chargingBtn, reserveBtn), this.filterMeta,
      h('div', { class: 'fd-ftools' }, this.resume, h('label', { class: 'fd-q' }, icon(ICONS.search), qIn)));
    this.syncFilterMeta();
    const post = h('a', { class: 'fd-post', href: 'https://t.bilibili.com/?compose=1', title: '发布一条新动态' }, icon(ICONS.plus), h('span', {}, '发动态'));
    this.list = h('div', { class: 'dy-list fd-list' });
    attachPreview(this.list, () => this.shell.settings.hoverPreview);
    this.status = h('div', { class: 'status' });
    this.sentinel = h('div', { class: 'sentinel' });
    const center = h('section', { class: 'fd-main' },
      h('header', { class: 'fd-head' },
        h('div', {}, h('div', { class: 'eyebrow' }, h('span', { class: 'en' }, 'Following'), h('span', {}, '关注的人')), h('h1', { class: 'fd-h1' }, '动态')),
        post),
      this.strip,
      h('div', { class: 'bar-row fd-bar' }, this.tabs, h('div', { class: 'fd-bar-acts' }, this.library.button, refresh, this.autoButton)),
      filterBar,
      this.newPill, this.list, this.status, this.sentinel);
    s.main.append(h('div', { class: 'fd' }, left, center, this.rightAside));
    attachTabsIndicator(this.tabs);
    attachUserCard(s.main, s.app, { isSelf: (mid) => !!this.meMid && String(this.meMid) === String(mid) });
    this.applyLayout();
    const signal = this.lifetime.signal;
    const pages = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) void this.load(); }, { root: s.app, rootMargin: '1200px 0px' });
    pages.observe(this.sentinel);
    // 动态流同时用 compileDynFilter（含转发内容）和 FilterRuntime，条件变化后重新拉取一次
    const stopFilters = this.shell.filter.onChange(() => this.reload());
    let st = 0;
    s.app.addEventListener('scroll', () => { clearTimeout(st); st = window.setTimeout(() => { this.saveRead(); this.fill(); }, 160); }, { passive: true, signal });
    window.addEventListener('pagehide', () => this.saveRead(), { signal });
    signal.addEventListener('abort', () => { pages.disconnect(); stopFilters(); clearTimeout(st); }, { once: true });

    this.syncHot();
    nav().then(async (n) => {
      if (signal.aborted) return;
      if (!n?.isLogin) {
        this.done = true;
        left.remove();
        this.list.replaceChildren(h('div', { class: 'ms-empty' }, h('p', {}, '登录后查看关注的人的动态'), h('a', { class: 'sp-follow', href: 'https://passport.bilibili.com/login', ...ext }, '去登录')));
        return;
      }
      this.meMid = n.mid ?? 0;
      await this.library.init(String(this.meMid)).catch(() => {});
      if (signal.aborted) return;
      const saved = readFeedFilters(this.meMid);
      this.hideRepost = saved.repost; this.hideReserve = saved.reserve;
      repostBtn.setAttribute('aria-pressed', String(this.hideRepost));
      reserveBtn.setAttribute('aria-pressed', String(this.hideReserve));
      refresh.disabled = false;
      this.startPolling();
      this.renderMe(left);
      this.followParent = left;
      portal().then((p) => {
        if (signal.aborted) return;
        this.renderUps(p.ups); this.renderLive(left, p.live, p.liveCount); this.applyLayout();
      }).catch(() => { /* 头像条可缺省 */ });
      void this.renderFollowList(left);
      this.reload();
    }).catch(() => { if (!signal.aborted) { refresh.disabled = false; void this.load(); } });
  }

  private startPolling(): void {
    const signal = this.lifetime.signal;
    const poll = () => { void this.pollUpdates(); };
    let stop = every(60_000, poll);
    let hiddenAt = document.hidden ? Date.now() : 0;
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) { hiddenAt = Date.now(); return; }
      if (hiddenAt && Date.now() - hiddenAt > 15_000) {
        stop();
        poll();
        stop = every(60_000, poll);
      }
      hiddenAt = 0;
    }, { signal });
    signal.addEventListener('abort', () => stop(), { once: true });
  }

  private async pollUpdates(): Promise<void> {
    if (this.lifetime.signal.aborted || document.hidden || this.host || !this.baseline || this.loading || this.updateRequest) return;
    const request = new AbortController();
    this.updateRequest = request;
    let count: number;
    try { count = await followFeedUpdates(this.type === 'posts' ? 'all' : this.type, this.baseline, request.signal); }
    catch { return; }
    finally { if (this.updateRequest === request) this.updateRequest = null; }
    if (request.signal.aborted || document.hidden) return;
    const { app, settings } = this.shell;
    const editing = !!this.list.querySelector('.dy-attach-item, .dy-send[aria-busy="true"], .dy-in:focus')
      || [...this.list.querySelectorAll<HTMLTextAreaElement>('.dy-in')].some(input => input.value.trim());
    if (!editing && count > 0 && settings.feedAutoRefresh && app.scrollTop <= 40 && !app.querySelector('.sheet-layer[data-open="true"]')) {
      this.reload();
      toast(app, `已自动更新 ${count} 条新动态`);
    } else this.setPending(count);
  }

  private setPending(n: number): void {
    this.newPill.hidden = n <= 0;
    this.newLabel.textContent = n > 0 ? `有 ${n > 99 ? '99+' : n} 条新动态 · 点击刷新` : '';
  }

  /** #16：左侧「关注」列表——比头像条能装更多人，点一行就把动态流切成该 UP */
  private async renderFollowList(left: HTMLElement): Promise<void> {
    if (this.followingStarted || !this.shell.settings.feedFollowList || this.shell.settings.feedLayout === 'sidebar') return;
    this.followingStarted = true;
    const signal = this.lifetime.signal;
    const a = await account().catch(() => null);
    if (signal.aborted || !a || !this.shell.settings.feedFollowList) { this.followingStarted = false; return; }
    const list = h('div', { class: 'fd-follow-list' });
    const more = h('button', { type: 'button', class: 'ghost fd-follow-more' }, '加载更多');
    const searchInput = h('input', {
      type: 'search', class: 'fd-follow-q', placeholder: '搜索关注的 UP',
      'aria-label': '搜索左侧关注列表', autocomplete: 'off', spellcheck: 'false',
    }) as HTMLInputElement;
    const searchBox = h('label', { class: 'fd-follow-search' }, icon(ICONS.search), searchInput);
    const head = h('div', { class: 'fd-follow-head' },
      h('h3', {}, '关注'),
      h('a', { class: 'ghost', href: `https://space.bilibili.com/${a.mid}/fans/follow`, target: '_blank', rel: 'noopener' }, '全部'));
    const box = h('section', { class: 'fd-card fd-follows' }, head, searchBox, list, more);
    box.hidden = this.shell.app.classList.contains('fd-sidebar') || !this.shell.settings.feedFollowList;
    left.append(box);

    let pn = 0, done = false, loading = false, searchSeq = 0, searchTimer = 0;
    const loadedUps: { mid: BiliId; name: string; face: string }[] = [];
    const row = (u: { mid: BiliId; name: string; face: string }) => {
      const b = h('button', {
        type: 'button', class: 'fd-follow-row', title: u.name, 'aria-pressed': String(String(u.mid) === String(this.host)),
        onclick: () => this.selectUp(u.mid, true),
      }, face(u.face, 'fd-follow-face', 64), h('span', { class: 'fd-follow-name' }, u.name));
      b.dataset.mid = String(u.mid);
      return b;
    };

    const paintLoaded = () => {
      list.replaceChildren(...loadedUps.map(row));
      if (!loadedUps.length && done) list.append(h('p', { class: 'fd-follow-empty' }, '没取到关注列表'));
      more.style.display = done ? 'none' : 'block';
    };

    searchInput.addEventListener('input', () => {
      clearTimeout(searchTimer);
      const q = searchInput.value.trim();
      const seq = ++searchSeq;
      if (!q) { paintLoaded(); return; }
      more.style.display = 'none';
      const low = q.toLowerCase();
      const localHits = loadedUps.filter(u => u.name.toLowerCase().includes(low) || String(u.mid) === q);
      list.replaceChildren(...(localHits.length ? localHits.map(row) : [h('p', { class: 'fd-follow-empty' }, '搜索中…')]));
      searchTimer = window.setTimeout(async () => {
        try {
          const remote = await searchFollowing(a.mid, q);
          if (seq !== searchSeq) return;
          list.replaceChildren(...(remote.length ? remote.map(row) : [h('p', { class: 'fd-follow-empty' }, '没有匹配的 UP 主')]));
        } catch {
          if (seq !== searchSeq) return;
          if (!localHits.length) list.replaceChildren(h('p', { class: 'fd-follow-empty' }, '搜索失败'));
        }
      }, 280);
    });
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && searchInput.value) { e.stopPropagation(); searchInput.value = ''; searchSeq++; clearTimeout(searchTimer); paintLoaded(); }
    });

    const load = async (): Promise<void> => {
      if (signal.aborted || loading || done) return;
      loading = true; more.textContent = '加载中…';
      try {
        const r = await followings(a.mid, pn + 1, 30);
        if (signal.aborted) return;
        pn++;
        list.querySelector('[data-load-error]')?.remove();
        for (const u of r.list) {
          loadedUps.push(u);
          if (!searchInput.value.trim()) list.append(row(u));
        }
        done = !r.hasMore;
        if (!searchInput.value.trim()) more.style.display = done ? 'none' : 'block';
        more.textContent = '加载更多';
      } catch {
        if (signal.aborted) return;
        more.textContent = '加载失败，重试';
        if (!loadedUps.length && !list.children.length) list.append(h('p', { 'data-load-error': '', class: 'fd-follow-empty' }, '没取到关注列表'));
      } finally { loading = false; }
    };
    more.onclick = () => void load();
    await load();
  }

  private async renderMe(left: HTMLElement): Promise<void> {
    const card = h('section', { class: 'fd-card fd-me' }, h('div', { class: 'line' }), h('div', { class: 'line short' }));
    left.prepend(card);
    const [a, st] = await Promise.all([account(), accountStat().catch(() => null)]);
    if (this.lifetime.signal.aborted) return;
    if (!a) { card.remove(); return; }
    const space = `https://space.bilibili.com/${a.mid}`;
    const stat = (n: number | undefined, label: string, href: string) => h('a', { class: 'fd-stat', href, ...ext }, h('b', {}, n == null ? '—' : fmtCount(n)), h('span', {}, label));
    card.replaceChildren(
      h('a', { class: 'fd-me-id', href: space, ...ext },
        face(a.face, 'fd-me-face', 112),
        h('span', { class: 'fd-me-name' }, h('b', { style: a.vipColor ? `color:${a.vipColor}` : '' }, a.name), h('span', {}, h('i', { class: 'fd-lv' }, `LV${a.level}`), a.vipLabel ? h('i', { class: 'fd-vip' }, a.vipLabel) : null))),
      h('div', { class: 'fd-stats' },
        stat(st?.following, '关注', `${space}/relation/follow`),
        stat(st?.follower, '粉丝', `${space}/relation/fans`),
        stat(st?.dynamic, '动态', `${space}/dynamic`)));
  }

  private renderLive(left: HTMLElement, live: LiveUp[], count: number): void {
    if (!live.length) return;
    const row = (u: LiveUp) => {
      const a = h('a', { class: 'fd-live-row', href: u.url, ...ext },
        h('span', { class: 'fd-live-face' }, face(u.face, '', 80)),
        h('span', { class: 'fd-live-b' }, h('b', {}, u.name), h('span', {}, u.title)));
      const mid = positiveId(u.mid);
      if (mid) a.dataset.mid = String(mid);
      return a;
    };
    let entries = live, shown = Math.min(8, live.length), complete = count <= live.length, busy = false;
    const list = h('div', {}, ...entries.slice(0, shown).map(row));
    const more = h('button', { class: 'ghost small fd-live-more', type: 'button', hidden: shown >= entries.length && complete }, '加载更多') as HTMLButtonElement;
    more.addEventListener('click', async () => {
      if (busy) return;
      busy = true; more.disabled = true; more.textContent = '加载中…';
      try {
        if (!complete) { const extra = await followingLive(); const seen = new Set(entries.map(u => u.url)); entries = [...entries]; for (const u of extra) if (!seen.has(u.url)) { seen.add(u.url); entries.push(u); } complete = true; }
        const next = entries.slice(shown, shown + 8); shown += next.length; list.append(...next.map(row));
        more.hidden = shown >= entries.length; more.textContent = '加载更多';
      } catch { more.textContent = '加载失败，重试'; }
      finally { busy = false; more.disabled = false; }
    });
    left.append(h('section', { class: 'fd-card fd-live' },
      h('div', { class: 'fd-card-h' }, h('span', {}, '正在直播'), h('b', {}, String(count))),
      list, more));
  }

  /** 切换只看某个 UP（0 = 全部），同步头像条选中态。固定可见的入口（侧栏布局的头像条、左侧关注列表）点完回到顶部；
   *  经典布局的头像条跟着内容滚，能点到它说明已经在顶部，不用滚。 */
  private selectUp(mid: BiliId, fromFixed: boolean): void {
    this.host = String(this.host) === String(mid) ? 0 : mid;
    if (fromFixed) this.shell.app.scrollTo({ top: 0, behavior: reducedMotion() ? 'instant' : 'smooth' });
    this.shell.app.querySelectorAll<HTMLElement>('.fd-follow-row, .fd-ups .fd-up[data-mid]').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.mid === String(this.host))));
    void this.reload();
  }

  private renderUps(ups: Up[]): void {
    if (!ups.length) return;
    const mk = (mid: BiliId, name: string, img: Node, fresh = false) => {
      const b = h('button', { class: 'fd-up', type: 'button', title: fresh ? `${name} · 有新动态` : name, 'aria-pressed': String(String(mid) === String(this.host)) }, h('span', { class: 'fd-up-face' }, img), h('span', { class: 'fd-up-name' }, name));
      b.dataset.mid = String(mid);
      if (fresh) b.classList.add('fresh');
      b.dataset.creatorId=String(mid);
      if(this.library.star({mid})) b.classList.add('fd-starred');
      b.addEventListener('click', () => {
        this.selectUp(mid, this.shell.settings.feedLayout === 'sidebar');
        b.classList.remove('fresh');
        if (b.parentElement === row) {
          const item = b.getBoundingClientRect(), bounds = row.getBoundingClientRect();
          row.scrollBy({ left: item.left - bounds.left - (bounds.width - item.width) / 2, behavior: reducedMotion() ? 'instant' : 'smooth' });
        }
      });
      return b;
    };
    // v0.49：不再只取前 30 个（关注多的人翻不到，B 站评论反馈）；可在自己的关注里搜昵称；滚轮横向翻
    const all = mk(0, '全部动态', h('span', { class: 'fd-up-all' }, icon(HEADER_ICONS['动态'].replaceAll('margin-header-moments-clip0', 'margin-feed-moments-clip0'))));
    const row = h('div', { class: 'fd-ups-row' });
    const move = (direction: number) => row.scrollBy({ left: direction * row.clientWidth * .8, behavior: reducedMotion() ? 'instant' : 'smooth' });
    const prev = h('button', { class: 'fd-ups-scroll', type: 'button', 'aria-label': '向左滚动关注列表', onclick: () => move(-1) }, icon(ICONS.back));
    const next = h('button', { class: 'fd-ups-scroll', type: 'button', 'aria-label': '向右滚动关注列表', onclick: () => move(1) }, icon(ICONS.chevronRight));
    const updateScroll = () => {
      prev.disabled = row.scrollLeft <= 1;
      next.disabled = row.scrollLeft + row.clientWidth >= row.scrollWidth - 1;
    };
    const signal = this.lifetime.signal;
    row.addEventListener('scroll', updateScroll, { passive: true, signal });
    const size = new ResizeObserver(updateScroll);
    size.observe(row);
    const sorted = [...ups].sort((x, y) => Number(this.library.star(y))-Number(this.library.star(x)) || Number(y.fresh) - Number(x.fresh));
    const paint = (list: Up[], empty = '') => {
      row.replaceChildren(...list.map((u) => mk(u.mid, u.name, face(u.face, '', 96), u.fresh)));
      if (!list.length && empty) row.append(h('span', { class: 'fd-ups-empty' }, empty));
      row.scrollLeft = 0;
      updateScroll();
    };
    const input = h('input', { class: 'fd-ups-q', type: 'search', placeholder: '搜索', 'aria-label': '在关注里搜 UP 主' }) as HTMLInputElement;
    let qt = 0, seq = 0, me: BiliId = 0;
    const searchCreators = () => {
      clearTimeout(qt);
      const my = ++seq;
      const q = input.value.trim();
      if (!q) { paint(sorted); return; }
      const current = () => my === seq && !signal.aborted;
      qt = window.setTimeout(async () => {
        try {
          if (!me) me = (await account())?.mid ?? 0;
          if (!current()) return;
          const r = me ? await searchFollowing(me, q) : [];
          if (current()) paint(r, '没找到');
        } catch { if (current()) paint([], '搜索失败'); }
      }, 300);
    };
    input.addEventListener('input', searchCreators, { signal });
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !input.value) return;
      e.stopPropagation(); input.value = ''; searchCreators();
    }, { signal });
    signal.addEventListener('abort', () => { clearTimeout(qt); size.disconnect(); }, { once: true });
    const search = h('label', { class: 'fd-up fd-ups-search', title: '在关注里搜 UP 主' }, h('span', { class: 'fd-up-all' }, icon(ICONS.search)), input);
    row.addEventListener('wheel', (e) => {
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || row.scrollWidth <= row.clientWidth) return;
      const max = row.scrollWidth - row.clientWidth;
      if ((e.deltaY < 0 && row.scrollLeft <= 0) || (e.deltaY > 0 && row.scrollLeft >= max - 1)) return;
      e.preventDefault();
      row.scrollLeft += e.deltaY;
    }, { passive: false });
    paint(sorted);
    this.strip.replaceChildren(all, search, prev, row, next);
  }

  private syncHot(): void {
    if (this.shell.settings.hideHotSearch) {
      this.hotBox?.remove();
      this.hotBox = null;
    } else if (!this.hotBox) void this.renderHot();
  }

  private async renderHot(): Promise<void> {
    const box = h('section', { class: 'fd-card fd-hot' }, h('div', { class: 'fd-card-h' }, h('span', {}, '热搜'), h('b', {}, 'TRENDING')));
    this.hotBox = box;
    this.rightAside.append(box);
    const list = await hotSearch();
    if (this.hotBox !== box || this.lifetime.signal.aborted) return;
    if (!list.length) { box.remove(); this.hotBox = null; return; }
    box.append(h('ol', { class: 'fd-hot-list' }, ...list.slice(0, 10).map((x, i) =>
      h('li', {}, h('a', { href: `https://search.bilibili.com/all?keyword=${encodeURIComponent(x.keyword)}`, ...ext }, h('i', { class: i < 3 ? 'hot' : '' }, String(i + 1).padStart(2, '0')), h('span', {}, x.name))))));
  }

  private setType(t: FeedTab): void {
    if (t === this.type) return;
    this.type = t;
    this.tabs.querySelectorAll<HTMLElement>('.tab').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === t)));
    const u = new URL(location.href);
    if (t === 'all') u.searchParams.delete('tab'); else u.searchParams.set('tab', t);
    history.replaceState(null, '', u);
    this.reload();
  }

  private saveRead(): void {
    if (!this.readKey || this.resume.disabled) return;
    const cards = this.list.querySelectorAll<HTMLElement>('[data-feed-id]:not([data-margin-filtered])');
    const top = this.shell.app.getBoundingClientRect().top + 100;
    for (const card of cards) {
      const rect = card.getBoundingClientRect();
      if (rect.bottom < top || rect.top >= innerHeight) continue;
      const id = card.dataset.feedId!;
      if (id !== this.currentRead) {
        this.currentRead = id;
        this.library.mark(id);
        void chrome.storage.local.set({ [this.readKey]: id }).catch(() => {});
      }
      break;
    }
  }

  private markRead() {
    if (!this.lastRead || this.marker.isConnected) return;
    const card = this.list.querySelector('[data-feed-id="' + CSS.escape(this.lastRead) + '"]:not([data-margin-filtered])');
    card?.before(this.marker);
  }

  private async seekRead() {
    const gen = this.gen;
    this.resume.disabled = true;
    try {
      for (let i = 0; i < 6 && !this.done && !this.marker.isConnected && gen === this.gen; i++) {
        if (this.loading || this.status.firstElementChild) break;
        await this.load();
      }
      if (gen !== this.gen) return;
      if (this.marker.isConnected) this.marker.scrollIntoView({ block: 'center' });
      else toast(this.shell.app, this.done ? '上次的动态已不可见' : '尚未找到，可继续查找');
    } finally { this.resume.disabled = false; }
  }

  private reload(): void {
    if (this.lifetime.signal.aborted) return;
    this.saveRead();
    this.gen++;
    const gen = this.gen;
    this.lastRead = this.currentRead = '';
    this.resume.hidden = true;
    this.readKey = this.meMid && !this.host ? 'margin:feed-read:' + this.meMid + ':' + this.type : '';
    if (this.readKey) void chrome.storage.local.get(this.readKey).then(data => {
      const id = data[this.readKey];
      if (gen !== this.gen || typeof id !== 'string' || !id) return;
      this.lastRead = id; this.resume.hidden = false; this.markRead();
    }).catch(() => {});
    this.updateRequest?.abort();
    this.updateRequest = null;
    this.baseline = '';
    this.setPending(0);
    this.seen.clear(); this.emptyPages = 0; this.offset = ''; this.done = false; this.loading = false;
    this.list.replaceChildren();
    this.status.textContent = '';
    this.load();
  }

  private async load(): Promise<void> {
    if (this.lifetime.signal.aborted || this.loading || this.done || this.status.firstElementChild) return;
    this.loading = true;
    const gen = this.gen;
    const sk = Array.from({ length: this.offset ? 1 : 3 }, () => h('article', { class: 'dy sk' }, h('div', { class: 'line short' }), h('div', { class: 'line' }), h('div', { class: 'line' })));
    this.list.append(...sk);
    try {
      const clientFilter = this.type === 'posts' || (!!this.host && this.type !== 'all');
      const requestType: FeedType = this.host || this.type === 'posts' ? 'all' : this.type;
      const r = await followFeed(requestType, this.offset, this.host, this.lifetime.signal);
      if (gen !== this.gen) return;
      if (!this.offset && !this.host && r.baseline) this.baseline = r.baseline;
      // 动态里转发的视频也按标签过滤：先预热标签，再编译保留条件
      const items = clientFilter ? r.list.filter(d => matchesTab(d, this.type)) : r.list;
      await this.shell.filter.prepare(items.map((d) => d.video?.bvid));
      if (gen !== this.gen) return;
      sk.forEach((n) => n.remove());
      const keep = compileDynFilter(this.shell.settings.filters, cachedTags);
      const shown = items.filter(d => (!d.id || !this.seen.has(d.id)) && keep(d)
        && this.shell.filter.allows(targetOfDyn(d)));
      shown.forEach((d) => {
        if (d.id && this.seen.has(d.id)) return;
        const card = dynCard(d, false, true, () => {
          card.toggleAttribute('data-margin-filtered', !keep(d) || !this.shell.filter.allows(targetOfDyn(d)) || !this.matchesLocalFilter(d));
          this.syncFilterMeta();
        });
        card.toggleAttribute('data-margin-filtered', !this.shell.filter.allows(targetOfDyn(d)) || !this.matchesLocalFilter(d));
        card.dataset.feedId = d.id;
        this.library.attach(card, d);
        if (!this.offset && this.library.star(d) && d.ts * 1000 > Date.now() - 86400000 && !card.hasAttribute('data-margin-filtered')) {
          this.library.notify(this.shell.app, d, this.shell.settings);
        }
        this.list.append(card);
        if (d.id) this.seen.add(d.id);
      });
      this.syncFilterMeta();
      this.markRead();
      this.done = !r.more || !r.offset || r.offset === this.offset;
      this.offset = r.offset;
      this.emptyPages = shown.length ? 0 : this.emptyPages + 1;
      if (!shown.length && !this.done && (clientFilter || this.emptyPages >= 3)) {
        this.status.replaceChildren(h('button', { type: 'button', class: 'ghost', onclick: () => { this.status.replaceChildren(); void this.load(); } }, clientFilter ? `继续查找${TAB_LABEL[this.type]}` : '继续加载'));
        return;
      }
      if (this.done && !this.list.children.length) this.list.append(h('div', { class: 'ms-empty' }, h('p', {}, '这里还空着')));
      else if (this.done) this.status.textContent = '— 到底了 —';
    } catch (e) {
      if (gen !== this.gen) return;
      sk.forEach((n) => n.remove());
      this.status.replaceChildren(`加载失败：${(e as Error).message} `,
        h('button', { type: 'button', class: 'ghost', onclick: () => {
          this.status.replaceChildren(); void this.load();
        } }, '重试'));
    } finally {
      if (gen === this.gen) this.loading = false;
    }
    if (gen === this.gen) {
      cancelAnimationFrame(this.fillFrame);
      this.fillFrame = requestAnimationFrame(() => { if (gen === this.gen) this.fill(); });
    }
  }

  private matchesLocalFilter(d: Dyn): boolean {
    if (!this.library.accepts(d)) return false;
    if (this.hideRepost && d.orig) return false;
    if (this.hideReserve && d.reserve) return false;
    if (this.hideCharging && (d.blocked?.charging || /充电/.test(d.badge || '') || d.orig?.blocked?.charging || /充电/.test(d.orig?.badge || ''))) return false;
    if (this.feedQuery) {
      const hay = [
        d.author, d.title, d.text, d.video?.title, d.article?.title, d.live?.title,
        d.orig?.author, d.orig?.title, d.orig?.text, d.orig?.video?.title,
      ].filter(Boolean).join('\n').toLowerCase();
      if (!hay.includes(this.feedQuery)) return false;
    }
    return true;
  }

  private syncFilterMeta(): void {
    if (!this.filterMeta || !this.filterCount) return;
    const active = this.library.active || this.hideRepost || this.hideReserve || this.hideCharging || !!this.feedQuery;
    if (!active) {
      this.filterMeta.hidden = true;
      return;
    }
    const hiddenCount = this.list ? this.list.querySelectorAll(':scope > .dy:not(.sk)[data-margin-filtered]').length : 0;
    const libTags = this.library.summary();
    const parts = [
      ...libTags,
      hiddenCount > 0 ? `已隐藏 ${hiddenCount} 条` : '已启用筛选',
    ];
    this.filterCount.textContent = parts.join(' · ');
    this.filterMeta.hidden = false;
  }

  private applyLocalFilters(): void {
    const row=this.strip.querySelector('.fd-ups-row');
    row?.querySelectorAll<HTMLElement>('[data-creator-id]').forEach(button=>{
      button.classList.toggle('fd-starred',this.library.star({mid:button.dataset.creatorId!}));
    });
    this.marker.remove();
    const keep = compileDynFilter(this.shell.settings.filters, cachedTags);
    this.list.querySelectorAll<HTMLElement>(':scope > .dy').forEach((card) => {
      const d = dynData.get(card);
      if (!d) return;
      this.library.sync(card, d);
      card.toggleAttribute('data-margin-filtered', !keep(d) || !this.shell.filter.allows(targetOfDyn(d)) || !this.matchesLocalFilter(d));
    });
    this.markRead();
    this.syncFilterMeta();
  }

  /** 哨兵加载完仍在视口附近时 IntersectionObserver 不会再触发，按剩余高度补查 */
  private fill(): void {
    if (this.done || this.loading) return;
    const a = this.shell.app;
    if (a.scrollHeight - a.scrollTop - a.clientHeight < 1400) this.load();
  }
}
