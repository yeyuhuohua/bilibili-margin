import { getJSON, getWbi } from '../api/http';
import { h, fmtDuration } from '../dom';

export function exportFile(name:string, data:string, type='text/plain') {
  const url = URL.createObjectURL(new Blob([data], {type:type+';charset=utf-8'}));
  const a = document.createElement('a');
  a.href = url; a.download = name;
  a.click(); setTimeout(()=>URL.revokeObjectURL(url),60000);
}

interface Line { at:number; text:string }
async function captions(v:HTMLVideoElement, video:string, p:number): Promise<Line[]> {
  for (const t of Array.from(v.textTracks)) {
    const rows = Array.from(t.cues ?? []).filter(c => 'text' in c).map(c=>({at:c.startTime,text:(c as VTTCue).text.replace(/<[^>]+>/g,'')}));
    if (rows.length) return rows;
  }
  if (!video.startsWith('BV')) return [];
  const view = await getJSON<{pages:{cid:string|number}[]}>('/x/web-interface/view',{bvid:video});
  const cid = view.pages?.[p-1]?.cid;
  if (!cid) return [];
  const data = await getWbi<{subtitle?:{subtitles:{subtitle_url:string}[]}}>('/x/player/wbi/v2',{bvid:video,cid});
  const raw = data.subtitle?.subtitles?.[0]?.subtitle_url;
  if (!raw) return [];
  const url = new URL(raw,'https://www.bilibili.com');
  if (url.protocol !== 'https:' || !/^(?:aisubtitle|i\d+)\.hdslb\.com$/.test(url.hostname)) return [];
  const res = await fetch(url,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(10000)});
  const rows: {from:number;content:string}[] = (await res.json()).body;
  return rows.filter(r=>typeof r.content==='string' && Number.isFinite(r.from)).map(r=>({text:r.content,at:r.from}));
}

let sleep = 0, timer = 0;
export interface LoopControl { start:number|null; end:number|null; set:(from?:number,to?:number)=>void }
export function studyTools(v:HTMLVideoElement, video:string, page:number, dialog:HTMLDialogElement, status:HTMLElement, loop:LoopControl) {
  const number = (name:string, time:number) => h('input',{type:'number',min:0,step:1,value:Math.floor(time),'aria-label':name});
  const a = number('起点秒数',loop.start ?? v.currentTime);
  const b = number('终点秒数',loop.end ?? Math.min(v.currentTime+20,v.duration||Infinity));
  const play = h('button',{type:'button','aria-pressed':String(loop.end!==null)},loop.end!==null?'停止循环':'区间循环');
  play.onclick = () => {
    if (play.getAttribute('aria-pressed')==='true') {
      loop.set(); play.textContent='区间循环'; play.setAttribute('aria-pressed','false'); return;
    }
    const start = a.valueAsNumber, end = b.valueAsNumber;
    if (!(start >= 0 && end > start && end <= v.duration)) { status.textContent='请检查起止秒数和视频时长'; return; }
    loop.set(start,end);
    v.currentTime=start; void v.play().catch(()=>{}); dialog.close();
  };
  const timeout = h('select',{'aria-label':'定时停止'},...['关闭','15 分钟','30 分钟','60 分钟','本集结束'].map((name,i)=>h('option',{value:i},name)));
  timeout.value=String(sleep);
  timeout.onchange = () => {
    clearTimeout(timer); sleep=Number(timeout.value);
    if (sleep>0 && sleep<4) timer=window.setTimeout(()=>{(document.querySelector<HTMLVideoElement>('.bpx-player-video-wrap video, .bpx-player-video-wrap bwp-video') ?? v).pause();sleep=0;},[0,15,30,60][sleep]*60000);
    status.textContent='定时停止：'+timeout.selectedOptions[0].text;
  };
  const focus = h('button',{type:'button'},document.documentElement.classList.contains('margin-focus')?'退出专注':'专注模式');
  focus.onclick=()=>{document.documentElement.classList.toggle('margin-focus'); dialog.close();};
  const q = h('input',{type:'search',placeholder:'搜索字幕','aria-label':'搜索字幕'});
  const results = h('div');
  const load = h('button',{type:'button'},'读取字幕');
  let lines: Line[] = [];
  const paint = () => {
    const hits = lines.filter(l=>l.text.toLowerCase().includes(q.value.trim().toLowerCase()));
    results.replaceChildren();
    let cursor=0;
    const more = h('button',{},'显示更多');
    const next = () => {
      more.remove();
      for (const l of hits.slice(cursor,cursor+80)) results.append(h('div',{class:'lib-row'},
        h('span',{},l.text),h('button',{onclick:()=>{v.currentTime=l.at;dialog.close();}},fmtDuration(Math.floor(l.at)))));
      cursor+=80;
      if(cursor<hits.length)results.append(more);
    };
    more.onclick=next; next();
    status.textContent=lines.length?'匹配 '+hits.length+' 条':'当前视频暂无可用字幕';
  };
  load.onclick=async()=>{load.disabled=true;try {lines=await captions(v,video,page);paint();} catch {status.textContent='无法读取字幕，请重试';} finally {load.disabled=false;}};
  q.oninput=()=>{if(lines.length)paint();};
  q.onkeydown=e=>{if(e.key==='Enter'&&!lines.length)load.click();};
  const up = document.querySelector<HTMLAnchorElement>('.up-panel-container a[href*="space.bilibili.com/"]')?.href.match(/space\.bilibili\.com\/(\d+)/)?.[1];
  const remember = h('button',{type:'button',disabled:!up},'记住此 UP 的倍速、音量和专注模式');
  const forget = h('button',{type:'button',disabled:!up},'清除偏好');
  remember.onclick=async()=>{await chrome.storage.local.set({['margin:player:'+up]:{rate:v.playbackRate,volume:v.volume,focus:document.documentElement.classList.contains('margin-focus')}});status.textContent='已记住播放偏好';};
  forget.onclick=async()=>{await chrome.storage.local.remove('margin:player:'+up);status.textContent='已清除播放偏好';};
  return h('details',{class:'study-tools'},h('summary',{},'字幕与播放工具'),
    h('div',{class:'lib-tools'},q,load), h('div',{class:'lib-tools'},'A',a,'B',b,play),
    h('div',{class:'lib-tools'},'定时停止',timeout,focus),
    h('div',{class:'lib-tools'},remember,forget),results);
}

export function installStudy(player:()=>HTMLVideoElement|null|undefined) {
  document.addEventListener('keydown',e=>{if(e.key==='Escape')document.documentElement.classList.remove('margin-focus');});
  document.addEventListener('ended',e=>{
    if(sleep!==4 || e.target!==player())return;
    sleep=0; e.stopPropagation();
    (e.target as HTMLVideoElement).pause();
  },true);
  const restore=async()=>{
    const target=player();
    const up=document.querySelector<HTMLAnchorElement>('.up-panel-container a[href*="space.bilibili.com/"]')?.href.match(/space\.bilibili\.com\/(\d+)/)?.[1];
    if(!target || !up)return;
    const key='margin:player:'+up;
    const saved=(await chrome.storage.local.get(key))[key] as {rate:number;volume:number;focus?:boolean}|undefined;
    if(saved && player()===target && saved.rate>=.25 && saved.rate<=4 && saved.volume>=0 && saved.volume<=1){
      target.playbackRate=saved.rate;target.volume=saved.volume;
      document.documentElement.classList.toggle('margin-focus',!!saved.focus);
    }
  };
  document.addEventListener('loadedmetadata',e=>{if(e.target===player())void restore().catch(()=>{});},true);
  void restore().catch(()=>{});
}
