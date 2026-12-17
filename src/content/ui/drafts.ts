import { nav } from '../api/http';
import { positiveId, type BiliId } from '../../shared/json';
import { h } from '../dom';
import { libraryDialog } from './library-dialog';

interface Context { target?: string; mentions?: Record<string, BiliId> }
interface Draft { at: number; text: string; context?: Context }
const lifetime = 7 * 86400000;

export async function draftBox(root: HTMLElement) {
  const { body, status } = libraryDialog(root,'本机草稿箱');
  try {
    const user = await nav(true);
    if (!user.isLogin || !positiveId(user.mid)) { status.textContent = '请先登录'; return; }
    const prefix = 'margin:draft:' + user.mid + ':';
    const rows = Object.entries(await chrome.storage.local.get(null))
      .filter(([key]) => key.startsWith(prefix)) as [string, Draft][];
    for (const [key, row] of rows.sort((a,b) => b[1].at-a[1].at)) {
      if (row.at < Date.now()-lifetime) { await chrome.storage.local.remove(key); continue; }
      const [kind,id] = key.slice(prefix.length).split(':');
      if (!positiveId(id)) continue;
      const chat = kind === 'chat';
      const href = chat ? 'https://message.bilibili.com/#/whisper/'+id : 'https://t.bilibili.com/'+id;
      const item = h('div',{class:'lib-row'},
        h('a',{href,target:'_blank',rel:'noopener'},row.text,
          h('small',{},(chat?'私信 UID ':'动态 ')+id+' · '+new Date(row.at).toLocaleString())),
        h('button',{onclick:async()=>{
          if(!confirm('删除这份本机草稿？')) return;
          const latest = (await chrome.storage.local.get(key))[key] as Draft|undefined;
          if(latest && latest.at!==row.at){status.textContent='草稿已更新，请重新打开草稿箱';return;}
          await chrome.storage.local.remove(key);item.remove();
          if (!body.childElementCount) status.textContent='暂无草稿';
        }},'删除'));
      body.append(item);
    }
    status.textContent=body.childElementCount?'最近 7 天 · 仅文字':'暂无草稿';
  } catch {status.textContent='草稿读取失败';}
}

// One record per conversation; no files, authentication data or cross-account fallback.
export function textDraft(scope: string, read: () => string, write: (s: string, context?: Context) => void, context?: () => Context) {
  let change = 0;
  const key = nav().then(n => n?.isLogin && positiveId(n.mid) ? 'margin:draft:' + n.mid + ':' + scope : '').catch(() => '');
  const restore = async () => {
    const revision = change;
    const id = await key;
    if (!id || read()) return;
    const row = (await chrome.storage.local.get(id))[id] as Draft | undefined;
    if (change !== revision || read() || !row) return;
    if (row.at < Date.now() - lifetime) { await chrome.storage.local.remove(id); return; }
    if (typeof row.text === 'string') write(row.text, row.context);
  };
  void restore().catch(() => {});
  return () => {
    const revision = ++change, text = read();
    void key.then(async id => {
      if (!id || revision !== change) return;
      if (text) await chrome.storage.local.set({ [id]: { text, at: Date.now(), context:context?.() } });
      else await chrome.storage.local.remove(id);
    }).catch(() => {});
  };
}
