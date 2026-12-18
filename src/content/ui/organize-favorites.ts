import { allFolders, canManageFolder, folderEntries, removeFolderVideo, type Folder } from '../api/fav';
import { h } from '../dom';
import { askText, libraryDialog } from './library-dialog';
import { exportFile } from './study';
import type { BiliId } from '../../shared/json';

interface Entry { folder: Folder; aid: BiliId; title: string; bvid?: string; author?: string; cover?: string; duration?: number }

export function organizeFavorites(root: HTMLElement, refresh: () => void) {
  const { dialog, body, tools, status } = libraryDialog(root, '搜索与整理');
  const query = h('input', { type: 'search', placeholder: '标题、UP 主或 BV 号', 'aria-label': '搜索我的所有收藏夹' });
  const view = h('select', { 'aria-label': '收藏类型' }, h('option', { value: 'all' }, '全部视频'),
    h('option', { value: 'repeat' }, '跨夹重复'), h('option', { value: 'invalid' }, '已失效'));
  const entries = new Map<string, Entry>();
  let progress = '', changed = false, limit = 60;
  const duration = h('select',{'aria-label':'收藏时长'},new Option('不限时长',''), new Option('10 分钟以内','short'),new Option('30 分钟以上','long'));
  const smart = h('select',{'aria-label':'智能收藏夹'},new Option('智能收藏夹',''));
  type Rule = {name:string;q:string;length:string;view:string};
  let rules: Rule[] = [], owner = '', scanning = false;
  const cached = new Map<string,Entry>();
  const completed = new Set<string>();
  const paintRules = () => smart.replaceChildren(new Option('智能收藏夹',''),...rules.map((r,i)=>new Option(r.name,String(i))));
  function saveRules() {
    paintRules();
    void chrome.storage.local.set({['margin:smart:'+owner]:rules}).catch(()=>{status.textContent='规则保存失败';});
  }
  smart.onchange = () => {
    if (!smart.value) return;
    const r = rules[Number(smart.value)];
    query.value=r.q; duration.value=r.length; view.value=r.view; render();
  };
  const add = h('button',{onclick:async ()=>{
    if(!owner)return;
    const name = (await askText(root, '智能收藏夹名称', { action: '保存', maxLength: 40 }))?.trim();
    if (!name || !dialog.open) return;
    rules.push({name:name.slice(0,40),q:query.value,length:duration.value,view:view.value}); saveRules(); smart.value=String(rules.length-1);
  }},'保存筛选');
  const discard = h('button',{onclick:()=>{
    if(!smart.value || !confirm('删除筛选规则？不会移除收藏。'))return;
    rules.splice(Number(smart.value),1);saveRules();
  }},'删除规则');
  async function persist() {
    const rows = [...entries].slice(0,4000);
    await chrome.storage.local.set({['margin:fav-index:'+owner]:{rows,done:rows.length===entries.size?[...completed]:[],time:Date.now()}}).catch(()=>{});
  }
  let lastRows: [string, Entry][] = [];
  function render() {
    const counts = new Map<string, number>();
    for (const item of entries.values()) counts.set(String(item.aid), (counts.get(String(item.aid)) || 0) + 1);
    const q = query.value.trim().toLowerCase();
    const rows = [...entries].filter(([,item]) => {
      if (view.value === 'repeat' && counts.get(String(item.aid))! < 2) return false;
      if (view.value === 'invalid' && item.bvid) return false;
      if (duration.value === 'short' && (!item.duration || item.duration>600))return false;
      if (duration.value === 'long' && (!item.duration || item.duration<1800))return false;
      return [item.title, item.author, item.bvid, item.folder.title].join(' ').toLowerCase().includes(q);
    });
    if (view.value === 'repeat') rows.sort((a,b) => String(a[1].aid).localeCompare(String(b[1].aid)));
    lastRows = rows;
    exportBtn.disabled = !rows.length;
    status.textContent = progress + ' · 匹配 ' + rows.length + ' 条';
    body.replaceChildren(...rows.slice(0, limit).map(([id, item]) => {
      const title = item.bvid ? h('a', { href: 'https://www.bilibili.com/video/' + item.bvid, target: '_blank' }, item.title) : h('span', {}, '已失效 · ' + item.title);
      const searchHint = !item.bvid && item.title && item.title !== '已失效视频'
        ? h('a', { class: 'ghost small', href: 'https://search.bilibili.com/all?keyword=' + encodeURIComponent([item.title, item.author].filter(Boolean).join(' ')), target: '_blank', rel: 'noopener' }, '搜补档')
        : null;
      const action = (keep:boolean) => h('button',{disabled:scanning,onclick:async()=>{
        const targets = keep ? [...entries].filter(([k,v])=>k!==id && String(v.aid)===String(item.aid)) : [[id,item] as const];
        const names = targets.map(([,v])=>v.folder.title).join('、');
        if (!targets.length || !confirm((keep?'保留「'+item.folder.title+'」。':'')+'确认从「'+names+'」移出「'+item.title+'」？'))return;
        scanning=true; render();
        try {
          const current=await allFolders(true);
          if (!current || String(current.mid)!==owner) throw new Error();
          // The cached index is only for browsing. Confirm ownership and membership live.
          for (const [,entry] of (keep ? [...targets,[id,item] as const] : targets)) {
            const folder = current.list.find(f=>String(f.id)===String(entry.folder.id));
            if (!folder || !canManageFolder(folder,current.mid) || folder.title!==entry.folder.title) throw new Error();
            let found = false;
            for (let page=1; dialog.open && page<=Math.ceil(folder.count/20); page++) {
              const {list,invalid,more}=await folderEntries(folder.id,page);
              const candidates=keep && entry===item ? list : [...list,...invalid];
              if (candidates.some(v=>String(v.aid)===String(entry.aid))) { found=true; break; }
              if (!more) break;
            }
            if (!found) throw new Error();
          }
          for (const [key,v] of targets) {
            if(!dialog.open)break;
            await removeFolderVideo(v.folder.id,v.aid);
            entries.delete(key); changed=true; completed.clear();
          }
          await persist();
        } catch {completed.clear(); await persist(); progress='收藏已变化或操作中断，请重新扫描';}
        finally {scanning=false;render();if(!dialog.open && changed)refresh();}
      }},keep?'保留此夹':'移出此夹');
      return h('div',{class:'lib-row'},h('div',{},!item.bvid && item.cover ? h('img',{src:item.cover,width:64,alt:'',referrerpolicy:'no-referrer'}) : null,
        title,h('small',{},item.folder.title+' · '+(item.author||'av'+item.aid))),searchHint,view.value==='repeat' && item.bvid?action(true):null,action(false));
    }));
    if (limit < rows.length) body.append(h('button', { onclick: () => { limit += 60; render(); } }, '显示更多'));
  }
  duration.onchange = view.onchange = query.oninput = () => { limit = 60; render(); };
  dialog.addEventListener('close', () => { if (changed) refresh(); });
  const retry=h('button',{onclick:()=>void scan(true)},'重新扫描');
  const exportBtn = h('button', {
    type: 'button',
    disabled: true,
    onclick: () => {
      if (!lastRows.length) return;
      const esc = (s: unknown) => `"${String(s ?? '').replace(/"/g, '""')}"`;
      const header = ['收藏夹', '状态', '标题', 'UP主', 'BV号', 'AV号', '时长(秒)', '封面'];
      const csv = [header.join(','), ...lastRows.map(([, item]) => [
        esc(item.folder.title),
        esc(item.bvid ? '有效' : '已失效'),
        esc(item.title),
        esc(item.author || ''),
        esc(item.bvid || ''),
        esc('av' + item.aid),
        esc(item.duration ?? ''),
        esc(item.cover || ''),
      ].join(','))].join('\r\n');
      exportFile('favorites-' + view.value + '.csv', '\uFEFF' + csv, 'text/csv');
    },
  }, '导出清单') as HTMLButtonElement;
  tools.append(query,view,duration,smart,add,discard,exportBtn,retry);
  async function scan(force=false) {
    if(scanning)return;
    scanning=retry.disabled=true;
    status.textContent='正在读取我的收藏夹…';
    try {
      const data=await allFolders(true);
      if(!data)throw new Error();
      if(owner && owner!==String(data.mid)){dialog.close();return;}
      owner=String(data.mid);
      const key='margin:fav-index:'+owner, ruleKey='margin:smart:'+owner;
      const stored=await chrome.storage.local.get([key,ruleKey]);
      const cache=stored[key] as {rows:[string,Entry][];done:string[];time:number}|undefined;
      rules=(stored[ruleKey] as Rule[])??[];paintRules();
      entries.clear();completed.clear();cached.clear();
      for(const [id,item] of cache?.rows??[]) cached.set(id,item);
      for(const folder of data.list.filter(f=>canManageFolder(f,data.mid))) {
        if(!dialog.open)return;
        const stamp=folder.id+':'+folder.count;
        if(!force && cache && Date.now()-cache.time<600000 && cache.done.includes(stamp)){
          for(const [id,item] of cached)if(String(item.folder.id)===String(folder.id))entries.set(id,{...item,folder});
          completed.add(stamp);
          continue;
        }
        for(let page=1;dialog.open;page++){
          const {list,invalid,more}=await folderEntries(folder.id,page);
          if(!dialog.open)return;
          for(const v of [...list,...invalid]){
            if(!v.aid)continue;
            const id=folder.id+':'+v.aid, prev=cached.get(id);
            entries.set(id,{folder,aid:v.aid,title:v.title,...('bvid'in v?
              {author:v.author,bvid:v.bvid,cover:v.cover,duration:v.duration}:
              {title:prev?.title||v.title,author:prev?.author,cover:prev?.cover,duration:prev?.duration})});
          }
          progress='已扫描 '+entries.size+' 条'; render();
          if(!more || page>=Math.max(1,Math.ceil(folder.count/20)))break;
          await new Promise(resolve=>setTimeout(resolve,250));
        }
        if(!dialog.open)return;
        completed.add(stamp); await persist();
      }
      progress=data.complete?'扫描完成':'部分收藏夹未读取';
    } catch {progress='扫描中断，仅显示已加载内容';}
    finally {scanning=retry.disabled=false;render();}
  }
  void scan();
}
