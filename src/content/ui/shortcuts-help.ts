import { h, icon, ICONS } from '../dom';
import { uiReducedMotion } from '../motion';
import { containModalFocus } from './modal-focus';
import { matchesShortcut } from '../shortcuts';
import { loadSettings, type Settings } from '../../shared/settings';

interface ShortcutItem {
  keys: string[];
  desc: string;
}

interface ShortcutGroup {
  title: string;
  items: ShortcutItem[];
}

const GROUPS: ShortcutGroup[] = [
  {
    title: '通用导航',
    items: [
      { keys: ['/', 'Ctrl/⌘+K'], desc: '打开命令面板与站内直达' },
      { keys: ['?'], desc: '打开或关闭快捷键速查' },
      { keys: ['Esc'], desc: '关闭当前弹窗、抽屉或灯箱' },
    ],
  },
  {
    title: '播放与直播',
    items: [
      { keys: ['X', 'C', 'Z'], desc: '倍速 −0.1× / +0.1× / 重置 1×' },
      { keys: ['Alt+D'], desc: '切换播放页 HD 分栏布局' },
      { keys: ['Alt+T'], desc: '切换 HD 右栏「评论 / 相关推荐」' },
      { keys: ['Alt+H'], desc: '切换 SDR → HDR 画面增强' },
      { keys: ['Alt+P'], desc: '切换原生画中画（播放页 / 直播）' },
      { keys: ['Shift+S'], desc: '截取当前视频画面（播放页 / 直播）' },
      { keys: ['Alt+[', 'Alt+]', 'Alt+\\'], desc: '设置 A-B 循环起点 / 终点 / 清除' },
      { keys: [',', '.'], desc: '暂停时向后 / 向前逐帧微调' },
    ],
  },
  {
    title: '页面与看图',
    items: [
      { keys: ['Alt+←', 'Alt+→'], desc: '首页批次翻页 / 搜索结果翻页' },
      { keys: ['←', '→'], desc: '灯箱切换上一张 / 下一张图片' },
      { keys: ['+', '-', '0'], desc: '灯箱缩放与复位' },
      { keys: ['L', 'R', 'Shift+R'], desc: '灯箱旋转 90°' },
    ],
  },
  {
    title: '听歌模式',
    items: [
      { keys: ['Space'], desc: '播放 / 暂停' },
      { keys: ['←', '→'], desc: '快退 / 快进 5 秒' },
      { keys: ['Shift+←', 'Shift+→'], desc: '上一首 / 下一首' },
      { keys: ['↑', '↓', 'M'], desc: '音量 ±5% / 静音' },
      { keys: ['L', 'V'], desc: '切换循环模式 / 切换歌词视图' },
    ],
  },
];

const CUSTOM_ROWS: Record<string, (settings: Settings) => string[]> = {
  '打开命令面板与站内直达': settings => [settings.shortcuts.command, settings.shortcuts.commandSecondary],
  '打开或关闭快捷键速查': settings => [settings.shortcuts.help],
  '倍速 −0.1× / +0.1× / 重置 1×': settings => [settings.shortcuts.speedDown, settings.shortcuts.speedUp, settings.shortcuts.speedReset],
  '切换播放页 HD 分栏布局': settings => [settings.shortcuts.hd],
  '切换 HD 右栏「评论 / 相关推荐」': settings => [settings.shortcuts.hdTab],
  '切换 SDR → HDR 画面增强': settings => [settings.shortcuts.hdr],
  '切换原生画中画（播放页 / 直播）': settings => [settings.shortcuts.pip],
  '截取当前视频画面（播放页 / 直播）': settings => [settings.shortcuts.screenshot],
  '设置 A-B 循环起点 / 终点 / 清除': settings => [settings.shortcuts.abStart, settings.shortcuts.abEnd, settings.shortcuts.abClear],
  '暂停时向后 / 向前逐帧微调': settings => [settings.shortcuts.frameBack, settings.shortcuts.frameForward],
};

export interface ShortcutsHelp {
  el: HTMLElement;
  open(): void;
  close(): void;
  toggle(): void;
  isOpen(): boolean;
}

export function createShortcutsHelp(): ShortcutsHelp {
  let openState = false;
  let hideTimer = 0;
  let releaseFocus: (() => void) | null = null;

  const closeBtn = h('button', {
    class: 'sh-close',
    type: 'button',
    'aria-label': '关闭快捷键速查',
    onclick: () => close(),
  }, icon(ICONS.close));

  const grid = h('div', { class: 'sh-grid' },
    ...GROUPS.map(group => h('section', { class: 'sh-group' },
      h('h3', {}, group.title),
      h('ul', { class: 'sh-list' },
        ...group.items.map(item => h('li', { class: 'sh-row' },
          h('span', { class: 'sh-desc' }, item.desc),
          h('span', { class: 'sh-keys' }, ...item.keys.map(k => h('kbd', {}, k))),
        )),
      ),
    )),
  );

  const refreshKeys = (settings: Settings) => {
    for (const row of grid.querySelectorAll<HTMLElement>('.sh-row')) {
      const desc = row.querySelector('.sh-desc')?.textContent ?? '';
      const keys = CUSTOM_ROWS[desc]?.(settings);
      if (keys) row.querySelector('.sh-keys')!.replaceChildren(...keys.map(key => h('kbd', {}, key)));
    }
  };

  const panel = h('div', {
    class: 'sh-panel',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-label': '快捷键速查',
    tabindex: '-1',
  },
    h('header', { class: 'sh-head' },
      h('div', { class: 'sh-title' },
        h('h2', {}, '快捷键速查'),
        h('span', { class: 'sh-sub' }, '映间 MARGIN'),
      ),
      closeBtn,
    ),
    grid,
    h('footer', { class: 'sh-foot' }, '输入框内不会触发页面快捷键 · 按速查键或 Esc 关闭'),
  );

  const scrim = h('div', { class: 'sh-scrim', onclick: () => close() });
  const el = h('div', { class: 'sh-layer', hidden: true, 'data-open': 'false' }, scrim, panel);

  function open(): void {
    if (openState) return;
    openState = true;
    void loadSettings().then(refreshKeys).catch(() => {});
    clearTimeout(hideTimer);
    el.hidden = false;
    el.inert = false;
    requestAnimationFrame(() => { if (openState) el.dataset.open = 'true'; });
    releaseFocus?.();
    releaseFocus = containModalFocus(el, panel, close, true);
  }

  function close(): void {
    if (!openState) return;
    openState = false;
    el.dataset.open = 'false';
    el.inert = true;
    releaseFocus?.();
    releaseFocus = null;
    clearTimeout(hideTimer);
    const delay = uiReducedMotion() ? 0 : 180;
    hideTimer = window.setTimeout(() => { if (!openState) el.hidden = true; }, delay);
  }

  return {
    el,
    open,
    close,
    toggle: () => (openState ? close() : open()),
    isOpen: () => openState,
  };
}

export function bindShortcutsHelpKey(help: ShortcutsHelp, app: HTMLElement, signal?: AbortSignal): void {
  window.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.isComposing || e.repeat || !matchesShortcut(e, 'help')) return;
    const t = e.composedPath()[0];
    if (t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if (help.isOpen()) {
      e.preventDefault();
      e.stopImmediatePropagation();
      help.close();
      return;
    }
    if (
      app.classList.contains('sheeted')
      || app.querySelector('.cp[data-open="true"], .sheet-layer[data-open="true"], .vm-layer[data-state="open"], .lb')
      || document.documentElement.classList.contains('margin-listening-bg')
    ) return;
    e.preventDefault();
    help.open();
  }, { signal });
}
