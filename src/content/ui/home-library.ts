import { account, onPersonalDispose } from '../api/account';
import { historyList, type HistItem } from '../api/history';
import type { Video } from '../api/feed';
import { saveSettings, type Settings } from '../../shared/settings';
import { h, fmtDuration, icon, ICONS } from '../dom';
import { libraryDialog } from './library-dialog';
import { toast } from './controls';

export class HomeLibrary {
  readonly el = h('section', { class: 'home-resume', hidden: true, 'aria-label': '继续观看' });
  readonly review = h('button', { class: 'ghost small', type: 'button', hidden: true, onclick: () => this.showHidden() }, '已过滤');
  private watched = new Map<string, HistItem>();
  private repeats = new Map<string,number>();
  private historyScope = '';
  private older: HistItem[] = [];
  private historyUntil = 0;
  private displayed = new Set<string>();
  private ignored = new Set<string>();
  private timer = 0;
  private generation = 0;
  private scope = '';
  private observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const id = (entry.target as HTMLElement).dataset.recommendId;
      this.observer.unobserve(entry.target);
      if (id && this.scope && this.get().reduceRepeats) {
        this.displayed.add(id);
        clearTimeout(this.timer);
        this.timer = window.setTimeout(() => this.persist(), 500);
      }
    }
  });

  constructor(private get: () => Settings, private items: () => Video[], private base: (v: Video) => boolean, private refresh: () => void) {
    const life = new AbortController();
    onPersonalDispose(() => {
      this.generation++; this.scope = ''; clearTimeout(this.timer); life.abort(); this.observer.disconnect();
      this.el.replaceChildren(); this.el.hidden = true; this.watched.clear(); this.repeats.clear(); this.displayed.clear(); this.refresh();
    }, { signal: life.signal });
    window.addEventListener('pagehide', () => this.persist(), { signal: life.signal });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && (get().watchedStyle !== 'off' || get().resumeVideos)) void this.sync();
    }, { signal: life.signal });
  }

  private persist() {
    if (!this.scope || !this.displayed.size || !this.get().reduceRepeats) return;
    const now = Date.now();
    const next = new Map(this.repeats);
    for (const id of this.displayed) { next.delete(id); next.set(id,now); }
    void chrome.storage.local.set({ [this.scope + ':seen']: [...next].filter(([,at])=>now-at<7*86400000).slice(-3000) }).catch(() => {});
  }

  async sync() {
    const g = ++this.generation, s = this.get();
    this.el.hidden = !s.resumeVideos;
    if (!s.resumeVideos && s.watchedStyle === 'off' && !s.reduceRepeats) {
      this.el.replaceChildren(); this.observer.disconnect(); return;
    }
    try {
      const me = await account();
      if (g !== this.generation) return;
      if (!me) {
        this.el.hidden = true; this.el.replaceChildren();
        this.watched.clear(); this.repeats.clear(); this.displayed.clear(); this.scope = '';
        this.refresh(); return;
      }
      const key = 'margin:home-library:' + me.mid;
      const stored = await chrome.storage.local.get([key + ':seen', key + ':ignore']);
      if (g !== this.generation) return;
      if (key !== this.scope) {
        this.displayed.clear(); this.scope = key;
        const strings = (value: unknown) => new Set<string>(Array.isArray(value) ? value.filter(x => typeof x === 'string') : []);
        this.repeats.clear();
        const records = stored[key + ':seen'];
        if (Array.isArray(records)) for (const entry of records) {
          if (typeof entry === 'string') this.repeats.set(entry, Date.now());
          else if (Array.isArray(entry) && typeof entry[0] === 'string' && Number.isFinite(entry[1])) this.repeats.set(entry[0],entry[1]);
        }
        this.ignored = strings(stored[key + ':ignore']);
      }
      const first = s.resumeVideos || s.watchedStyle !== 'off' ? await historyList('archive', null) : null;
      if (g !== this.generation) return;
      const history = first?.list ?? [];
      if (first && s.watchedStyle !== 'off') {
        if (key !== this.historyScope || Date.now() >= this.historyUntil) {
          const extra: HistItem[] = [];
          let cursor = first.cursor;
          for (let i=0; i<4 && cursor; i++) {
            const page = await historyList('archive',cursor).catch(()=>null);
            if (g !== this.generation) return;
            if (!page) break;
            extra.push(...page.list);
            if (page.cursor?.max === cursor.max) break;
            cursor = page.cursor;
          }
          this.older = extra; this.historyScope = key; this.historyUntil = Date.now()+180000;
        }
        history.push(...this.older);
      }
      if (g !== this.generation) return;
      this.watched.clear();
      for (const item of history) {
        const id = item.url.match(/\/video\/(BV[\w]+)/)?.[1];
        if (id && !this.watched.has(id)) this.watched.set(id, item);
      }
      this.render(); this.refresh();
    } catch { if (g === this.generation && !this.watched.size) this.el.hidden = true; }
  }

  private render() {
    const list = [...this.watched].filter(([id,v]) => v.progress > 0 && v.progress < v.duration - 3 && !this.ignored.has(id + ':' + v.viewAt)).slice(0, 5);
    this.el.hidden = !this.get().resumeVideos || !list.length;
    this.el.replaceChildren(h('div', { class: 'lib-head' }, h('strong', {}, '继续观看'),
      h('button', { type: 'button', title: '关闭继续观看', 'aria-label': '关闭继续观看', onclick: () => saveSettings({ resumeVideos: false }) }, icon(ICONS.close))),
    h('div', { class: 'resume-list' }, ...list.map(([id,v]) => {
      const url = new URL(v.url); url.searchParams.set('t', String(Math.floor(v.progress)));
      return h('article', {}, h('a', { href: url.href, target: '_blank', title: v.title },
        h('img', { src: v.cover, alt: '', referrerpolicy: 'no-referrer' }),
        h('progress', { value: v.progress, max: v.duration, 'aria-label': '观看进度' }),
        h('strong', {}, v.title), h('small', {}, '剩余 ' + fmtDuration(v.duration - v.progress))),
        h('button', { title: '移出继续观看', 'aria-label': '移出继续观看', type: 'button', onclick: () => {
          this.ignored.add(id + ':' + v.viewAt);
          void chrome.storage.local.set({ [this.scope + ':ignore']: [...this.ignored].slice(-100) });
          this.render();
        } }, icon(ICONS.close)));
    })));
  }

  private watchedEnough(v:Video) {
    const item = this.watched.get(v.bvid);
    const threshold = this.get().watchedPercent;
    return !!item && (item.progress < 0 || (item.progress > 0 && (!threshold || (item.duration>0 && item.progress*100 >= threshold*item.duration))));
  }

  decorate(card: HTMLElement, v: Video, recommend: boolean) {
    if (recommend && this.get().reduceRepeats) { card.dataset.recommendId = v.bvid; this.observer.observe(card); }
    const item = this.watched.get(v.bvid), mode = this.get().watchedStyle;
    if (!item || mode === 'off' || !item.progress) return;
    card.classList.toggle('watched-dim', mode === 'dim' && this.watchedEnough(v));
    card.querySelector('.cover')?.append(h('progress', { max: Math.max(item.duration, 1), value: item.progress < 0 ? Math.max(item.duration, 1) : item.progress, 'aria-label': '观看进度' }));
  }

  reason(v: Video, recommend: boolean) {
    const s = this.get();
    if (!this.base(v)) return '屏蔽规则';
    if (s.mutedCreators.some(u => u.until > Date.now() && u.mid === String(v.mid))) return '临时屏蔽';
    if (recommend && s.creatorAllow.split(/[,，;；\n]/).some(x=>x.trim() && (x.trim() === v.author || x.trim() === String(v.mid)))) return '';
    if (s.watchedStyle === 'hide' && this.watchedEnough(v)) return '已观看';
    if (recommend && s.reduceRepeats && Date.now() - (this.repeats.get(v.bvid) ?? 0) < s.repeatDays*86400000) return '重复推荐';
    if (recommend && s.filterHype && (v.ad || /震惊[!！]|不看后悔|看完.*惊呆|全网最低价|限时抢购|点击领取|最后一天.*优惠|错过.*后悔/.test(v.title))) return '疑似营销或标题党';
    return '';
  }

  private showHidden() {
    const { body, status } = libraryDialog(this.review, '已过滤的视频');
    for (const u of this.get().mutedCreators) {
      body.append(h('div', { class: 'lib-row' }, h('span', {}, u.name + ' · 至 ' + new Date(u.until).toLocaleDateString()),
        h('button', { onclick: async (e: Event) => {
          const row = (e.currentTarget as HTMLElement).parentElement;
          await saveSettings({ mutedCreators: this.get().mutedCreators.filter(x => x.mid !== u.mid) }); row?.remove();
        } }, '解除屏蔽')));
    }
    for (const v of this.items()) {
      const reason = this.reason(v, true);
      if (reason) body.append(h('div', { class: 'lib-row' }, h('a', { href: 'https://www.bilibili.com/video/' + v.bvid, target: '_blank' }, v.title, h('small', {}, v.author)), reason));
    }
    if (!body.childElementCount) status.textContent = '当前没有过滤记录';
  }

  chooseMute(v: Pick<Video, 'mid' | 'author'>, permanent: () => Promise<void>) {
    const { dialog, tools } = libraryDialog(this.review, '屏蔽 ' + v.author);
    for (const days of [7, 30, 0]) tools.append(h('button', { type: 'button', disabled: !!days && !Number(v.mid), onclick: async () => {
      dialog.close();
      if (!days) return permanent();
      const mid = String(v.mid);
      const others = this.get().mutedCreators.filter(u => u.mid !== mid);
      await saveSettings({ mutedCreators: [...others, { mid, name: v.author, until: Date.now() + days * 86400000 }] });
      toast(this.el.closest('.app') as HTMLElement, '已在首页屏蔽 ' + days + ' 天');
    } }, days ? days + ' 天' : '永久屏蔽'));
  }
}
