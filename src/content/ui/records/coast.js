// Quietly sample the original frame, then diffuse only colour into the paper backdrop.
const palettes=[
 ['#08151c','#235861','#84604a','#07141a'],
 ['#201d20','#6a5245','#b77c56','#19171a'],
 ['#201727','#514055','#c27154','#170f19'],
 ['#081914','#21483d','#8a7449','#081614']
]
const groups=[0,1,2,0,3,1,0,2,2,1,0]
export function coast(canvas){
 const app=canvas.parentElement,c=canvas.getContext('2d')
 // The grain is static. Tile it without reading the entire backing store on theme changes.
 const tile=document.createElement('canvas')
 tile.width=tile.height=160
 const ctx=tile.getContext('2d'),noise=ctx.createImageData(160,160)
 let seed=29
 for(let j=0;j<noise.data.length;j+=4){
   seed=(Math.imul(1664525,seed)+1013904223)>>>0
   const v=seed/4294967296-.5
   noise.data[j]=noise.data[j+1]=noise.data[j+2]=v>0?255:0
   noise.data[j+3]=Math.round(Math.abs(v)*12)
 }
 ctx.putImageData(noise,0,0)
 const texture=c.createPattern(tile,'repeat')
 let light=false,index=0,token,custom,painted=false,fade
 function tint(x,y,w,h,color,a){
  c.save();c.translate(x,y);c.scale(w,h)
  const g=c.createRadialGradient(0,0,0,0,0,1)
  g.addColorStop(0,color);g.addColorStop(1,color+'00')
  c.fillStyle=g;c.globalAlpha=a;c.fillRect(-1,-1,2,2);c.restore()
 }
 function paint(day=light,i=index,local=custom){
  // Crossfade the paper layer without repainting the gradient on every animation frame.
  if(painted&&day!==light&&app.closest('.theme-fading')&&!matchMedia('(prefers-reduced-motion:reduce)').matches){
   fade?.remove()
   const old=fade=canvas.cloneNode(false)
   old.removeAttribute('id')
   old.style.cssText='position:absolute;inset:0;height:100%;width:100%;pointer-events:none'
   old.getContext('2d').drawImage(canvas,0,0)
   canvas.after(old)
   const animation=old.animate({opacity:[1,0]},{duration:day?490:320,easing:'ease-out'})
   animation.oncancel=animation.onfinish=()=>{old.remove();if(fade===old)fade=null}
  }
  painted=true;light=day;index=i;custom=local
  const w=canvas.width=Math.min(innerWidth,900),h=canvas.height=Math.round(w*innerHeight/innerWidth)
  c.scale(w,h)
  const [sky,lagoon,sunset,dark]=palettes[groups[i]]
  c.fillStyle=day?'#e5e3da':sky;c.fillRect(0,0,1,1)
  tint(.31,.18,.78,.70,day?'#fffbf0':lagoon,.93)
  tint(.08,.09,.53,.77,day?'#f5dac1':sunset,.8)
  tint(.77,.32,.50,.68,day?'#b0c9c9':lagoon,.85)
  tint(.68,.87,.93,.59,day?'#b7b8af':dark,.83)
  if(local)tint(.38,.4,.75,.6,local,day?.22:.42)
  const g=c.createLinearGradient(.32,.02,.72,.82)
  for(const [p,color] of [[0,'#fff2d600'],[.175,'#ffe5bf16'],[.237,'#ffe7bf06'],[.255,'#000a100c'],[.43,'#02091325'],[.63,'#04101600'],[.737,'#c1ffff0b'],[.84,'#040f1800'],[1,'#06091613']])g.addColorStop(p,color)
  c.fillStyle=g;c.fillRect(0,0,1,1)
  tint(.5,.54,.43,.22,'#050b0f',.32)
  tint(.73,.17,.35,.49,day?'#fcfffd':'#82b9bb',day?.42:.26)
  c.resetTransform();c.globalAlpha=day?.76:1
  c.fillStyle=texture;c.fillRect(0,0,w,h)
  app.style.setProperty('--studio-ink',day?'#292821':'#f7f4eb')
 }
 const resized=()=>{clearTimeout(token);token=setTimeout(()=>paint(),140)}
 addEventListener('resize',resized)
 return {paint,dispose(){fade?.remove();clearTimeout(token);removeEventListener('resize',resized)}}
}
