/**
 * Renders the favorites drawer for home and shared page shells, including created folders, subscribed
 * collections, and followed series. Owns pagination, search, folder editing and ordering, batch
 * video selection, and lazy loading of folder hover previews.
 */
import { decimalId, positiveId, type BiliId } from '../../shared/json';
import { nav } from '../api/http';
import { allFolders, canManageFolder, collectedFolders, createFolder, deleteFolder, favoriteError, folderPlayUrl, folderUrl, folderVideos, followedMedia, manageFolderVideos, renameFolder, seasonVideos, sortFolders, type Folder, type FollowMedia } from '../api/fav';
import { videoCard, skeleton, cardData } from './card';
import { onPersonalDispose } from '../api/account';
import { h, icon, ICONS, revealInContainer } from '../dom';
import { glassFolder, type GFFile, type GlassFolderApi } from './glass-folder';
import type { Video } from '../api/feed';
import { createSheet, type Sheet } from './sheet';
import type { FilterRuntime } from '../filter-runtime';
import { targetOfVideo } from '../filter-targets';
import { openBili } from '../navigation';
import { loadSettings,onSettingsChange } from '../../shared/settings';
import { segmented } from './controls';
import { uiReducedMotion } from '../motion';
import { favoriteActions } from './favorite-actions';
import { openVideoModal } from './video-modal';

import { organizeFavorites } from './organize-favorites';
import { personalSearch } from './personal-search';
export type FavGroup = 'created' | 'collected' | 'bangumi' | 'cinema';
const FOLLOW_FILTERS: [0 | 1 | 2 | 3, string][] = [[0, '全部'], [1, '想看'], [2, '在看'], [3, '看过']];

/** 收藏夹抽屉：玻璃文件夹 / 订阅内容 / 追番 / 追剧（无限加载） */
export function createFavorites(onRender: (grid: HTMLElement) => void, direct: () => boolean = () => true, filter?: FilterRuntime): Sheet {
  let loaded = false, loading = false;
  const shelf = h('div', { class: 'shelf' });
  const grid = h('div', { class: 'grid fav-grid' });
  const status = h('div', { class: 'status' });
  const sentinel = h('div', { class: 'sentinel' });
  const crumb = h('div', { class: 'crumb' });
  let current: Folder | null = null;
  let query = '';
  let searchScope: 'folder' | 'all' = 'folder';
  let page = 1;
  let more = false;
  let busy = false;
  let paused = false, pageFailed = false;
  let gen = 0;
  let folderList: Folder[] = [];
  let group: FavGroup = 'created';
  let followStatus: 0 | 1 | 2 | 3 = 0;
  let myMid: BiliId = 0;
  let listGen = 0, folderPage = 1, foldersBusy = false;
  let shelfQuery = '';
  let lastRandomBvid = '';
  let complete = false;
  let writing = false;
  let opening = 0;
  let checkedAfterWrite: (() => void) | undefined;
  const lifetime = new AbortController();
  let sortDraft: Folder[] | null = null;
  let dragged: Folder | null = null;
  let managing = false;
  const selected = new Set<string>();
  const writable = (f: Folder) => group === 'created' && canManageFolder(f, myMid);
  const isFollowGroup = (g: FavGroup = group): g is 'bangumi' | 'cinema' => g === 'bangumi' || g === 'cinema';
  const shelfFilterInput = h('input', {
    type: 'search', class: 'fav-shelf-filter-in', placeholder: '筛选收藏夹名称',
    'aria-label': '筛选收藏夹或追番名称', autocomplete: 'off',
  }) as HTMLInputElement;
  const shelfFilterBox = h('div', { class: 'fav-shelf-filter' }, icon(ICONS.search), shelfFilterInput);
  const applyShelfFilter = () => {
    const q = shelfQuery.trim().toLowerCase();
    if (isFollowGroup()) {
      grid.querySelectorAll<HTMLElement>('.pgc-card:not(.sk)').forEach((card) => {
        const title = (card.querySelector('.pgc-title')?.textContent ?? '').toLowerCase();
        card.hidden = !!q && !title.includes(q);
      });
      return;
    }
    let visible = 0;
    shelf.querySelectorAll<HTMLElement>('.gf-root').forEach((el) => {
      const title = (previews.get(el.dataset.key ?? '')?.folder.title ?? el.querySelector('.gf-title')?.textContent ?? '').toLowerCase();
      const match = !q || title.includes(q);
      el.hidden = !match;
      if (match) visible++;
    });
    const createTile = shelf.querySelector<HTMLElement>('.fav-new');
    if (createTile) createTile.hidden = !!q;
    if (q && folderList.length > 0 && visible === 0) {
      folderStatus.textContent = `没有找到名称包含「${shelfQuery.trim()}」的收藏夹`;
    } else if (!folderList.length && group === 'collected' && loaded) {
      folderStatus.textContent = '还没有订阅合集或收藏夹';
    } else if (!foldersBusy) {
      folderStatus.replaceChildren();
    }
  };
  shelfFilterInput.addEventListener('input', () => { shelfQuery = shelfFilterInput.value; applyShelfFilter(); });
  shelfFilterInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (shelfFilterInput.value) {
        e.preventDefault();
        e.stopPropagation();
        shelfFilterInput.value = '';
        shelfQuery = '';
        applyShelfFilter();
      }
      return;
    }
    e.stopPropagation();
  });
  const searchInput = h('input', {
    type: 'search', class: 'fav-search-in', placeholder: '搜索收藏夹内视频',
    'aria-label': '搜索收藏夹内视频', autocomplete: 'off',
  }) as HTMLInputElement;
  let searchTimer = 0;
  const applySearch = () => {
    const next = searchInput.value.trim();
    if (next === query || !current || managing) return;
    query = next;
    reloadFolder();
  };
  const scopeBtn = h('button', {
    type: 'button', class: 'fav-search-scope', hidden: true, 'aria-pressed': 'false',
    title: '切换搜索当前收藏夹或全部收藏夹',
    'aria-label': '切换搜索范围：当前收藏夹或全部收藏夹',
    onclick: () => {
      if (group !== 'created' || folderList.length <= 1 || managing) return;
      searchScope = searchScope === 'all' ? 'folder' : 'all';
      syncSearchUi();
      if (query) reloadFolder();
    },
  }, '当前') as HTMLButtonElement;
  const syncSearchUi = () => {
    const canAll = group === 'created' && folderList.length > 1;
    if (!canAll) searchScope = 'folder';
    scopeBtn.hidden = !canAll;
    scopeBtn.textContent = searchScope === 'all' ? '全部' : '当前';
    scopeBtn.setAttribute('aria-pressed', String(searchScope === 'all'));
    searchInput.placeholder = searchScope === 'all' ? '搜索全部收藏夹' : '搜索收藏夹内视频';
  };
  searchInput.addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = window.setTimeout(applySearch, 350); });
  searchInput.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { clearTimeout(searchTimer); applySearch(); }
    if (e.key === 'Escape' && searchInput.value) {
      e.preventDefault();
      searchInput.value = '';
      clearTimeout(searchTimer);
      applySearch();
    }
  });
  const searchBox = h('div', { class: 'fav-search' }, icon(ICONS.search), searchInput, scopeBtn);
  const otherFavLink = h('a', {
    class: 'ghost small fav-other-link', hidden: true, target: '_blank', rel: 'noopener',
    title: '在 B 站原版查看图文、话题与课程收藏夹',
  }, '图文 / 话题 / 课程', icon(ICONS.arrow)) as HTMLAnchorElement;
  const updateOtherLink = () => {
    shelfFilterInput.placeholder = group === 'bangumi' ? '筛选追番名称' : group === 'cinema' ? '筛选追剧名称' : '筛选收藏夹名称';
    if (!myMid) { otherFavLink.hidden = true; return; }
    otherFavLink.hidden = false;
    otherFavLink.rel = 'noopener';
    if (group === 'bangumi') {
      otherFavLink.href = `https://space.bilibili.com/${myMid}/bangumi?margin=off`;
      otherFavLink.title = '在 B 站原版查看全部追番';
      otherFavLink.replaceChildren('原版追番页', icon(ICONS.arrow));
    } else if (group === 'cinema') {
      otherFavLink.href = `https://space.bilibili.com/${myMid}/cinema?margin=off`;
      otherFavLink.title = '在 B 站原版查看全部追剧';
      otherFavLink.replaceChildren('原版追剧页', icon(ICONS.arrow));
    } else {
      otherFavLink.href = `https://space.bilibili.com/${myMid}/favlist?ftype=opus&margin=off`;
      otherFavLink.title = '在 B 站原版查看图文、话题与课程收藏夹';
      otherFavLink.replaceChildren('图文 / 话题 / 课程', icon(ICONS.arrow));
    }
  };
  const moreFolders = h('button', { type: 'button', class: 'btn', hidden: '', onclick: () => loadMoreFolders() }, '加载更多订阅') as HTMLButtonElement;
  const folderStatus = h('div', { class: 'status' });
  const folderFeedback = h('div', { class: 'fav-manage-feedback', role: 'status' });
  const renameArea = h('div', { class: 'fav-rename' });
  const sortArea = h('div', { class: 'fav-manage-bar' });
  const batchArea = h('div', { class: 'fav-manage-bar fav-batch-bar', hidden: '' });
  const batchFeedback = h('div', { class: 'fav-manage-feedback', role: 'status' });
  const nextPage = actionButton('加载更多视频', () => { void load(); });
  nextPage.hidden = true;
  const batchCount = h('small', { role: 'status' });
  const selectLoaded = actionButton('选择已加载视频', () => {
    for (const input of selectable()) { selected.add(input.value); input.checked = true; }
    syncBatch();
  });
  const clearSelection = actionButton('清空选择', () => {
    selected.clear();
    for (const input of selectable()) input.checked = false;
    syncBatch();
  });
  const batchTarget = h('select', { class: 'fav-batch-target', 'aria-label': '批量操作的目标收藏夹' });
  batchTarget.addEventListener('change', () => syncBatch());
  const batchMove = actionButton('移动所选', () => { void submitBatch('move'); });
  const batchCopy = actionButton('复制所选', () => { void submitBatch('copy'); });
  const batchRemove = actionButton('取消所选收藏', () => { void submitBatch('remove'); });
  batchRemove.classList.add('fav-batch-remove');
  const batchExit = actionButton('退出批量管理', () => {
    setManaging(false);
    crumb.querySelector<HTMLButtonElement>('.fav-manage-toggle')?.focus();
  });
  batchArea.append(batchCount, selectLoaded, clearSelection, batchTarget, batchMove, batchCopy, batchRemove, batchExit);
  const retry = h('button', { type: 'button', class: 'fav-retry', onclick: () => {
    paused = false; recovery.hidden = true;
    for (const { gf } of previews.values()) previewObserver.observe(gf.el);
    if (pageFailed || page === 1) void (isFollowGroup() ? loadFollow() : load());
  } }, '重试加载') as HTMLButtonElement;
  const recovery = h('div', { class: 'fav-recovery', role: 'status', hidden: '' });
  const updateRetry = () => { retry.disabled = busy || activePreviews > 0; };
  const pause = (error: unknown) => {
    paused = true;
    previewQueue.clear(); previewObserver.disconnect();
    const message = (error as Error).name === 'TimeoutError' ? '请求超时' : (error as Error).message;
    recovery.replaceChildren(h('span', {}, `加载暂停，${message}`), retry);
    recovery.hidden = false;
    updateRetry();
  };
  const tabs = segmented<FavGroup>([
    ['created', '我的收藏'],
    ['collected', '订阅内容'],
    ['bangumi', '追番'],
    ['cinema', '追剧'],
  ], group, (next) => {
    if (writing) { tabs.set(group); return; }
    if (next === group) return;
    group = next; init();
  });

  const sheet = createSheet({ title: '收藏夹', eyebrow: 'Favorites', width: 820,
    onOpen: () => { void openContents(); },
    onClose: () => { opening++; checkedAfterWrite = undefined; previewObserver.disconnect(); previewQueue.clear(); },
  });
  sheet.body.classList.add('fav-body');
  sheet.body.append(h('div', { class: 'fav-tabs-row' }, tabs, shelfFilterBox, otherFavLink), sortArea, renameArea, folderFeedback, shelf, folderStatus, moreFolders, crumb, batchArea, batchFeedback, grid, status, nextPage, sentinel);
  // 21st ibelick Scroll Button: container-local scrolling, adapted to return upward.
  const toTop = h('button', { type: 'button', class: 'fav-to-top', onclick: () => sheet.body.scrollTo({ top: 0, behavior: uiReducedMotion() ? 'auto' : 'smooth' }) }, icon(ICONS.top), '返回顶部');
  const organize = h('button', { type: 'button', class: 'ghost small', onclick: () => {
    if (!writing) organizeFavorites(sheet.body, () => void openContents());
  } }, icon(ICONS.search), '搜索与整理');
  const searchPersonal = h('button', { type: 'button', class: 'ghost small', onclick: () => {
    if (!writing) personalSearch(sheet.body);
  } }, icon(ICONS.book), '个人全局搜索');
  sheet.el.querySelector('.sheet')!.append(h('footer', { class: 'fav-footer' }, recovery, organize, searchPersonal, toTop));
  const setColumns = (columns:number) => shelf.style.setProperty('--fav-cols',String(columns));
  loadSettings().then((s) => setColumns(s.favColumns)).catch(() => {});
  const stopColumns = onSettingsChange((next,prev) => { if (next.favColumns !== prev.favColumns) setColumns(next.favColumns); });
  onRender(grid);

  function pgcCard(item: FollowMedia, i: number): HTMLElement {
    const coverSrc = item.cover ? `${item.cover}@300w_400h_1c.webp` : '';
    return h('article', { class: 'pgc-card', style: `--i:${i % 15}` },
      h('a', { class: 'pgc-cover', href: item.url, target: '_blank', rel: 'noopener', 'aria-label': item.title },
        coverSrc ? h('img', { src: coverSrc, alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' }) : null,
        item.badge ? h('span', { class: 'pgc-badge' }, item.badge) : null,
        item.indexShow ? h('span', { class: 'pgc-ep' }, item.indexShow) : null),
      h('a', { class: 'pgc-title', href: item.url, target: '_blank', rel: 'noopener', title: item.title }, item.title),
      h('div', { class: 'pgc-prog', title: item.progress || '尚未观看' }, item.progress || '尚未观看'));
  }

  function renderFollowCrumb(total?: number) {
    const label = group === 'cinema' ? '追剧' : '追番';
    const filters = h('div', { class: 'pgc-filters', role: 'group', 'aria-label': `${label}状态筛选` },
      ...FOLLOW_FILTERS.map(([code, text]) => h('button', {
        type: 'button', class: 'pgc-filter', 'aria-pressed': String(followStatus === code),
        onclick: () => {
          if (followStatus === code) return;
          followStatus = code;
          gen++; page = 1; more = true; busy = false; paused = false; pageFailed = false; recovery.hidden = true;
          grid.replaceChildren(); status.replaceChildren();
          renderFollowCrumb();
          void loadFollow();
        },
      }, text)));
    crumb.replaceChildren(
      h('span', {}, label),
      ...(total != null ? [h('small', {}, `${total} 部`)] : []),
      filters,
    );
  }

  async function loadFollow() {
    if (paused || !sheet.isOpen() || busy || !more || !isFollowGroup(group)) return;
    busy = true;
    pageFailed = false;
    const g = gen;
    const activeGroup: 'bangumi' | 'cinema' = group;
    const activeStatus = followStatus;
    const sk = Array.from({ length: page === 1 ? 8 : 4 }, () => h('div', { class: 'pgc-card sk' },
      h('div', { class: 'pgc-cover' }), h('div', { class: 'line' }), h('div', { class: 'line short' })));
    grid.append(...sk);
    try {
      const r = await followedMedia(activeGroup, page, activeStatus, page === 1);
      if (g !== gen) return;
      sk.forEach((n) => n.remove());
      if (!r) {
        more = false;
        otherFavLink.hidden = true;
        status.replaceChildren(h('div', { class: 'empty' }, h('p', {}, `登录后才能看到你的${activeGroup === 'cinema' ? '追剧' : '追番'}`), h('a', { class: 'user', href: 'https://passport.bilibili.com/login', target: '_blank', rel: 'noopener' }, '去登录')));
        return;
      }
      if (r.mid) { myMid = r.mid; updateOtherLink(); }
      if (page === 1) renderFollowCrumb(r.total);
      const start = grid.children.length;
      r.list.forEach((item, i) => grid.append(pgcCard(item, start + i)));
      applyShelfFilter();
      page++;
      more = r.more;
      if (!more) {
        const label = activeGroup === 'cinema' ? '追剧' : '追番';
        status.replaceChildren(h('span', {}, grid.children.length ? '到底了' : `这里还没有${label}`));
      }
    } catch (e) {
      if (g !== gen) return;
      sk.forEach((n) => n.remove());
      pageFailed = true;
      pause(e);
    } finally {
      if (g === gen) { busy = false; updateRetry(); }
    }
  }

  async function openContents(): Promise<void> {
    const revision = ++opening;
    const showBody = () => {
      sheet.body.inert = false;
      sheet.body.style.removeProperty('visibility');
    };
    if (!loaded) {
      // A folder request begun on a previous opening can still belong to another login.
      void init();
      showBody();
      return;
    }
    sheet.body.inert = true;
    sheet.body.style.visibility = 'hidden';
    const owner = await nav(true).catch(() => null);
    const ready = () => {
      if (revision !== opening || !sheet.isOpen() || lifetime.signal.aborted) return;
      if (!owner?.isLogin || !positiveId(owner.mid) || decimalId(owner.mid) !== decimalId(myMid)) {
        firstPage.clear();
        seasons.clear();
        myMid = 0;
        void init(!owner);
      } else if (!paused) {
        previews.forEach(({ gf }) => previewObserver.observe(gf.el));
        if (page === 1) void (isFollowGroup() ? loadFollow() : load());
      }
      showBody();
    };
    if (revision !== opening || lifetime.signal.aborted) return;
    if (writing) checkedAfterWrite = ready;
    else ready();
  }

  async function init(refreshLogin = true) {
    if (lifetime.signal.aborted) return;
    const g = ++listGen;
    gen++; current = null; query = ''; searchScope = 'folder'; searchInput.value = ''; shelfQuery = ''; shelfFilterInput.value = ''; clearTimeout(searchTimer); more = false; busy = false; foldersBusy = false; folderPage = 1;
    paused = false; pageFailed = false; recovery.hidden = true;
    folderList = []; complete = false; sortDraft = null; dragged = null;
    setManaging(false);
    sortArea.replaceChildren(); renameArea.replaceChildren(); folderFeedback.replaceChildren();
    shelf.removeAttribute('data-sorting');
    syncSearchUi();
    previewObserver.disconnect();
    previewQueue.clear();
    for (const { gf } of previews.values()) gf.dispose();
    previews.clear();
    crumb.replaceChildren(); grid.replaceChildren(); status.replaceChildren(); folderStatus.replaceChildren(); moreFolders.hidden = true; moreFolders.disabled = false;
    updateOtherLink();
    if (isFollowGroup()) {
      shelf.hidden = true;
      folderStatus.hidden = true;
      grid.classList.add('fav-pgc-grid');
      followStatus = 0;
      page = 1;
      more = true;
      loaded = true;
      loading = false;
      renderFollowCrumb();
      sheet.body.scrollTo({ top: 0 });
      void loadFollow();
      return;
    }
    shelf.hidden = false;
    folderStatus.hidden = false;
    grid.classList.remove('fav-pgc-grid');
    loaded = false; loading = true;
    shelf.replaceChildren(...Array.from({ length: 4 }, () => h('div', { class: 'gf-sk sk' })));
    try {
      const result = group === 'collected'
        ? await collectedFolders(1, refreshLogin).then(value => value && ({ ...value, mid: value.list[0]?.mid, complete: false }))
        : await allFolders(refreshLogin).then(value => value && ({ ...value, more: false }));
      if (g !== listGen) return;
      if (!result) {
        otherFavLink.hidden = true;
        shelf.replaceChildren(h('div', { class: 'empty' }, h('p', {}, '登录后才能看到你的收藏夹'), h('a', { class: 'user', href: 'https://passport.bilibili.com/login', target: '_blank', rel: 'noopener' }, '去登录')));
        return;
      }
      loaded = true;
      folderList = result.list;
      syncSearchUi();
      if (result.mid) myMid = result.mid;
      complete = result.complete;
      updateOtherLink();
      shelf.replaceChildren(...folderList.map((f, i) => folderCard(f, i)));
      if (group === 'created') shelf.append(newTile());
      else if (!folderList.length) folderStatus.textContent = '还没有订阅合集或收藏夹';
      moreFolders.hidden = !result.more;
      if (folderList[0]) open(folderList[0]);
      renderSort();
    } catch (e) {
      if (g !== listGen) return;
      loaded = false;
      shelf.replaceChildren(h('div', { class: 'empty' }, h('p', {}, `加载失败：${(e as Error).message}`), h('button', { type: 'button', class: 'btn', onclick: () => void init() }, '重试')));
    } finally {
      if (g === listGen) loading = false;
    }
  }

  async function loadMoreFolders() {
    if (paused || foldersBusy || group !== 'collected') return;
    foldersBusy = true; moreFolders.disabled = true;
    const g = listGen;
    try {
      const result = await collectedFolders(folderPage + 1);
      if (g !== listGen) return;
      if (!result) throw new Error('登录后才能查看订阅内容');
      folderPage++;
      for (const f of result.list) if (!folderList.some((old) => keyOf(old) === keyOf(f))) {
        folderList.push(f); shelf.append(folderCard(f, 0));
      }
      moreFolders.hidden = !result.more; folderStatus.replaceChildren();
      applyShelfFilter();
    } catch (e) {
      if (g === listGen) folderStatus.textContent = `加载失败：${(e as Error).message}`;
    } finally {
      if (g === listGen) { foldersBusy = false; moreFolders.disabled = false; }
    }
  }

  const folderImage = (f: Folder) => f.cover ? `${f.cover}@728w_592h_1c.webp` : '';
  const videoImage = (v: Video) => v.cover ? `${v.cover}@544w_368h_1c.webp` : '';
  const keyOf = (f: Folder) => `${f.kind ?? 'created'}:${f.id}`;
  const seasons = new Map<BiliId, Promise<Video[]>>();
  const videos = async (f: Folder, page: number, keyword?: string, scope: 'folder' | 'all' = 'folder') => {
    if (f.kind !== 'season') return folderVideos(f.id, page, keyword, scope);
    let pending = seasons.get(f.id);
    if (!pending) { pending = seasonVideos(f.id); pending.catch(() => seasons.delete(f.id)); seasons.set(f.id, pending); }
    const all = await pending;
    const q = keyword?.trim().toLowerCase();
    const list = q ? all.filter((v) => v.title.toLowerCase().includes(q) || v.author.toLowerCase().includes(q)) : all;
    return { list: list.slice((page - 1) * 20, page * 20), more: page * 20 < list.length };
  };
  const firstPage = new Map<string, Promise<{ list: Video[]; more: boolean }>>();
  const page1 = (f: Folder) => { const key = keyOf(f); let p = firstPage.get(key); if (!p) { p = videos(f, 1); p.catch(() => firstPage.delete(key)); firstPage.set(key, p); } return p; };
  const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  // 文件夹预览的原始数据：屏蔽词变化时只重算扇形文件，不重新请求
  type Preview = { gf: GlassFolderApi; folder: Folder; raw: Video[]; state: 'idle' | 'loading' | 'ready' | 'painted' };
  const previews = new Map<string, Preview>();
  const previewQueue = new Map<string, { entry: Preview; visible: boolean }>();
  let activePreviews = 0;
  function warmPreviews(): void {
    if (paused || !sheet.isOpen()) return;
    while (activePreviews < 4 && previewQueue.size) {
      let next = previewQueue.entries().next().value!;
      for (const item of previewQueue) if (item[1].visible) { next = item; break; }
      const [key, { entry }] = next;
      previewQueue.delete(key);
      if (previews.get(key) !== entry || entry.state !== 'idle') continue;
      previewObserver.unobserve(entry.gf.el);
      entry.state = 'loading'; activePreviews++;
      void page1(entry.folder).then(r => {
        if (previews.get(key) !== entry) return;
        entry.raw = r.list; entry.state = 'ready';
        if (sheet.isOpen()) paintPreview(key);
      }).catch(error => {
        entry.state = 'idle';
        if (previews.get(key) === entry) pause(error);
      }).finally(() => { activePreviews--; updateRetry(); warmPreviews(); });
    }
  }
  // Warm roughly three rows ahead, with visible folders first and at most four jobs.
  const previewObserver = new IntersectionObserver(entries => {
    if (paused || !sheet.isOpen()) return;
    const viewport = sheet.body.getBoundingClientRect();
    for (const { target, isIntersecting, boundingClientRect: box } of entries) {
      const key = (target as HTMLElement).dataset.key!;
      if (!isIntersecting) { previewQueue.delete(key); continue; }
      const entry = previews.get(key);
      if (!entry || entry.gf.el !== target) continue;
      if (entry.state === 'ready' || entry.state === 'painted') {
        previewObserver.unobserve(target);
        if (entry.state === 'ready') paintPreview(key);
      } else if (entry.state === 'idle') previewQueue.set(key, { entry, visible: box.bottom >= viewport.top && box.top <= viewport.bottom });
    }
    warmPreviews();
  }, { root: sheet.body, rootMargin: '720px 0px' });
  const paintPreview = (id: string) => {
    const entry = previews.get(id);
    if (!entry) return;
    const paint = () => {
      if (previews.get(id) !== entry) return;
      const visible = filter ? entry.raw.filter((v) => filter.allows(targetOfVideo(v))) : entry.raw;
      const files: GFFile[] = visible.slice(0, 4).reverse().map((v) => ({
        name: v.title, meta: v.duration ? mmss(v.duration) : undefined,
        image: videoImage(v),
        href: `https://www.bilibili.com/video/${v.bvid}`,
      }));
      entry.gf.setBackImages([folderImage(entry.folder), ...visible.map(videoImage)]);
      entry.gf.setFiles(files);
      if (entry.state === 'ready') entry.state = 'painted';
    };
    // 关键词也要能命中视频标签：先预热标签（没有关键词时立即返回）
    if (filter) void filter.prepare(entry.raw.map((v) => v.bvid)).then(paint);
    else paint();
  };

  /** 收藏夹封面优先，预览就绪后再提供代表视频封面。 */
  function folderCard(f: Folder, i: number): HTMLElement {
    const gf = glassFolder({
      label: f.title,
      meta: `${f.count} 个视频`,
      image: folderImage(f),
      width: 236,
      appearDelay: i < 3 ? i * 40 : 0,
      onOpenChange: (o) => { if (o) open(f); },
      direct,
      onDirect: () => { open(f); requestAnimationFrame(() => revealInContainer(crumb, sheet.body, { block: 'start', smooth: true })); },
      menu: [
        { label: '查看全部视频', onSelect: () => { open(f); revealInContainer(crumb, sheet.body, { block: 'start', smooth: true }); } },
        { label: '在 B 站打开', onSelect: () => openBili(folderUrl(f)) },
        ...(f.isDefault || !writable(f) ? [] : [
          { label: '重命名', onSelect: () => showRename(f) },
          { label: '删除收藏夹', danger: true, onSelect: () => remove(f) },
        ]),
      ],
    });
    const key = keyOf(f);
    gf.el.dataset.id = String(f.id); gf.el.dataset.key = key;
    if (writable(f) && !f.isDefault) addSortHandle(f, gf.el);
    previews.set(key, { gf, folder: f, raw: [], state: 'idle' });
    previewObserver.observe(gf.el);
    return gf.el;
  }

  function actionButton(label: string, click: () => void) {
    return h('button', { type: 'button', class: 'btn small', onclick: click }, label);
  }

  function updateWriteState(value: boolean) {
    writing = value;
    const manage = crumb.querySelector<HTMLButtonElement>('.fav-manage-toggle');
    if (manage) manage.disabled = value || !!sortDraft;
    syncBatch();
    renderSort();
  }

  function acquireWrite(singleVideo = false) {
    if (lifetime.signal.aborted || writing || (singleVideo && (managing || sortDraft))) return;
    updateWriteState(true);
    return () => {
      updateWriteState(false);
      const ready = checkedAfterWrite;
      checkedAfterWrite = undefined;
      if (ready) queueMicrotask(ready);
    };
  }

  function arrangeFolders(list: Folder[]) {
    let anchor: ChildNode | null = shelf.querySelector('.fav-new');
    for (const f of [...list].reverse()) {
      const el = previews.get(keyOf(f))?.gf.el;
      if (!el) continue;
      if (el.nextSibling !== anchor) shelf.insertBefore(el, anchor);
      anchor = el;
    }
  }

  function moveFolder(source: Folder, target: Folder) {
    if (!sortDraft || writing || source === target || target.isDefault || !writable(target)) return;
    const to = sortDraft.indexOf(target);
    const movable = sortDraft.filter(f => !f.isDefault);
    const index = movable.indexOf(target);
    movable.splice(movable.indexOf(source), 1);
    movable.splice(index, 0, source);
    let i = 0;
    sortDraft = sortDraft.map(f => f.isDefault ? f : movable[i++]);
    arrangeFolders(sortDraft);
    folderFeedback.textContent = `「${source.title}」移至第 ${to + 1} 个位置，尚未保存`;
    renderSort();
  }

  function addSortHandle(f: Folder, tile: HTMLElement) {
    const handle = h('button', {
      type: 'button', class: 'fav-sort-handle', draggable: 'true', 'aria-label': `调整「${f.title}」的位置`,
    }, '↕');
    handle.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); });
    handle.addEventListener('keydown', e => {
      if (!sortDraft || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      e.stopPropagation(); e.preventDefault();
      const movable = sortDraft.filter(folder => !folder.isDefault);
      const i = movable.indexOf(f);
      const target = movable[i + (e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 1)];
      if (target) moveFolder(f, target);
      handle.focus();
    });
    const clearDrag = () => {
      dragged = null;
      shelf.querySelector('[data-drop-target]')?.removeAttribute('data-drop-target');
    };
    handle.addEventListener('dragstart', e => {
      if (!sortDraft || writing || !e.dataTransfer) { e.preventDefault(); return; }
      dragged = f;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', keyOf(f));
      e.dataTransfer.setDragImage(tile, tile.clientWidth / 2, tile.clientHeight / 2);
    });
    handle.addEventListener('dragend', clearDrag);
    tile.addEventListener('dragover', e => {
      if (!sortDraft || writing || !dragged || dragged === f) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      shelf.querySelector('[data-drop-target]')?.removeAttribute('data-drop-target');
      tile.setAttribute('data-drop-target', '');
    });
    tile.addEventListener('drop', e => {
      if (!dragged) return;
      e.preventDefault();
      moveFolder(dragged, f);
      clearDrag();
    });
    tile.append(handle);
  }

  function renderSort() {
    if (group !== 'created' || !loaded || !folderList.length) { sortArea.replaceChildren(); return; }
    if (!sortDraft) {
      const start = actionButton('调整收藏夹顺序', () => {
        renameArea.replaceChildren();
        setManaging(false);
        sortDraft = [...folderList];
        shelf.setAttribute('data-sorting', '');
        const manage = crumb.querySelector<HTMLButtonElement>('.fav-manage-toggle');
        if (manage) manage.disabled = true;
        renderSort();
        shelf.querySelector<HTMLButtonElement>('.fav-sort-handle')?.focus();
      });
      const unavailable = !complete || folderList.some(f => !writable(f));
      start.disabled = writing || unavailable || folderList.filter(f => !f.isDefault).length < 2;
      sortArea.replaceChildren(start, ...(unavailable ? [h('small', {}, '排序需要完整且可编辑的收藏夹列表')] : []));
      return;
    }
    const save = actionButton(writing ? '保存中…' : '保存顺序', () => { void saveSort(); });
    save.disabled = writing || sortDraft.every((f, i) => f === folderList[i]);
    const cancel = actionButton('取消排序', () => {
      arrangeFolders(folderList);
      finishSort();
      folderFeedback.textContent = '';
    });
    cancel.disabled = writing;
    sortArea.replaceChildren(save, cancel, h('small', {}, '拖动收藏夹上的手柄，或聚焦后按方向键。默认收藏夹位置固定。'));
  }

  function finishSort() {
    sortDraft = null; dragged = null;
    shelf.removeAttribute('data-sorting');
    const manage = crumb.querySelector<HTMLButtonElement>('.fav-manage-toggle');
    if (manage) manage.disabled = writing;
    renderSort();
    sortArea.querySelector('button')?.focus();
  }

  async function saveSort() {
    const next = sortDraft;
    if (!next || next.every((f, i) => f === folderList[i])) return;
    const release = acquireWrite();
    if (!release) return;
    let failed = false;
    try {
      await sortFolders(folderList, next);
      folderList = next;
      folderFeedback.textContent = '收藏夹顺序已保存';
    } catch (e) {
      failed = true;
      const fresh = await allFolders().catch(() => null);
      if (fresh?.complete && fresh.list.length === folderList.length) {
        const byKey = new Map(folderList.map(f => [keyOf(f), f]));
        const order = fresh.list.map(f => byKey.get(keyOf(f)));
        if (order.every(f => f && writable(f))) folderList = order as Folder[];
      }
      arrangeFolders(folderList);
      folderFeedback.replaceChildren(`保存顺序失败：${favoriteError(e)}`,
        actionButton('重新加载收藏夹', () => { if (!writing) void init(); }));
    } finally {
      release();
      finishSort();
      if (failed) folderFeedback.querySelector('button')?.focus();
    }
  }

  function showRename(f: Folder) {
    if (writing || sortDraft || !writable(f) || f.isDefault) return;
    const input = h('input', { class: 'fav-new-input', 'aria-label': '收藏夹新名称', value: f.title, autocomplete: 'off' });
    const submit = h('button', { type: 'submit', class: 'btn small', disabled: '' }, '保存名称');
    const error = h('span', { role: 'alert' });
    const tile = previews.get(keyOf(f))?.gf.el;
    const close = () => {
      renameArea.replaceChildren();
      tile?.querySelector<HTMLButtonElement>('.gf-key--more')?.focus();
    };
    const cancel = actionButton('取消重命名', close);
    input.addEventListener('input', () => {
      const title = input.value.trim();
      submit.disabled = !title || title === f.title || [...title].length > 20;
      error.textContent = [...title].length > 20 ? '最多 20 个字' : '';
    });
    input.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Escape' && !writing) close();
    });
    const form = h('form', { class: 'fav-manage-bar', onsubmit: async (e: Event) => {
      e.preventDefault();
      const title = input.value.trim();
      if (submit.disabled || writing) return;
      if (folderList.some(item => item !== f && item.title === title)) {
        error.textContent = '已经有同名的收藏夹了';
        return;
      }
      const release = acquireWrite();
      if (!release) return;
      input.disabled = submit.disabled = cancel.disabled = true;
      error.textContent = '';
      try {
        try { await renameFolder(f, title); }
        catch (failure) {
          const fresh = await allFolders().catch(() => null);
          if (!fresh?.list.some(item => keyOf(item) === keyOf(f) && item.title === title && writable(item))) throw failure;
        }
        f.title = title;
        previews.get(keyOf(f))?.gf.setLabel(title);
        tile?.querySelector('.fav-sort-handle')?.setAttribute('aria-label', `调整「${title}」的位置`);
        if (current === f) renderCrumb(f);
        if (managing) updateBatchTargets();
        folderFeedback.textContent = `已重命名为「${title}」`;
        close();
      } catch (failure) {
        error.textContent = `重命名失败：${favoriteError(failure)}`;
        input.disabled = submit.disabled = cancel.disabled = false;
        input.focus();
      } finally { release(); }
    } }, h('label', {}, '重命名收藏夹', input), submit, cancel, error);
    folderFeedback.textContent = '';
    renameArea.replaceChildren(form);
    input.focus();
    input.select();
    revealInContainer(renameArea, sheet.body, { block: 'nearest', smooth: false });
  }

  function selectable() {
    return grid.querySelectorAll<HTMLInputElement>('.card:not([data-margin-filtered]) .fav-batch-check input');
  }

  function syncBatch() {
    batchCount.textContent = `已选 ${selected.size} 个 · 范围：当前收藏夹的已加载视频`;
    selectLoaded.disabled = writing || ![...selectable()].some(input => !selected.has(input.value));
    clearSelection.disabled = batchRemove.disabled = writing || !selected.size;
    batchTarget.disabled = writing || batchTarget.options.length < 2;
    batchMove.disabled = batchCopy.disabled = writing || !selected.size || !batchTarget.value;
    batchExit.disabled = writing;
    nextPage.hidden = !managing || !more || paused;
    nextPage.disabled = busy || writing;
    for (const input of selectable()) input.disabled = writing;
  }

  function setManaging(value: boolean) {
    managing = value;
    selected.clear();
    batchArea.hidden = !value;
    grid.toggleAttribute('data-managing', value);
    searchInput.disabled = scopeBtn.disabled = value;
    crumb.querySelector('.fav-manage-toggle')?.setAttribute('aria-pressed', String(value));
    if (!value) {
      batchFeedback.textContent = '';
      for (const input of selectable()) input.checked = false;
    }
    syncBatch();
  }

  function updateBatchTargets() {
    const target = batchTarget.value;
    batchTarget.replaceChildren(
      h('option', { value: '' }, '选择目标收藏夹'),
      ...folderList.filter(item => item !== current && writable(item)).map(item => h('option', { value: item.id }, item.title)),
    );
    if ([...batchTarget.options].some(option => option.value === target)) batchTarget.value = target;
    syncBatch();
  }

  function startManaging(f: Folder) {
    if (writing || sortDraft || f !== current || !writable(f)) return;
    if (managing) { setManaging(false); return; }
    batchTarget.value = '';
    updateBatchTargets();
    const hadQuery = query !== '';
    clearTimeout(searchTimer);
    searchInput.value = query = '';
    setManaging(true);
    if (hadQuery) reloadFolder();
    selectLoaded.focus();
    revealInContainer(batchArea, sheet.body, { block: 'nearest', smooth: false });
  }

  function refreshPreview(f: Folder) {
    const key = keyOf(f);
    firstPage.delete(key);
    previewQueue.delete(key);
    const preview = previews.get(key);
    if (!preview) return;
    previews.set(key, { ...preview, state: 'idle' });
    previewObserver.observe(preview.gf.el);
  }

  function setFolderCount(f: Folder, count: number) {
    const changedEmpty = !f.count !== !count;
    f.count = count;
    previews.get(keyOf(f))?.gf.setCount(`${count} 个视频`);
    if (current === f) {
      if (changedEmpty) renderCrumb(f);
      else {
        const label = crumb.querySelector('small');
        if (label) label.textContent = `${count} 个视频`;
      }
    }
  }

  async function submitBatch(action: 'remove' | 'move' | 'copy') {
    const f = current;
    if (!managing || writing || !f || !writable(f) || !selected.size) return;
    const target = action === 'remove' ? undefined : folderList.find(item => item !== f && writable(item) && String(item.id) === batchTarget.value);
    if (action !== 'remove' && !target) return;
    const selection = [...selected];
    const name = action === 'remove' ? '取消收藏' : action === 'move' ? '移动' : '复制';
    if (action === 'remove' && !confirm(`取消「${f.title}」中的 ${selection.length} 个收藏？其他收藏夹不受影响。`)) return;
    const release = acquireWrite();
    if (!release) return;
    batchFeedback.textContent = `正在${name} ${selection.length} 个视频…`;
    try {
      const result = await manageFolderVideos(action, f, selection, target);
      for (const id of result.done) selected.delete(id);
      for (const id of result.unknown) selected.delete(id);
      refreshPreview(f);
      if (target) refreshPreview(target);
      const fresh = await allFolders().catch(() => null);
      if (fresh) {
        for (const item of [f, target]) {
          if (!item) continue;
          const latest = fresh.list.find(entry => keyOf(entry) === keyOf(item) && writable(entry));
          if (latest) setFolderCount(item, latest.count);
        }
      }
      const unknown = result.unknown.length ? `，${result.unknown.length} 个结果无法确认，已取消勾选，请核对收藏夹内容` : '';
      const retry = selected.size ? `，${selected.size} 个未完成，仍选中，可重试` : '';
      batchFeedback.textContent = `${name}完成 ${result.done.size}/${selection.length} 个${retry}${unknown}${result.error ? `。原因：${result.error}` : ''}`;
      paused = false; recovery.hidden = true;
      previews.forEach(({ gf }) => previewObserver.observe(gf.el));
      reloadFolder();
    } catch (e) {
      batchFeedback.textContent = `${name}失败：${favoriteError(e)}。仍选中 ${selected.size} 个。`;
    } finally { release(); }
  }

  /** 末尾的「新建收藏夹」卡：点开变成表单，标题 + 公开/私密 */
  function newTile(): HTMLElement {
    const tile = h('div', { class: 'fav-new' });
    const idle = () => {
      tile.removeAttribute('data-form');
      tile.replaceChildren(h('button', { class: 'fav-new-btn', type: 'button', onclick: form }, h('span', { class: 'fav-new-plus' }, icon(ICONS.folder)), h('b', {}, '新建收藏夹'), h('small', {}, '最多 20 个字')));
    };
    const form = () => {
      if (writing || sortDraft) return;
      tile.setAttribute('data-form', '');
      const input = h('input', { class: 'fav-new-input', type: 'text', maxlength: '20', placeholder: '收藏夹名称', 'aria-label': '收藏夹名称', autocomplete: 'off' }) as HTMLInputElement;
      const priv = h('input', { type: 'checkbox' }) as HTMLInputElement;
      const count = h('small', { class: 'fav-new-count' }, '0/20');
      const err = h('p', { class: 'fav-new-err', role: 'alert' });
      const submit = h('button', { class: 'fav-new-ok', type: 'submit', disabled: '' }, '创建') as HTMLButtonElement;
      input.addEventListener('input', () => { const n = [...input.value].length; count.textContent = `${n}/20`; submit.disabled = !input.value.trim(); err.textContent = ''; });
      input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') idle(); });
      const el = h('form', { class: 'fav-new-form', onsubmit: async (e: Event) => {
        e.preventDefault();
        const title = input.value.trim();
        if (!title || writing || sortDraft) return;
        if (folderList.some((f) => f.title === title)) { err.textContent = '已经有同名的收藏夹了'; return; }
        const g = listGen;
        const release = acquireWrite();
        if (!release) return;
        submit.disabled = true; submit.textContent = '创建中…';
        try {
          const f = await createFolder(title, priv.checked);
          if (g !== listGen) return;
          folderList.push(f);
          tile.before(folderCard(f, 0));
          idle();
        } catch (x) {
          err.textContent = `创建失败：${(x as Error).message}`;
          submit.disabled = false; submit.textContent = '创建';
          return;
        } finally { release(); }
        open(folderList[folderList.length - 1]);
      } },
        h('div', { class: 'fav-new-head' }, h('b', {}, '新建收藏夹'), count),
        input,
        h('label', { class: 'fav-new-priv' }, priv, h('span', {}, '设为私密'), h('small', {}, '只有自己能看到')),
        err,
        h('div', { class: 'fav-new-acts' }, h('button', { class: 'fav-new-cancel', type: 'button', onclick: idle }, '取消'), submit));
      tile.replaceChildren(el);
      input.focus();
    };
    idle();
    return tile;
  }

  async function remove(f: Folder) {
    if (!writable(f) || f.isDefault || writing || sortDraft) return;
    if (!confirm(`删除收藏夹「${f.title}」？\n里面的 ${f.count} 个收藏会一起删除，无法恢复。`)) return;
    const release = acquireWrite();
    if (!release) return;
    try {
      await deleteFolder(f.id);
    } catch (x) {
      alert(`删除失败：${(x as Error).message}`);
      return;
    } finally { release(); }
    const key = keyOf(f);
    folderList = folderList.filter((x) => keyOf(x) !== key);
    firstPage.delete(key);
    previewQueue.delete(key);
    const removed = previews.get(key);
    if (removed) previewObserver.unobserve(removed.gf.el);
    previews.get(key)?.gf.dispose();
    previews.delete(key);
    shelf.querySelector<HTMLElement>(`.gf-root[data-key="${key}"]`)?.remove();
    if (current && keyOf(current) === key) { gen++; current = null; setManaging(false); if (folderList[0]) open(folderList[0]); else { crumb.replaceChildren(); grid.replaceChildren(); status.replaceChildren(); } }
    if (managing) updateBatchTargets();
    renderSort();
  }

  function reloadFolder() {
    if (!current) return;
    pageFailed = false;
    gen++;
    page = 1;
    more = true;
    busy = false;
    grid.replaceChildren();
    status.replaceChildren();
    load();
  }

  function renderCrumb(f: Folder) {
    crumb.replaceChildren(h('span', {}, f.title), h('small', {}, `${f.count} 个视频`), searchBox);
    if (!writable(f)) crumb.insertBefore(h('small', {}, f.kind ? '订阅内容 · 只读' : '只读'), searchBox);
    if (f.count) {
      const randomBtn = h('button', {
        type: 'button',
        class: 'ghost small fav-random',
        title: '从当前收藏夹随机打开一个视频（页内播放）',
        onclick: async () => {
          if (randomBtn.disabled) return;
          randomBtn.disabled = true;
          try {
            let pool: Video[] = [...grid.querySelectorAll<HTMLElement>('.card:not([data-margin-filtered])')]
              .map((el) => cardData.get(el))
              .filter((v): v is Video => !!v && /^BV[0-9A-Za-z]{10}$/i.test(v.bvid));
            if (!pool.length) {
              const r = await page1(f);
              if (filter) await filter.prepare(r.list.map((v) => v.bvid));
              pool = r.list.filter((v) => /^BV[0-9A-Za-z]{10}$/i.test(v.bvid) && (!filter || filter.allows(targetOfVideo(v))));
            }
            if (!pool.length) return;
            const candidates = pool.length > 1 ? pool.filter((v) => v.bvid !== lastRandomBvid) : pool;
            const pick = candidates[Math.floor(Math.random() * candidates.length)] ?? pool[0];
            lastRandomBvid = pick.bvid;
            openVideoModal({ bvid: pick.bvid, title: pick.title }, randomBtn);
          } catch {}
          finally { randomBtn.disabled = false; }
        },
      }, icon(ICONS.play), '随便看一个') as HTMLButtonElement;
      crumb.append(randomBtn);
    }
    if (f.count && f.kind !== 'season') crumb.append(h('a', { class: 'btn small fav-play-all', href: folderPlayUrl(f), target: '_blank', rel: 'noopener' }, '播放全部'));
    if (writable(f)) {
      const manage = actionButton('批量管理', () => startManaging(f));
      manage.classList.add('fav-manage-toggle');
      manage.disabled = writing || !!sortDraft;
      manage.setAttribute('aria-pressed', String(managing));
      crumb.append(manage);
    }
  }

  function open(f: Folder) {
    if (writing || sortDraft) return;
    if (current && keyOf(current) === keyOf(f) && !query && grid.children.length) return;
    setManaging(false);
    current = f;
    query = '';
    searchInput.value = '';
    clearTimeout(searchTimer);
    shelf.querySelectorAll<HTMLElement>('.gf-root').forEach((el) => el.toggleAttribute('data-current', el.dataset.key === keyOf(f)));
    renderCrumb(f);
    sheet.body.scrollTo({ top: 0 });
    reloadFolder();
  }

  async function load() {
    if (paused || !sheet.isOpen() || !current || busy || !more) return;
    busy = true;
    syncBatch();
    pageFailed = false;
    const g = gen;
    const activeQuery = query;
    const activeScope = searchScope;
    const sk = [...skeleton(page === 1 ? 6 : 3).childNodes];
    grid.append(...sk);
    try {
      const r = await (page === 1 && !activeQuery ? page1(current) : videos(current, page, activeQuery, activeScope));
      if (g !== gen) return;
      await filter?.prepare(r.list.map((v) => v.bvid));
      if (g !== gen) return;
      page++;
      sk.forEach((n) => (n as Element).remove());
      const start = grid.children.length;
      r.list.forEach((v, i) => {
        const card = videoCard(v, start + i, { compact: true });
        const folder = current!;
        if (writable(folder) && !(activeQuery && activeScope === 'all')) {
          const aid = positiveId(v.aid);
          if (!activeQuery && aid) {
            const id = String(aid);
            const input = h('input', {
              type: 'checkbox', value: id, 'aria-label': `选择「${v.title}」`,
            });
            input.checked = selected.has(id);
            input.addEventListener('change', () => {
              if (input.checked) selected.add(id);
              else selected.delete(id);
              for (const box of selectable()) if (box.value === id) box.checked = input.checked;
              syncBatch();
            });
            const check = h('label', { class: 'fav-batch-check' }, input);
            check.addEventListener('click', e => e.stopPropagation());
            card.append(check);
          }
          card.append(favoriteActions(v, folder, () => folderList, (action, target) => {
            if (target) refreshPreview(target);
            if (action !== 'copy') {
              firstPage.delete(keyOf(folder));
              setFolderCount(folder, Math.max(0, folder.count - 1));
              const preview = previews.get(keyOf(folder));
              if (preview) {
                preview.raw = preview.raw.filter(item => item.bvid !== v.bvid); paintPreview(keyOf(folder));
              }
              if (g === gen) { card.remove(); }
            }
            if (target) void allFolders().then(result => {
              if (!result) return;
              for (const entry of result.list) {
                const preview = previews.get(keyOf(entry));
                if ((preview?.folder === folder || preview?.folder === target) && writable(entry)) {
                  setFolderCount(preview.folder, entry.count);
                }
              }
            }).catch(() => {});
          }, () => acquireWrite(true)));
        }
        card.toggleAttribute('data-margin-filtered', filter ? !filter.allows(targetOfVideo(v)) : false);
        grid.append(card);
      });
      more = r.more;
      if (!more) status.replaceChildren(h('span', {}, grid.children.length ? '到底了' : activeQuery ? (activeScope === 'all' ? `全部收藏夹中没有找到「${activeQuery}」相关视频` : `没有找到「${activeQuery}」相关视频`) : '这个收藏夹是空的'));
    } catch (e) {
      if (g !== gen) return;
      sk.forEach((n) => (n as Element).remove());
      pageFailed = true;
      pause(e);
    } finally {
      if (g === gen) { busy = false; updateRetry(); syncBatch(); }
    }
  }

  const paging = new IntersectionObserver((es) => { if (!managing && es.some((e) => e.isIntersecting)) void (isFollowGroup() ? loadFollow() : load()); }, { root: sheet.body, rootMargin: '600px 0px' });
  paging.observe(sentinel);
  const stopFilter = filter?.onChange(() => {
    const f = filter;
    if (!f) return;
    const vids = [...grid.querySelectorAll<HTMLElement>('.card')].map((card) => cardData.get(card)?.bvid);
    void f.prepare(vids).then(() => {
      if (lifetime.signal.aborted) return;
      grid.querySelectorAll<HTMLElement>('.card').forEach((card) => {
        const v = cardData.get(card);
        if (v) card.toggleAttribute('data-margin-filtered', !f.allows(targetOfVideo(v)));
      });
      if (managing && !writing) {
        selected.clear();
        for (const input of grid.querySelectorAll<HTMLInputElement>('.fav-batch-check input')) input.checked = false;
        syncBatch();
      }
      for (const id of previews.keys()) paintPreview(id);
    });
  });
  // 顶栏「收藏夹」弹窗里的「全部收藏」与个人空间「追番／追剧」：本页有收藏夹面板就直接打开对应分栏
  addEventListener('margin:open-fav', (e) => {
    e.preventDefault();
    const tab = (e as CustomEvent<{ tab?: FavGroup }>).detail?.tab;
    const valid = tab && ['created', 'collected', 'bangumi', 'cinema'].includes(tab);
    if (writing) { sheet.open(); return; }
    if (valid && tab !== group) {
      group = tab;
      tabs.set(tab);
      loaded = false;
      loading = false;
      const alreadyOpen = sheet.isOpen();
      sheet.open();
      if (alreadyOpen) void init();
      return;
    }
    sheet.open();
  }, { signal: lifetime.signal });
  onPersonalDispose(() => {
    lifetime.abort();
    sheet.close();
    sheet.open = () => {};
    sheet.el.hidden = true;
    for (const { gf } of previews.values()) gf.dispose();
    gen++; listGen++; opening++;
    checkedAfterWrite = undefined;
    clearTimeout(searchTimer);
    stopColumns(); stopFilter?.();
    paging.disconnect(); previewObserver.disconnect();
    previewQueue.clear(); previews.clear(); firstPage.clear(); seasons.clear();
  }, { once: true, signal: lifetime.signal });
  return sheet;
}
