// Each drawing uses the same 1000-unit die as the actual cut edges in the model.
export const editions=[
 ['原版','Clear','透明注塑 · 经典翻盖','#263031','#efe7d7'],
 ['月蚀','Eclipse','月轮开窗 · 暖白棉纸','#f3eada','#252927','#a88652'],
 ['夜航','Nocturne','黄铜舷窗 · 藏蓝书布','#0e2337','#eccb8c','#cca05b'],
 ['回廊','Arcadia','拱形镂空 · 鼠尾草绿','#acc6af','#153f38','#f7eacc'],
 ['折线','Offset','斜切开窗 · 朱红丝印','#f54a22','#191c20','#f5e8d0'],
 ['冰川','Glacier','竖纹折射 · 冰蓝树脂','#83c8e9','#effaff','#c7edff'],
 ['暗房','Negative','琥珀透片 · 胶卷齿孔','#e99b32','#ffcf73','#ffe4ae'],
 ['幻彩','Opaline','幻彩镀膜 · 珠光网纹','#ccaff6','#fff9ea','#e5eaff'],
 ['星轨','Sidereal','烟紫透片 · 星图蚀刻','#31274b','#f5dda1','#dfcdff'],
 ['朝日','Asahi','和纸腰封 · 木刻海浪','#f8edce','#1b3048','#f14a23'],
 ['蓝晒','Herbarium','植物蓝晒 · 毛边纸','#1538a2','#ecf7ef','#aac8f2'],
 ['晚山','Dusk','渐变套印 · 雾面纸套','#e99783','#341b37','#fff3cf'],
 ['盛放','Bloom','花卉拼贴 · 细纹装帧','#124b3e','#fff0c8','#ffa21d'],
 ['银梭','Alloy','拉丝面板 · 铣削长孔','#bec8cf','#162128','#e94c22'],
 ['磁带','Cassette','双视窗 · 复古仪表','#dfdac6','#242429','#d03b20'],
 ['黑曜','Obsidian','同心刻槽 · 黑镍压纹','#272829','#eee8d8','#ff662d'],
 ['频场','Resonance','错列圆孔 · 电泳珐琅','#c6e452','#122f32','#ecf1cd']
]
export function apertures(id){
 switch(id){
  case 1:return [[532,467,325]]
  case 2:return [[498,515,251]]
  case 3:return [[250,120,500,695,250]]
  case 4:return [[[354,70],[917,70],[648,930],[85,930]]]
  case 13:return Array.from({length:7},(_,i)=>[145,220+i*89,710,54,27])
  case 14:return [[296,490,120],[704,490,120]]
  case 15:return [[500,500,168]]
  case 16:return [274,416,616,750,551,392,207].map((h,j)=>[139+j*120,500-h/2,65,h,32])
  default:return []
 }
}
const pi=Math.PI,tau=2*pi
const serif='"Noto Serif SC","Songti SC",SimSun,serif'
function page(size){
 const c=document.createElement('canvas')
 c.width=c.height=size
 const ctx=c.getContext('2d')
 ctx.scale(size/1000,size/1000)
 return ctx
}

export function print(id,s,inner=false){
 const [,en,,base,ink,foil]=editions[id],glass=id>=5&&id<=8
 const c=page(inner?768:1024)
 let seed=437*id
 function rnd(){seed=(seed*16807)%2147483647;return seed/2147483647}
 const white='#fff4df',black='#171c21'
 function rect(x,y,w,h,fill){c.fillStyle=fill;c.fillRect(x,y,w,h)}
 function path(data,fill,stroke,lw=2){
  const p=new Path2D(data)
  if(fill){c.fillStyle=fill;c.fill(p)}
  if(stroke){c.strokeStyle=stroke;c.lineWidth=lw;c.stroke(p)}
 }
 function oval(x,y,w,h,fill,stroke,lw=2,angle=0){
  c.beginPath();c.ellipse(x,y,w,h,angle,0,tau)
  if(fill){c.fillStyle=fill;c.fill()}
  if(stroke){c.strokeStyle=stroke;c.lineWidth=lw;c.stroke()}
 }
 function ring(x,y,r,stroke=ink,lw=2){oval(x,y,r,r,null,stroke,lw)}
 function rule(x,y,u,v,color=ink,width=2){
  c.strokeStyle=color;c.lineWidth=width;c.beginPath();c.moveTo(x,y);c.lineTo(u,v);c.stroke()
 }
 function txt(t,x,y,sz,fill=ink,style='500',font=serif,align='left',w=880){
  c.fillStyle=fill;c.font=style+' '+sz+'px '+font;c.textAlign=align
  let a=String(t).slice(0,74)
  if(c.measureText(a).width>w){while(a.length>1&&c.measureText(a+'…').width>w)a=a.slice(0,-1);a+='…'}
  c.fillText(a,x,y,w)
 }
 const mono=(t,x,y,sz=22,col=ink,align='left',w=880)=>txt(t,x,y,sz,col,'500','Consolas, monospace',align,w)
 const roman=(t,x,y,sz,col=ink,align='left',w=880)=>txt(t,x,y,sz,col,'italic','"Libre Baskerville",Georgia,serif',align,w)
 const sans=(t,x,y,sz,col=ink,align='left',w=880)=>txt(t,x,y,sz,col,'bold','Arial,sans-serif',align,w)
 function vertical(x,y,fn,a=-pi/2){c.save();c.translate(x,y);c.rotate(a);fn();c.restore()}
 function fade(x,y,u,v,...colors){const g=c.createLinearGradient(x,y,u,v);colors.forEach((col,i)=>g.addColorStop(i/(colors.length-1),col));return g}
 function star(x,y,r,color){
  c.save();c.translate(x,y);c.scale(r,r)
  path('M0 -1 Q.07 -.09 .85 0 Q.07 .09 0 1 Q-.07 .09 -.85 0 Q-.07 -.09 0 -1',color);c.restore()
 }
 function ticks(x,y,r,n,major,len,col){
  for(let i=0;i<n;i++){
   const a=i*tau/n,dx=Math.sin(a),dy=Math.cos(a),m=i%major===0?1:.32
   rule(x+r*dx,y+r*dy,x+(r+len*m)*dx,y+(r+len*m)*dy,col,m===1?3:1.6)
  }
 }
 function code(x,y,w,h,fill){
  for(let i=0;i<w;){const a=1+Math.floor(6*rnd());rect(x+i,y,a,h,fill);i+=a+2+rnd()*5}
 }
 function horizon(){
  rect(0,0,1000,1000,fade(0,0,180,900,'#3b235a','#a76391','#fa937d','#ffd283','#56618c'))
  oval(634,452,141,141,fade(0,290,0,590,'#fff4d1','#ffd396','#ff8c63'))
  for(let j=0;j<7;j++){
   c.beginPath();c.moveTo(-5,1005)
   const b=470+j*78
   let wobble=0
   for(let x=-5;x<=1010;x+=4){
    wobble=wobble*.82+(rnd()-.5)*7
    c.lineTo(x,b+60*Math.sin(x*.007+3*j)+32*Math.sin(.019*x+j*.97)+12*Math.sin(.041*x+4*j)+wobble)
   }
   c.lineTo(1010,1005);c.closePath()
   c.fillStyle=fade(0,b-70,0,b+125,['#975683','#7e4773','#673b6a','#4b3768','#36295a','#161a42','#0f1332'][j],j<4?'#ffb894':'#5d4677');c.fill()
  }
 }
 function herb(x,y,l,angle,alpha){
  c.save();c.translate(x,y);c.rotate(angle);c.globalAlpha=alpha
  const bend=l*(rnd()-.5)*.36
  for(let i=0;i<35;i++){
   const p=i/35,a=bend*p*p,b=-l*p
   rule(a,b,bend*(p+1/35)**2,b-l/35,ink,(1-p)*6+.85)
   if(i<6)continue
   for(const d of [-1,1]){
    const leaf=(.4+rnd()*.38)*l*.32*Math.sin(pi*(p-.07))
    c.save();c.translate(a,b);c.rotate(d*(.45+rnd()*.5))
    c.beginPath();c.moveTo(0,0)
    c.bezierCurveTo(leaf*.22,-leaf*.33,leaf*.11,-leaf*.65,0,-leaf)
    c.bezierCurveTo(-leaf*.05,-leaf*.7,-leaf*.21,-leaf*.21,0,0)
    c.fillStyle=ink;c.fill()
    rule(0,0,1,-leaf*.78,base+'62',1.4);c.restore()
   }
  }
  c.restore()
 }
 function flower(x,y,r,petal,core){
  c.save();c.translate(x,y);c.rotate(rnd()*.9)
  for(let i=0;i<10;i++){
   c.rotate(tau/10)
   oval(0,-r*.58,r*.178,r*(.39+.12*rnd()),petal)
  }
  oval(0,0,.258*r,.258*r,core)
  for(let i=0;i<65;i++){
   const a=rnd()*tau,t=rnd()*.238*r;oval(Math.cos(a)*t,Math.sin(a)*t,r*.008,r*.008,base+'6e')
  }
  c.restore()
 }
 const no=String(id).padStart(2,'0')
 const imprint='M A R G I N',ref='MG — '+no+'   /   '+s.number
 if(!glass)rect(0,0,1000,1000,base)
 if(inner){
  // Open leaf: keep the type clear of both the punched area and the hinge.
  if(!glass)rect(0,0,1000,1000,fade(0,0,0,1150,base,ink+'27'))
  const text=ink
  switch(id){
   case 1:
    for(let j=0;j<11;j++)oval(468,467,328+j*18,328+j*2,null,j===10?ink:foil,1.8,.48)
    oval(735,242,43,43,'#d54c24');star(134,604,37,ink);break
   case 2:
    for(let j=0;j<48;j++)oval(500,472,101+7*j,355,null,ink+'74',1.6,j*.046+id)
    for(const x of [95,905])star(x,477,41,ink)
    break
   case 3:
    for(let i=0;i<8;i++){
     const r=269+i*18
     path('M'+(500-r)+' 815V370a'+r+' '+r+' 0 0 1 '+(r*2)+' 0V815',null,ink,2.8)
    }
    for(const u of [121,879]){oval(u,518,38,38,'#b94a2c');star(u,518,26,white)}
    break
   case 4:
    for(let i=0;i<10;i++)rule(57+i*37,180,268+i*37,894,ink,7)
    mono(imprint,44,76,23);vertical(911,805,()=>txt(s.title,0,0,50,ink,'600',serif,'left',618));return c.canvas
   case 5:
    for(let i=0;i<34;i++)rect(51+i*10,140,3,591,'#b3e8fbaa')
    star(814,241,104,ink);star(738,336,27,ink);break
   case 6:
    for(let i=0;i<12;i++){
     for(const x of [67,900])rect(x,145+i*54,32,36,ink)
    }
    rect(133,141,724,620,'#f794323b');roman('35 mm',187,486,118);break
   case 7:
    for(let i=0;i<48;i++)oval(500,423,301+2*i,126,null,'#dcbaffc7',3,.066*i)
    star(834,667,65,white);star(237,190,50,white);break
   case 8:
    for(let j=0;j<150;j++){
     const r=rnd()*16+3
     star(50+rnd()*900,145+rnd()*600,r,ink)
    }
    ring(483,451,299,ink,2);ring(483,451,321,ink,1);break
   case 13:
    for(const x of [67,933])for(let y=194;y<820;y+=38)rect(x,y,15,18,ink)
    rule(54,143,946,143,ink,4);rule(54,843,946,843,ink,4)
    rect(823,879,121,30,foil);break
   case 14:
    for(let i=0;i<5;i++){
     const k=['#402f34','#93382d','#ce432b','#ed7330','#e9ad52'][i]
     rect(0,140+24*i,1000,24,k)
    }
    for(const x of [296,704]){ring(x,490,146,ink,11);ticks(x,490,165,48,4,21,ink)}
    sans('B',505,525,92,ink,'center')
    break
   case 15:
    for(let i=0;i<40;i++)ring(500,500,194+5*i,i%6?'#66666b':ink,i%6?2:3)
    ticks(500,500,411,96,4,24,foil);break
   case 16:
    for(let i=0;i<22;i++){
     const u=110+i*37
     rule(u,135,u,820,ink+'5e',2)
     rect(u-3,151+15*Math.sin(i*.81),7,39,ink)
    }
    break
  }
  mono(imprint,54,81,23,text);mono(ref,946,81,22,text,'right')
  txt(s.title,54,909,46,text,'500',serif,'left',id===13?709:885)
  mono(s.author,55,963,23,text)
 }else switch(id){
 case 1:
  mono(imprint,55,81,23);mono(ref,941,81,23,ink,'right')
  for(let j=0;j<9;j++)oval(532,467,340+j*20,329+j*.5,null,j===8?ink:foil,1.8,-.49)
  ring(532,467,329,ink,4)
  oval(231,295,48,48,'#f14f21');oval(837,635,21,21,ink)
  star(902,536,20,ink)
  roman(en,50,922,98)
  txt(s.title,944,898,40,ink,'600',serif,'right',475)
  mono('L U N A R     S E R I E S',944,942,18,ink,'right')
  break
 case 2:
  for(let i=0;i<460;i++){const r=rnd()*1.9;oval(1000*rnd(),1000*rnd(),r,r,white+'b3')}
  for(const [r,w] of [[264,4],[282,1.5],[304,2],[368,2],[386,2]])ring(498,515,r,ink,w)
  ticks(498,515,313,180,5,40,ink)
  for(let j=0;j<8;j++){
   const a=pi*j/4;star(498+Math.cos(a)*375,515+Math.sin(a)*375,j%2?22:52,ink)
  }
  for(const x of [60,940])for(const y of [66,935])star(x,y,30,ink)
  roman(en,500,91,64,ink,'center')
  txt(s.title,500,959,36,ink,'500',serif,'center',680)
  vertical(76,530,()=>mono(imprint,0,0,21,ink,'center'));vertical(924,530,()=>mono(ref,0,0,21,ink,'center'),pi/2)
  break
 case 3:
  rect(0,0,1000,1000,fade(0,0,300,1200,'#ecdfc1','#92baa6','#6f9b8e'))
  for(let j=0;j<10;j++){
   const d=13*j+3
   path('M'+(250-d)+' 856V370a'+(250+d)+' '+(250+d)+' 0 0 1 '+(500+2*d)+' 0V856',null,j%2?ink:foil,4)
   rule(75+j*12,856+7*j,925-j*12,856+7*j,ink,2)
  }
  oval(500,89,48,48,'#c05231')
  star(75,643,29,foil);star(925,643,29,foil)
  mono('M / '+no,50,68);txt(s.title,947,68,30,ink,'500',serif,'right',385)
  roman(en,500,963,44,ink,'center')
  break
 case 4:
  for(let i=-1;i<15;i++)rule(314-25*i,0,1-25*i,1000,black,i%3?4:13)
  for(let i=0;i<8;i++)rule(990+42*i,0,677+42*i,1000,white,2)
  rect(0,0,999,71,base);rect(0,930,999,70,base)
  sans('MARGIN',46,51,39);mono(ref,953,48,23,ink,'right')
  vertical(949,893,()=>sans('OFF  /  SET',0,0,90,ink,'left',548))
  code(50,951,215,28,ink);txt(s.title,949,973,32,ink,'600',serif,'right',601)
  break
 case 5:
  rect(0,0,287,1000,'#c1eff2b8')
  for(let i=0;i<12;i++)rect(i*24,0,24,1000,fade(i*24,0,i*24+24,0,'#0e3e6b5c','#ffffff18','#ffffffc4'))
  vertical(177,938,()=>roman(en,0,0,109,'#102c42'))
  mono(ref,954,76,24,ink,'right');star(893,157,43,ink)
  rect(292,838,709,162,'#0e264754')
  txt(s.title,947,945,43,ink,'500',serif,'right',591)
  break
 case 6:
  for(const y of [0,818]){
   rect(0,y,1000,182,'#271c19ef')
   for(let j=0;j<18;j++){
    const x=22+j*55
    c.beginPath();c.roundRect(x,y+(y?103:38),31,41,6);c.fillStyle=ink;c.fill()
   }
  }
  for(let i=0;i<4;i++)rule(0,90+275*i,1000,90+275*i,ink+'42',1.5)
  mono('▶   '+imprint+'    400',46,141,28);mono(ref,951,141,26,ink,'right')
  txt(s.title,48,882,37,ink,'500',serif,'left',641);mono('◀   35  '+no,940,882,27,ink,'right')
  break
 case 7:
  for(let i=0;i<36;i++)oval(505,472,564-i*3,314+2*i,null,'#fffcf197',1.8,pi*.25+.038*i)
  for(const [x,y,r] of [[171,164,78],[260,93,24],[822,772,69],[907,713,23]])star(x,y,r,white)
  roman(en,52,924,88);mono(ref,943,922,21,ink,'right')
  break
 case 8:
  for(let i=0;i<160;i++){const r=rnd()*2+.9;oval(1000*rnd(),1000*rnd(),r,r,foil)}
  for(let i=0;i<5;i++)oval(522,501,506,200+i*21,null,ink+'c6',1.7,-.52+i*.065)
  ticks(500,500,419,90,5,17,ink)
  for(const [x,y,r] of [[105,76,29],[264,208,17],[896,203,39],[757,652,19],[87,677,18],[893,816,50]])star(x,y,r,ink)
  mono(imprint,939,74,24,ink,'right')
  roman(en,50,922,85);txt(s.title,940,917,32,ink,'500',serif,'right',392)
  break
 case 9:
  rect(0,0,1000,1000,fade(0,0,0,1000,'#e8dfc5','#ffefca','#d4bf9a'))
  oval(667,351,224,224,'#e24623')
  for(let j=0;j<48;j++){
   const y=442+j*14
   c.beginPath();c.moveTo(-50,1190)
   for(let x=-5;x<=1010;x+=4)c.lineTo(x,y+47*Math.sin(.008*x+j*.125)+35*Math.cos(.012*x-j*.06)+rnd()*3)
   c.lineTo(1120,1210);c.closePath()
   c.fillStyle=j%2?'#132d45':'#284760';c.fill()
   c.lineWidth=2+rnd()*2;c.strokeStyle=j%5===0?'#ffefd4':'#c1c3ae';c.stroke()
  }
  rect(117,0,146,1000,'#2a231d52');rect(103,0,146,1000,foil)
  for(const [i,k] of [...s.title.slice(0,9)].entries())txt(k,175,116+i*78,61,ink,'600',serif,'center')
  vertical(184,938,()=>mono('MARGIN  /  '+no,0,0,25,ink))
  mono(ref,935,74,21,ink,'right')
  break
 case 10:
  rect(0,0,1000,1000,fade(0,0,900,990,'#304fae','#00278d','#203e91'))
  herb(494,1020,1033,-.27,.94);herb(31,1020,672,.55,.7)
  herb(302,1050,970,.86,.96);herb(985,950,423,-.34,.58)
  rect(493,74,443,162,'#eee8d2')
  mono(imprint,522,119,19,base);txt(s.title,521,190,42,base,'600',serif,'left',374)
  mono('Fig. '+no,936,945,28,ink,'right')
  break
 case 11:
  horizon()
  mono(imprint,57,74,22,white);mono(ref,942,74,23,white,'right')
  roman(en,54,259,126,white)
  txt(s.title,60,918,47,white)
  break
 case 12:
  flower(124,136,277,'#ff703e',white);flower(665,405,406,ink,foil)
  flower(180,760,262,foil,base);flower(891,957,258,'#f18f9a',white)
  rect(0,487,1000,129,'#08251ec7');rect(0,473,1000,129,white)
  roman(en,53,560,66,base);txt(s.title,943,554,39,base,'600',serif,'right',552)
  break
 case 13:
  rect(0,0,1000,1000,fade(30,0,970,240,'#878a8a','#e1e0dc','#adada9','#e1e0da','#93979a'))
  for(let i=0;i<1440;i++)rect(0,rnd()*1000,1000,rnd(),rnd()>.5?'#2529312a':'#ffffff55')
  for(let j=0;j<7;j++){
   c.beginPath();c.roundRect(138,213+j*89,724,68,34);c.strokeStyle='#303139';c.lineWidth=5;c.stroke()
  }
  sans('MARGIN',121,149,63);mono(ref,878,147,28,ink,'right')
  rect(120,853,135,36,foil);mono('STEREO',273,883,27)
  txt(s.title,880,887,35,ink,'600',serif,'right',459)
  break
 case 14:
  for(let i=0;i<6;i++)rect(0,226+24*i,1000,24,['#23232b','#90362b','#cc3927','#ee7125','#f6b746','#ffe4a5'][i])
  c.beginPath();c.roundRect(76,310,848,369,98);c.fillStyle=ink;c.fill()
  for(const x of [296,704]){
   ring(x,490,136,base,7);ticks(x,490,149,48,4,16,base)
  }
  rule(499,392,499,580,'#eee4d3',3)
  for(let j=0;j<17;j++){const d=j%4===0?34:16;rule(500-d,400+j*11,500+d,400+j*11,base)}
  rect(459,485,82,8,foil)
  sans('C 90',108,164,79);txt(s.title,882,156,51,ink,'600',serif,'right',569)
  rule(95,732,905,732)
  mono('SIDE   A      /      TYPE  I',98,792,27);sans('MARGIN',96,891,65);code(660,793,228,98,ink)
  break
 case 15:
  rect(0,0,1000,1000,fade(0,0,738,955,'#3d4141','#151419','#24242a'))
  for(let j=0;j<69;j++)ring(500,500,195+j*4.21,j%9===0?'#0c0d10':'#565559',j%9===0?4:1.4)
  ring(500,500,181,foil,20);ticks(500,500,403,72,6,19,white+'ad')
  rect(56,58,74,36,foil);mono('MG '+no,157,84,25)
  txt(s.title,947,934,35,ink,'600',serif,'right',510)
  break
 case 16:
  for(let j=0;j<8;j++)rule(75+j*120,189,75+j*120,812,ink+'73',1)
  for(let j=0;j<4;j++)rect(86+j*23,115,14,59-(j%2)*24,ink)
  mono(imprint,216,150,28);mono(ref,909,147,26,ink,'right')
  sans('Hz.',83,902,89);txt(s.title,905,897,47,ink,'600',serif,'right',615)
  break
 }
 return c.canvas
}
