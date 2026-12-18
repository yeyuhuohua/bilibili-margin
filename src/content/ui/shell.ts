/**
 * Shared shell for takeover pages (PageShell): Shadow DOM, MARGIN top bar, background layer, theme switching, and common assembly for settings / favorites / Watch Later.
 * Takeover pages such as the personal space and message center start here, ensuring the top bar, colors, and day-night animations match the home page exactly.
 */
import type { Settings } from '../../shared/settings';
import { mountUpdateNotice } from './update-notice';
import { mountUpdateReminder } from './update-reminder';
import { attachNavigationGlass } from './navigation-glass';
import { loadSettings, saveSettings } from '../../shared/settings';
import { BackgroundLayer } from '../bg/background';
import { h, ICONS, guardTyping } from '../dom';
import { COURSE_ENTRY, createHeader, type Header, SITE_LINKS } from './header';
import { createSettingsPanel, type SettingsPanel } from './settings-panel';
import { attachGlass, filtersIn } from './liquid-glass';
import { createLaterDrawer } from './drawer';
import { createHistoryDrawer } from './history-drawer';
import { createFavorites } from './favorites';
import { attachPreview } from './preview';
import type { BinaryTheme, SunMoon } from './sun-moon';
import { FilterRuntime } from '../filter-runtime';
import { sessionEvents } from '../api/account';
import { toast } from './controls';
import { createFloatingMenu } from './floating-menu';
import { createCommandPalette } from './command-palette';
import { bindShortcutsHelpKey, createShortcutsHelp } from './shortcuts-help';
import { openBili } from '../navigation';
import { uiReducedMotion as reducedMotion } from '../motion';
import { fadeTheme, ThemeWriter } from './theme-writer';
import { createContextMenu } from './context-menu';
import { bindCardMenu } from './card-menu';
import { mountCardPlayback } from './card-play';
import { attachTakeoverScrollBridge } from './scroll-bridge';
import css from '../styles/index';
import pagesCss from '../takeover.css?inline';

/**
 * 接管式页面（个人空间、消息中心）的公共外壳：Shadow DOM、映间顶栏、背景、主题切换、设置/收藏/稍后再看。
 * 首页 MarginApp 自成一体不动；新页面都从这里起步，保证顶栏、配色和昼夜动画完全一致。
 */
export class PageShell {
  readonly host: HTMLElement;
  readonly root: ShadowRoot;
  readonly app: HTMLElement;
  readonly main: HTMLElement;
  readonly head: Header;
  readonly filter: FilterRuntime;
  private sunMoon: SunMoon;
  private bg = new BackgroundLayer();
  private panel: SettingsPanel;
  private readonly panelMap: Record<'fav' | 'hist' | 'later', { open(): void }>;
  private media = matchMedia('(prefers-color-scheme: dark)');
  private themeWriter = new ThemeWriter();

  readonly contextMenu = createContextMenu();

  constructor(public settings: Settings, kind: string) {
    this.host = h('div', { id: 'margin-root' });
    this.root = this.host.attachShadow({ mode: 'open' });
    guardTyping(this.host);
    this.root.append(h('style', {}, css + '\n' + pagesCss));
    this.filter = new FilterRuntime(settings);
    this.panel = createSettingsPanel(() => this.settings, () => this.bg.shader);
    const fav = createFavorites((g) => attachPreview(g, () => this.settings.hoverPreview), () => this.settings.favDirect, this.filter);
    const later = createLaterDrawer(() => this.app, this.filter);
    const hist = createHistoryDrawer();
    const cm = this.contextMenu;
    const shortcuts = createShortcutsHelp();
    const palette = createCommandPalette([
      { id: 'shell-top', title: '回到顶部', cat: '操作', icon: ICONS.top, run: () => this.app.scrollTo({ top: 0, behavior: reducedMotion() ? 'instant' : 'smooth' }) },
      { id: 'shell-fav', title: '打开收藏夹', cat: '操作', icon: ICONS.fav, keys: ['收藏'], run: () => fav.open() },
      { id: 'shell-theme', title: '切换亮色 / 暗色', cat: '操作', icon: ICONS.moon, keys: ['主题', '夜间'], run: () => this.sunMoon.toggle() },
      { id: 'wallpaper-studio', title: '打开动态壁纸库', desc: '管理本地视频与 Steam 431960 动态壁纸', cat: '操作', icon: ICONS.play, keys: ['壁纸', '动态壁纸', '背景', 'wallpaper', 'steam', '431960'], run: () => { void chrome.runtime.sendMessage({ margin: 'open-wallpaper-manager' }); } },
      { id: 'shell-settings', title: '打开设置', cat: '操作', icon: ICONS.gear, run: () => this.panel.sheet.open() },
      { id: 'shell-shortcuts', title: '查看快捷键速查', cat: '操作', icon: ICONS.gear, keys: ['快捷键', '帮助', 'shortcut', 'help', '?'], shortcut: '?', run: () => shortcuts.open() },
      { id: 'shell-home', title: '回首页', cat: '跳转', icon: ICONS.logo, run: () => openBili('https://www.bilibili.com/') },
      { id: 'shell-later', title: '稍后再看', cat: '跳转', icon: ICONS.later, keys: ['watchlater'], run: () => later.open() },
      { id: 'shell-history', title: '观看历史', cat: '跳转', icon: ICONS.history, run: () => openBili('https://www.bilibili.com/history') },
      { id: 'shell-off', title: '本次回到 B 站原版', cat: '操作', icon: ICONS.exit, keys: ['原版'], run: () => { sessionStorage.setItem('margin:off', '1'); location.reload(); } },
    ]);
    panels.fav = fav;
    panels.later = later;
    panels.hist = hist;
    this.panelMap = { fav, later, hist };
    this.head = createHeader({
      onTheme: t => this.selectTheme(t),
      onThemeReveal: fade => {
        fadeTheme(this.app, fade);
        this.applyTheme(fade);
      },
      onSearch: (q, origin) => palette.open(q, origin),
      onSettings: () => this.panel.sheet.open(),
      msgRemind: () => this.settings.msgRemind,
      filter: this.filter,
      tabs: [
        ...SITE_LINKS,
        'separator',
        { title: '收藏', icon: ICONS.fav, run: () => fav.open() },
        { title: '稍后', icon: ICONS.later, run: () => later.open() },
        COURSE_ENTRY,
        { title: '原版', icon: ICONS.exit, run: () => { sessionStorage.setItem('margin:off', '1'); location.reload(); } },
      ],
    });
    this.sunMoon = this.head.sunMoon;
    this.main = h('main', { class: `main tk tk-${kind}` });
    const exit = h('button', { class: 'ghost small', type: 'button', onclick: () => { sessionStorage.setItem('margin:off', '1'); location.reload(); } }, '本次回到 B 站原版');
    const quick = createFloatingMenu([
      { label: '回到顶部', en: 'Back to Top', run: () => this.app.scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' }) },
      { label: '收藏夹', en: 'Favorites', run: () => fav.open() },
    ]);
    this.app = h('div', { class: 'app', 'data-glass': settings.glass, 'data-glass-preset': settings.glassPreset },
      this.bg.el, this.head.el, this.main,
      h('footer', { class: 'foot tk-foot' }, exit, h('span', {}, '映间 MARGIN · 非 B 站官方')),
      this.panel.sheet.el, fav.el, later.el, hist.el, palette.el, shortcuts.el, quick.el, cm.el,
    );
    this.app.toggleAttribute('data-hide-comment-sailing', !settings.commentSailing);
    this.app.toggleAttribute('data-reply-tree', settings.replyTree);
    document.documentElement.classList.toggle('margin-hide-comment-sailing', !settings.commentSailing);
    // 标记抽屉状态；大面板使用实底，可见背景保持动态。
    const playback = mountCardPlayback(this.root, this.app, this.bg);
    bindShortcutsHelpKey(shortcuts, this.app, playback);
    bindCardMenu(this.app, cm, () => this.app, {
      onLater: () => later.open(),
      onBlock: (v) => {
        const id = String(v.mid);
        if (this.settings.filters.ups.includes(id)) { toast(this.app, `已屏蔽「${v.author}」`); return; }
        void saveSettings({ filters: { ups: [...this.settings.filters.ups, id] } }).then(() => {
          toast(this.app, `不再显示「${v.author}」的视频`, {
            label: '撤销',
            run: () => { void saveSettings({ filters: { ups: this.settings.filters.ups.filter(x => x !== id) } }); },
          });
        }, () => toast(this.app, '屏蔽失败，请重试'));
      },
    });
    if (['msg', 'feed', 'hist'].includes(kind)) {
      sessionEvents.addEventListener('end', () => {
        cm.close();
        this.main.replaceChildren(h('div', { class: 'empty', role: 'status' },
          h('p', {}, '登录状态已变化，请刷新页面后继续。'),
          h('button', { class: 'ghost', type: 'button', onclick: () => location.reload() }, '刷新页面')));
      }, { once: true });
    }
    this.root.append(this.app);
    attachTakeoverScrollBridge(this.app);
    mountUpdateNotice(this.app);
    mountUpdateReminder(this.app);
    const lg = filtersIn(this.root);
    attachNavigationGlass(this.head, lg);
    this.applyTheme();
    this.media.addEventListener('change', () => this.applyTheme());
  }

  /** 空间页内部复用同一个外壳实例持有的抽屉，避免重复挂载隐藏 DOM。 */
  openPanel(kind: 'fav' | 'hist' | 'later'): void {
    this.panelMap[kind].open();
  }

  /** 页面里的胶囊控件也做成液态玻璃 */
  glass(el: HTMLElement): void { attachGlass(el, filtersIn(this.root)); }

  update(s: Settings): void {
    s = this.themeWriter.sync(s);
    if (this.app.dataset.glass !== s.glass) this.app.dataset.glass = s.glass;
    if (this.app.dataset.glassPreset !== s.glassPreset) this.app.dataset.glassPreset = s.glassPreset;
    this.app.classList.toggle('margin-ui-still', !s.uiEffects);
    this.app.toggleAttribute('data-hide-comment-sailing', !s.commentSailing);
    document.documentElement.classList.toggle('margin-hide-comment-sailing', !s.commentSailing);
    const prev = this.settings;
    this.settings = s;
    if (prev.replyTree !== s.replyTree) {
      this.app.toggleAttribute('data-reply-tree', s.replyTree);
      for (const list of this.app.querySelectorAll('.dy-sublist')) list.dispatchEvent(new Event('margin:reply-layout'));
    }
    this.app.classList.toggle('header-static', this.settings.headerStatic);
    this.filter.update(s);
    if (prev.reduceMotion !== s.reduceMotion || prev.theme !== s.theme || JSON.stringify(prev.bg) !== JSON.stringify(s.bg)) this.applyTheme();
    this.head.setMsgRemind(s.msgRemind);
    this.panel.sync(s);
  }

  resolved(): 'light' | 'dark' {
    const t = this.settings.theme;
    return t === 'auto' ? (this.media.matches ? 'dark' : 'light') : t;
  }

  private applyTheme(fade?: number): void {
    const t = this.sunMoon.set(this.resolved());
    this.app.dataset.theme = t;
    this.app.dataset.bg = this.settings.bg.mode;
    this.app.classList.toggle('margin-reduce', this.settings.reduceMotion);
    this.app.classList.toggle('margin-ui-still', !this.settings.uiEffects);
    this.app.classList.toggle('header-static', this.settings.headerStatic);
    document.documentElement.style.background = t === 'dark' ? '#111' : '#f5f4f1';
    this.bg.apply(this.settings.bg, t, fade)
      .catch(() => console.warn('[MARGIN] 背景暂时不可用'))
      .then(() => this.panel.sync(this.settings));
  }

  private async selectTheme(next: BinaryTheme): Promise<void> {
    this.settings = { ...this.settings, theme: next };
    // The eclipse reveals the new theme at totality. Avoid repainting the old theme at click time.
    if (!this.sunMoon.el.classList.contains('moving')) this.applyTheme(0);
    try { await this.themeWriter.save(next); }
    catch {
      this.update(await loadSettings().catch(() => this.settings));
      toast(this.app, '主题设置保存失败，请重试');
    }
  }
}


/** 空间页等外部页面复用顶栏已有的抽屉（收藏夹 / 稍后再看） */
export const panels: { fav?: { open(): void }; later?: { open(): void }; hist?: { open(): void } } = {};
