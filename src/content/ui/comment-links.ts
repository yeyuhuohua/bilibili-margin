import { videoHint } from './video-hint';
import { mentionText } from './mention';
import { h } from '../dom';
import { libraryDialog } from './library-dialog';
import { toast } from './controls';
import type { Reply } from '../api/dyn';

const token = /https?:\/\/(?:www\.bilibili\.com\/video\/(?:BV[\da-zA-Z]{10}|av\d+)|b23\.tv\/[\w-]+)[a-zA-Z0-9_/?#&=.-]*|BV[\da-zA-Z]{10}|#[^#\n]{1,48}#|(?<![\d:])(?:\d{1,3}:)?\d{1,3}:[0-5]\d(?![\d:])/g;
export function linkedText(text: string, video?: string) {
  const parts: (Node | string)[] = [];
  let cursor = 0;
  for (const m of text.matchAll(token)) {
    const value = m[0];
    let href: string;
    if (value.startsWith('http')) href = value;
    else if (value.startsWith('BV')) href = 'https://www.bilibili.com/video/' + value;
    else if (value.startsWith('#')) href = 'https://search.bilibili.com/all?keyword=' + encodeURIComponent(value.slice(1,-1));
    else if (video && /^(BV[\da-zA-Z]{10}|av\d+)$/.test(video)) {
      href = 'https://www.bilibili.com/video/' + video + '?t=' + value.split(':').reduce((s,n) => s * 60 + Number(n), 0);
    } else continue;
    const link=h('a', { class: 'dy-inline-link', href, title: href, target: '_blank', rel: 'noopener noreferrer' }, value);
    const bvid=href.match(/\/video\/(BV[\da-zA-Z]{10})/)?.[1];
    if(bvid)videoHint(link,bvid);
    parts.push(...mentionText(text.slice(cursor,m.index)),link);
    cursor = m.index + value.length;
  }
  parts.push(...mentionText(text.slice(cursor)));
  return parts;
}

export function replyMenu(r: Reply, type: number, oid: string) {
  const btn = h('button', { type: 'button', title: '更多评论操作', 'aria-label': '更多评论操作', class: 'dy-r-menu' }, '···');
  btn.onclick = () => {
    const root = btn.closest<HTMLElement>('.app')!;
    const selected = String((btn.getRootNode() as ShadowRoot & {getSelection?(): Selection})?.getSelection?.() ?? window.getSelection() ?? '').trim();
    const {dialog, tools, body} = libraryDialog(root, '评论操作');
    const url = (type === 1 ? 'https://www.bilibili.com/video/av' : 'https://t.bilibili.com/') + oid + '#reply' + r.rpid;
    const copy = (label: string, value: string) => h('button',{ type:'button', onclick: async () => {
      try { await navigator.clipboard.writeText(value); dialog.close(); toast(root, '已复制'); }
      catch { toast(dialog, '复制失败，请检查浏览器权限'); }
    } },label);
    const query = h('input',{ type:'search', 'aria-label':'搜索评论文字', value:(selected || r.text).slice(0,120) });
    tools.append(copy('复制评论',r.text),copy('复制链接',url));
    const go = h('a',{ target:'_blank',rel:'noopener',class:'ghost small' },'搜索');
    query.oninput = () => { go.href = 'https://search.bilibili.com/all?keyword=' + encodeURIComponent(query.value); };
    query.dispatchEvent(new Event('input'));
    body.append(h('div',{class:'lib-row'},query,go));
  };
  return btn;
}
