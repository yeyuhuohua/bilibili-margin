/**
 * Glass drawer container (Watch Later): native port of the 21st "Drawer" spring slide-out + fling-to-close header;
 * created by shell.ts / watch.ts / space-hooks.ts, animation and gesture parameters in the block comment below.
 */
import { removeViewedWatchLater, removeWatchLater, watchLater, type LaterItem } from '../api/search';
import { toast } from './controls';
import { onPersonalDispose } from '../api/account';
import { fmtAgo, fmtDuration, h, icon, ICONS } from '../dom';
import { uiReducedMotion as reducedMotion } from '../motion';
import type { FilterRuntime } from '../filter-runtime';
import { containModalFocus } from './modal-focus';
import { targetOfLater } from '../filter-targets';
import { openVideoModal } from './video-modal';
import { PLAY_HERE } from './card-play';

const isLaterDone = (it: LaterItem): boolean => it.progress === -1 || (it.duration > 0 && it.progress >= it.duration - 3);
const remaining = (it: LaterItem) => isLaterDone(it) ? 0 : Math.max(0, it.duration - Math.max(0, it.progress));

/**
 * 侧边抽屉：21st「Drawer」（ddoemonn）的原生移植。
 * 保留原版：右侧滑出，弹簧（stiffness 150 / damping 27 / mass 1），遮罩透明度跟随抽屉位置，
 * 拖动头部可甩出关闭（超过 38% 宽度或速度够快），Esc / 点遮罩关闭，打开时锁滚动、聚焦、关闭后还焦点。
 * 内容是 B 站「稍后再看」。
 */
const WIDTH = 400;

export interface Drawer { el: HTMLElement; open: () => void; close: () => void; refresh: () => void }

export function createLaterDrawer(toastRoot: () => HTMLElement, filter?: FilterRuntime): Drawer {
  const count = h('span', { class: 'dw-count' });
  const sub = h('p', { class: 'dw-sub' }, '加进来的视频都在这里');
  const body = h('div', { class: 'dw-body' });
  const closeBtn = h('button', { type: 'button', class: 'dw-close', 'aria-label': '关闭', title: '关闭 (Esc)' }, icon(ICONS.close));
  const head = h('div', { class: 'dw-head' }, h('div', { class: 'dw-grip', 'aria-hidden': 'true' }), h('div', { class: 'dw-ht' }, h('h2', {}, '稍后再看', count), sub), closeBtn);
  const searchInput = h('input', {
    type: 'search', class: 'dw-search-in', placeholder: '搜索标题或 UP 主',
    'aria-label': '搜索稍后再看', autocomplete: 'off', spellcheck: 'false',
  }) as HTMLInputElement;
  const searchBox = h('label', { class: 'dw-search' }, icon(ICONS.search), searchInput);
  const creator = h('select', { 'aria-label': '按 UP 主筛选' }) as HTMLSelectElement;
  const grouped = h('input', { type: 'checkbox' }) as HTMLInputElement;
  const sort = h('select', { 'aria-label': '按剩余时长排序' },
    h('option', { value: '' }, '添加顺序'), h('option', { value: 'asc' }, '剩余最短'), h('option', { value: 'desc' }, '剩余最长'));
  const budget = h('select',{'aria-label':'可用观看时间'},h('option',{value:0},'不限时长'),
    ...[15,30,60].map(n=>h('option',{value:n},n+' 分钟内')));
  budget.onchange = sort.onchange = () => { body.scrollTop = 0; if (raw) renderNow(raw); };
  const unfinishedOnly = h('input', { type: 'checkbox' }) as HTMLInputElement;
  const tools = h('div', { class: 'dw-tools', hidden: true },
    searchBox,
    h('div', { class: 'dw-tools-row' },
      creator,
      h('label', {}, grouped, '按 UP 主分组'),
      h('label', {}, unfinishedOnly, '仅看未看完'), sort, budget));
  let searchQuery = '';
  let visibleItems: LaterItem[] = [];
  let lastRandomBvid = '';
  searchInput.addEventListener('input', () => {
    searchQuery = searchInput.value.trim().toLowerCase();
    body.scrollTop = 0;
    if (raw) renderNow(raw);
  });
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && searchInput.value) {
      e.preventDefault();
      e.stopPropagation();
      searchInput.value = '';
      searchQuery = '';
      if (raw) renderNow(raw);
    }
  });
  creator.addEventListener('change', () => { body.scrollTop = 0; if (raw) renderNow(raw); });
  grouped.addEventListener('change', () => { body.scrollTop = 0; if (raw) renderNow(raw); });
  unfinishedOnly.addEventListener('change', () => { body.scrollTop = 0; if (raw) renderNow(raw); });
  const randomBtn = h('button', {
    type: 'button', class: 'ghost small dw-random', hidden: true, title: '从当前列表中随机挑一个视频播放',
    onclick: () => {
      if (!visibleItems.length) return;
      const pool = visibleItems.length > 1 ? visibleItems.filter(it => it.bvid !== lastRandomBvid) : visibleItems;
      const pick = pool[Math.floor(Math.random() * pool.length)] ?? visibleItems[0];
      lastRandomBvid = pick.bvid;
      const done = isLaterDone(pick);
      close();
      if (!openVideoModal({ bvid: pick.bvid, title: pick.title, t: done ? 0 : Math.max(0, Math.floor(pick.progress)) }, randomBtn)) {
        window.open(`https://www.bilibili.com/list/watchlater?bvid=${pick.bvid}&margin_resume=1`, '_blank', 'noopener');
      }
    },
  }, '随机看一个') as HTMLButtonElement;
  const clearViewed = h('button', { type: 'button', class: 'ghost small dw-clear-viewed', hidden: true }, '清理已看完') as HTMLButtonElement;
  clearViewed.addEventListener('click', async () => {
    if (clearViewed.disabled || !raw) return;
    const viewedCount = raw.filter(isLaterDone).length;
    if (!viewedCount) return;
    if (!confirm(`移出稍后再看中 ${viewedCount} 个已看完的视频？`)) return;
    clearViewed.disabled = true;
    try {
      const ok = await removeViewedWatchLater();
      if (!ok) throw new Error();
      generation++;
      raw = raw.filter(it => !isLaterDone(it));
      render(raw);
      toast(toastRoot(), `已清理 ${viewedCount} 个已看完的视频`);
    } catch {
      toast(toastRoot(), '清理失败，请稍后再试');
    } finally {
      clearViewed.disabled = false;
    }
  });
  const foot = h('div', { class: 'dw-foot' },
    clearViewed,
    randomBtn,
    h('a', { class: 'ghost', href: 'https://www.bilibili.com/watchlater/#/list', target: '_blank', rel: 'noopener' }, icon(ICONS.arrow), h('span', {}, '在 B 站打开完整列表')));
  const panel = h('aside', { class: 'dw-panel', role: 'dialog', 'aria-modal': 'true', 'aria-label': '稍后再看', tabindex: '-1', style: `width:${WIDTH}px` }, head, tools, body, foot);
  const scrim = h('div', { class: 'dw-scrim' });
  const el = h('div', { class: 'dw', hidden: '' }, scrim, panel);

  const away = WIDTH + 24;
  let x = away, v = 0, target = away, raf = 0, isOpen = false;
  let stopFocus: (() => void) | null = null;
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const reduced = reducedMotion;
  const paint = () => {
    panel.style.transform = `translateX(${x}px)`;
    scrim.style.opacity = String(1 - Math.min(1, Math.abs(x) / WIDTH));
  };
  // 弹簧积分（半隐式欧拉，固定 1/120s 子步）
  const step = (t0: number) => {
    let last = t0;
    const tick = (t: number) => {
      let dt = Math.min(0.05, (t - last) / 1000); last = t;
      while (dt > 0) {
        const s = Math.min(dt, 1 / 120); dt -= s;
        const a = (-150 * (x - target) - 27 * v) / 1;
        v += a * s; x += v * s;
      }
      paint();
      if (Math.abs(x - target) < (isOpen ? 0.3 : 1) && Math.abs(v) < (isOpen ? 0.3 : 8)) { x = target; v = 0; paint(); raf = 0; if (!isOpen) el.hidden = true; return; }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  };
  const glide = (to: number) => {
    target = to;
    if (reduced()) { x = to; v = 0; paint(); if (!isOpen) el.hidden = true; return; }
    if (!raf) step(performance.now());
  };

  let raw: LaterItem[] | null = null;
  let generation = 0;
  function render(list: LaterItem[] | null): void {
    if (list === null) {
      tools.hidden = true;
      clearViewed.hidden = true;
      randomBtn.hidden = true;
      visibleItems = [];
      count.textContent = '';
      sub.textContent = '登录 B 站后可以看到你的稍后再看';
      body.replaceChildren(h('div', { class: 'dw-empty' }, icon(ICONS.later), h('p', {}, '还没登录'), h('a', { class: 'ghost', href: 'https://passport.bilibili.com/login', target: '_blank', rel: 'noopener' }, '去登录')));
      return;
    }
    const f = filter;
    if (f) {
      // 关键词也要能命中视频标签：先预热标签（没有关键词时立即返回）
      void f.prepare(list.map((it) => it.bvid)).then(() => { if (raw === list) renderNow(list); });
      return;
    }
    renderNow(list);
  }
  function renderNow(list: LaterItem[]): void {
    const shown = filter ? list.filter((it) => filter.allows(targetOfLater(it))) : list;
    const viewedCount = list.filter(isLaterDone).length;
    clearViewed.hidden = viewedCount === 0;
    clearViewed.textContent = viewedCount ? `清理已看完 (${viewedCount})` : '清理已看完';
    const groups = new Map<string, { name: string; items: LaterItem[] }>();
    for (const item of shown) {
      const key = item.mid && item.mid !== '0' ? String(item.mid) : `name:${item.author}`;
      let group = groups.get(key);
      if (!group) {
        group = { name: item.author || '未知 UP 主', items: [] };
        groups.set(key, group);
      }
      group.items.push(item);
    }
    const selected = creator.value;
    const names = new Set<string>();
    const repeated = new Set<string>();
    for (const group of groups.values()) {
      if (names.has(group.name)) repeated.add(group.name);
      names.add(group.name);
    }
    creator.replaceChildren(h('option', { value: '' }, '全部 UP 主'), ...[...groups].map(([key, group]) =>
      h('option', { value: key }, `${group.name}${repeated.has(group.name) ? ` · UID ${key}` : ''}（${group.items.length}）`)));
    creator.value = groups.has(selected) ? selected : '';
    const byCreator = groups.get(creator.value)?.items ?? shown;
    const byStatus = unfinishedOnly.checked ? byCreator.filter(it => !isLaterDone(it)) : byCreator;
    let visible = searchQuery
      ? byStatus.filter(it => it.title.toLowerCase().includes(searchQuery) || it.author.toLowerCase().includes(searchQuery) || it.bvid.toLowerCase().includes(searchQuery))
      : byStatus;
    if (sort.value) visible = [...visible].sort((a,b) => (remaining(a) - remaining(b)) * (sort.value === 'asc' ? 1 : -1));
    if (Number(budget.value)) {
      let seconds = Number(budget.value)*60;
      visible = visible.filter(v => {
        const duration = remaining(v);
        if (!duration || duration > seconds) return false;
        seconds -= duration; return true;
      });
    }
    visibleItems = visible;
    tools.hidden = !shown.length;
    randomBtn.hidden = !visible.length;
    count.textContent = String(visible.length);
    const total = (items: LaterItem[]) => fmtDuration(items.reduce((sum, item) => sum + remaining(item), 0));
    sub.textContent = '全部剩余 ' + total(list) + (visible.length === list.length ? '' : ' · 筛选后 ' + total(visible));
    if (!shown.length) { body.replaceChildren(h('div', { class: 'dw-empty' }, icon(ICONS.later), h('p', {}, list.length ? '都被屏蔽词藏起来了' : '列表是空的'))); return; }
    if (!visible.length) {
      const msg = Number(budget.value) ? '当前时间内没有合适的未看完视频' : searchQuery ? `没有匹配「${searchInput.value.trim()}」的视频` : '当前筛选下没有未看完的视频';
      body.replaceChildren(h('div', { class: 'dw-empty' }, icon(ICONS.search), h('p', {}, msg)));
      return;
    }
    const rowFor = (it: LaterItem, i: number) => {
      const href = `https://www.bilibili.com/list/watchlater?bvid=${it.bvid}&margin_resume=1`;
      const done = isLaterDone(it);
      const pct = done ? 100 : it.duration ? Math.min(100, (it.progress / it.duration) * 100) : 0;
      const playBtn = h('button', {
        type: 'button', class: 'dw-play', title: PLAY_HERE, 'aria-label': `${PLAY_HERE}：${it.title}`,
        onclick: (e: Event) => {
          e.preventDefault();
          e.stopPropagation();
          close();
          openVideoModal({ bvid: it.bvid, title: it.title, t: done ? 0 : Math.max(0, Math.floor(it.progress)) }, playBtn);
        },
      }, icon(ICONS.play));
      const row = h('a', { class: 'dw-item', href, target: '_blank', rel: 'noopener', style: `--i:${Math.min(i, 12)}` },
        h('span', { class: 'dw-cover' },
          h('img', { src: it.cover ? `${it.cover}@320w_180h_1c.webp` : '', alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }),
          it.duration ? h('span', { class: 'dur' }, fmtDuration(it.duration)) : null,
          pct ? h('span', { class: 'dw-prog', style: `--p:${pct}%` }) : null,
          playBtn),
        h('span', { class: 'dw-meta' },
          h('span', { class: 'dw-t' }, it.title),
          h('span', { class: 'dw-a' }, it.author, it.addAt ? ` · ${fmtAgo(it.addAt)}加入` : '', done ? ' · 已看完' : '')),
        h('button', { type: 'button', class: 'dw-x', title: '移出稍后再看', 'aria-label': '移出稍后再看',
          onclick: async (e: Event) => {
            e.preventDefault(); e.stopPropagation();
            const button = e.currentTarget as HTMLButtonElement;
            if (button.disabled) return;
            button.disabled = true;
            row.classList.add('out');
            const ok = await removeWatchLater(it.aid).catch(() => false);
            if (signal.aborted) return;
            if (ok) {
              generation++;
              raw = raw?.filter((x) => x.aid !== it.aid) ?? null;
              render(raw);
            }
            else { button.disabled = false; row.classList.remove('out'); toast(toastRoot(), '没移掉，稍后再试'); }
          } }, icon(ICONS.close)),
      );
      return row;
    };
    if (grouped.checked) {
      const groupedVisible = new Map<string, { name: string; items: LaterItem[] }>();
      for (const item of visible) {
        const key = item.mid && item.mid !== '0' ? String(item.mid) : `name:${item.author}`;
        let group = groupedVisible.get(key);
        if (!group) { group = { name: item.author || '未知 UP 主', items: [] }; groupedVisible.set(key, group); }
        group.items.push(item);
      }
      body.replaceChildren(...[...groupedVisible.values()].map(group => h('section', { class: 'dw-group' },
        h('h3', {}, group.name, h('span', {}, String(group.items.length))), ...group.items.map(rowFor))));
    } else body.replaceChildren(...visible.map(rowFor));
  }
  async function refresh(): Promise<void> {
    if (signal.aborted) return;
    const current = ++generation;
    if (raw === null) {
      tools.hidden = true;
      count.textContent = '';
      body.replaceChildren(...Array.from({ length: 5 }, () => h('div', { class: 'dw-item sk' }, h('span', { class: 'dw-cover' }), h('span', { class: 'dw-meta' }, h('span', { class: 'line' }), h('span', { class: 'line short' })))));
    }
    try {
      const list = await watchLater();
      if (current !== generation) return;
      raw = list; render(raw);
    } catch {
      if (current !== generation) return;
      if (raw !== null) toast(toastRoot(), '刷新稍后再看失败，已保留当前列表');
      else body.replaceChildren(h('div', { class: 'dw-empty' }, h('p', {}, '加载失败'), h('button', { type: 'button', class: 'ghost', onclick: () => refresh() }, '重试')));
    }
  }
  const stopFilter = filter?.onChange(() => { if (raw !== null) render(raw); });

  let drag: { x0: number; xs: number; pointerId: number; samples: { x: number; t: number }[] } | null = null;
  const onBlur = () => end();
  const clearDrag = () => {
    if (!drag) return;
    const pid = drag.pointerId;
    drag = null;
    panel.classList.remove('dragging');
    removeEventListener('blur', onBlur);
    try { if (head.hasPointerCapture(pid)) head.releasePointerCapture(pid); } catch {}
  };

  function open(): void {
    if (isOpen || signal.aborted) return;
    isOpen = true;
    el.style.pointerEvents = '';
    el.hidden = false; paint();
    stopFocus = containModalFocus(el, panel, () => {
      const cp = (el.getRootNode() as ShadowRoot).querySelector('.cp[data-open="true"]');
      if (!cp) close();
    });
    glide(0);
    panel.focus({ preventScroll: true });
    void refresh();
  }
  function close(): void {
    if (!isOpen) return;
    isOpen = false;
    clearDrag();
    el.style.pointerEvents = 'none';
    stopFocus?.();
    stopFocus = null;
    glide(away);
  }

  // 拖动头部甩出（80ms 滑动窗口速度积分 + 惯性预测，防止瞬时采样毛刺与停顿误甩）
  const pushSample = (xNow: number, tNow: number) => {
    if (!drag) return;
    drag.samples.push({ x: xNow, t: tNow });
    const cutoff = tNow - 80;
    while (drag.samples.length > 2 && drag.samples[0].t < cutoff) drag.samples.shift();
  };
  const dragVelocity = (now = performance.now()): number => {
    if (!drag || drag.samples.length < 2) return 0;
    const first = drag.samples[0], last = drag.samples[drag.samples.length - 1];
    if (now - last.t > 80) return 0;
    const dt = last.t - first.t;
    return dt >= 4 ? ((last.x - first.x) / dt) * 1000 : 0;
  };
  head.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || drag || (e.target as Element).closest('button')) return;
    const tNow = e.timeStamp || performance.now();
    drag = { x0: e.clientX, xs: x, pointerId: e.pointerId, samples: [{ x: e.clientX, t: tNow }] };
    addEventListener('blur', onBlur);
    try { head.setPointerCapture(e.pointerId); } catch {}
    cancelAnimationFrame(raf); raf = 0; panel.classList.add('dragging');
  });
  head.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const now = e.timeStamp || performance.now();
    const dx = e.clientX - drag.x0;
    x = Math.max(dx < 0 ? dx * 0.15 : 0, drag.xs + dx); // 往里拖有阻尼
    pushSample(e.clientX, now);
    v = dragVelocity(now);
    paint();
  });
  const end = (e?: PointerEvent) => {
    if (!drag) return;
    if (e && e.pointerId !== drag.pointerId) return;
    const vel = dragVelocity(e?.timeStamp || performance.now());
    clearDrag();
    if (!isOpen) return;
    v = vel;
    const projected = x + vel * 0.14;
    if (x > WIDTH * 0.38 || vel > 480 || (vel > 120 && projected > WIDTH * 0.36)) close(); else glide(0);
  };
  head.addEventListener('pointerup', end);
  head.addEventListener('pointercancel', end);

  el.addEventListener('wheel', (e) => { if (!(e.target as Element).closest('.dw-body')) e.preventDefault(); }, { passive: false });
  closeBtn.addEventListener('click', close);
  scrim.addEventListener('click', close);
  onPersonalDispose(() => {
    lifetime.abort();
    generation++;
    raw = null;
    stopFilter?.();
    close();
    cancelAnimationFrame(raf);
    raf = 0;
    el.hidden = true;
  }, { once: true, signal });
  return { el, open, close, refresh };
}
