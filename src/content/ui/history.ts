/**
 * History page HistoryApp: day-grouped timeline (plus a grid view close to the native site), with category filtering,
 * keyword search, pause recording, single-item delete and clear all; dynamically exported by pages/history.ts per route.
 */
import { type BiliId } from '../../shared/json';
import { parseVideoUrl } from '../../shared/video-modal';
import type { Settings } from '../../shared/settings';
import { openBili } from '../navigation';
import { nav } from '../api/http';
import { clearHistory, deleteHistory, historyList, historyPaused, historySearch, setHistoryPaused, type Cursor, type HistItem, type HistKind } from '../api/history';
import { bvidFromHref } from '../tags';
import { onPersonalDispose } from '../api/account';
import { dayBucket, fmtDuration, h, icon, ICONS } from '../dom';
import { segmented, toast } from './controls';
import { PageShell } from './shell';
import { cardPlayButton } from './card-play';
import { setCardMenuMeta } from './card-menu';
import { targetOfHistory } from '../filter-targets';

const KINDS: [HistKind, string][] = [['all', '全部'], ['archive', '视频'], ['live', '直播'], ['article', '专栏']];
const KIND_LABEL: Record<string, string> = { archive: 'VIDEO', pgc: 'BANGUMI', live: 'LIVE', article: 'ARTICLE', 'article-list': 'ARTICLE', cheese: 'COURSE' };
const ext = { target: '_blank', rel: 'noopener' };
const img = (src: string, w: number, hh: number) => h('img', { src: src ? `${src}@${w}w_${hh}h_1c.webp` : '', alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' });
const clock = (ts: number) => { const d = new Date(ts * 1000); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const histData = new WeakMap<Element, HistItem>();
const isHistDone = (it: HistItem): boolean => it.progress === -1 || (it.duration > 0 && it.progress >= it.duration - 3);

/**
 * 历史记录：21st「Activity Timeline」(olewandowski1, 28340) 的结构——按天分组的分隔标签，
 * 每组一条竖向细轨，条目挂在轨上（时间 · 圆点 · 内容）。卡片沿用首页 / 空间列表的封面 + 衬线标题。
 */
export class HistoryApp {
  readonly shell: PageShell;
  private kind: HistKind = 'all';
  private keyword = '';
  private unfinishedOnly = false;
  private progress = '';
  private since = 0;
  private readonly repeats = new Map<string,number>();
  private batchMode = false;
  private selected = new Set<HTMLElement>();
  private lastCheckedRow: HTMLElement | null = null;
  private wrap!: HTMLElement;
  private batchBar!: HTMLElement;
  private batchCount!: HTMLElement;
  private batchDelBtn!: HTMLButtonElement;
  private batchBtn!: HTMLButtonElement;
  private cursor: Cursor | null = null;
  private page = 1;
  private done = false;
  private loading = false;
  private gen = 0;
  private bucket = '';
  private group: HTMLElement | null = null;
  private list!: HTMLElement;
  private status!: HTMLElement;
  private sentinel!: HTMLElement;
  private count!: HTMLElement;
  private total = 0;
  private readonly lifetime = new AbortController();

  constructor(settings: Settings) {
    this.shell = new PageShell(settings, 'hist');
    const dispose = () => { this.gen++; this.lifetime.abort(); };
    const signal = this.lifetime.signal;
    onPersonalDispose(dispose, { once: true, signal });
    addEventListener('pagehide', e => { if (!e.persisted) dispose(); }, { signal });
    this.render();
  }

  update(s: Settings): void { if (!this.lifetime.signal.aborted) this.shell.update(s); }

  private render(): void {
    const s = this.shell;
    const signal = this.lifetime.signal;
    let recorded = true, savedByUser = false;
    const rec = h('button', { class: 'hi-rec', type: 'button', role: 'switch', 'aria-checked': 'true' }, h('i'), h('span', {}, '记录历史'));
    rec.addEventListener('click', async () => {
      if (rec.disabled || signal.aborted) return;
      const on = !recorded;
      rec.disabled = true;
      rec.setAttribute('aria-checked', String(on));
      try {
        await setHistoryPaused(!on);
        recorded = on;
        savedByUser = true;
        if (!signal.aborted) toast(s.app, on ? '已恢复记录观看历史' : '已暂停记录，之后看的视频不会出现在这里');
      } catch (e) {
        if (!signal.aborted) toast(s.app, `操作失败：${(e as Error).message}`);
      } finally {
        rec.setAttribute('aria-checked', String(recorded));
        rec.disabled = false;
      }
    }, { signal });
    historyPaused().then((paused) => {
      if (savedByUser || signal.aborted) return;
      recorded = !paused;
      if (!rec.disabled) rec.setAttribute('aria-checked', String(recorded));
    }).catch(() => { /* 未登录 */ });

    const input = h('input', { class: 'hi-input', type: 'search', placeholder: '搜索标题或 UP 主', enterkeyhint: 'search' });
    let t = 0;
    input.addEventListener('input', () => { clearTimeout(t); t = window.setTimeout(() => { this.keyword = input.value.trim(); this.reload(); }, 350); }, { signal });
    const search = h('label', { class: 'hi-search' }, icon(ICONS.search), input);

    const clear = h('button', { class: 'ghost small', type: 'button' }, '清空历史');
    clear.addEventListener('click', async () => {
      if (clear.disabled || signal.aborted || !confirm('清空全部观看历史？\n清空后无法恢复。')) return;
      clear.disabled = true;
      try {
        await clearHistory();
        if (!signal.aborted) { this.reload(); toast(s.app, '历史记录已清空'); }
      } catch (e) { if (!signal.aborted) toast(s.app, `清空失败：${(e as Error).message}`); }
      finally { clear.disabled = false; }
    }, { signal });
    this.batchBtn = h('button', { class: 'ghost small hi-batch-btn', type: 'button', 'aria-pressed': 'false' }, '批量管理') as HTMLButtonElement;
    this.batchBtn.addEventListener('click', () => this.setBatchMode(!this.batchMode), { signal });

    this.count = h('span', {});
    const seg = segmented<HistKind>(KINDS, this.kind, (v) => { this.kind = v; this.reload(); });
    const head = h('header', { class: 'hi-head' },
      h('div', {},
        h('div', { class: 'eyebrow' }, h('span', { class: 'en' }, 'History'), this.count),
        h('h1', { class: 'hi-h1' }, '历史记录')),
      h('div', { class: 'hi-tools' }, rec, this.batchBtn, clear));
    // #2：除时间线外加一个「网格」模式，接近 B 站原版排版，一屏看得更多；记在本机
    const DKEY = 'margin:hist-view';
    const wrap = this.wrap = h('div', { class: 'hs' });
    const applyView = (v: string) => wrap.classList.toggle('dense', v === 'grid');
    const view = segmented<string>([['line', '时间线'], ['grid', '网格']], localStorage.getItem(DKEY) || 'line', (v) => { localStorage.setItem(DKEY, v); applyView(v); });
    applyView(localStorage.getItem(DKEY) || 'line');
    const unfinishedBtn = h('button', {
      type: 'button', class: 'hi-unfinished', 'aria-pressed': 'false',
      title: '仅显示未看完的记录',
      onclick: () => {
        this.unfinishedOnly = !this.unfinishedOnly;
        unfinishedBtn.setAttribute('aria-pressed', String(this.unfinishedOnly));
        this.applyFilters();
      },
    }, '仅看未看完');
    this.batchCount = h('span', { class: 'hi-batch-count' }, '已选 0 条');
    const selectAllBtn = h('button', { type: 'button', class: 'ghost small', onclick: () => this.toggleSelectVisible(true) }, '全选当前');
    const clearSelBtn = h('button', { type: 'button', class: 'ghost small', onclick: () => this.toggleSelectVisible(false) }, '取消全选');
    this.batchDelBtn = h('button', { type: 'button', class: 'ghost small danger', disabled: true, onclick: () => { void this.deleteSelected(); } }, '删除选中') as HTMLButtonElement;
    const doneBatchBtn = h('button', { type: 'button', class: 'ghost small', onclick: () => this.setBatchMode(false) }, '完成');
    this.batchBar = h('div', { class: 'hi-batch-bar', hidden: true, role: 'region', 'aria-label': '批量管理历史记录' },
      this.batchCount,
      h('div', { class: 'hi-batch-acts' }, selectAllBtn, clearSelBtn, this.batchDelBtn, doneBatchBtn));
    const bar = h('div', { class: 'hi-bar' }, seg, h('div', { class: 'hi-bar-r' }, unfinishedBtn, view, search));
    const period = h('select',{'aria-label':'观看日期'}, new Option('全部日期','0'),new Option('今天','1'),
      new Option('近 7 天','7'),new Option('近 30 天','30'));
    const progress = h('select',{'aria-label':'观看进度与次数'},new Option('全部进度',''),
      new Option('进度不足 50%','partial'),new Option('已看过半','half'),new Option('已看完','done'),
      new Option('重复观看（已加载）','repeat'));
    period.onchange = progress.onchange = () => {
      const date = new Date();
      date.setDate(date.getDate()+1-Number(period.value));
      this.since = Number(period.value) ? date.setHours(0,0,0,0)/1000 : 0;
      this.progress = progress.value;
      if(this.progress==='done') { this.unfinishedOnly=false; unfinishedBtn.setAttribute('aria-pressed','false'); }
      this.applyFilters();
    };
    this.list = h('div', { class: 'hi-list' });
    this.status = h('div', { class: 'status' });
    this.sentinel = h('div', { class: 'sentinel' });
    wrap.append(head, bar, h('div',{class:'lib-tools hi-conditions'},period,progress), this.batchBar, this.list, this.status, this.sentinel);
    s.main.append(wrap);
    const pages = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) void this.load(); }, { root: s.app, rootMargin: '900px 0px' });
    pages.observe(this.sentinel);
    const stopFilter = this.shell.filter.onChange(() => this.applyFilters());
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !this.batchMode || e.defaultPrevented || e.isComposing) return;
      const t = e.composedPath()[0];
      if (t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (s.app.classList.contains('sheeted') || s.app.querySelector('.sheet-layer[data-open="true"], .cp[data-open="true"], .sh-layer[data-open="true"], .vm-layer[data-state="open"], .dw:not([hidden]), .lb')) return;
      e.preventDefault();
      this.setBatchMode(false);
    }, { signal });
    signal.addEventListener('abort', () => { clearTimeout(t); pages.disconnect(); stopFilter(); }, { once: true });

    nav().then((n) => {
      if (signal.aborted) return;
      if (!n?.isLogin) {
        this.done = true;
        this.list.replaceChildren(h('div', { class: 'ms-empty' }, h('p', {}, '登录后查看观看历史'), h('a', { class: 'sp-follow', href: 'https://passport.bilibili.com/login', ...ext }, '去登录')));
        return;
      }
      this.load();
    }).catch(() => this.load());
  }

  private reload(): void {
    this.repeats.clear();
    if (this.lifetime.signal.aborted) return;
    this.gen++;
    this.selected.clear();
    this.lastCheckedRow = null;
    this.syncBatchUi();
    this.cursor = null; this.page = 1; this.done = false; this.loading = false;
    this.bucket = ''; this.group = null; this.total = 0; this.count.textContent = '';
    this.list.replaceChildren();
    this.status.textContent = '';
    this.load();
  }

  private setBatchMode(on: boolean): void {
    this.batchMode = on;
    this.wrap.classList.toggle('batch', on);
    this.batchBar.hidden = !on;
    this.batchBtn.setAttribute('aria-pressed', String(on));
    if (!on) {
      this.lastCheckedRow = null;
      this.toggleSelectVisible(false);
    }
    this.syncBatchUi();
  }

  private syncBatchUi(): void {
    for (const row of [...this.selected]) if (!row.isConnected) this.selected.delete(row);
    const n = this.selected.size;
    this.batchCount.textContent = `已选 ${n} 条`;
    this.batchDelBtn.disabled = n === 0;
    this.batchDelBtn.textContent = n ? `删除选中 (${n})` : '删除选中';
  }

  private setRowSelected(li: HTMLElement, checked: boolean): void {
    const it = histData.get(li);
    if (!it?.kid) return;
    if (checked) this.selected.add(li);
    else this.selected.delete(li);
    li.toggleAttribute('data-selected', checked);
    const cb = li.querySelector<HTMLInputElement>('.hi-pick-in');
    if (cb) cb.checked = checked;
  }

  private selectRowWithRange(li: HTMLElement, checked: boolean, shiftKey: boolean): void {
    if (shiftKey && this.lastCheckedRow && this.lastCheckedRow.isConnected) {
      const rows = [...this.list.querySelectorAll<HTMLElement>('.hi-row:not(.sk):not([data-margin-filtered])')]
        .filter(r => !r.hidden && !!histData.get(r)?.kid);
      const a = rows.indexOf(this.lastCheckedRow);
      const b = rows.indexOf(li);
      if (a >= 0 && b >= 0) {
        const [lo, hi] = a <= b ? [a, b] : [b, a];
        for (let i = lo; i <= hi; i++) this.setRowSelected(rows[i], checked);
        this.lastCheckedRow = li;
        this.syncBatchUi();
        return;
      }
    }
    this.setRowSelected(li, checked);
    this.lastCheckedRow = li;
    this.syncBatchUi();
  }

  private toggleSelectVisible(checked: boolean, scope: ParentNode = this.list): void {
    scope.querySelectorAll<HTMLElement>('.hi-row:not(.sk):not([data-margin-filtered])').forEach(li => {
      if (!li.hidden) this.setRowSelected(li, checked);
    });
    this.syncBatchUi();
  }

  private detachRow(li: HTMLElement): void {
    this.selected.delete(li);
    const g = li.parentElement;
    li.remove();
    if (g && !g.children.length) {
      g.previousElementSibling?.remove();
      g.remove();
      if (g === this.group) { this.group = null; this.bucket = ''; }
    }
    if (!this.list.querySelector('.hi-row:not(.sk)')) {
      if (this.done) {
        this.status.textContent = '';
        this.list.replaceChildren(h('div', { class: 'ms-empty' }, h('p', {}, this.keyword ? `没有找到「${this.keyword}」` : '这里还空着')));
      } else if (this.sentinel.getBoundingClientRect().top < innerHeight + 900) {
        void this.load();
      }
    }
  }

  private async deleteSelected(): Promise<void> {
    const targets = [...this.selected].filter(li => li.isConnected && histData.get(li)?.kid);
    if (!targets.length) return;
    if (!confirm(`删除选中的 ${targets.length} 条观看历史？`)) return;
    const gen = this.gen;
    this.batchDelBtn.disabled = true;
    this.batchDelBtn.textContent = '删除中…';
    let removed = 0, failed = 0;
    const queue = [...targets];
    const worker = async () => {
      while (queue.length && gen === this.gen) {
        const li = queue.shift()!;
        const it = histData.get(li);
        if (!it?.kid) continue;
        li.classList.add('out');
        try {
          await deleteHistory(it.kid);
          if (gen !== this.gen) return;
          removed++;
          this.total = Math.max(0, this.total - 1);
          this.detachRow(li);
        } catch {
          failed++;
          li.classList.remove('out');
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, targets.length) }, worker));
    if (gen !== this.gen) return;
    this.updateCount();
    this.syncBatchUi();
    if (failed) toast(this.shell.app, `已删除 ${removed} 条，${failed} 条删除失败`);
    else toast(this.shell.app, `已删除 ${removed} 条历史记录`);
  }

  private updateCount(): void {
    this.count.textContent = this.total ? (this.done ? `${this.total} 条` : `${this.total}+ 条`) : '';
  }

  private async load(): Promise<void> {
    if (this.lifetime.signal.aborted || this.loading || this.done) return;
    this.loading = true;
    const gen = this.gen;
    const sk = Array.from({ length: this.total ? 2 : 5 }, () => h('div', { class: 'hi-row sk' }, h('span', { class: 'hi-time' }), h('i', { class: 'hi-dot' }), h('div', { class: 'hi-card' }, h('span', { class: 'hi-cover' }), h('div', {}, h('div', { class: 'line' }), h('div', { class: 'line short' })))));
    this.list.append(...sk);
    try {
      let items: HistItem[];
      if (this.keyword) {
        const r = await historySearch(this.keyword, this.page);
        if (gen !== this.gen) return;
        items = r.list; this.page++; this.done = !r.more;
      } else {
        const r = await historyList(this.kind, this.cursor);
        if (gen !== this.gen) return;
        items = r.list; this.cursor = r.cursor; this.done = !r.cursor;
      }
      // 关键词也要能命中视频标签：先预热这批记录的标签
      await this.shell.filter.prepare(items.map((it) => bvidFromHref(it.url)));
      if (gen !== this.gen) return;
      sk.forEach((n) => n.remove());
      for (const it of items) {
        const id = bvidFromHref(it.url) || it.url;
        this.repeats.set(id,(this.repeats.get(id) || 0)+1);
        this.add(it);
      }
      if (this.progress==='repeat') this.applyFilters();
      this.syncGroupVisibility();
      this.total += items.length;
      this.updateCount();
      if (!this.total) this.list.append(h('div', { class: 'ms-empty' }, h('p', {}, this.keyword ? `没有找到「${this.keyword}」` : '这里还空着')));
      else if (this.done) this.status.textContent = '— 到底了 —';
    } catch (e) {
      if (gen !== this.gen) return;
      sk.forEach((n) => n.remove());
      this.done = true;
      this.status.replaceChildren(h('span', {}, `加载失败：${(e as Error).message}`));
    } finally {
      if (gen === this.gen) this.loading = false;
    }
  }

  private add(it: HistItem): void {
    const b = dayBucket(it.viewAt, true);
    if (b !== this.bucket || !this.group?.isConnected) {
      this.bucket = b;
      const group = h('ol', { class: 'hi-group' });
      this.group = group;
      const dayPick = h('button', {
        type: 'button', class: 'hi-day-pick',
        onclick: () => {
          const rows = [...group.querySelectorAll<HTMLElement>('.hi-row:not(.sk):not([data-margin-filtered])')];
          const allChecked = rows.length > 0 && rows.every(r => this.selected.has(r));
          this.toggleSelectVisible(!allChecked, group);
        },
      }, '全选当天');
      this.list.append(h('div', { class: 'ms-day hi-day' }, h('span', {}, b), dayPick), group);
    }
    this.group.append(this.row(it));
  }

  private row(it: HistItem): HTMLElement {
    const done = isHistDone(it);
    const pct = it.duration > 0 ? (done ? 100 : Math.max(2, Math.min(100, (it.progress / it.duration) * 100))) : 0;
    const prog = it.kind === 'live' ? (it.live ? '直播中' : '已下播')
      : it.duration ? (done ? '已看完' : `看到 ${fmtDuration(Math.max(0, it.progress))} / ${fmtDuration(it.duration)}`) : '';
    const cover = h('span', { class: 'hi-cover' }, img(it.cover, 320, 180),
      it.duration && it.kind !== 'live' ? h('span', { class: 'dur' }, fmtDuration(it.duration)) : null,
      it.live ? h('span', { class: 'hi-live' }, 'LIVE') : null,
      pct ? h('span', { class: 'hi-prog' }, h('i', { style: `width:${pct}%` })) : null);
    const del = h('button', { class: 'hi-del', type: 'button', 'aria-label': '删除这条记录', title: '删除这条记录' }, icon(ICONS.close)) as HTMLButtonElement;
    const video = it.kind === 'archive' ? parseVideoUrl(it.url) : null;
    const target = video ? { ...video, title: it.title, t: video.t || (done ? 0 : Math.max(0, Math.floor(it.progress))) } : null;
    const media = h('div', { class: 'hi-media' }, h('a', { class: 'hi-card', href: it.url, ...ext },
      cover,
      h('span', { class: 'hi-body' },
        h('span', { class: 'hi-title' }, it.title),
        h('span', { class: 'hi-meta' },
          it.face ? h('img', { class: 'hi-face', src: `${it.face}@48w_48h_1c.webp`, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }) : null,
          upLink(it.author, it.mid),
          it.badge ? h('span', { class: 'hi-badge' }, it.badge) : null),
        h('span', { class: 'hi-note' }, h('span', { class: 'hi-kind' }, KIND_LABEL[it.kind] ?? it.kind.toUpperCase()), h('span', {}, it.device), prog ? h('span', {}, prog) : null))),
      target ? cardPlayButton(target) : null);
    if (target) setCardMenuMeta(media, { ...target, author: it.author, mid: it.mid });
    const pickInput = h('input', {
      type: 'checkbox', class: 'hi-pick-in', 'aria-label': `选择「${it.title}」`,
      disabled: !it.kid,
    }) as HTMLInputElement;
    const pick = h('label', { class: 'hi-pick', onclick: (e: Event) => e.stopPropagation() }, pickInput);
    const li = h('li', { class: 'hi-row' },
      pick,
      h('time', { class: 'hi-time' }, clock(it.viewAt)),
      h('i', { class: 'hi-dot' }),
      media,
      del);
    let pickShift = false;
    pickInput.addEventListener('click', (e) => { pickShift = (e as MouseEvent).shiftKey; });
    pickInput.addEventListener('change', () => {
      const shift = pickShift;
      pickShift = false;
      this.selectRowWithRange(li, pickInput.checked, shift);
    });
    media.addEventListener('click', (e) => {
      if (!this.batchMode || !it.kid) return;
      e.preventDefault();
      e.stopPropagation();
      this.selectRowWithRange(li, !this.selected.has(li), e.shiftKey);
    }, true);
    del.disabled = !it.kid;
    del.addEventListener('click', async (e) => {
      e.preventDefault();
      if (del.disabled) return;
      const gen = this.gen;
      del.disabled = true;
      li.classList.add('out');
      try {
        await deleteHistory(it.kid);
        if (gen !== this.gen) return;
        this.total = Math.max(0, this.total - 1);
        this.updateCount();
        setTimeout(() => {
          if (gen !== this.gen) return;
          this.detachRow(li);
          this.syncBatchUi();
        }, 260);
      } catch (err) {
        if (gen !== this.gen) return;
        del.disabled = false;
        li.classList.remove('out');
        toast(this.shell.app, `删除失败：${(err as Error).message}`);
      }
    });
    histData.set(li, it);
    li.toggleAttribute('data-margin-filtered', !this.allowsRow(it));
    return li;
  }

  private allowsRow(it: HistItem): boolean {
    if (it.viewAt < this.since || (this.unfinishedOnly && isHistDone(it))) return false;
    if (this.progress==='done' && !isHistDone(it)) return false;
    if (this.progress==='partial' && (it.duration<=0 || isHistDone(it) || it.progress>=it.duration/2)) return false;
    if (this.progress==='half' && (it.duration<=0 || isHistDone(it) || it.progress<it.duration/2)) return false;
    if (this.progress==='repeat' && (this.repeats.get(bvidFromHref(it.url)||it.url) || 0)<2) return false;
    return this.shell.filter.allows(targetOfHistory(it));
  }

  /** 隐藏所有条目均被屏蔽的日期分组 */
  private syncGroupVisibility(): void {
    this.list.querySelectorAll<HTMLElement>('.hi-group').forEach((group) => {
      const hide = !group.querySelector('.hi-row:not([data-margin-filtered])');
      group.hidden = hide;
      const day = group.previousElementSibling;
      if (day?.classList.contains('hi-day')) (day as HTMLElement).hidden = hide;
    });
  }

  /** 标记命中屏蔽词 / 仅看未看完的记录，并藏掉没有可见行的日期分组 */
  private applyFilters(): void {
    const gen = this.gen;
    const filter = this.shell.filter;
    const items = [...this.list.querySelectorAll<HTMLElement>('.hi-row')]
      .map((li) => histData.get(li))
      .filter((it): it is HistItem => !!it);
    void filter.prepare(items.map((it) => bvidFromHref(it.url))).then(() => {
      if (gen !== this.gen) return;
      this.list.querySelectorAll<HTMLElement>('.hi-row').forEach((li) => {
        const it = histData.get(li);
        if (it) {
          const hide = !this.allowsRow(it);
          li.toggleAttribute('data-margin-filtered', hide);
          if (hide && this.selected.has(li)) this.setRowSelected(li,false);
        }
      });
      this.syncGroupVisibility();
    });
  }
}

/** 卡片本身是链接，UP 主名不能再嵌一个 <a>；做成可聚焦的 role=link，点了去空间（#2） */
function upLink(name: string, mid: BiliId): HTMLElement {
  const el = h('span', { class: `hi-up${mid ? ' link' : ''}` }, name || ' ');
  if (!mid) return el;
  el.setAttribute('role', 'link');
  el.tabIndex = 0;
  el.title = `${name} 的个人空间`;
  const go = (e: Event) => { e.preventDefault(); e.stopPropagation(); openBili(`https://space.bilibili.com/${mid}`, '_blank', 'noopener', e instanceof MouseEvent || e instanceof KeyboardEvent ? e : undefined); };
  el.addEventListener('click', go);
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(e); });
  return el;
}
