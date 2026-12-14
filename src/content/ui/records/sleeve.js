// Art for real queue items. Only an already available cover is used.
export function paint(song,index,image,discOnly=false){
 const id=String(song.key),number=song.number
 const hue=(Array.from(id).reduce((v,c)=>(v*33+c.charCodeAt(0))%360,202)+song.order*137)%360
 const base='hsl('+hue+' 30% 15%)',ink='#f4ebd6',gold='#efb78b'
 function face(w=512,h=w){
  const c=document.createElement('canvas');c.width=w;c.height=h
  return c.getContext('2d')
 }
 function label(c,text,x,y,n,width,color=ink){
  c.fillStyle=color;c.font=n+'px "Margin Serif SC","Songti SC",SimSun,serif'
  let t=String(text).trim().slice(0,90)
  if(c.measureText(t).width>width){
   while(t.length>1&&c.measureText(t+'…').width>width)t=t.slice(0,-1)
   t+='…'
  }
  c.fillText(t,x,y,width)
 }
 function tide(c){
  c.strokeStyle='#efc38d88';c.lineWidth=.95
  for(let j=0;j<29;j++){
   c.beginPath()
   for(let x=0;x<=516;x+=3)c.lineTo(x,310+j*6+32*Math.sin((x+j*2)*.012+hue)+13*Math.cos(x*.023+j*.13))
   c.stroke()
  }
 }
 const cd=face(1024)
 if(image){
  const side=Math.min(image.naturalWidth,image.naturalHeight)
  cd.drawImage(image,(image.naturalWidth-side)/2,(image.naturalHeight-side)/2,side,side,0,0,1024,1024)
 }else{
  cd.scale(2,2)
  cd.fillStyle='hsl('+((hue+12)%360)+' 39% 31%)';cd.fillRect(0,0,512,512)
  const wash=cd.createLinearGradient(0,0,375,506)
  wash.addColorStop(0,'hsl('+((hue+42)%360)+' 28% 60%)')
  wash.addColorStop(1,'hsl('+hue+' 36% 13%)')
  cd.fillStyle=wash;cd.fillRect(0,0,512,512)
  cd.fillStyle='#ffdfa7';cd.strokeStyle='#fff1cc98'
  const motif=song.order%4
  if(motif===0){
   cd.beginPath();cd.arc(240+Math.sin(hue)*111,140+Math.cos(hue)*56,45,0,Math.PI*2);cd.fill();tide(cd)
  }else if(motif===1){
   for(let i=0;i<22;i++){
    cd.beginPath();cd.ellipse(254,210,181-i*3,52+i*3,i*.127,0,Math.PI*2);cd.stroke()
   }
  }else if(motif===2){
   cd.save();cd.translate(270,175);cd.rotate(-.49)
   for(let i=0;i<36;i++){
    const y=i*10-180,w=Math.sqrt(180**2-y*y)
    cd.globalAlpha=.8-i*.018;cd.fillRect(-w,y,w*2,6)
   }
   cd.restore()
  }else{
   for(let i=0;i<33;i++){
    cd.beginPath();cd.moveTo(-10,300+i*7)
    cd.bezierCurveTo(148,340-i*8,310,38+i*11,522,95+i*5);cd.stroke()
   }
  }
 }
 if(discOnly)return {cd:cd.canvas}
 const leaf=face()
 leaf.fillStyle=base;leaf.fillRect(0,0,512,512);tide(leaf)
 label(leaf,'M A R G I N     /     '+number,36,52,15,415)
 label(leaf,song.title,36,139,40,435)
 label(leaf,song.author||'MARGIN',36,181,21,414,gold)
 leaf.fillStyle='#d97952';leaf.beginPath();leaf.arc(413,230,36,0,Math.PI*2);leaf.fill()
 const spine=face(96,640)
 spine.fillStyle=base;spine.fillRect(0,0,96,640)
 spine.translate(48,610);spine.rotate(-Math.PI/2)
 label(spine,number+'   /   '+song.title,0,10,30,559,ink)
 const stamp=face(768)
 label(stamp,'M A R G I N     /     '+number,32,47,18,512)
 // The sleeve's foil fan stays separate from the title, which changes per song.
 stamp.lineWidth=1.22;stamp.strokeStyle='#ddb180'
 for(let line=0;line<9;line++){
  const y=2.8*line
  stamp.beginPath()
  stamp.moveTo(604,18+y)
  stamp.bezierCurveTo(667,42+y,719,36+y,738,99+y)
  stamp.stroke()
 }
 label(stamp,song.title,32,691,36,620)
 label(stamp,song.author,32,730,24,500,gold)
 const inner=face(1024)
 inner.scale(4/3,4/3)
 label(inner,'M A R G I N     /     '+number,47,67,20,530)
 label(inner,song.title,47,185,56,650)
 label(inner,song.author,47,246,26,660,gold)
 inner.save();inner.scale(1.5,1.5);tide(inner);inner.restore()
 return {clear:stamp.canvas,back:inner.canvas,leaf:leaf.canvas,cd:cd.canvas,spine:spine.canvas}
}
