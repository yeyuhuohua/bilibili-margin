import { getJSON } from '../api/http';
import { fmtCount, h } from '../dom';
import { ensureTags } from '../tags';

interface Detail {
  title: string; desc?: string; pubdate?: number; owner?: {name:string};
  stat?: {view:number; like:number; favorite:number; reply:number};
}

const recent = new Map<string,Promise<string[]>>();
function describe(bvid:string) {
  const cached = recent.get(bvid);
  if (cached) return cached;
  const request = Promise.all([getJSON<Detail>('/x/web-interface/view',{bvid}),ensureTags(bvid).catch(()=>[])])
    .then(([d,tags]) => [
      d.title, [d.owner?.name,d.pubdate ? new Date(d.pubdate*1000).toLocaleDateString() : ''].filter(Boolean).join(' · '),
      d.desc?.slice(0,140) || '', tags.slice(0,5).map(t=>'#'+t).join(' '),
      d.stat ? [fmtCount(d.stat.view)+' 播放',fmtCount(d.stat.like)+' 赞',fmtCount(d.stat.favorite)+' 收藏',fmtCount(d.stat.reply)+' 评论'].join(' · ') : '',
    ].filter(Boolean));
  if (recent.size>=60) recent.delete(recent.keys().next().value!);
  recent.set(bvid,request);
  return request;
}

export function videoHint(anchor: HTMLElement, bvid:string, source = '', enabled=()=>true) {
  if (!/^BV[0-9A-Za-z]{10}$/.test(bvid)) return;
  let timer=0, tip: HTMLElement|undefined;
  const hide = () => { clearTimeout(timer); timer=0; tip?.remove(); tip=undefined; };
  const show = () => {
    if (!enabled() || timer) return;
    timer = window.setTimeout(async()=>{
      try {
        const rows = await describe(bvid);
        const app = anchor.closest('.app');
        if(!app || !timer || !anchor.isConnected || !anchor.matches(':hover,:focus')) return;
        tip=h('aside',{class:'video-hint',role:'tooltip'},h('strong',{},rows[0]),...rows.slice(1).map(s=>h('span',{},s)),source?h('small',{},source):null);
        app.append(tip);
        const r=anchor.getBoundingClientRect(), w=tip.offsetWidth, height=tip.offsetHeight;
        tip.style.left=Math.max(8,Math.min(r.left,innerWidth-w-8))+'px';
        tip.style.top=Math.max(8,r.bottom+height+16>innerHeight?r.top-height-8:r.bottom+8)+'px';
        app.addEventListener('scroll',hide,{once:true});
      } catch {recent.delete(bvid);}
    },480);
  };
  anchor.addEventListener('mouseenter',show);
  anchor.addEventListener('focus',show);
  anchor.addEventListener('mouseleave',hide);
  anchor.addEventListener('blur',hide);
  anchor.addEventListener('click',hide);
}
