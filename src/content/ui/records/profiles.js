import * as T from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'

// All parts are measured from the centre of the existing jewel lid (5.18 × 4.99).
export const forms=[
 ['护航','Transit','四角包边与铆钉',0],
 ['书衣','Obi','折边侧标与内页',1],
 ['舷窗','Porthole','双层压圈与侧扣',2],
 ['相簿','Folio','木框与斜插角',3],
 ['束带','Strap','缝线束带与针扣',4],
 ['缄封','Seal','双扣绕绳与信封折页',5],
 ['琴栅','Reed','悬空栅片与上下轨',6],
 ['冰页','Flute','棱纹书脊与索引片',7]
]
export const slots=[
 ['书脊','原装','鳍片','双梁','铜钉','开槽','包缝','琴键'],
 ['侧扣','无','扳扣','拇指轮','织带','拉环','滑栓','栓针'],
 ['铭牌','无','铆牌','三色标','刻度','圆章','框签','短夹']
]
const pi=Math.PI
const point=(x,y)=>new T.Vector2(x,y)
const polygon=coords=>coords.map(([x,y])=>point(x,y))
function rect(x,y,w,h,r=0){
 const a=x-w/2,b=x+w/2,c=y-h/2,d=y+h/2
 if(!r)return polygon([[a,c],[b,c],[b,d],[a,d]])
 const p=new T.Path()
 p.moveTo(a+r,c)
 p.lineTo(b-r,c);p.quadraticCurveTo(b,c,b,c+r)
 p.lineTo(b,d-r);p.quadraticCurveTo(b,d,b-r,d)
 p.lineTo(a+r,d);p.quadraticCurveTo(a,d,a,d-r)
 p.lineTo(a,c+r);p.quadraticCurveTo(a,c,a+r,c)
 return p.getPoints(r<.019?2:r<.065?4:7).slice(0,-1)
}
const circle=(x,y,r,n=72)=>Array.from({length:n},(_,i)=>point(x+r*Math.cos(i*2*pi/n),y+r*Math.sin(i*2*pi/n)))
export function buildForm(k,high=false){
 const groups={}
 function add(part,g){
  g.clearGroups()
  ;(groups[part]??=[]).push(g)
 }
 function layer(part,out,z,h,holes=[],bevel=.009){
  const shape=new T.Shape(out)
  shape.holes=holes.map(loop=>new T.Path(loop))
  const g=new T.ExtrudeGeometry(shape,{depth:h,bevelEnabled:bevel>0,bevelSegments:high?5:bevel>=.018?3:bevel>=.006?2:1,bevelSize:bevel,bevelThickness:bevel})
  add(part,g.translate(0,0,z))
 }
 function slab(part,x,y,w,h,z,d,r=.028,b=.008){
  layer(part,rect(x,y,w,h,r),z,d,[],b)
 }
 function disc(part,x,y,r,z,h,bore=0){
  const n=r>.28?(high?200:128):(high?40:20)
  layer(part,circle(x,y,r,n),z,h,bore?[circle(x,y,bore,n)]:[],.005)
 }
 // A continuous turned edge carries a moving highlight as the cover rotates.
 function turned(x,y,section,segments=128){
  const g=new T.LatheGeometry(section.map(([r,z])=>point(r,z)),segments)
  add('metal',g.rotateX(pi/2).translate(x,y,0).toNonIndexed())
 }
 function fastener(x,y,z,r=.071){
  const groove=rect(0,0,1.37*r,.28*r,.113*r)
  const angle=.57+x*.681+y*.31+x*y*.17
  for(const p of groove)p.rotateAround(point(0,0),angle)
  // Recess the drive in the head. The black washer is also the visible floor.
  layer('black',circle(x,y,r+.013,22),z,.015,[],.0028)
  layer('metal',circle(x,y,r*.91,24),z+.016,.025,[groove.map(p=>p.add(point(x,y)))],r*.076)
 }
 function inlay(x,y,w,h,z){
  const g=new T.BoxGeometry(w,h,.014).translate(x,y,z).toNonIndexed()
  const {uv}=g.attributes
  for(let i=0;i<uv.count;i++)uv.setY(i,1-uv.getY(i))
  add('photo',g)
 }
 if(k>=8){
  // The spine stays on the tray. Tabs and clasps follow the lid.
  const j=(k-8)%6
  if(k<14){
   const x=-2.664
   slab('black',x,0,.296,4.783,.17,.035,.029)
   if(j===0)for(let n=-13;n<=13;n++)slab('metal',x,n*.171,.28,.079,.216,.058,.015)
   if(j===1)for(const side of [-1,1])slab('metal',x+.086*side,0,.08,4.759,.212,.066,.035)
   if(j===2){
    slab('finish',x,0,.282,4.765,.211,.045)
    for(const y of [-2.21,-1.86,0,1.86,2.21])fastener(x,y,.267)
   }
   if(j===3)layer('metal',rect(x,0,.268,4.713,.053),.214,.042,[-1,0,1].map(i=>rect(x,i*1.485,.122,1.22,.057)))
   if(j===4){
    slab('cognac',x,0,.283,4.773,.214,.055,.035)
    for(let n=-17;n<=17;n++)slab('thread',x,n*.132,.028,.074,.283,.012,.012,.002)
   }
   if(j===5)for(let n=0;n<12;n++){
    const y=(n-5.5)*.393
    slab('porcelain',x,y,.268,.338,.212,.036)
    if([0,1,3,4,5].includes(n%7))slab('black',x-.063,y+.19,.151,.124,.263,.024)
   }
  }else if(k<20){
   const x=2.462,y=.935
   slab('black',x,y,.313,.911,.095,.135,.071)
   slab('metal',x,y,.311,.893,.244,.055,.071)
   if(j===0){
    slab('black',x,y,.238,.672,.313,.038)
    slab('metal',x,y+.065,.204,.45,.363,.053)
    for(let n=-2;n<=2;n++)slab('black',x,y+.065+n*.046,.13,.009,.424,.006,.003,.001)
    for(const q of [-1,1])disc('signal',x+q*.05,y-.233,.026,.358,.012)
   }
   if(j===1){
    disc('black',x,y,.245,.314,.063)
    turned(x,y,[[.219,.374],[.219,.41],[.21,.42],[.198,.427],[.15,.426],[.125,.418],[.07,.419]],64)
    for(let n=0;n<20;n++)add('black',new T.BoxGeometry(.042,.017,.017).translate(.17,0,0).rotateZ(n*pi/10).translate(x,y,.429).toNonIndexed())
    fastener(x,y,.431)
   }
   if(j===2){
    slab('signal',x-.11,y,.582,.527,.314,.064,.065)
    for(let i=0;i<7;i++)slab('cognac',x-.267+.054*i,y,.017,.435,.387,.013,.006,.002)
   }
   if(j===3){
    slab('black',x,y,.208,.692,.31,.036)
    disc('metal',x,y-.081,.206,.369,.058,.139)
    fastener(x,y+.16,.425,.078)
   }
   if(j===4){
    slab('black',x,y,.168,.725,.312,.025,.081)
    slab('signal',x,y+.133,.189,.349,.348,.058,.069)
    for(let n=-1;n<=1;n++)slab('metal',x,y+.133+n*.061,.122,.019,.412,.016,.007,.003)
   }
   if(j===5){
    for(const q of [-1,1])disc('black',x,y+q*.258,.084,.31,.046)
    slab('metal',x,y,.094,.557,.361,.051,.044)
   }
  }else{
   const x=-.077,y=2.316
   if(j!==3)slab('black',x,y,1.328,.311,.099,.127,.044)
   if(j===0){
    slab('metal',x,y,1.315,.304,.237,.035)
    for(const q of [-1,1])fastener(x+.533*q,y,.282,.053)
    for(let n=-6;n<=6;n++)slab('black',x+n*.057,y,.03,n%3?.119:.156,.281,.009,.008,.002)
   }
   if(j===1)for(const q of [-1,0,1])slab(['signal','porcelain','cognac'][q+1],x+q*.43,y,.382,.252,.237,.071,.028)
   if(j===2)for(let n=-9;n<=9;n++)slab(n?'metal':'signal',x+n*.065,y,.027,n%3?.102:.217,.236,.028,.007,.003)
   if(j===3){
    disc('black',x,y-.046,.279,.101,.139)
    disc('metal',x,y-.046,.259,.249,.041,.214)
    disc('signal',x,y-.046,.196,.249,.051)
    fastener(x,y-.046,.313,.064)
   }
   if(j===4){
    layer('metal',rect(x,y,1.259,.273,.041),.238,.036,[rect(x,y,1.12,.152,.03)])
    slab('porcelain',x,y,1.133,.165,.235,.013)
    for(let n=0;n<4;n++)slab('black',x-.42+n*.216,y,.159,.028,.26,.012,.006,.002)
   }
   if(j===5)for(const q of [-1,1]){
    slab('metal',x+q*.435,y,.31,.296,.232,.038)
    slab('signal',x+q*.435,y,.143,.296,.284,.015)
   }
  }
 }else if(k===0){
  // Shoulder of each guard folds down the outer edge of the lid.
  for(const u of [-1,1])for(const v of [-1,1]){
   const pts=[[0,0],[1.04,0],[1.04,.17],[.51,.17],[.18,.51],[.18,1.03],[0,1.03]]
   layer('finish',polygon(pts.map(([x,y])=>[u*(2.555-x),v*(2.47-y)])),.104,.084,[],.024)
   slab('finish',u*2.547,v*1.968,.06,1.015,.025,.104,.017)
   slab('metal',u*2.054,v*2.46,1.014,.048,.041,.105,.014)
   fastener(u*2.38,v*2.294,.21,.085)
  }
  for(const u of [-1,1]){
   slab('black',u*2.464,0,.133,2.89,.104,.031)
   for(let j=-5;j<=5;j++)slab('finish',u*2.464,j*.23,.137,.119,.137,.033,.019)
  }
  slab('black',0,-1.978,2.69,.61,.1,.048,.056)
  slab('print',0,-1.978,2.56,.504,.147,.022)
 }else if(k===1){
  // A full image card sits under the window. The stiff folded obi sits on it.
  inlay(.012,0,4.805,4.757,.045)
  slab('print',-1.714,0,1.188,4.913,.105,.029,.014)
  slab('finish',-1.783,0,.924,4.936,.142,.047,.014)
  for(const s of [-1,1])slab('finish',-1.783,s*2.477,.934,.043,.043,.133,.011)
  slab('print',-1.783,1.919,.668,.688,.198,.012,.019)
  slab('print',1.968,-2.009,.819,.305,.108,.022,.014)
  slab('metal',-1.183,0,.022,4.884,.141,.021,.004,.002)
 }else if(k===2){
  layer('finish',rect(0,0,4.971,4.817,.165),.109,.074,[circle(0,.13,1.873,144)],.022)
  disc('black',0,.13,2.066,.21,.044,1.814)
  turned(0,.13,[[2.038,.249],[2.038,.267],[2.034,.281],[2.025,.291],[2.014,.293],
   [2.007,.288],[2.002,.283],[1.994,.284],[1.988,.289],[1.954,.291],[1.905,.286],
   [1.894,.277],[1.882,.276],[1.871,.27],[1.864,.253]],176)
  turned(0,.13,[[1.832,.251],[1.83,.265],[1.822,.279],[1.809,.282],[1.791,.272],[1.786,.249]],160)
  for(let i=0;i<12;i++){
   const a=(i+.5)*pi/6
   fastener(Math.cos(a)*1.95,.13+Math.sin(a)*1.95,.292,.052)
  }
  for(const u of [-1,1])for(const v of [-1,1])fastener(u*2.236,v*2.136,.206)
  slab('black',2.246,.13,.393,.957,.208,.033,.079)
  slab('metal',2.414,.13,.364,.77,.25,.101,.071)
  for(let j=-2;j<=2;j++)slab('black',2.427,.13+j*.101,.17,.026,.352,.009,.01,.003)
 }else if(k===3){
  layer('finish',rect(0,0,4.986,4.83,.094),.104,.113,[rect(0,.04,4.492,4.336,.033)],.035)
  layer('metal',rect(0,.04,4.511,4.356,.039),.146,.019,[rect(0,.04,4.409,4.252,.024)])
  slab('print',0,.04,4.426,4.279,.103,.028,.023)
  inlay(0,.234,3.754,3.36,.157)
  for(const u of [-1,1])for(const v of [-1,1]){
   const at=(x,y)=>point(u*(1.933-x),.234+v*(1.738-y))
   layer('black',[at(0,0),at(.547,0),at(0,.547)],.17,.02)
   layer('metal',[at(.084,.084),at(.355,.084),at(.084,.355)],.198,.012)
  }
  for(const u of [-1,1])for(const v of [-1,1])fastener(u*2.368,v*2.29,.251,.058)
 }else if(k===4){
  const y=-1.027
  slab('black',0,y,5.11,1.005,.103,.038,.076)
  slab('finish',0,y,5.126,.932,.152,.093,.055,.016)
  for(const u of [-1,1])slab('finish',u*2.557,y,.051,.875,.033,.161,.02)
  layer('metal',rect(.912,y,1.117,1.242,.167),.273,.079,[rect(.912,y,.912,1.038,.108)],.029)
  slab('metal',.57,y,.07,1.043,.266,.066,.028)
  slab('metal',.801,y,.534,.064,.356,.032,.022)
  for(let i=0;i<4;i++){
   const x=1.082+i*.344
   disc('metal',x,y,.073,.251,.032,.045)
   disc('black',x,y,.043,.25,.012)
  }
  slab('metal',.005,y,.149,1.013,.266,.051,.046)
  for(const side of [-1,1]){
   const h=y+side*.367
   for(let n=-26;n<=26;n++){
    const x=n*.089
    if(Math.abs(x)<.11||Math.abs(x-.57)<.09)continue
    const path=new T.QuadraticBezierCurve3(new T.Vector3(x-.037,h-.006,.249),
     new T.Vector3(x,h,.306),new T.Vector3(x+.037,h+.006,.249))
    add('thread',new T.TubeGeometry(path,6,.0095,6,false).toNonIndexed())
   }
  }
  // Barrel and tongue sit above the leather, with clearance inside the buckle.
  const hinge=new T.CylinderGeometry(.053,.053,.174,22)
  add('metal',hinge.translate(.57,y,.351).toNonIndexed())
  for(const x of [-2.315,2.339])disc('metal',x,y,.079,.257,.037)
 }else if(k===5){
  // Flap, two turned buttons and a separate loop of string.
  slab('print',0,0,4.947,4.79,.114,.04,.044)
  layer('black',polygon([[-2.467,2.34],[2.467,2.34],[2.467,.95],[.04,-.292],[-2.467,.95]]),.165,.028)
  layer('print',polygon([[-2.467,2.366],[2.467,2.366],[2.467,1.014],[.04,-.228],[-2.467,1.014]]),.2,.03)
  for(const s of [-1,1]){
   disc('black',0,s*.666,.26,s>0?.244:.175,s>0?.06:.129)
   disc('finish',0,s*.666,.407,.321,.073)
   turned(0,s*.666,[[.396,.391],[.39,.401],[.375,.408],[.364,.399]],72)
   turned(0,s*.666,[[.138,.395],[.136,.417],[.121,.428],[.087,.43],[.071,.424],[.05,.43],[.044,.421],[.044,.403]],40)
   disc('black',0,s*.666,.042,.399,.007)
  }
  const loop=[]
  for(const s of [-1,1])for(let i=0;i<=40;i++){
   const a=-.45+(pi+.9)*i/40
   loop.push(new T.Vector3(.284*Math.cos(a),s*(.666+.284*Math.sin(a)),s>0?.279:.244))
  }
  add('thread',new T.TubeGeometry(new T.CatmullRomCurve3(loop,true),155,.019,8,true).toNonIndexed())
 }else if(k===6){
  for(const s of [-1,1]){
   slab('black',0,s*2.053,4.82,.624,.105,.074,.067)
   slab('finish',0,s*2.062,4.748,.513,.192,.061,.055)
   for(const x of [-2.161,2.161])fastener(x,s*2.062,.261,.064)
  }
  for(let i=-5;i<=5;i++){
   const x=i*.434
   const w=.088+.214*(.5+.5*Math.cos(i*1.434+.444))
   slab('metal',x,0,.058,3.59,.117,.032,.022)
   const end=1.632-.477*(.5+.5*Math.sin(i*1.637))
   slab('finish',x,0,w,end*2,.159,.12,w*.479,.023)
  }
 }else{
  // Leave the middle unsupported: a prism spine and a single index tab only.
  slab('metal',-2.459,0,.104,4.79,.104,.075)
  for(let i=0;i<9;i++){
   const x=-2.315+i*.128
   add('finish',new T.CylinderGeometry(.061,.061,4.659,32).translate(x,0,.176).toNonIndexed())
  }
  for(const s of [-1,1]){
   slab('metal',-1.823,s*2.323,1.343,.149,.11,.14,.045)
   for(const x of [-2.395,-1.249])fastener(x,s*2.323,.258,.039)
  }
  layer('finish',polygon([[.133,-2.372],[2.525,-2.372],[2.525,-1.327],[.555,-1.327],[.133,-1.75]]),.105,.081,[],.024)
  slab('print',1.502,-1.847,1.754,.668,.222,.023,.028)
  fastener(.393,-2.103,.211,.072)
 }
 return Object.fromEntries(Object.entries(groups).map(([key,list])=>{
  const g=mergeGeometries(list)
  for(const part of list)part.dispose()
  if(key==='print'){
   const {position:p,uv}=g.attributes
   for(let i=0;i<p.count;i++)uv.setXY(i,.5+p.getX(i)/5.6,.5-p.getY(i)/5.6)
  }
  return [key,g]
 }))
}
