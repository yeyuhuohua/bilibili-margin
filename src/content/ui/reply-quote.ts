import { h, icon, ICONS } from '../dom';
import { mentionText } from './mention';

export interface QuoteReply {
  row: HTMLElement;
  name: string;
  text: string;
  renderText?: () => (string | Node)[];
  parent?: QuoteReply;
  pictures?: string[];
}

// 同一套引用要嵌进动态、原生评论的 shadow root 和旧版评论，隔离站点的按钮及正文样式。
let quoteSheet: CSSStyleSheet | undefined;
function quoteStyles(): CSSStyleSheet {
  if (quoteSheet) return quoteSheet;
  quoteSheet = new CSSStyleSheet();
  quoteSheet.replaceSync(`
    :host { display:block; min-width:0; max-width:100%; margin:3px 0 5px; contain:inline-size;
      --q-ink:var(--ink,var(--m-ink,#222)); --q-muted:var(--muted,var(--m-muted,#777));
      --q-accent:var(--accent-text,var(--m-accent,#1684aa)); --q-bg:var(--surface,var(--m-surface,Canvas));
      --q-tint:color-mix(in srgb,var(--q-ink) 6%,transparent); }
    * { box-sizing:border-box; font:inherit; letter-spacing:0; }
    .bar { display:flex; align-items:center; gap:6px; height:28px; font:12px/1.5 var(--sans,var(--m-sans,sans-serif)); }
    button { color:var(--q-muted); cursor:pointer; background:none; padding:0; border:none; white-space:nowrap; }
    button:focus-visible { outline:2px solid var(--q-accent); outline-offset:2px; }
    .quote { flex:1; min-width:0; height:100%; text-align:left; overflow:hidden; text-overflow:ellipsis; padding:0 9px;
      border-radius:0 5px 5px 0; border-inline-start:2px solid var(--q-accent); background:var(--q-tint); }
    .quote:disabled { cursor:default; border-color:var(--q-muted); }
    .quote:enabled:hover { background:color-mix(in srgb,var(--q-accent) 12%,transparent); }
    .thread { flex:none; height:100%; padding:0 3px; }
    button:enabled:hover, b { color:var(--q-accent); }
    [popover], dialog { position:fixed; color:var(--q-ink); background:var(--q-bg); border:1px solid var(--q-tint);
      border-radius:8px; box-shadow:0 6px 28px #0002; font:14px/1.65 var(--sans,var(--m-sans,sans-serif));
      max-width:calc(100vw - 24px); white-space:normal; overflow-wrap:anywhere; overscroll-behavior:contain; }
    [popover] { inset:auto; margin:0; z-index:2147483647; }
    .preview { width:340px; padding:12px 15px; overflow:auto; }
    .back { inset:auto 0 32px; margin:auto; padding:6px 16px; font-size:13px; }
    dialog { margin:auto; padding:0; width:480px; }
    dialog::backdrop { background:rgba(0,0,0,.36); }
    header { display:flex; align-items:center; justify-content:space-between; padding:10px 12px 10px 18px;
      font-size:16px; font-weight:600; border-bottom:1px solid var(--q-tint); }
    header button { width:32px; height:32px; display:grid; place-items:center; }
    section { max-height:65vh; overflow:auto; overscroll-behavior:contain; }
    article { padding:12px 18px; }
    article + article { border-top:1px solid var(--q-tint); }
    article:last-child { background:var(--q-tint); }
    b { font-size:13px; font-weight:600; }
    p { margin:3px 0 0; white-space:pre-wrap; }
    p a { color:var(--q-accent); text-decoration:none; text-underline-offset:.18em; }
    p a:is(:hover,:focus-visible) { text-decoration:underline; }
    p img { display:inline-block; width:1.35em; height:1.35em; object-fit:contain; vertical-align:-.25em; }
    article > img, .preview > img { max-width:100%; max-height:180px; vertical-align:top; margin:6px 6px 0 0; border-radius:5px; }
  `);
  return quoteSheet;
}

// 原生评论只有 DOM。按需重建正文，不复制站点的样式、事件及其他交互控件。
export function nativeQuoteText(content: Element): (string | Node)[] {
  const parts: (string | Node)[] = [];
  const visit = (node: Node) => {
    if (node instanceof Text) {
      parts.push(...mentionText(node.data));
    } else if (node instanceof HTMLBRElement) {
      parts.push('\n');
    } else if (node instanceof HTMLImageElement) {
      const alt = node.alt || node.title || '[表情]';
      const src = node.dataset.src || node.currentSrc || node.src;
      if (!/^(?:https?:)?\/\/(?:[\w-]+\.)*(?:hdslb\.com|biliimg\.com)\//i.test(src)) {
        parts.push(alt);
        return;
      }
      const emoji = h('img', { class: 'dy-emoji', src: src.replace(/^(?:http:)?\/\//, 'https://'), alt, title: alt });
      emoji.onerror = () => emoji.replaceWith(alt);
      parts.push(emoji);
    } else if (node instanceof HTMLAnchorElement && node.textContent?.trim().startsWith('@')) {
      const mid = /^https?:\/\/space\.bilibili\.com\/(\d+)(?:[/?#]|$)/.exec(node.href)?.[1];
      if (mid) parts.push(h('a', { class: 'dy-mention', href: 'https://space.bilibili.com/' + mid, target: '_blank' }, node.textContent));
      else parts.push(...mentionText(node.textContent));
    } else if (node instanceof Element && !node.matches('script,style,button,[hidden]')) {
      node.childNodes.forEach(visit);
    }
  };
  content.childNodes.forEach(visit);
  return parts;
}

function quoteContent(reply: QuoteReply): HTMLElement[] {
  const body = reply.renderText?.();
  const parts = body?.length ? body : mentionText(reply.text || (reply.pictures?.length ? '' : '[图片]'));
  return [h('b', {}, reply.name), h('p', {}, ...parts),
    ...(reply.pictures ?? []).map(src => h('img', { src, alt: '评论图片', loading: 'lazy' }))];
}

function conversation(root: ShadowRoot, reply: QuoteReply): void {
  const seen = new Set<HTMLElement>();
  const lines: HTMLElement[] = [];
  for (let entry: QuoteReply | undefined = reply; entry && !seen.has(entry.row); entry = entry.parent) {
    seen.add(entry.row);
    lines.push(h('article', {}, ...quoteContent(entry)));
  }
  const body = h('section', {}, ...lines.reverse());
  const close = h('button', { type: 'button', title: '关闭', 'aria-label': '关闭' }, icon(ICONS.close));
  const dialog = h('dialog', { 'aria-label': '查看对话' }, h('header', {}, '查看对话', close), body);
  close.onclick = () => dialog.close();
  dialog.onclick = e => { if (e.target === dialog) dialog.close(); };
  dialog.onclose = () => dialog.remove();
  root.append(dialog);
  dialog.showModal();
  body.scrollTop = body.scrollHeight;
}

function highlightReply(row: HTMLElement): void {
  row.animate([{ backgroundColor: 'rgba(30, 166, 220, .22)' }, { backgroundColor: 'transparent' }], { duration: 1400 });
}

function jumpToReply(root: ShadowRoot, from: HTMLButtonElement, target: HTMLElement): void {
  // 独立滚动的评论栏也要回到跳转前的阅读位置，而不只是将来源居中。
  const offsets = new Map<Element, number>();
  for (let el: Element | null = from; el; ) {
    if (el.scrollHeight > el.clientHeight) offsets.set(el, el.scrollTop);
    el = el.parentElement ?? (el.getRootNode() as ShadowRoot).host ?? null;
  }
  target.scrollIntoView({ block: 'center', behavior: 'instant' });
  highlightReply(target);
  const back = h('button', { type: 'button', class: 'back', popover: 'auto' }, '返回原位置');
  back.onclick = () => {
    back.remove();
    for (const [el, top] of offsets) el.scrollTo({ top, behavior: 'instant' });
    from.focus({ preventScroll: true });
    highlightReply(from);
  };
  back.ontoggle = () => { if (!back.matches(':popover-open')) back.remove(); };
  root.append(back);
  back.showPopover?.();
  back.focus({ preventScroll: true });
}

function makeQuote() {
  const host = h('div', { class: 'margin-reply-quote' });
  const root = host.attachShadow({ mode: 'open' });
  root.adoptedStyleSheets = [quoteStyles()];
  const jump = h('button', { type: 'button', class: 'quote' });
  const thread = h('button', { type: 'button', class: 'thread', 'aria-haspopup': 'dialog' }, '查看对话');
  root.append(h('div', { class: 'bar' }, jump, thread));
  host.addEventListener('click', e => e.stopPropagation());
  let reply: QuoteReply;
  let preview: HTMLElement | undefined;
  let timer = 0;
  const hide = () => { clearTimeout(timer); preview?.remove(); preview = undefined; };
  const leave = () => { clearTimeout(timer); timer = window.setTimeout(hide, 140); };
  const show = () => {
    clearTimeout(timer);
    if (preview || !reply.parent || !jump.isConnected) return;
    const rect = jump.getBoundingClientRect();
    const above = rect.top > 180 || rect.top > innerHeight - rect.bottom;
    const box = preview = h('div', { class: 'preview', role: 'tooltip', popover: 'manual' }, ...quoteContent(reply.parent));
    box.onpointerenter = () => clearTimeout(timer);
    box.onpointerleave = leave;
    root.append(box);
    box.showPopover?.();
    box.style.left = Math.max(12, Math.min(rect.left, innerWidth - box.offsetWidth - 12)) + 'px';
    box.style[above ? 'bottom' : 'top'] = (above ? innerHeight - rect.top : rect.bottom) + 6 + 'px';
    box.style.maxHeight = Math.min(innerHeight * .5, (above ? rect.top : innerHeight - rect.bottom) - 18) + 'px';
  };
  jump.onpointerenter = e => { if (!jump.disabled && e.pointerType !== 'touch') { clearTimeout(timer); timer = window.setTimeout(show, 250); } };
  jump.onpointerleave = leave;
  jump.onblur = hide;
  jump.onkeydown = e => { if (e.key === 'Escape') hide(); };
  jump.onclick = () => { hide(); if (reply.parent?.row.isConnected) jumpToReply(root, jump, reply.parent.row); };
  thread.onclick = () => { hide(); conversation(root, reply); };
  return { host, update(next: QuoteReply) {
    const parent = next.parent;
    const text = parent ? '@' + parent.name + '：' + (parent.text || '[图片]') : '原回复暂不可见';
    reply = next;
    if (jump.textContent === text && thread.hidden === !parent) return;
    hide();
    jump.textContent = text;
    jump.disabled = thread.hidden = !parent;
    jump.setAttribute('aria-label', parent ? '定位原回复 ' + text : text);
  } };
}

const quoteViews = new WeakMap<Element, ReturnType<typeof makeQuote>>();
export function syncQuote(before: Element, reply?: QuoteReply): void {
  let view = quoteViews.get(before);
  if (!reply) {
    view?.host.remove();
    quoteViews.delete(before);
    return;
  }
  if (!view) {
    view = makeQuote();
    quoteViews.set(before, view);
  }
  view.update(reply);
  if (before.previousElementSibling !== view.host) before.before(view.host);
}
