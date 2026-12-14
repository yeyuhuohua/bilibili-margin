/**
 * Right-click context menu and "More" button menu for video cards: play in current window, open in new tab,
 * Watch Later, copy link / BV id, uploader space, plus optional negative feedback items ("Not interested / Don't show this uploader").
 */
import type { BiliId } from '../../shared/json';
import { videoUrl } from '../../shared/video-modal';
import { addWatchLater } from '../api/search';
import type { Video } from '../api/feed';
import { cardData } from './card';
import type { ContextMenu, MenuEntry } from './context-menu';
import { toast } from './controls';
import { ICONS } from '../dom';
import { openBili } from '../navigation';
import { openVideoModal } from './video-modal';
import { PLAY_HERE, playTargets } from './card-play';
import { installRightDragGuard, isGestureContextMenu } from './gesture-guard';

export interface CardMenuMeta {
  bvid: string;
  title?: string;
  author?: string;
  mid?: BiliId;
  p?: number;
  t?: number;
}

export type CardMenuBlockTarget = { author: string; mid: BiliId } & Partial<Video>;

export interface CardMenuActions {
  toastRoot: () => HTMLElement;
  onLater?: () => void;
  onBlock?: (target: CardMenuBlockTarget) => void;
}

const cardMenuMeta = new WeakMap<Element, CardMenuMeta>();
export function setCardMenuMeta(el: Element, meta: CardMenuMeta): void {
  cardMenuMeta.set(el, meta);
}

/** 构造统一的视频卡片右键菜单项（首页 / 空间 / 动态 / 历史 / 搜索复用）。 */
export function buildVideoMenuEntries(
  meta: CardMenuMeta,
  opener: HTMLElement | null,
  actions: CardMenuActions,
): MenuEntry[] {
  const url = meta.p && meta.p > 1 || meta.t && meta.t > 0
    ? videoUrl({ bvid: meta.bvid, p: meta.p ?? 1, t: meta.t ?? 0, title: meta.title ?? '' })
    : `https://www.bilibili.com/video/${meta.bvid}`;
  const copy = (text: string, msg: string) =>
    navigator.clipboard.writeText(text).then(() => toast(actions.toastRoot(), msg), () => toast(actions.toastRoot(), '复制失败'));
  const items: MenuEntry[] = [
    { label: PLAY_HERE, icon: ICONS.play, run: () => { openVideoModal(meta, opener); } },
    { label: '新标签页打开', icon: ICONS.arrow, shortcut: '↵', run: async () => {
      if ((meta.p && meta.p > 1) || (meta.t && meta.t > 0)) {
        openBili(url);
        return;
      }
      try {
        const result = await chrome.runtime.sendMessage({ margin: 'open-video-tab', bvid: meta.bvid });
        if (result?.ok) return;
      } catch { /* 扩展重载后，旧页面的消息通道可能已失效 */ }
      openBili(url);
    } },
    { label: '稍后再看', icon: ICONS.later, run: async () => {
      const r = await addWatchLater(meta.bvid).catch(() => ({ ok: false, msg: '没加上，稍后再试' }));
      toast(actions.toastRoot(), r.msg, r.ok && actions.onLater ? { label: '查看', run: actions.onLater } : undefined);
    } },
    'separator',
    { label: '复制链接', icon: ICONS.link, run: () => copy(url, '链接已复制') },
    { label: '复制 BV 号', icon: ICONS.copy, run: () => copy(meta.bvid, `${meta.bvid} 已复制`) },
  ];
  if (meta.mid && String(meta.mid) !== '0') {
    const name = meta.author?.trim() || `UID ${meta.mid}`;
    items.push({ label: `打开「${name}」的空间`, icon: ICONS.user, run: () => openBili(`https://space.bilibili.com/${meta.mid}`) });
    if (actions.onBlock) {
      items.push('separator', { label: `不看「${name}」`, icon: ICONS.block, danger: true, run: () => actions.onBlock!({ author: name, mid: meta.mid! }) });
    }
  }
  return items;
}

/** 视频卡片右键菜单：新标签打开、稍后再看、复制链接 / BV 号、UP 主空间、屏蔽 UP */
export function bindCardMenu(container: HTMLElement, cm: ContextMenu, toastRoot: () => HTMLElement, opts: { onBlock?: (v: CardMenuBlockTarget) => void; onLater?: () => void; onDislike?: (v: Video, card: HTMLElement) => void } = {}): void {
  installRightDragGuard();
  function open(e: MouseEvent): void {
    if (e.defaultPrevented) return;
    if (e.type === 'contextmenu' && isGestureContextMenu(e)) return;
    const trigger = (e.target as Element).closest<HTMLElement>('.card-more');
    if (e.type === 'click' ? !trigger : e.shiftKey) return;
    const card = (e.target as Element).closest<HTMLElement>('.card, .dy-media, .hi-media');
    if (!card) return;
    const v = cardData.get(card);
    const play = card.querySelector<HTMLButtonElement>('.card-play');
    const opener = (e.target as Element).closest<HTMLElement>('a,button') ?? play ?? card.querySelector<HTMLElement>('a.cover');
    if (!v) {
      if (e.type !== 'contextmenu') return;
      const meta = cardMenuMeta.get(card) ?? (play && playTargets.get(play));
      if (!meta) return;
      e.preventDefault();
      cm.show(e.clientX, e.clientY, buildVideoMenuEntries(meta, opener, { toastRoot, onLater: opts.onLater, onBlock: opts.onBlock }), opener ?? undefined);
      return;
    }
    e.preventDefault();
    const neg: MenuEntry[] = [];
    if (opts.onDislike && v.trackId) neg.push({ label: '不感兴趣', icon: ICONS.close, run: () => opts.onDislike!(v, card as HTMLElement) });
    if (opts.onBlock) neg.push({ label: `不看「${v.author}」`, icon: ICONS.block, danger: true, run: () => opts.onBlock!(v) });
    if (e.type === 'click' && trigger) {
      const rect = trigger.getBoundingClientRect();
      cm.show(rect.left, rect.bottom + 4, neg, trigger);
      return;
    }
    const items = buildVideoMenuEntries(v, opener, { toastRoot, onLater: opts.onLater });
    if (neg.length) items.push('separator', ...neg);
    cm.show(e.clientX, e.clientY, items, opener ?? undefined);
  }
  container.addEventListener('contextmenu', open);
  container.addEventListener('click', open);
}
