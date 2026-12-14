/**
 * Search page "play in this window": attaches a play button to search-result video cards and registers a context-menu item that plays in the video modal (video-modal).
 */
import { parseVideoUrl } from '../../shared/video-modal';
import { PLAY_HERE } from './card-play';
import { buildVideoMenuEntries, type CardMenuActions, type CardMenuMeta } from './card-menu';
import type { ContextMenu } from './context-menu';
import { h, icon, ICONS } from '../dom';
import { openVideoModal } from './video-modal';
import { installRightDragGuard, isGestureContextMenu } from './gesture-guard';
import { uiReducedMotion } from '../motion';

const CARDS = '.bili-video-card, #margin-search-exact-results > li';
const BUTTON = 'margin-search-play';

function currentVideo(card: Element): CardMenuMeta | null {
  const link = card.querySelector<HTMLAnchorElement>('a.mx-cover, a[href*="/video/"]');
  const position = link && parseVideoUrl(link.href);
  if (!position) return null;
  const heading = card.querySelector('.bili-video-card__info--tit, .mx-title');
  const ownerLink = card.querySelector<HTMLAnchorElement>('a[href*="space.bilibili.com/"]');
  const mid = ownerLink?.href.match(/space\.bilibili\.com\/(\d+)/)?.[1];
  const authorNode = card.querySelector('.bili-video-card__info--author, .mx-author');
  const author = (authorNode?.textContent || ownerLink?.textContent || '').trim() || undefined;
  return {
    ...position,
    title: heading?.getAttribute('title') || heading?.textContent?.trim() || position.bvid,
    author,
    mid: mid || undefined,
  };
}

export function mountSearchPlayButtons(menu: ContextMenu, signal: AbortSignal, actions?: CardMenuActions): void {
  const attach = (card: Element) => {
    const existing = card.querySelector<HTMLElement>(`:scope > .${BUTTON}`);
    const video = currentVideo(card);
    if (!video) { existing?.remove(); return; }
    if (existing) return;
    const button = h('button', { class: BUTTON, type: 'button', title: PLAY_HERE, 'aria-label': PLAY_HERE }, icon(ICONS.play));
    button.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      const current = currentVideo(card);
      if (current) openVideoModal(current, button);
    });
    card.append(button); // keep interactive controls outside the native or projected cover link
  };
  document.querySelectorAll(CARDS).forEach(attach);
  const observer = new MutationObserver(records => {
    const cards = new Set<Element>();
    for (const record of records) {
      const parentCard = (record.target as Element).closest?.(CARDS);
      if (parentCard) cards.add(parentCard);
      for (const node of record.addedNodes) if (node instanceof Element) {
        if (node.matches(CARDS)) cards.add(node);
        node.querySelectorAll(CARDS).forEach(card => cards.add(card));
      }
    }
    cards.forEach(attach);
  });
  observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['href'] });
  installRightDragGuard();
  document.addEventListener('contextmenu', event => {
    if (isGestureContextMenu(event) || event.shiftKey || !(event.target instanceof Element)) return;
    const card = event.target.closest(CARDS);
    const button = card?.querySelector<HTMLButtonElement>(`:scope > .${BUTTON}`);
    const current = card && currentVideo(card);
    if (!card || !button || !current) return;
    event.preventDefault();
    const opener = event.target.closest<HTMLElement>('a,button') ?? button;
    const entries = actions
      ? buildVideoMenuEntries(current, opener, actions)
      : [{ label: PLAY_HERE, icon: ICONS.play, run: () => { openVideoModal(current, opener); } }];
    menu.show(event.clientX, event.clientY, entries, opener);
  }, { signal });
  window.addEventListener('keydown', (event) => {
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented || event.isComposing) return;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    const target = event.composedPath()[0];
    if (target instanceof HTMLElement && (target.matches('input, textarea, select') || target.isContentEditable)) return;
    const shadow = document.getElementById('margin-watch-top')?.shadowRoot;
    if (shadow?.querySelector('.app.sheeted, .sheet-layer[data-open="true"], .vm-layer[data-state="open"], .cp[data-open="true"], .sh-layer[data-open="true"], .lb')) return;
    const sides = [...document.querySelectorAll<HTMLButtonElement>('.vui_pagenation--btns > .vui_pagenation--btn-side')]
      .filter(el => el.offsetParent !== null);
    if (!sides.length) return;
    const next = event.key === 'ArrowRight';
    const want = next ? '下一页' : '上一页';
    const btn = sides.find(el => (el.textContent || '').includes(want)) ?? (next ? sides.at(-1) : sides[0]);
    if (!btn || btn.disabled || btn.getAttribute('aria-disabled') === 'true' || btn.classList.contains('vui_button--disabled')) return;
    event.preventDefault();
    btn.click();
    window.scrollTo({ top: 0, behavior: uiReducedMotion() ? 'instant' : 'smooth' });
  }, { signal });
  signal.addEventListener('abort', () => {
    observer.disconnect();
    document.querySelectorAll(`.${BUTTON}`).forEach(button => button.remove());
  }, { once: true });
}
