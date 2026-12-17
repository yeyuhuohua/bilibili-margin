import { h, fmtDuration, icon, ICONS } from '../dom';
import { historySearch } from '../api/history';
import { watchLater } from '../api/search';
import { allFolders, folderEntries } from '../api/fav';
import { libraryDialog } from './library-dialog';
import { BOOKMARKS_KEY, loadBookmarks } from '../../shared/video-bookmarks';
import { libraryScope } from '../library-scope';
import { onPersonalDispose } from '../api/account';

type Hit = { title:string; url:string; note:string };
export function personalSearch(root:HTMLElement, term='') {
  const {dialog, tools, status, body} = libraryDialog(root,'搜索个人内容');
  const lifetime = new AbortController();
  onPersonalDispose(()=>dialog.close(), {signal:lifetime.signal});
  dialog.addEventListener('close',()=>lifetime.abort());
  const q = h('input',{type:'search','aria-label':'个人内容关键词',placeholder:'搜索收藏、历史、稍后再看和书签',value:term});
  const go = h('button',{type:'button',title:'搜索','aria-label':'搜索'},icon(ICONS.search));
  const sources = ['书签','稍后再看','历史记录','收藏夹'];
  let gen = 0;
  const run = () => {
    const keyword=q.value.trim(), id=++gen;
    body.replaceChildren(); status.textContent='';
    if (!keyword) return;
    const match = (s:string)=>s.toLowerCase().includes(keyword.toLowerCase());
    const url = (bvid:string)=>'https://www.bilibili.com/video/'+bvid;
    const sections = sources.map(source=>{
      const content=h('div',{},'查找中…');
      body.append(h('strong',{},source),content);
      return content;
    });
    const jobs: ((page:number)=>Promise<{list:Hit[];more?:boolean}>)[] = [
      async()=>({list:(await loadBookmarks(BOOKMARKS_KEY+await libraryScope())).filter(m=>match([m.video,m.title,m.note].join(' '))).map(m=>({
        title:m.title, note:fmtDuration(m.second)+' · '+m.note, url:(m.video.startsWith('ep')?'https://www.bilibili.com/bangumi/play/'+m.video:url(m.video))+'?p='+m.page+'&t='+m.second,
      }))}),
      async()=>({list:((await watchLater())??[]).filter(v=>match([v.author,v.bvid,v.title].join(' '))).map(v=>({title:v.title,note:v.author,url:url(v.bvid)+'?t='+Math.max(0,v.progress)}))}),
      async page=>{ const r=await historySearch(keyword,page); return {list:r.list.map(v=>({title:v.title,url:v.url,note:v.author})),more:r.more}; },
      async page=>{
        const first=(await allFolders())?.list[0];
        if(!first)return {list:[]};
        const r=await folderEntries(first.id,page,keyword,'all');
        return {list:r.list.map(v=>({title:v.title,url:url(v.bvid),note:v.author})),more:r.more};
      },
    ];
    sections.forEach((section,i)=>{
      const load=async(page:number)=>{
        const more=h('button',{type:'button',onclick:()=>{more.remove();void load(page);}},'重试');
        try {
          const result=await jobs[i](page);
          if(!dialog.open || id!==gen)return;
          if(page===1)section.replaceChildren();
          for(const row of result.list)section.append(h('div',{class:'lib-row'},h('a',{href:row.url,target:'_blank',rel:'noopener'},row.title,h('small',{},row.note))));
          if(!section.childElementCount)section.textContent='暂无匹配';
          if(result.more)section.append(h('button',{type:'button',onclick:(e:Event)=>{(e.currentTarget as HTMLElement).remove();void load(page+1);}},'更多'+sources[i]));
        }catch { if(page===1)section.replaceChildren();section.append('读取失败',more); }
      };
      void load(1);
    });
  };
  tools.append(q,go); go.onclick=run; q.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)run();};q.focus(); if(term)run();
}
