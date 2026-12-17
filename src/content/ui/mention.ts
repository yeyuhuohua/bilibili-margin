import { h } from '../dom';
import { getWbi } from '../api/http';
import { openBili } from '../navigation';
import { positiveId, type BiliId } from '../../shared/json';

const lookups = new Map<string, Promise<string | undefined>>();
function exactUser(name: string) {
  const cached = lookups.get(name);
  if (cached) return cached;
  const request = getWbi<{ result?: { uname: string; mid: BiliId }[] }>(
    '/x/web-interface/wbi/search/type', { search_type: 'bili_user', keyword: name, page: 1 }
  ).then(data => {
    const ids = new Set<string>();
    for (const u of data.result ?? []) {
      const id = positiveId(u.mid);
      if (id && u.uname === name) ids.add(String(id));
    }
    return ids.size === 1 ? [...ids][0] : undefined;
  }).catch(() => { lookups.delete(name); return undefined; });
  if (lookups.size >= 100) lookups.delete(lookups.keys().next().value!);
  lookups.set(name, request);
  return request;
}

// 只有用户悬停或点击后才核对纯文字提及，不用搜索排名猜测用户身份。
function unverifiedMention(name: string) {
  const search = 'https://search.bilibili.com/upuser?keyword=' + encodeURIComponent(name);
  const link = h('a', { class: 'dy-mention-search', href: search,
    target: '_blank', rel: 'noopener', title: '搜索用户 @' + name }, '@' + name);
  let timer = 0;
  const resolve = async () => {
    const mid = await exactUser(name);
    if (!mid || !link.isConnected || link.classList.contains('dy-mention')) return;
    link.href = 'https://space.bilibili.com/' + mid;
    link.className = 'dy-mention';
    link.title = '查看 @' + name + ' 的主页';
    if (link.matches(':hover')) link.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, composed: true }));
  };
  link.onpointerenter = e => { if (e.isTrusted && e.pointerType !== 'touch') timer = window.setTimeout(resolve, 180); };
  link.onpointerleave = () => clearTimeout(timer);
  link.onfocus = e => { if (e.isTrusted) void resolve(); };
  link.onclick = async e => {
    if (!e.isTrusted || e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || link.href !== search) return;
    e.preventDefault();
    // 快速点击时悬停查询可能尚未完成。等待时间有上限，保留浏览器的用户手势。
    const mid = await Promise.race([exactUser(name), new Promise<undefined>(done => setTimeout(done, 1500))]);
    openBili(mid ? 'https://space.bilibili.com/' + mid : search);
  };
  return link;
}

export function mentionText(text: string): (string | Node)[] {
  if (!text.includes('@')) return [text];
  const result: (string | Node)[] = [];
  let cursor = 0;
  for (const m of text.matchAll(/https?:\/\/[^\s，。！？]+|(?<![\w.+@/-])@([\p{L}\p{N}_-]{1,30})(?![\p{L}\p{N}_-])/gu)) {
    if (!m[1]) continue;
    result.push(text.slice(cursor, m.index), unverifiedMention(m[1]));
    cursor = m.index + m[0].length;
  }
  result.push(text.slice(cursor));
  return result;
}

export function decorateCommentMentions(root: ShadowRoot) {
  const content = root.querySelector<HTMLElement>('#contents');
  if (!content || content.isContentEditable || !content.textContent?.includes('@')) return;
  for (const a of content.querySelectorAll<HTMLAnchorElement>('a[href]')) {
    if (a.textContent?.trim().startsWith('@') && /^https?:\/\/space\.bilibili\.com\/\d+(?:[/?#]|$)/.test(a.href)) {
      a.classList.add('dy-mention');
    }
  }
  const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
  const pending: Text[] = [];
  while (walker.nextNode()) {
    const text = walker.currentNode as Text;
    if (text.data.includes('@') && !text.parentElement?.closest('a,button,code,[contenteditable],[role=link]')) pending.push(text);
  }
  for (const node of pending) {
    const parts = mentionText(node.data);
    if (parts.length > 1) node.replaceWith(...parts);
  }
}
