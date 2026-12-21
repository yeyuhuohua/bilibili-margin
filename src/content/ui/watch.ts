/**
 * Watch-page rearrangement core (WatchSkin): does not replace Bilibili's native player / danmaku / comments, only swaps in a Shadow DOM top bar identical to the home page,
 * and rewrites Bilibili's theme variables and layout with global styles (CSS variables pierce the comment area's Shadow DOM).
 * Also assembles watch-page-specific features: HDR enhancement, HD split view, Listening Mode, the triple animation, Watch Later resume, and more.
 */
import { addCurrentTrack } from '../listening-queue';
import { attachVideoGlow } from './video-glow';
import { hasUpPlayerPreference, installStudy } from './study';
import { openBookmarks } from './bookmarks';
import { matchesShortcut } from '../shortcuts';
import { watchLights } from './watch-lights';
import { every } from '../sched';
import type { Settings } from '../../shared/settings';
import { loadSettings, saveSettings, setSettingsMembership } from '../../shared/settings';
import { buildWatchShareUrl } from '../../shared/video-modal';
import type { BiliId } from '../../shared/json';
import { fmtDuration, h, icon, ICONS, guardTyping, scrollWindowToElement } from '../dom';
import { toast } from './controls';
import { addWatchLater } from '../api/search';
import { resumeWatchLater } from '../api/watchlater-resume';
import { createFavorites } from './favorites';
import { COURSE_ENTRY, createHeader, type Header, SEARCH_COMMAND_ENTRY, SITE_LINKS } from './header';
import { attachPreview } from './preview';
import { createSettingsPanel, type SettingsPanel } from './settings-panel';
import type { Sheet } from './sheet';
import { filtersIn } from './liquid-glass';
import { createFloatingMenu } from './floating-menu';
import { createCommandPalette, type Command } from './command-palette';
import { createContextMenu } from './context-menu';
import { bindCardMenu } from './card-menu';
import { createLaterDrawer } from './drawer';
import { createScrollRuler } from './scroll-ruler';
import { skinComments } from './comment-skin';
import css from '../styles/index';
import { mountUpdateNotice } from './update-notice';
import { mountSearchControls } from './search-controls';
import { mountSearchPlayButtons } from './search-play';
import { mountCardPlayback } from './card-play';
import { attachNavigationGlass } from './navigation-glass';
import { BackgroundLayer } from '../bg/background';
import { startTriple } from './triple';
import { startWatchCard } from './watch-card';
import { watchPod } from './watch-pod';
import { attachUserCard } from './user-card';
import { uiReducedMotion as reducedMotion } from '../motion';
import { FilterRuntime } from '../filter-runtime';
import { openBili } from '../navigation';
import { fadeTheme, ThemeWriter } from './theme-writer';
import type { BinaryTheme, SunMoon } from './sun-moon';
import { WatchHdrController } from './watch-hdr';
import { isCompactWatchViewport } from './watch-compact';
import { HD_MIN_VIEWPORT_WIDTH, WatchHdController } from './watch-hd';
import type { VideoProgressController } from './video-progress';
import { installRightDragGuard, isGestureContextMenu } from './gesture-guard';
import { openLightbox } from './lightbox';
import { bindShortcutsHelpKey, createShortcutsHelp } from './shortcuts-help';
import type { SkinKind } from '../routes';

// IconMCP headphones, normalized from its 16-unit grid to the shared 24-unit wrapper.
const LISTEN_ICON = '<g data-iconmcp="headphones" transform="scale(1.5)" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.25 10 L2.25 8 A5.75 5.75 0 0 1 13.75 8 L13.75 10"/><rect x="2.25" y="9" width="3.25" height="4.75" rx="1"/><rect x="10.5" y="9" width="3.25" height="4.75" rx="1"/></g>';

const hasCommentHash = () => /^#(?:reply\d+|comment)/i.test(location.hash);
function playerVideo(pageFallback = false): HTMLVideoElement | null {
  const wrap = document.querySelector('.bpx-player-video-wrap');
  return wrap?.querySelector('video') ?? wrap?.querySelector<HTMLVideoElement>('bwp-video')
    ?? document.querySelector<HTMLVideoElement>(':is(.bpx-player-container, #bilibili-player, .bilibili-player, .bilibili-player-video) :is(video, bwp-video)')
    ?? (pageFallback ? document.querySelector<HTMLVideoElement>('video, bwp-video') : null);
}

/**
 * 播放页：不替换 B 站原生播放器、弹幕、评论，只做两件事——
 * 1) 换上和首页一致的顶栏（Shadow DOM）；
 * 2) 用全局样式重写 B 站的主题变量和版式（变量能穿透评论区的 Shadow DOM）。
 */
export class WatchSkin {
  readonly host: HTMLElement;
  readonly filter: FilterRuntime;
  private bg = new BackgroundLayer();
  private bgHost: HTMLElement;
  private bgApp: HTMLElement;
  private app: HTMLElement;
  private head: Header;
  private panel: SettingsPanel;
  private fav: Sheet;
  private screenSync?: () => void;
  private syncHeaderHide?: () => void;
  private autoDone = '';
  private wideDone = '';
  private media = matchMedia('(prefers-color-scheme: dark)');
  private themeWriter = new ThemeWriter();
  private syncGlow?: () => void;
  private hdr?: WatchHdrController;
  private hd?: WatchHdController;
  private videoProgress?: VideoProgressController;
  private abLoop: {
    start: number | null;
    end: number | null;
    key: string;
    video: HTMLVideoElement | null;
    bar?: HTMLElement;
    onTime?: () => void;
    onEnded?: () => void;
    onDuration?: () => void;
  } = { start: null, end: null, key: '', video: null };
  private music: Promise<{ open: () => void }> | null = null;
  private musicTheme?: SunMoon;
  private activeTheme?: SunMoon;
  private closeCoursePanels?: () => void;

  constructor(private settings: Settings, private kind: SkinKind | 'course' = 'watch') {
    const de = document.documentElement;
    const isWatch = kind === 'watch';
    const isFestival = kind === 'festival';
    const hasPlayer = isWatch || isFestival;
    if (isWatch && /^\/list\/watchlater\/?$/.test(location.pathname)) void resumeWatchLater();
    if (isWatch) this.bg.cap(30);
    // 全局换皮样式（watch.css + pages.css）由入口脚本在 document_start 挂上（见 main.ts skinStyle），这里只补类名
    if (!isFestival) de.classList.add('margin-skin');
    de.classList.add(`margin-${kind}`);
    if (hasPlayer) this.syncPlayerCompatibility();

    // Shader 背景：独立宿主，fixed 铺满、z-index -1，在 B 站内容之下、画布底色之上；活动页只改顶栏和播放器，不铺背景
    const bgHost = this.bgHost = h('div', { id: 'margin-bg' });
    const bgRoot = bgHost.attachShadow({ mode: 'open' });
    bgRoot.append(h('style', {}, css));
    this.bgApp = h('div', { class: 'app bgwrap' }, this.bg.el);
    bgRoot.append(this.bgApp);
    if (!isFestival) de.append(bgHost);
    else bgHost.hidden = true;

    this.host = h('div', { id: 'margin-watch-top' });
    const root = this.host.attachShadow({ mode: 'open' });
    guardTyping(this.host);
    root.append(h('style', {}, css));

    this.filter = new FilterRuntime(settings);
    this.panel = createSettingsPanel(() => this.settings, () => this.bg.shader);
    this.fav = createFavorites((g) => attachPreview(g, () => this.settings.hoverPreview), () => this.settings.favDirect, this.filter);
    const open = (u: string) => openBili(u);
    const clickSel = (sel: string) => (document.querySelector(sel) as HTMLElement | null)?.click();
    const later = createLaterDrawer(() => this.app, this.filter);
    const scrollToTop = () => {
      if (!this.hd?.scrollTop(reducedMotion())) scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' });
    };
    const enqueue = () => void addCurrentTrack().then(message => toast(this.app, message));
    if (isWatch) installStudy(() => playerVideo(true));
    const bookmarks = () => void openBookmarks(this.app, () => playerVideo(true), {
      start:this.abLoop.start, end:this.abLoop.end,
      set:(start,end)=>{
        this.clearAbLoop(true);
        const v=playerVideo(true);
        if (start===undefined || end===undefined || !v) return;
        this.abLoop.start=start; this.abLoop.end=end;
        this.abLoop.key=location.pathname+location.search;
        this.attachAbListeners(v); this.paintAbBar(v);
      },
    });
    if (isWatch) document.addEventListener('keydown', event => {
      const el = event.composedPath()[0];
      if (event.defaultPrevented || event.repeat || event.isComposing || !matchesShortcut(event, 'listenAdd')) return;
      if (el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      event.preventDefault();
      enqueue();
    });
    const playerCmds: Command[] = hasPlayer ? [
      { id: 'w-top', title: '回到顶部', cat: '操作', icon: ICONS.top, run: scrollToTop },
      { id: 'w-web', title: '网页全屏', cat: '操作', icon: ICONS.image, keys: ['全屏'], run: () => clickSel('.bpx-player-ctrl-web') },
      { id: 'w-wide', title: '宽屏模式', cat: '操作', icon: ICONS.image, keys: ['宽屏'], run: () => clickSel('.bpx-player-ctrl-wide') },
      { id: 'w-hdr', title: '切换 SDR 转 HDR 增强', cat: '操作', icon: ICONS.sun, keys: ['hdr', '画质', 'sdr'], shortcut: settings.shortcuts.hdr, run: () => this.hdr?.toggle() },
    ] : kind === 'live' ? [
      { id: 'w-top', title: '回到顶部', cat: '操作', icon: ICONS.top, run: scrollToTop },
      { id: 'l-web', title: '直播网页全屏', cat: '操作', icon: ICONS.image, keys: ['全屏', '剧场'], run: () => clickSel('.bilibili-live-player-video-controller-web-fullscreen-btn button, [data-title="网页全屏"], .live-player-mounter [title*="网页全屏"]') },
      { id: 'l-mute', title: '直播静音 / 取消静音', cat: '操作', icon: LISTEN_ICON, keys: ['静音', '声音', 'mute'], run: () => { const v = playerVideo(true); if (v) { v.muted = !v.muted; toast(this.app, v.muted ? '已静音' : '已取消静音'); } } },
      { id: 'l-pip', title: '切换直播画中画', cat: '操作', icon: ICONS.live, keys: ['pip', '画中画', '小窗'], shortcut: settings.shortcuts.pip, run: () => { void this.togglePip(); } },
      { id: 'l-shot', title: '截取直播画面', cat: '操作', icon: ICONS.image, keys: ['截图', '截屏', 'screenshot'], shortcut: settings.shortcuts.screenshot, run: () => { void this.captureVideoFrame(); } },
      { id: 'l-copy', title: '复制直播间链接', cat: '操作', icon: ICONS.link, keys: ['分享', '直播'], run: () => navigator.clipboard.writeText(location.origin + location.pathname).then(() => toast(this.app, '直播间链接已复制'), () => toast(this.app, '复制失败')) },
    ] : [{ id: 'w-top', title: '回到顶部', cat: '操作', icon: ICONS.top, run: scrollToTop }];
    const watchCmds: Command[] = isWatch ? [
      ...playerCmds,
      { id: 'w-bookmarks', title: '时间点书签', cat: '操作', icon: ICONS.book, keys: ['备注', '标记'], run: bookmarks },
      { id: 'w-comments', title: '看评论', cat: '跳转', icon: ICONS.message, keys: ['评论'], run: () => { if (!this.hd?.showComments()) scrollWindowToElement(document.querySelector('#commentapp, bili-comments, .comment-container'), { offset: 80, smooth: true }); } },
      { id: 'w-hd', title: '切换 HD 分栏布局', cat: '操作', icon: ICONS.zone, keys: ['hd', '分栏', '布局'], shortcut: settings.shortcuts.hd, run: () => { void this.toggleHdLayout(); } },
      { id: 'w-hd-tab', title: '切换 HD 右栏（评论 / 相关推荐）', cat: '操作', icon: ICONS.message, keys: ['hd', '评论', '推荐', '分栏', 'tab'], shortcut: settings.shortcuts.hdTab, run: () => { const next = this.hd?.toggleTab(); toast(this.app, next ? (next === 'comments' ? 'HD 右栏：评论' : 'HD 右栏：相关推荐') : `请先开启 HD 分栏布局 (${settings.shortcuts.hd})`); } },
      { id: 'w-listen-add', title: '加入聆听列表', cat: '操作', icon: ICONS.later, shortcut: settings.shortcuts.listenAdd, run: enqueue },
      { id: 'w-music', title: '听歌模式', cat: '操作', icon: LISTEN_ICON, keys: ['音乐', '歌词'], run: () => { void this.openMusic(); } },
      { id: 'w-later', title: '把这个视频加入稍后再看', cat: '操作', icon: ICONS.later, keys: ['稍后'], run: async () => { const bv = location.href.match(/BV\w+/)?.[0]; if (!bv) return; const r = await addWatchLater(bv); toast(this.app, r.msg, r.ok ? { label: '查看', run: () => later.open() } : undefined); } },
      { id: 'w-copy', title: '复制视频链接', cat: '操作', icon: ICONS.link, keys: ['分享'], run: () => navigator.clipboard.writeText(buildWatchShareUrl(location.href)).then(() => toast(this.app, '链接已复制'), () => toast(this.app, '复制失败')) },
      { id: 'w-copy-time', title: '复制当前进度链接', cat: '操作', icon: ICONS.history, keys: ['时间', '进度', '空降', '分享'], run: () => { void this.copyCurrentTimeLink(); } },
      { id: 'w-shot', title: '截取当前视频帧', cat: '操作', icon: ICONS.image, keys: ['截图', '截屏', 'screenshot'], shortcut: settings.shortcuts.screenshot, run: () => { void this.captureVideoFrame(); } },
      { id: 'w-cover', title: '查看 / 下载视频封面', cat: '操作', icon: ICONS.image, keys: ['封面', '原图', 'cover'], run: () => { this.viewVideoCover(); } },
      { id: 'w-pip', title: '切换画中画', cat: '操作', icon: ICONS.live, keys: ['pip', '画中画', '小窗'], shortcut: settings.shortcuts.pip, run: () => { void this.togglePip(); } },
      { id: 'w-ab-a', title: '设置 A-B 循环起点', cat: '操作', icon: ICONS.history, keys: ['ab', '循环', '复读', '起点'], shortcut: settings.shortcuts.abStart, run: () => { this.setAbPoint('a'); } },
      { id: 'w-ab-b', title: '设置 A-B 循环终点', cat: '操作', icon: ICONS.history, keys: ['ab', '循环', '复读', '终点'], shortcut: settings.shortcuts.abEnd, run: () => { this.setAbPoint('b'); } },
      { id: 'w-ab-clear', title: '清除 A-B 循环', cat: '操作', icon: ICONS.close, keys: ['ab', '循环', '清除'], shortcut: settings.shortcuts.abClear, run: () => { this.setAbPoint('clear'); } },
    ] : playerCmds;
    const shortcuts = createShortcutsHelp();
    const palette = createCommandPalette([
      ...watchCmds,
      { id: 'fav', title: '打开收藏夹', cat: '操作', icon: ICONS.fav, keys: ['收藏'], run: () => this.fav.open() },
      { id: 'theme', title: '切换亮色 / 暗色', cat: '操作', icon: ICONS.moon, keys: ['主题', '夜间'], run: () => this.head.sunMoon.toggle() },
      { id: 'wallpaper-studio', title: '打开动态壁纸库', desc: '管理本地视频与 Steam 431960 动态壁纸', cat: '操作', icon: ICONS.play, keys: ['壁纸', '动态壁纸', '背景', 'wallpaper', 'steam', '431960'], run: () => { void chrome.runtime.sendMessage({ margin: 'open-wallpaper-manager' }); } },
      { id: 'settings', title: '打开设置', cat: '操作', icon: ICONS.gear, run: () => this.panel.sheet.open() },
      { id: 'shortcuts', title: '查看快捷键速查', cat: '操作', icon: ICONS.gear, keys: ['快捷键', '帮助', 'shortcut', 'help', '?'], shortcut: '?', run: () => shortcuts.open() },
      { id: 'home', title: '回首页', cat: '跳转', icon: ICONS.logo, run: () => { location.href = 'https://www.bilibili.com/'; } },
      { id: 'later', title: '稍后再看', cat: '跳转', icon: ICONS.later, keys: ['watchlater'], run: () => later.open() },
      { id: 'history', title: '观看历史', cat: '跳转', icon: ICONS.history, run: () => open('https://www.bilibili.com/history') },
      { id: 'off', title: '本次回到 B 站原版', cat: '操作', icon: ICONS.exit, keys: ['原版'], run: () => { sessionStorage.setItem('margin:off', '1'); location.reload(); } },
    ], () => !this.host.hidden && (kind !== 'course' || (de.dataset.marginCourseScreen !== 'web' && !document.fullscreenElement)));
    if (kind === 'course') this.closeCoursePanels = () => {
      this.panel.sheet.close();
      this.fav.close();
      later.close();
      palette.close();
      shortcuts.close();
    };
    const cm = createContextMenu();
    this.head = createHeader({
      onTheme: t => this.selectTheme(t, this.head.sunMoon),
      onThemeReveal: fade => this.revealTheme(fade, this.head.sunMoon),
      commandOnly: kind === 'search',
      onSettings: () => this.panel.sheet.open(),
      onSearch: (q, origin) => palette.open(q, origin),
      msgRemind: () => this.settings.msgRemind,
      filter: this.filter,
      tabs: [
        ...SITE_LINKS,
        ...(isWatch ? [{ title: '书签', icon: ICONS.book, run: bookmarks }] : []),
        ...(isWatch ? [{ title: '加入列表', icon: ICONS.later, run: enqueue }, { title: '听歌', icon: LISTEN_ICON, run: () => { void this.openMusic(); } }] : []),
        'separator',
        { title: '收藏', icon: ICONS.fav, run: () => this.fav.open() },
        { title: '稍后', icon: ICONS.later, run: () => later.open() },
        COURSE_ENTRY,
        { title: '原版', icon: ICONS.exit, run: () => { sessionStorage.setItem('margin:off', '1'); location.reload(); } },
      ],
    });
    const listen = this.head.el.querySelector('[aria-label="听歌"]');
    if (listen) {
      listen.setAttribute('data-tip', '听歌模式');
      // Only prefetch the small UI on intent. The 3D engine stays out of normal video sessions.
      const warm = () => { void import('./music-mode').catch(() => {}); };
      listen.addEventListener('pointerenter', warm, { once: true, passive: true });
      listen.addEventListener('focus', warm, { once: true });
    }
    const click = (sel: string) => (document.querySelector(sel) as HTMLElement | null)?.click();
    const quick = kind === 'course' ? null : createFloatingMenu([
      { label: '回到顶部', en: 'Back to Top', run: scrollToTop },
      ...(isWatch ? [
        { label: '看评论', en: 'Comments', run: () => { if (!this.hd?.showComments()) scrollWindowToElement(document.querySelector('#commentapp, bili-comments, .comment-container'), { offset: 80, smooth: true }); } },
        { label: 'HD 分栏', en: 'HD Split', run: () => { void this.toggleHdLayout(); } },
        { label: '网页全屏', en: 'Web Fullscreen', run: () => click('.bpx-player-ctrl-web') },
        { label: '宽屏模式', en: 'Wide Mode', run: () => click('.bpx-player-ctrl-wide') },
        { label: 'HDR 增强', en: 'SDR → HDR', run: () => this.hdr?.toggle() },
      ] : []),
      { label: '收藏夹', en: 'Favorites', run: () => this.fav.open() },
    ]);
    const backTop = kind === 'search' ? h('button', { type: 'button', class: 'page-back-top', hidden: true, 'aria-label': '返回顶部',
      onclick: () => window.scrollTo({ top: 0, behavior: reducedMotion() ? 'instant' : 'smooth' }) }, icon(ICONS.arrowUp)) : undefined;
    this.app = h('div', { class: 'app wt', 'data-bg': 'off', 'data-glass': settings.glass, 'data-glass-preset': settings.glassPreset, 'data-kind': kind }, this.head.el, quick?.el ?? null, createScrollRuler(backTop), backTop ?? null, this.panel.sheet.el, this.fav.el, palette.el, shortcuts.el, later.el, cm.el);
    // 标记抽屉状态；大面板使用实底，可见背景保持动态。
    const playback = mountCardPlayback(root, this.app, this.bg);
    playback.addEventListener('abort', () => this.clearAbLoop(true), { once: true });
    bindShortcutsHelpKey(shortcuts, this.app, playback);
    root.append(this.app);
    mountUpdateNotice(this.app);
    if (kind === 'search') {
      // Follow the effective layer, including late image loads and an empty wallpaper library.
      const syncFilter = () => {
        const mode = this.bg.el.dataset.mode;
        de.classList.toggle('margin-custom-wallpaper', mode === 'image' || mode === 'wallpaper');
      };
      const layer = new MutationObserver(syncFilter);
      layer.observe(this.bg.el, { attributes: true, attributeFilter: ['data-mode'] });
      syncFilter();
      playback.addEventListener('abort', () => {
        layer.disconnect();
        de.classList.remove('margin-custom-wallpaper');
      }, { once: true });
      playback.addEventListener('abort', mountSearchControls(), { once: true });
      mountSearchPlayButtons(cm, playback, {
        toastRoot: () => this.app,
        onLater: () => later.open(),
        onBlock: (target) => { void this.blockUp(target); },
      });
      const cmdBtn = this.head.el.querySelector<HTMLButtonElement>('.top-command');
      if (cmdBtn) {
        installRightDragGuard();
        cmdBtn.addEventListener('contextmenu', (e) => {
          if (isGestureContextMenu(e) || e.shiftKey) return;
          e.preventDefault();
          cm.show(e.clientX, e.clientY, [{
            label: '隐藏「命令」按钮',
            icon: ICONS.close,
            run: () => {
              void setSettingsMembership({ key: 'headHide', item: SEARCH_COMMAND_ENTRY, included: true });
              toast(this.app, '已隐藏「命令」按钮，可在「设置 → 搜索与顶栏」重新显示');
            },
          }], cmdBtn);
        });
      }
    }
    if (isWatch) { skinComments(); alignAuthorCard(); }
    if (isWatch || kind === 'page') {
      // document_start 时 body 可能尚未创建，原生评论事件从根节点委托。
      const stop = attachUserCard(de, this.app);
      document.addEventListener('margin:page-dispose', stop, { once: true });
    }
    const lg = filtersIn(root);
    attachNavigationGlass(this.head, lg);
    const favGrid = this.fav.el.querySelector('.fav-grid') as HTMLElement | null;
    if (favGrid) bindCardMenu(favGrid, cm, () => this.app, { onLater: () => later.open() });
    de.append(this.host);

    this.applyTheme();
    this.media.addEventListener('change', () => this.applyTheme());
    // 搜索页没有播放器；普通视频、番剧、列表等换皮页都运行播放器相关设置
    if (kind !== 'search' && kind !== 'course') this.watchScreen();
    if (isWatch || kind === 'live' || isFestival) this.watchHeaderAutoHide();
    if (isWatch) {
      this.hd = new WatchHdController(settings);
      if (settings.videoProgress) void this.syncVideoProgress();
      this.ensureReplySeek();
      startTriple();
      watchPod();
      startWatchCard();
    }
    if (isWatch || kind === 'live') {
      document.addEventListener('keydown', (e) => {
        if (e.defaultPrevented || e.repeat || e.isComposing) return;
        const t = e.composedPath()[0] as HTMLElement | undefined;
        if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
        if (this.app.classList.contains('sheeted')
          || this.app.querySelector('.cp[data-open="true"], .lb, .sh-layer[data-open="true"], .vm-layer[data-state="open"]')
          || document.documentElement.classList.contains('margin-listening-bg')) return;
        if (this.app.querySelector('dialog[open]')) return;
        if (isWatch && matchesShortcut(e, 'bookmarks')) {
          e.preventDefault(); bookmarks();
        } else if (isWatch && matchesShortcut(e, 'focus')) {
          e.preventDefault(); de.classList.toggle('margin-focus');
        } else if (matchesShortcut(e, 'pip')) {
          e.preventDefault();
          void this.togglePip();
        } else if (matchesShortcut(e, 'screenshot')) {
          e.preventDefault();
          void this.captureVideoFrame();
        } else if (isWatch && matchesShortcut(e, 'hd')) {
          e.preventDefault();
          void this.toggleHdLayout();
        } else if (isWatch && matchesShortcut(e, 'hdTab')) {
          if (!this.hd?.isActive()) return;
          e.preventDefault();
          const next = this.hd.toggleTab();
          if (next) toast(this.app, next === 'comments' ? 'HD 右栏：评论' : 'HD 右栏：相关推荐');
        } else if (isWatch && matchesShortcut(e, 'abStart')) {
          e.preventDefault();
          this.setAbPoint('a');
        } else if (isWatch && matchesShortcut(e, 'abEnd')) {
          e.preventDefault();
          this.setAbPoint('b');
        } else if (isWatch && matchesShortcut(e, 'abClear')) {
          e.preventDefault();
          this.setAbPoint('clear');
        } else if (isWatch && (matchesShortcut(e, 'frameBack') || matchesShortcut(e, 'frameForward'))) {
          const v = playerVideo(true);
          if (!v || !v.paused || !Number.isFinite(v.duration)) return;
          e.preventDefault();
          const dir = matchesShortcut(e, 'frameForward') ? 1 : -1;
          const next = Math.max(0, Math.min(v.duration, v.currentTime + dir / 30));
          v.currentTime = next;
          toast(this.app, `逐帧 ${dir > 0 ? '+1' : '-1'} 帧 · ${next.toFixed(2)}s`);
        }
      }, { signal: playback });
    }
  }

  setCourseVisible(visible: boolean): void {
    if (this.kind !== 'course' || this.host.hidden === !visible) return;
    this.host.hidden = this.bgHost.hidden = !visible;
    this.head.setMsgRemind(visible && this.settings.msgRemind);
    if (visible) this.applyTheme();
    else {
      this.closeCoursePanels?.();
      document.documentElement.classList.remove('margin-has-bg', 'margin-header-static');
      void this.bg.apply({ ...this.settings.bg, mode: 'off' }, this.resolved()).catch(() => {});
    }
  }

  update(s: Settings): void {
    s = this.themeWriter.sync(s);
    if (this.app.dataset.glass !== s.glass) this.app.dataset.glass = s.glass;
    if (this.app.dataset.glassPreset !== s.glassPreset) this.app.dataset.glassPreset = s.glassPreset;
    this.app.classList.toggle('margin-ui-still', !s.uiEffects);
    const prev = this.settings;
    this.settings = s;
    document.documentElement.classList.toggle('margin-header-static', this.settings.headerStatic);
    this.app.classList.toggle('header-static', this.settings.headerStatic);
    if (this.kind === 'watch' || this.kind === 'festival') {
      this.syncPlayerCompatibility();
      if (prev.videoGlow !== s.videoGlow) this.syncGlow?.();
      this.hdr?.update(s);
      this.hd?.update(s);
      if (this.kind === 'watch' && (s.videoProgress !== prev.videoProgress || s.videoProgressMode !== prev.videoProgressMode ||
          s.reduceMotion !== prev.reduceMotion || s.uiEffects !== prev.uiEffects)) void this.syncVideoProgress();
    }
    this.filter.update(s);
    if (prev.reduceMotion !== s.reduceMotion || prev.theme !== s.theme || JSON.stringify(prev.bg) !== JSON.stringify(s.bg)) this.applyTheme();
    if (prev.webScroll !== s.webScroll || prev.wide !== s.wide || prev.autoWeb !== s.autoWeb || prev.watchHdLayout !== s.watchHdLayout) {
      this.autoDone = '';
      this.wideDone = '';
      this.screenSync?.();
    }
    if (prev.watchHeaderHide !== s.watchHeaderHide || prev.headerStatic !== s.headerStatic) this.syncHeaderHide?.();
    this.head.setMsgRemind(s.msgRemind);
    this.panel.sync(s);
  }

  private async syncVideoProgress(): Promise<void> {
    if (!this.videoProgress && this.settings.videoProgress) {
      try {
        const { VideoProgressController } = await import('./video-progress');
        if (!this.settings.videoProgress || !this.app.isConnected) return;
        this.videoProgress ??= new VideoProgressController(this.app);
      } catch {
        if (this.settings.videoProgress) toast(this.app, '进度卡片加载失败，请刷新页面后重试。');
        return;
      }
    }
    const s = this.settings;
    this.videoProgress?.update(s.videoProgress, s.videoProgressMode, s.reduceMotion || !s.uiEffects);
  }

  private async openMusic(): Promise<void> {
    try {
      this.music ??= import('./music-mode').then(module => {
        const mode = module.createMusicMode(active => {
          this.syncGlow?.();
          this.bg.cap(active ? 24 : 30);
          this.screenSync?.();
        }, t => this.selectTheme(t, mode.theme), fade => this.revealTheme(fade, mode.theme), opaque => this.bg.hold('record', opaque));
        this.musicTheme = mode.theme;
        mode.theme.set(this.head.sunMoon.set(this.resolved()));
        return mode;
      });
      (await this.music).open();
    } catch { this.music = null; toast(this.app, '听歌模式加载失败，请重试。'); }
  }

  private async toggleHdLayout(): Promise<void> {
    const next = !this.settings.watchHdLayout;
    try {
      const saved = await saveSettings({ watchHdLayout: next });
      this.update(saved);
      if (next && innerWidth < HD_MIN_VIEWPORT_WIDTH) {
        toast(this.app, `已开启 HD 分栏（窗口宽度达到 ${HD_MIN_VIEWPORT_WIDTH}px 后生效）`);
      } else {
        toast(this.app, next ? '已开启 HD 分栏布局' : '已关闭 HD 分栏布局');
      }
    } catch {
      toast(this.app, 'HD 分栏设置保存失败，请重试');
    }
  }

  private async copyCurrentTimeLink(): Promise<void> {
    const v = playerVideo(true);
    const sec = v && Number.isFinite(v.currentTime) ? Math.floor(v.currentTime) : 0;
    const url = buildWatchShareUrl(location.href, sec > 0 ? sec : undefined);
    try {
      await navigator.clipboard.writeText(url);
      toast(this.app, sec > 0 ? `已复制 ${fmtDuration(sec)} 进度链接` : '链接已复制');
    } catch {
      toast(this.app, '复制失败');
    }
  }

  private async captureVideoFrame(): Promise<void> {
    const v = playerVideo(true);
    if (!v || !(v instanceof HTMLVideoElement) || !v.videoWidth || !v.videoHeight) {
      toast(this.app, '当前播放器暂不支持直接截取画面');
      return;
    }
    const saveFile = (blob: Blob, name: string) => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.hidden = true;
      document.body.append(a);
      try { a.click(); } finally { a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60_000); }
    };
    try {
      const canvas = document.createElement('canvas');
      canvas.width = v.videoWidth;
      canvas.height = v.videoHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('画布不可用');
      ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(out => (out ? resolve(out) : reject(new Error('导出图片失败'))), 'image/png');
      });
      const bvid = location.pathname.match(/BV[0-9A-Za-z]{10}/i)?.[0] || 'video';
      const sec = Number.isFinite(v.currentTime) ? Math.floor(v.currentTime) : 0;
      const stamp = `${String(Math.floor(sec / 60)).padStart(2, '0')}-${String(sec % 60).padStart(2, '0')}`;
      const filename = `margin-${bvid}-${stamp}.png`;
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        try {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
          toast(this.app, `已复制视频截图（${canvas.width}×${canvas.height}）`, {
            label: '保存 PNG',
            run: () => saveFile(blob, filename),
          });
          return;
        } catch { /* 剪贴板写入被拒绝时自动降级直接下载 */ }
      }
      saveFile(blob, filename);
      toast(this.app, `已保存视频截图（${canvas.width}×${canvas.height}）`);
    } catch {
      toast(this.app, '视频截图失败，可能受跨域或解码器限制');
    }
  }

  private async togglePip(): Promise<void> {
    if (!document.pictureInPictureEnabled) {
      toast(this.app, '当前浏览器不支持画中画');
      return;
    }
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
        toast(this.app, '已退出画中画');
        return;
      }
      const v = playerVideo(true);
      if (!v || !(v instanceof HTMLVideoElement) || typeof v.requestPictureInPicture !== 'function') {
        toast(this.app, '当前播放器暂不支持原生画中画');
        return;
      }
      await v.requestPictureInPicture();
    } catch {
      toast(this.app, '切换画中画失败，请确认视频已开始加载');
    }
  }

  private viewVideoCover(): void {
    const clean = (raw: string | null | undefined): string => {
      if (!raw) return '';
      const trimmed = raw.trim();
      const full = trimmed.startsWith('//') ? `https:${trimmed}` : trimmed.replace(/^http:/i, 'https:');
      if (!/^https:\/\/([a-z0-9-]+\.)*(hdslb\.com|biliimg\.com)\//i.test(full)) return '';
      return full.replace(/@[^/?#]+$/, '');
    };
    let cover = clean(document.querySelector<HTMLMetaElement>('meta[property="og:image"], meta[itemprop="image"]')?.content)
      || clean(playerVideo(true)?.poster);
    if (!cover) {
      for (const s of document.scripts) {
        const text = s.textContent ?? '';
        if (!text.includes('__INITIAL_STATE__')) continue;
        const m = text.match(/"videoData"\s*:\s*\{[^]{0,1200}?"pic"\s*:\s*"([^"]+)"/);
        if (m) { cover = clean(m[1].replace(/\\u002F/gi, '/')); if (cover) break; }
      }
    }
    if (!cover) { toast(this.app, '未找到当前视频封面'); return; }
    if (this.host.shadowRoot) openLightbox([cover], 0, this.host.shadowRoot);
  }

  private paintAbBar(v?: HTMLVideoElement | null): void {
    this.abLoop.bar?.remove();
    this.abLoop.bar = undefined;
    document.getElementById('margin-ab-bar')?.remove();
    const vid = v ?? this.abLoop.video ?? playerVideo(true);
    const dur = vid && Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : 0;
    if (!dur || this.abLoop.start === null) return;
    const track = vid?.closest('.bpx-player-container, #bilibili-player, .bilibili-player')?.querySelector<HTMLElement>('.bpx-player-progress-schedule')
      ?? document.querySelector<HTMLElement>('.bpx-player-progress-schedule');
    if (!track) return;
    const wrap = document.createElement('div');
    wrap.id = 'margin-ab-bar';
    wrap.setAttribute('aria-hidden', 'true');
    wrap.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:3;overflow:visible;border-radius:inherit';
    const leftA = Math.max(0, Math.min(100, (this.abLoop.start / dur) * 100));
    const mark = document.createElement('span');
    if (this.abLoop.end !== null && this.abLoop.end > this.abLoop.start) {
      const width = Math.max(0.4, Math.min(100 - leftA, ((this.abLoop.end - this.abLoop.start) / dur) * 100));
      mark.dataset.ab = 'range';
      mark.dataset.range = `${this.abLoop.start.toFixed(2)}:${this.abLoop.end.toFixed(2)}`;
      mark.style.cssText = `position:absolute;top:-1px;bottom:-1px;left:${leftA.toFixed(3)}%;width:${width.toFixed(3)}%;background:#fb7299;opacity:.88;border-radius:2px;box-shadow:0 0 0 1px rgb(255 255 255 / .55)`;
    } else {
      mark.dataset.ab = 'a';
      mark.dataset.point = this.abLoop.start.toFixed(2);
      mark.style.cssText = `position:absolute;top:-3px;bottom:-3px;left:${leftA.toFixed(3)}%;width:2px;background:#fb7299;border-radius:2px;box-shadow:0 0 0 1px rgb(255 255 255 / .65)`;
    }
    wrap.append(mark);
    track.append(wrap);
    this.abLoop.bar = wrap;
  }

  private detachAbListeners(): void {
    const old = this.abLoop.video;
    if (old) {
      if (this.abLoop.onTime) old.removeEventListener('timeupdate', this.abLoop.onTime);
      if (this.abLoop.onEnded) old.removeEventListener('ended', this.abLoop.onEnded);
      if (this.abLoop.onDuration) old.removeEventListener('durationchange', this.abLoop.onDuration);
    }
    this.abLoop.onTime = undefined;
    this.abLoop.onEnded = undefined;
    this.abLoop.onDuration = undefined;
  }

  private attachAbListeners(v: HTMLVideoElement): void {
    this.detachAbListeners();
    const onTime = () => {
      if (this.abLoop.key !== `${location.pathname}${location.search}`) { this.clearAbLoop(true); return; }
      if (this.abLoop.start !== null && this.abLoop.end !== null && v.currentTime >= this.abLoop.end) {
        v.currentTime = this.abLoop.start;
      }
    };
    const onEnded = () => {
      if (this.abLoop.key !== `${location.pathname}${location.search}`) { this.clearAbLoop(true); return; }
      if (this.abLoop.start !== null && this.abLoop.end !== null) {
        v.currentTime = this.abLoop.start;
        void v.play().catch(() => {});
      }
    };
    const onDuration = () => {
      if (this.abLoop.key !== `${location.pathname}${location.search}`) { this.clearAbLoop(true); return; }
      this.paintAbBar(v);
    };
    this.abLoop.video = v;
    this.abLoop.onTime = onTime;
    this.abLoop.onEnded = onEnded;
    this.abLoop.onDuration = onDuration;
    v.addEventListener('timeupdate', onTime);
    v.addEventListener('ended', onEnded);
    v.addEventListener('durationchange', onDuration);
  }

  private clearAbLoop(silent = false): void {
    this.detachAbListeners();
    this.abLoop.bar?.remove();
    document.getElementById('margin-ab-bar')?.remove();
    const had = this.abLoop.start !== null || this.abLoop.end !== null;
    this.abLoop = { start: null, end: null, key: '', video: null };
    if (!silent && had) toast(this.app, '已清除 A-B 循环');
  }

  private setAbPoint(mode: 'a' | 'b' | 'clear'): void {
    if (mode === 'clear') { this.clearAbLoop(false); return; }
    const v = playerVideo(true);
    if (!v || !Number.isFinite(v.currentTime)) { toast(this.app, '当前没有正在播放的视频'); return; }
    const key = `${location.pathname}${location.search}`;
    if (this.abLoop.key && this.abLoop.key !== key) this.clearAbLoop(true);
    this.abLoop.key = key;
    const now = Math.max(0, v.currentTime);
    if (mode === 'a') {
      this.abLoop.start = now;
      if (this.abLoop.end !== null && this.abLoop.end <= now + 0.1) this.abLoop.end = null;
      this.attachAbListeners(v);
      this.paintAbBar(v);
      toast(this.app, this.abLoop.end !== null
        ? `A-B 循环：${fmtDuration(Math.floor(now))} → ${fmtDuration(Math.floor(this.abLoop.end))}`
        : `已设 A 点 ${fmtDuration(Math.floor(now))}（按 ${this.settings.shortcuts.abEnd} 设 B 点）`, this.abLoop.end !== null
        ? { label: '清除', run: () => this.clearAbLoop(false) }
        : undefined);
      return;
    }
    if (this.abLoop.start === null) {
      toast(this.app, `请先按 ${this.settings.shortcuts.abStart} 设置起点 A`);
      return;
    }
    if (now <= this.abLoop.start + 0.1) {
      toast(this.app, '终点 B 需要晚于起点 A');
      return;
    }
    this.abLoop.end = now;
    this.attachAbListeners(v);
    this.paintAbBar(v);
    v.currentTime = this.abLoop.start;
    toast(this.app, `A-B 循环：${fmtDuration(Math.floor(this.abLoop.start))} → ${fmtDuration(Math.floor(now))}`, {
      label: '清除',
      run: () => this.clearAbLoop(false),
    });
  }

  private async blockUp(target: { author: string; mid: BiliId }): Promise<void> {
    const id = String(target.mid);
    const prev = this.settings.filters.ups;
    if (prev.includes(id)) { toast(this.app, `已屏蔽「${target.author}」`); return; }
    try {
      await saveSettings({ filters: { ups: [...prev, id] } });
      toast(this.app, `不再显示「${target.author}」的视频`, {
        label: '撤销',
        run: () => { void saveSettings({ filters: { ups: this.settings.filters.ups.filter(x => x !== id) } }); },
      });
    } catch {
      toast(this.app, '屏蔽失败，请重试');
    }
  }

  private resolved(): 'light' | 'dark' {
    const t = this.settings.theme;
    return t === 'auto' ? (this.media.matches ? 'dark' : 'light') : t;
  }

  private applyTheme(fade?: number): void {
    if (this.host.hidden && this.kind === 'course') return;
    const selected = this.resolved();
    const control = this.activeTheme ?? this.head.sunMoon;
    const t = control.set(selected);
    if (control !== this.head.sunMoon) this.head.sunMoon.set(t);
    if (this.musicTheme && control !== this.musicTheme) this.musicTheme.set(t);
    if (document.documentElement.dataset.marginTheme !== t) document.documentElement.dataset.marginTheme = t;
    this.app.dataset.theme = t;
    this.bgApp.dataset.theme = t;
    this.app.classList.toggle('margin-reduce', this.settings.reduceMotion);
    this.app.classList.toggle('margin-ui-still', !this.settings.uiEffects);
    document.documentElement.classList.toggle('margin-header-static', this.settings.headerStatic);
    this.app.classList.toggle('header-static', this.settings.headerStatic);
    this.bgApp.classList.toggle('margin-reduce', this.settings.reduceMotion);
    if (this.kind !== 'festival') {
      const mode = this.settings.bg.mode;
      document.documentElement.classList.toggle('margin-has-bg', mode !== 'off');
      this.bg.apply(this.settings.bg, t, fade).catch(() => console.warn('[MARGIN] 背景暂时不可用')).then(() => {
        if (this.kind !== 'course' || !this.host.hidden) document.documentElement.classList.toggle('margin-has-bg', this.bg.el.dataset.mode !== 'off');
        this.panel.sync(this.settings);
      });
    } else {
      this.panel.sync(this.settings);
    }
  }

  private revealTheme(fade: number, source: SunMoon): void {
    if (source !== this.activeTheme) return;
    fadeTheme(this.app, fade);
    fadeTheme(this.bgApp, fade);
    fadeTheme(document.documentElement, fade);
    this.applyTheme(fade);
  }

  private async selectTheme(next: BinaryTheme, source: SunMoon): Promise<void> {
    this.activeTheme = source;
    this.settings = { ...this.settings, theme: next };
    // The eclipse reveals the new theme at totality. Avoid repainting the old theme at click time.
    if (!source.el.classList.contains('moving')) this.applyTheme(0);
    try { await this.themeWriter.save(next); }
    catch {
      this.update(await loadSettings().catch(() => this.settings));
      toast(this.app, '主题设置保存失败，请重试');
    }
  }

  /** 评论组件可能在进入视口后才挂载。仅在原站还没滚动时补一次定位。 */
  private ensureReplySeek(): void {
    let stopWaiting: (() => void) | undefined;
    let timer = 0;
    const seek = () => {
      stopWaiting?.();
      clearTimeout(timer);
      if (!/^#reply\d+/i.test(location.hash)) return;
      const url = location.href;
      const stop = every(100, () => {
        if (document.querySelector('[data-server-rendered]')) return;
        stop();
        timer = window.setTimeout(() => {
          if (location.href !== url || scrollY > 4) return;
          const r = document.getElementById('commentapp')?.getBoundingClientRect();
          if (!r || r.top < innerHeight) return;
          scrollTo({ top: Math.max(0, scrollY + r.top - (this.settings.headerStatic ? 24 : 96)), behavior: 'instant' });
        }, 1000);
      }, { immediate: true });
      stopWaiting = stop;
    };
    addEventListener('hashchange', seek);
    seek();
  }

  private syncPlayerCompatibility(): void {
    const de = document.documentElement;
    de.classList.toggle('margin-rtx-compat', this.settings.rtxCompat);
    de.classList.toggle('margin-hide-end-recs', this.settings.hideEndRecs);
    de.classList.toggle('margin-player-square', !this.settings.playerCorners);
  }

  private watchVideo(volTip: (text: string) => void): () => void {
    const de = document.documentElement;
    const hdr = this.hdr = new WatchHdrController(this.settings, volTip);
    let disposed = false;
    let video: HTMLVideoElement | null = null;
    let area: HTMLElement | null = null;
    let events: AbortController | undefined;
    let glowVideo: HTMLVideoElement | null = null;
    let stopGlow: (() => void) | undefined;
    this.syncGlow = () => {
      const next = this.settings.videoGlow && video instanceof HTMLVideoElement &&
        !de.classList.contains('margin-listening-bg') ? video : null;
      if (next === glowVideo) return;
      stopGlow?.();
      stopGlow = undefined;
      glowVideo = null;
      const player = next?.closest<HTMLElement>('.bpx-player-container');
      if (next && player) {
        glowVideo = next;
        stopGlow = attachVideoGlow(next, player);
      }
    };
    const syncPlaying = () => {
      if (disposed) return;
      const playing = !!video && !video.paused && !video.ended && video.readyState >= 2
        && !de.classList.contains('margin-listening-bg');
      this.app.toggleAttribute('data-video-playing', playing);
      this.bg.hold('playing', playing);
    };
    const syncVideoFit = () => {
      if (disposed || !area) return;
      const { width, height } = area.getBoundingClientRect();
      const boxRatio = width / height;
      const fit = !!video && video.videoWidth > 0 && video.videoHeight > 0 && width > 0 && height > 0
        && !document.fullscreenElement && area.closest('.bpx-player-container')?.getAttribute('data-screen') !== 'full'
        && Math.abs(video.videoWidth / video.videoHeight - boxRatio) / boxRatio < 0.022;
      if (fit === (area.dataset.marginExactFit === '1')) return;
      if (fit) area.dataset.marginExactFit = '1';
      else delete area.dataset.marginExactFit;
      hdr.refreshFrame();
    };
    const resize = new ResizeObserver(syncVideoFit);
    const sync = () => {
      if (disposed) return;
      const nextVideo = playerVideo();
      const nextArea = nextVideo?.closest<HTMLElement>('.bpx-player-video-area') ?? null;
      if (nextArea !== area) {
        if (area) { resize.unobserve(area); delete area.dataset.marginExactFit; }
        area = nextArea;
        if (area) resize.observe(area);
      }
      if (nextVideo !== video) {
        events?.abort();
        events = new AbortController();
        video = nextVideo;
        for (const event of ['loadedmetadata', 'resize', 'emptied']) video?.addEventListener(event, syncVideoFit, { signal: events.signal });
        for (const event of ['play', 'playing', 'pause', 'ended', 'loadeddata', 'emptied']) video?.addEventListener(event, syncPlaying, { signal: events.signal });
      }
      syncVideoFit();
      syncPlaying();
      this.syncGlow?.();
      hdr.sync(video);
    };
    const playerNodes = 'video, bwp-video, .bpx-player-video-area, .bpx-player-control-bottom-right, .bpx-player-ctrl-wide, .bpx-player-ctrl-web';
    let videoSyncFrame = 0;
    const scheduleVideoSync = () => {
      if (!disposed && !videoSyncFrame) videoSyncFrame = requestAnimationFrame(() => { videoSyncFrame = 0; sync(); });
    };
    const playerObserver = new MutationObserver(records => {
      if (video && !video.isConnected) { scheduleVideoSync(); return; }
      for (const record of records) {
        const target = record.target;
        // 弹幕与评论区的子节点增删频率很高，播放器已挂载时跳过这些子树，避免每帧扫描全树。
        if (video?.isConnected && area?.isConnected && target instanceof Element
          && target.closest('.bpx-player-dm-wrap, .bpx-player-row-dm-wrap, .bili-danmaku-x-container, #commentapp')) continue;
        for (const list of [record.addedNodes, record.removedNodes]) {
          for (const node of list) {
            if (node instanceof Element && (node.matches(playerNodes) || (node.firstElementChild && node.querySelector(playerNodes)))) {
              scheduleVideoSync();
              return;
            }
          }
        }
      }
    });
    playerObserver.observe(de, { childList: true, subtree: true });
    const stopSync = every(1500, sync);
    document.addEventListener('margin:page-dispose', () => {
      disposed = true;
      stopSync();
      cancelAnimationFrame(videoSyncFrame);
      stopGlow?.();
      this.syncGlow = undefined;
      de.classList.remove("margin-hide-end-recs");
      playerObserver.disconnect();
      resize.disconnect();
      events?.abort();
      if (area) delete area.dataset.marginExactFit;
      this.app.removeAttribute('data-video-playing');
      this.bg.hold('playing', false);
      area = video = null;
    }, { once: true });
    sync();
    return sync;
  }

  /** 网页全屏 / 全屏时收起顶栏，不挡播放器 */
  private watchScreen(): void {
    // B 站有两代播放器：新版的 .bpx-player-container[data-screen]，旧版依赖包裹层 class
    const player = () => document.querySelector<HTMLElement>('.bpx-player-container, #bilibili-player, #bilibili-player-wrap, .bilibili-player-wrap');
    const playerScreen = (): string => {
      if (document.body?.classList.contains('player-full-win')) return 'web';
      const bpx = document.querySelector('.bpx-player-container');
      if (bpx) return bpx.getAttribute('data-screen') ?? 'normal';
      const wrap = document.querySelector<HTMLElement>('#bilibili-player-wrap, .bilibili-player-wrap, .player-wrap');
      if (wrap) {
        if (wrap.classList.contains('bilibili-player-webscreen') || wrap.classList.contains('mode-webscreen')) return 'web';
        if (wrap.classList.contains('bilibili-player-widescreen') || wrap.classList.contains('mode-widescreen')) return 'wide';
      }
      return 'normal';
    };
    const lifetime = new AbortController();
    const { signal } = lifetime;
    // Native title links can point back to the current part. Preserve timestamps and other parts.
    const titleLink = (e: Event) => {
      if (!(e.target instanceof Element)) return;
      const link = e.target.closest<HTMLAnchorElement>('a[href]');
      if (!link || !(link.matches('.video-title') || link.closest('h1.video-title')
          || link.querySelector('h1.video-title, .video-info-title .video-title'))) return;
      const here = new URL(location.href), dest = new URL(link.href, here);
      if (dest.origin !== here.origin || !/^\/video\//.test(here.pathname)
          || dest.pathname.replace(/\/$/, '') !== here.pathname.replace(/\/$/, '')
          || (dest.searchParams.get('p') || '1') !== (here.searchParams.get('p') || '1')
          || dest.hash || [...dest.searchParams.keys()].some(k => !['p','spm_id_from','vd_source'].includes(k))) return;
      if (e instanceof MouseEvent && (e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey)) return;
      e.preventDefault();
      e.stopPropagation();
    };
    document.addEventListener('click', titleLink, { capture: true, signal });
    document.addEventListener('dragstart', titleLink, { capture: true, signal });
    let lastState = '';
    let syncVideo: (() => void) | undefined;
    let bgmEl: HTMLElement | null = null;
    let leftContainer: HTMLElement | null = null;
    const bgmObserver = new MutationObserver(() => syncLeftRaise());
    const leftObserver = new MutationObserver(() => syncLeftRaise());
    const syncLeftRaise = (screen = playerScreen()) => {
      if (signal.aborted) return;
      const lc = document.querySelector<HTMLElement>('.left-container, .playlist-container--left');
      const bgm = document.getElementById('bgm-entry');
      if (bgm !== bgmEl) {
        bgmObserver.disconnect();
        bgmEl = bgm;
        if (bgmEl) bgmObserver.observe(bgmEl, { attributes: true, attributeFilter: ['style'] });
      }
      if (lc !== leftContainer) {
        leftObserver.disconnect();
        leftContainer?.classList.remove('margin-left-raise');
        leftContainer = lc;
        if (leftContainer) leftObserver.observe(leftContainer, { childList: true });
      }
      if (!lc) return;
      const bgmRaised = !!bgm && (bgm.getAttribute('style') ?? '').includes('z-index');
      lc.classList.toggle('margin-left-raise', screen === 'mini' || bgmRaised);
    };
    const syncLights = this.kind === 'watch' || this.kind === 'festival' ? watchLights() : null;
    const sync = (force = false) => {
      if (signal.aborted) return;
      syncLights?.();
      const screen = playerScreen();
      syncLeftRaise(screen);
      const full = !!document.fullscreenElement;
      const liveWeb = this.kind === 'live' && !!document.body?.matches('.player-full-win, .fullscreen-fix');
      const state = `${screen}:${full}:${liveWeb}`;
      // 原生全屏可以独立于 data-screen 变化，退出时也需要恢复顶栏。
      if (!force && state === lastState) return;
      lastState = state;
      const hide = screen === 'web' || screen === 'full' || full || liveWeb;
      this.host.toggleAttribute('hidden', hide);
      webScroll(screen === 'web' && !full && this.settings.webScroll);
      this.bg.hold('screen', hide && (!document.documentElement.classList.contains('margin-listening-bg') || full));
      document.documentElement.classList.toggle('margin-webscreen', hide);
      syncVideo?.();
      this.hd?.sync();
      // 小窗只移动播放器本体，文档仍沿用进入小窗前的宽屏布局。
      wide(screen === 'wide' || (screen === 'mini' && de.classList.contains('margin-wide')));
    };
    // 宽屏：按右栏实际内容对齐，扣除原生内层已有的让位，避免重复叠加高度。
    let ro: ResizeObserver | null = null;
    let sideObserver: MutationObserver | null = null;
    let placeFrame = 0;
    const de = document.documentElement;
    const schedulePlace = () => {
      if (signal.aborted || placeFrame || !de.classList.contains('margin-wide')) return;
      placeFrame = requestAnimationFrame(() => { placeFrame = 0; place(); });
    };
    const place = () => {
      if (signal.aborted || !de.classList.contains('margin-wide')) return;
      const pl = player(), rc = document.querySelector<HTMLElement>('.right-container, .playlist-container--right');
      if (!pl) return;
      ro?.observe(pl);
      const mini = playerScreen() === 'mini';
      const anchor = mini ? document.querySelector<HTMLElement>('#playerWrap') : pl;
      if (!anchor) return;
      ro?.observe(anchor);
      // 小窗尺寸与页面布局无关，读取原文档占位并沿用宽屏标题宽度。
      if (!mini) {
        const width = `${pl.offsetWidth}px`;
        if (de.style.getPropertyValue('--m-wide-width') !== width) de.style.setProperty('--m-wide-width', width);
      }
      if (!rc) return;
      ro?.observe(rc);
      const inner = rc.querySelector('.right-container-inner') ?? rc;
      const first = [...inner.children].find((el) => el.getClientRects().length) ?? inner;
      if (!first.getClientRects().length) return;
      const current = parseFloat(getComputedStyle(rc).paddingTop) || 0;
      const scale = rc.getBoundingClientRect().width / rc.offsetWidth || 1;
      const toolbar = document.querySelector('.video-toolbar-container');
      const top = toolbar?.getClientRects().length ? toolbar.getBoundingClientRect().top : anchor.getBoundingClientRect().bottom + 16 * scale;
      const pad = `${Math.max(0, Math.round(current + (top - first.getBoundingClientRect().top) / scale))}px`;
      if (de.style.getPropertyValue('--m-wide-pad') !== pad) de.style.setProperty('--m-wide-pad', pad);
    };
    const wide = (on: boolean) => {
      de.classList.toggle('margin-wide', on);
      if (on) {
        schedulePlace();
        if (!ro) ro = new ResizeObserver(schedulePlace);
        const pl = player();
        if (pl) ro.observe(pl);
        // 合集侧栏可晚于播放器挂载；只观察侧栏的内容变化，出现后立即重新定位。
        sideObserver ??= new MutationObserver((records) => {
          if (records.some((r) => (r.target as Element).closest?.('.right-container, .playlist-container--right') ||
            [...r.addedNodes].some((n) => n instanceof Element && (n.matches('.right-container, .playlist-container--right, .bpx-player-container') || n.querySelector('.right-container, .playlist-container--right, .bpx-player-container'))))) schedulePlace();
        });
        sideObserver.observe(document.body, { childList: true, subtree: true });
        addEventListener('resize', schedulePlace, { passive: true });
      } else {
        ro?.disconnect(); sideObserver?.disconnect();
        removeEventListener('resize', schedulePlace);
        cancelAnimationFrame(placeFrame); placeFrame = 0;
        de.style.removeProperty('--m-wide-pad');
        de.style.removeProperty('--m-wide-width');
      }
    };
    // v0.43 网页全屏可滚动：播放器改成贴在文档顶端的 absolute，下面的评论接着排
    let webHeading: ResizeObserver | null = null;
    let webFrame = 0;
    const webScroll = (on: boolean) => {
      if (!on) {
        webHeading?.disconnect(); webHeading = null;
        cancelAnimationFrame(webFrame); webFrame = 0;
        if (de.classList.contains('margin-webscroll')) { de.classList.remove('margin-webscroll'); for (const k of ['y', 'x', 'w', 'h', 'vh']) de.style.removeProperty(`--m-ws-${k}`); }
        return;
      }
      if (signal.aborted) return;
      const wrap = document.querySelector<HTMLElement>('.player-wrap, #bilibili-player-wrap, .bilibili-player-wrap');
      if (!wrap) return;
      if (webFrame) return;
      webFrame = requestAnimationFrame(() => {
        webFrame = 0;
        const was = de.classList.contains('margin-webscroll');
        if (playerScreen() !== 'web' || document.fullscreenElement || !this.settings.webScroll) return;
        if (!was) de.classList.add('margin-webscroll');
        // 先按 0 偏移算 player-wrap 的文档坐标，再把播放器拉回文档左上角
        de.style.setProperty('--m-ws-h', 'auto');
        const r = wrap.getBoundingClientRect();
        const top = r.top + scrollY, left = r.left + scrollX;
        de.style.setProperty('--m-ws-y', `${-top}px`);
        de.style.setProperty('--m-ws-x', `${-left}px`);
        de.style.setProperty('--m-ws-w', `${de.clientWidth}px`);
        de.style.setProperty('--m-ws-vh', `${de.clientHeight}px`);
        de.style.setProperty('--m-ws-h', `${Math.max(0, innerHeight - top)}px`);
        if (!webHeading) {
          const title = document.querySelector('.video-info-container');
          if (title) {
            webHeading = new ResizeObserver(() => webScroll(true));
            webHeading.observe(title);
          }
        }
        if (!was) scrollTo({ top: 0 });
      });
    };
    // v0.48 网页全屏可滚动时，B 站原生「滚轮调音量」被页面滚动吃掉（B 站评论反馈）。
    // 播放器铺满视口（还没往下滚）时：画面上滚轮 = 调音量；控制栏那一条（底部 96px）滚轮 = 往下看评论；
    // 已经滚下去以后一律正常滚动。B 站自己处理了的话（音量已变）不重复调。
    addEventListener('wheel', (e) => {
      if (!de.classList.contains('margin-webscroll') || e.ctrlKey || e.deltaY === 0) return;
      const t = e.target as Element | null;
      if (!t?.closest?.('.bpx-player-video-area, .bpx-player-video-wrap, .bilibili-player-video-wrap')) return;
      if (t.closest('.bpx-player-ctrl-setting-box, .bpx-player-ctrl-volume, .bpx-player-dm-wrap input')) return;
      // 想往下看评论（已经滚下去了，或者在底部控制栏那一条）：只滚页面，不让 B 站顺手把音量也调了
      if (scrollY > 4 || e.clientY > innerHeight - 96) { e.stopPropagation(); return; }
      const v = playerVideo(true);
      if (!v) return;
      e.preventDefault();
      const v0 = v.volume, m0 = v.muted, up = e.deltaY < 0;
      setTimeout(() => {
        if (signal.aborted || !v.isConnected || v.volume !== v0 || v.muted !== m0) return;
        const n = Math.min(1, Math.max(0, Math.round((v0 + (up ? 0.1 : -0.1)) * 10) / 10));
        if (up && v.muted) v.muted = false;
        v.volume = n;
        volTip(`音量 ${Math.round(n * 100)}%`);
      }, 0);
    }, { passive: false, capture: true, signal });
    let tipEl: HTMLElement | null = null, tipT = 0;
    const volTip = (text: string) => {
      if (signal.aborted) return;
      const host = document.querySelector<HTMLElement>('.bpx-player-video-area') ?? document.body;
      if (tipEl?.parentElement !== host) {
        tipEl?.remove();
        tipEl = document.createElement('div');
        tipEl.className = 'm-voltip';
        host.appendChild(tipEl);
      }
      tipEl.textContent = text;
      tipEl.classList.add('on');
      clearTimeout(tipT); tipT = window.setTimeout(() => tipEl?.classList.remove('on'), 900);
    };
    // v0.49 无极倍速（B 站评论建议）：X 减 0.1×、C 加 0.1×（0.1–16×），Z 在当前倍速和 1× 之间来回切
    const SPEED_KEY = 'margin:speed-rate';
    const readSavedSpeed = (): number => {
      try {
        const n = Number(localStorage.getItem(SPEED_KEY));
        return Number.isFinite(n) && n >= 0.1 && n <= 16 ? Math.round(n * 10) / 10 : 1;
      } catch { return 1; }
    };
    const writeSavedSpeed = (rate: number) => {
      try {
        if (rate === 1) localStorage.removeItem(SPEED_KEY);
        else localStorage.setItem(SPEED_KEY, rate.toFixed(1));
      } catch { /* ignore */ }
    };
    let lastRate = this.settings.rememberSpeed ? readSavedSpeed() : 1;
    let appliedRemembered = '';
    const videoKey = () => location.pathname + '?p=' + (new URLSearchParams(location.search).get('p') || '1');
    let shortcut: { video: HTMLVideoElement; key: string; nativeDefault: number; rate: number } | undefined;
    document.addEventListener('margin:up-speed', (event) => {
      const rate = (event as CustomEvent<number>).detail;
      if (!Number.isFinite(rate) || rate < 0.1 || rate > 16) return;
      appliedRemembered = videoKey();
      if (rate !== 1) lastRate = Math.round(rate * 10) / 10;
    }, { signal });
    const releaseShortcut = () => {
      if (!shortcut) return;
      const { video, nativeDefault, rate } = shortcut;
      video.removeEventListener('ratechange', checkShortcut);
      video.removeEventListener('loadstart', checkShortcut);
      if (video.defaultPlaybackRate === rate) video.defaultPlaybackRate = nativeDefault;
      shortcut = undefined;
    };
    const applyRememberedSpeed = () => {
      if (!this.settings.speedKeys || !this.settings.rememberSpeed) return;
      const v = playerVideo(true);
      const key = videoKey();
      if (!v || v.readyState < 1 || appliedRemembered === key) return;
      appliedRemembered = key;
      void hasUpPlayerPreference().then(hasUp => {
        if (hasUp || signal.aborted || videoKey() !== key || playerVideo(true) !== v) return;
        const saved = readSavedSpeed();
        if (saved === 1 || Math.abs(v.playbackRate - saved) < 0.05) return;
        lastRate = saved;
        shortcut = { video: v, key, nativeDefault: v.defaultPlaybackRate, rate: saved };
        v.defaultPlaybackRate = saved;
        v.playbackRate = saved;
        v.addEventListener('ratechange', checkShortcut);
        v.addEventListener('loadstart', checkShortcut);
        volTip(`已恢复 ${saved.toFixed(1)}×`);
      }).catch(() => {});
    };
    const checkShortcut = () => {
      if (!shortcut) return;
      const { video, rate, key } = shortcut;
      if (key !== videoKey() || !this.settings.speedKeys) {
        if (this.settings.speedKeys && this.settings.rememberSpeed && key !== videoKey()) {
          shortcut.key = videoKey();
          appliedRemembered = shortcut.key;
          return;
        }
        const inherited = video.playbackRate === rate && video.defaultPlaybackRate === rate;
        releaseShortcut();
        if (inherited) video.playbackRate = video.defaultPlaybackRate;
        lastRate = 1;
      } else if (video.playbackRate !== rate || video.defaultPlaybackRate !== rate) {
        // 原生播放器已选择倍速，后续加载交回原站。
        releaseShortcut();
      }
    };
    document.addEventListener('keydown', (e) => {
      if (e.defaultPrevented || !this.settings.speedKeys) return;
      const action = matchesShortcut(e, 'speedDown') ? 'down' : matchesShortcut(e, 'speedUp') ? 'up' : matchesShortcut(e, 'speedReset') ? 'reset' : '';
      if (!action || e.repeat && action === 'reset') return;
      const t = e.composedPath()[0] as HTMLElement | undefined;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      const v = playerVideo(true);
      if (!v) return;
      checkShortcut();
      if (shortcut && shortcut.video !== v) { releaseShortcut(); if (!this.settings.rememberSpeed) lastRate = 1; }
      e.preventDefault(); e.stopPropagation();
      const cur = Math.round(v.playbackRate * 10) / 10;
      let n: number;
      if (action === 'reset') { if (cur === 1) n = lastRate === 1 ? 1 : lastRate; else { lastRate = cur; n = 1; } }
      else n = Math.min(16, Math.max(0.1, Math.round((cur + (action === 'up' ? 0.1 : -0.1)) * 10) / 10));
      if (action !== 'reset' && n !== 1) lastRate = n;
      if (this.settings.rememberSpeed) writeSavedSpeed(n);
      shortcut = { video: v, key: videoKey(), nativeDefault: shortcut?.nativeDefault ?? v.defaultPlaybackRate, rate: n };
      appliedRemembered = shortcut.key;
      v.defaultPlaybackRate = n;
      v.playbackRate = n;
      v.addEventListener('ratechange', checkShortcut);
      v.addEventListener('loadstart', checkShortcut);
      volTip(`${n.toFixed(1)}×`);
    }, { capture: true, signal });
    if (this.kind === 'watch' || this.kind === 'festival') syncVideo = this.watchVideo(volTip);
    this.screenSync = () => sync(true);
    addEventListener('resize', () => { if (de.classList.contains('margin-webscroll')) webScroll(true); }, { signal });
    const screenObserver = new MutationObserver(() => sync());
    screenObserver.observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['data-screen'] });
    if (this.kind === 'live') {
      const observeLive = () => {
        screenObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });
        sync();
      };
      if (document.body) observeLive();
      else document.addEventListener('DOMContentLoaded', observeLive, { once: true, signal });
    }
    const stopScreenSync = every(1000, () => { sync(); applyRememberedSpeed(); }); // 旧版播放器只改 class、不发 data-screen 变化，兜底轮询
    // v0.43 自动网页全屏；v0.47 宽屏模式：每个视频进来一次，用户自己退出后同一视频不再强开
    const keyOf = () => location.pathname.match(/BV\w+|ep\d+|ss\d+/)?.[0] ?? location.search;
    const webBtn = () => document.querySelector<HTMLElement>('.bpx-player-ctrl-web, .bilibili-player-video-btn-webscreen, [aria-label="网页全屏"]');
    const wideBtn = () => document.querySelector<HTMLElement>('.bpx-player-ctrl-wide, .bilibili-player-video-btn-widescreen, [aria-label="宽屏"]');
    let alignFrame = 0;
    const alignWide = (bv: string, startY: number) => {
      if (startY > 4) return;
      cancelAnimationFrame(alignFrame);
      const started = performance.now();
      let stableSince = started, lastTop = NaN, lastHeight = NaN, entered = playerScreen() === 'wide';
      const align = () => {
        alignFrame = 0;
        if (signal.aborted || !this.settings.wide || this.settings.autoWeb || hasCommentHash() || keyOf() !== bv || document.fullscreenElement || Math.abs(scrollY - startY) > 2) return;
        const p = player(), screen = playerScreen(), now = performance.now();
        if (!p || screen !== 'wide') {
          if (!entered && screen === 'normal' && now - started < 1000) alignFrame = requestAnimationFrame(align);
          return;
        }
        entered = true;
        const r = p.getBoundingClientRect();
        if (r.top !== lastTop || r.height !== lastHeight) { stableSince = now; lastTop = r.top; lastHeight = r.height; }
        if (now - stableSince < 120 && now - started < 1000) { alignFrame = requestAnimationFrame(align); return; }
        const top = Math.max(this.settings.headerStatic ? 16 : this.host.getBoundingClientRect().bottom + 12, (innerHeight - r.height) / 2);
        scrollTo({ top: Math.max(0, scrollY + r.top - top), behavior: 'instant' });
      };
      alignFrame = requestAnimationFrame(align);
    };
    const stopAutoMode = every(800, () => {
      const bv = keyOf();
      const needsWeb = this.settings.autoWeb && bv !== this.autoDone;
      const needsWide = this.settings.wide && !this.settings.autoWeb && !this.settings.watchHdLayout && bv !== this.wideDone;
      if ((!needsWeb && !needsWide) || document.querySelector('[data-server-rendered]')) return;
      // 自动网页全屏优先；和宽屏同时开启时不再点宽屏
      if (this.settings.autoWeb && bv !== this.autoDone) {
        if (hasCommentHash()) { this.autoDone = bv; return; }
        const p = player(), btn = webBtn(), v = playerVideo();
        if (!p || !btn || !v || !(v.readyState >= 1)) return;
        this.autoDone = bv;
        const screen = playerScreen();
        if ((screen === 'normal' || screen === 'wide') && !document.fullscreenElement) btn.click();
        return;
      }
      if (!this.settings.wide || this.settings.autoWeb || this.settings.watchHdLayout) return;
      if (bv === this.wideDone) return;
      const btn = wideBtn();
      if (!btn || !player()) return;
      this.wideDone = bv;
      const screen = playerScreen(), startY = scrollY;
      if ((screen === 'normal' || screen === 'wide') && !document.fullscreenElement) {
        if (screen === 'normal') btn.click();
        if (!hasCommentHash()) alignWide(bv, startY);
      }
    }, { immediate: true });
    document.addEventListener('fullscreenchange', () => sync(), { signal });
    let clickFrame = 0;
    document.addEventListener('click', () => {
      if (!clickFrame) clickFrame = requestAnimationFrame(() => { clickFrame = 0; syncLeftRaise(); });
    }, { passive: true, signal });
    document.addEventListener('margin:page-dispose', () => {
      lifetime.abort();
      stopScreenSync();
      stopAutoMode();
      screenObserver.disconnect();
      bgmObserver.disconnect();
      leftObserver.disconnect();
      leftContainer?.classList.remove('margin-left-raise');
      cancelAnimationFrame(alignFrame);
      cancelAnimationFrame(clickFrame);
      clearTimeout(tipT);
      tipEl?.remove();
      releaseShortcut();
      webScroll(false);
      wide(false);
      de.classList.remove('margin-webscreen');
      this.bg.hold('screen', false);
    }, { once: true });
    sync();
  }

  /** 顶栏自动隐藏（#258 下滚收起 + 小窗/弹出窗口自动识别隐藏）：移到顶缘 / 聚焦 / 抽屉打开时恢复 */
  private watchHeaderAutoHide(): void {
    const de = document.documentElement;
    const top = this.head.el;
    const isWatch = this.kind === 'watch';
    const pipMedia = matchMedia('(display-mode: picture-in-picture)');
    let hidden = false;
    let compact = false;
    let hovering = false;
    let lastY = scrollY;
    let travel = 0;
    const scrollHideEnabled = () => (isWatch || this.kind === 'festival') && this.settings.watchHeaderHide && !this.settings.headerStatic;
    const canAutoHide = () => compact || scrollHideEnabled();
    const pinned = () =>
      hovering
      || top.matches(':focus-within')
      || this.app.classList.contains('sheeted')
      || !!this.app.querySelector('.cp[data-open="true"], .cm[data-state="open"], .dw:not([hidden]), .dp[data-open], .idcl-stage:not([hidden]), .sh-layer[data-open="true"], .lb, .vm-layer[data-state="open"]');
    const setHidden = (next: boolean) => {
      const want = next && canAutoHide() && !pinned();
      if (want === hidden) return;
      hidden = want;
      this.app.toggleAttribute('data-header-hidden', hidden);
      de.classList.toggle('margin-watch-header-hidden', hidden);
    };
    const detectCompact = () => {
      const playerEl = document.querySelector<HTMLElement>('.bpx-player-container, #bilibili-player, #playerWrap, #live-player, .live-player-mounter');
      const rect = playerEl?.getBoundingClientRect();
      const playerRect = rect && rect.width > 0 && rect.height > 0 ? { width: rect.width, height: rect.height, top: rect.top } : null;
      return isCompactWatchViewport({ innerWidth, innerHeight, isPiP: pipMedia.matches, playerRect });
    };
    const syncCompact = () => {
      const next = detectCompact();
      if (next !== compact) {
        compact = next;
        de.classList.toggle('margin-watch-compact', compact);
        this.app.toggleAttribute('data-compact-window', compact);
        if (compact) setHidden(true);
        else if (!scrollHideEnabled() || scrollY <= 24) setHidden(false);
      } else if (compact && !pinned()) {
        setHidden(true);
      }
    };
    let scrollFrame = 0;
    const onScroll = () => {
      scrollFrame = 0;
      const y = scrollY;
      const dy = y - lastY;
      lastY = y;
      if (compact) {
        travel = 0;
        if (!pinned()) setHidden(true);
        return;
      }
      if (!scrollHideEnabled() || y <= 24 || pinned()) { travel = 0; setHidden(false); return; }
      if (!dy) return;
      travel = Math.sign(dy) === Math.sign(travel) ? travel + dy : dy;
      if (travel > 8 && y > 88) { setHidden(true); travel = 0; }
      else if (travel < -6) { setHidden(false); travel = 0; }
    };
    top.addEventListener('pointerenter', () => { hovering = true; setHidden(false); });
    top.addEventListener('pointerleave', (e) => {
      hovering = false;
      if (compact && e.clientY > 72 && !pinned()) setHidden(true);
    });
    top.addEventListener('focusin', () => setHidden(false));
    top.addEventListener('focusout', () => {
      queueMicrotask(() => { if (compact && !pinned()) setHidden(true); });
    });
    this.app.addEventListener('margin:sheet', () => {
      if (pinned()) setHidden(false);
      else if (compact) queueMicrotask(() => { if (compact && !pinned()) setHidden(true); });
    });
    const ac = new AbortController();
    const listen = { passive: true, signal: ac.signal };
    addEventListener('scroll', () => {
      if (!canAutoHide() || scrollFrame) return;
      scrollFrame = requestAnimationFrame(onScroll);
    }, listen);
    // 仅左栏滚动控制 HD 顶栏，右栏滚动不能改变播放器的可用高度。
    const panePosition = new WeakMap<Element, { y: number; height: number }>();
    document.addEventListener('scroll', (e) => {
      if (!de.classList.contains('margin-watch-hd-active') || compact || !scrollHideEnabled()) return;
      const target = e.target;
      if (!(target instanceof HTMLElement) || !target.matches('.video-container-v1 > .left-container, .playlist-container > .playlist-container--left')) return;
      const y = target.scrollTop;
      const height = target.clientHeight;
      const previous = panePosition.get(target);
      panePosition.set(target, { y, height });
      // Hiding the header enlarges the scrollport and clamps scrollTop at the bottom.
      if (previous && previous.height !== height && y < previous.y && y + height >= target.scrollHeight - 1) {
        travel = 0;
        return;
      }
      const dy = y - (previous?.y ?? 0);
      if (y <= 24 || pinned()) { travel = 0; setHidden(false); return; }
      if (!dy) return;
      travel = Math.sign(dy) === Math.sign(travel) ? travel + dy : dy;
      if (travel > 8 && y > 88) { setHidden(true); travel = 0; }
      else if (travel < -6) { setHidden(false); travel = 0; }
    }, { capture: true, passive: true, signal: ac.signal });
    addEventListener('pointermove', (e) => {
      if (!canAutoHide()) return;
      if (e.clientY <= 14) { if (hidden) setHidden(false); }
      else if (compact && !hovering && !hidden && e.clientY > 84 && !pinned()) setHidden(true);
    }, listen);
    let resizeFrame = 0;
    const scheduleCompact = () => {
      if (resizeFrame) return;
      resizeFrame = requestAnimationFrame(() => { resizeFrame = 0; syncCompact(); });
    };
    addEventListener('resize', scheduleCompact, listen);
    pipMedia.addEventListener?.('change', scheduleCompact, { signal: ac.signal });
    const playerRo = new ResizeObserver(scheduleCompact);
    let observedPlayer: Element | null = null;
    const observePlayer = () => {
      const el = document.querySelector('.bpx-player-container, #bilibili-player, #playerWrap, #live-player, .live-player-mounter');
      if (el === observedPlayer) return;
      if (observedPlayer) playerRo.unobserve(observedPlayer);
      observedPlayer = el;
      if (el) playerRo.observe(el);
      scheduleCompact();
    };
    const playerMo = new MutationObserver(() => {
      if (!observedPlayer || !observedPlayer.isConnected) observePlayer();
    });
    playerMo.observe(de, { childList: true, subtree: true });
    document.addEventListener('margin:page-dispose', () => {
      ac.abort();
      cancelAnimationFrame(scrollFrame);
      cancelAnimationFrame(resizeFrame);
      playerRo.disconnect();
      playerMo.disconnect();
    }, { once: true });
    observePlayer();
    syncCompact();
    this.syncHeaderHide = () => {
      cancelAnimationFrame(scrollFrame);
      scrollFrame = 0;
      lastY = scrollY;
      travel = 0;
      syncCompact();
      if (!canAutoHide()) setHidden(false);
    };
  }
}

/** 普通模式下对齐 UP 卡片与播放器；标题换行、懒挂载和模式切换后按帧合并重算。 */
function alignAuthorCard(): void {
  const de = document.documentElement;
  let frame = 0;
  let scrollFrame = 0;
  let panelEl: Element | null = null;
  const observed = new Set<Element>();
  const schedule = () => { if (!frame) frame = requestAnimationFrame(place); };
  const ro = new ResizeObserver(schedule);
  const place = () => {
    frame = 0;
    if (de.classList.contains('margin-wide') || de.classList.contains('margin-webscreen') || de.classList.contains('margin-watch-compact') || de.classList.contains('margin-watch-hd-active')) { de.style.removeProperty('--m-author-pad'); return; }
    // 原生吸顶也会移动左栏；滚动期间保留首屏间距，回到顶部再校准。
    if (scrollY > 1) return;
    // 浮动小窗会移动播放器本体；对齐它在文档中的占位，不能追随小窗的屏幕坐标。
    const player = document.querySelector('#playerWrap') ?? document.querySelector('.bpx-player-container');
    const right = document.querySelector<HTMLElement>('.right-container, .playlist-container--right');
    const panel = right?.querySelector('.up-panel-container');
    if (!player || !right || !panel) return;
    panelEl = panel;
    if (getComputedStyle(player).position === 'fixed') return;
    for (const el of observed) if (!el.isConnected) { ro.unobserve(el); observed.delete(el); }
    for (const el of [player, right, document.querySelector('.video-info-container')]) {
      if (el && !observed.has(el)) { ro.observe(el); observed.add(el); }
    }
    const current = parseFloat(getComputedStyle(right).paddingTop) || 0;
    const scale = right.getBoundingClientRect().width / right.offsetWidth || 1;
    const pad = `${Math.max(0, Math.round(current + (player.getBoundingClientRect().top - panel.getBoundingClientRect().top) / scale))}px`;
    if (de.style.getPropertyValue('--m-author-pad') !== pad) de.style.setProperty('--m-author-pad', pad);
  };
  const alignNodes = '.up-panel-container, .right-container, .playlist-container--right, .video-info-container, .bpx-player-container';
  new MutationObserver(schedule).observe(de, { attributes: true, attributeFilter: ['class'] });
  new MutationObserver((records) => {
    if (panelEl?.isConnected && observed.size >= 3) {
      let allConnected = true;
      for (const el of observed) if (!el.isConnected) { allConnected = false; break; }
      if (allConnected) return;
    }
    for (const r of records) {
      for (const n of r.addedNodes) {
        if (n instanceof Element && (n.matches(alignNodes) || (n.firstElementChild && n.querySelector(alignNodes)))) {
          schedule();
          return;
        }
      }
    }
  }).observe(de, { childList: true, subtree: true });
  addEventListener('resize', schedule, { passive: true });
  // 滚动事件里不直接读 scrollY，合并到下一帧再检查，避免滚动中强制同步布局。
  addEventListener('scroll', () => {
    if (scrollFrame || frame) return;
    scrollFrame = requestAnimationFrame(() => { scrollFrame = 0; if (scrollY <= 1) place(); });
  }, { passive: true });
  schedule();
}
