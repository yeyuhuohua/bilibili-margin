export function partsOf(data,bvid){
  const raw=Array.isArray(data.pages)&&data.pages.length?data.pages:[{cid:data.cid,page:1,part:data.title,duration:data.duration}]
  const pages=new Map()
  for(const p of raw){
    const i=Number(p?.page),cid=String(p?.cid??'')
    if(!Number.isSafeInteger(i)||i<1||!/^[1-9]\d*$/.test(cid)||pages.has(i))continue
    pages.set(i,{p:i,bvid,cid,t:0,title:p.part?.trim()||'P'+i,duration:Number(p.duration)||0,pic:p.first_frame})
  }
  return [...pages.values()].sort((a,b)=>a.p-b.p)
}
export function chaptersOf(player,part){
  if(player?.cid!=null&&String(player.cid)!==part.cid)throw Error('章节分 P 不一致')
  const rows=new Map()
  for(const c of Array.isArray(player?.view_points)?player.view_points:[]){
    if(!c||typeof c.content!=='string'||!Number.isFinite(c.from)||c.from<0)continue
    const at=c.from,title=c.content.trim(),until=c.to
    if(!title||part.duration&&at>=part.duration||rows.has(at))continue
    rows.set(at,{title,at,until:Number.isFinite(until)&&until>at?until:Infinity,pic:c.imgUrl||c.img_url})
  }
  const out=[...rows.values()].sort((a,b)=>a.at-b.at)
  for(const [i,row] of out.entries())row.until=Math.min(row.until,out[i+1]?.at??Infinity)
  return out
}
