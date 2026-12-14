import * as T from 'three'
import {forms} from './profiles.js'
import {surface,finishes,hardware} from './finishes.js'

function artwork(k,song,foil,hasPlate){
 const canvas=document.createElement('canvas')
 canvas.width=canvas.height=1024
 const c=canvas.getContext('2d')
 const scale=canvas.width/5.6
 c.translate(512,512);c.scale(scale,-scale)
 const paper='#f1ebd7', ink='#181f28', red='#c94329'
 c.fillStyle=foil?'#fff':ink
 function text(str,x,y,size,max,face='bold "Consolas",monospace'){
  c.save();c.translate(x,y);c.scale(.01,-.01)
  c.font=face.replace(' ', ' '+Math.round(size*100)+'px ')
  c.textAlign='center';c.textBaseline='middle'
  let cut=str
  while(cut.length>1&&c.measureText(cut).width>max*100)cut=cut.slice(0,-1)
  c.fillText(cut===str?cut:cut+'…',0,0,max*100)
  c.restore()
 }
 const serif='600 "Songti SC",SimSun,serif'
 const roman='italic Georgia,serif'
 const no=song.number
 const index='MG–'+no
 function bars(x,y,w,h){
  for(let j=0;j<65;j+=3)c.fillRect(x+w*(j/65-.5),y-h/2,w*(j%7<2?2:1)/65,h)
 }
 if(foil){
  if(k===1){
   const name=[...song.title].slice(0,8)
   name.forEach((letter,i)=>text(letter,-1.78,1.175-i*.372,.302,.53,serif))
   for(const x of [-2.18,-1.38])c.fillRect(x,-2.44,.009,4.88)
   text('映 間',-1.78,-2.019,.166,.717,serif)
   text('S T E R E O',-1.78,-2.252,.086,.679)
  }else if(k===2){
   if(!hasPlate)text('M A R G I N',0,2.303,.116,1.49)
   text(song.title,0,-2.164,.205,2.84,serif)
   text(index,-1.767,2.116,.14,.595)
   text('STEREO',1.837,-2.114,.116,.595)
   for(let j=0;j<100;j++){
    c.save();c.translate(0,.13);c.rotate(j*Math.PI/50)
    if(j>5&&j<95&&Math.abs(j-50)>8)c.fillRect(0,2.089,.012,j%5===0?.135:.057)
    c.restore()
   }
  }else if(k===4){
   text('M A R G I N',-1.208,-.934,.19,1.89)
   text(index+'     /     STEREO',-1.208,-1.173,.103,1.83)
  }else if(k===6){
   text('R E E D    /    '+no,0,2.06,.147,2.919)
   text(song.title,0,-2.056,.213,3.545,serif)
  }
 }else{
  c.fillStyle=k===0?'#ed652e':paper;c.fillRect(-3,-3,6,6)
  c.fillStyle=ink
  if(k===0){
   text('TRANSIT',-.622,-1.969,.265,1.258)
   bars(.503,-1.974,.513,.308)
   text(no,1.043,-1.972,.217,.326)
  }else if(k===1){
   text(no,-1.783,1.902,.421,.602,roman)
   text(index,1.968,-2.013,.144,.701)
  }else if(k===3){
   text('Folio',-1.54,-1.79,.315,1.143,roman)
   text(song.title,.272,-1.785,.203,2.1,serif)
   text(no,1.801,-1.79,.183,.496)
  }else if(k===5){
   c.fillStyle='#263945'
   c.beginPath();c.moveTo(-2.6,2.53);c.lineTo(2.6,2.53);c.lineTo(2.6,.994)
   c.lineTo(.04,-.26);c.lineTo(-2.6,.994);c.closePath();c.fill()
   c.fillStyle=paper
   text('M A R G I N',0,1.927,.153,1.843)
   text('Correspondence',0,1.505,.36,3.101,roman)
   c.fillRect(-2.265,2.19,4.53,.012)
   c.fillStyle=red;text(no,1.94,-1.782,.487,.734,roman)
   c.fillStyle=ink;text(song.title,-.872,-1.704,.275,2.592,serif)
   text('M G   /   S O U N D   A R C H I V E',-.874,-1.996,.105,2.6)
   c.fillRect(-2.26,-2.196,4.52,.012)
  }else if(k===7){
   text('M A R G I N',1.241,-1.714,.119,1.003)
   bars(1.244,-1.987,.959,.21)
   text(no,2.028,-1.862,.268,.5)
  }
 }
 const tex=new T.CanvasTexture(canvas)
 tex.anisotropy=4;tex.flipY=false
 if(!foil)tex.colorSpace=T.SRGBColorSpace
 return tex
}

// The contact atlas uses the same coordinates as the upper two rows of the
// original bake. Moving trim needs its own footprint, local to the cover.
const seating=`
 uniform sampler2D seat;
 uniform vec3 clips;
 uniform float knob;
 float bevelDistance(vec2 q,vec2 bounds,float radius){
  vec2 d=abs(q)-bounds+radius;
  return length(max(d,0.))+min(max(d.x,d.y),0.)-radius;
 }
 float seatShade(vec2 uv,vec2 p){
  if(uv.y<.33334)return 0.;
  float shade=1.-texture2D(seat,vec2(uv.x,(uv.y-.3333333)*1.5)).r;
  vec2 q=p-vec2(.011,-.017);
  float a=bevelDistance(q-vec2(2.462,clips.x),vec2(.158,.456),.07);
  vec2 v=q-clips.yz;
  float b=knob>.5?length(v+vec2(0.,.046))-.277:bevelDistance(v,vec2(.664,.155),.042);
  float gap=min(a,b);
  float trim=.36*(1.-smoothstep(-.015,.11,gap))+.21*(1.-smoothstep(.0,.034,gap));
  return min(.87,shade+trim*(1.-shade));
 }
`

export function formLibrary(glass,request){
 const cache=new Map()
 const pane=new T.PlaneGeometry(5.1,4.92)
 let maps
 function init(root,images){
  if(new Set(root.children.map(node=>node.userData.partId)).size!==26)throw Error('Missing fittings')
  maps=images
  maps.orm.channel=1
  for(const t of Object.values(maps))t.anisotropy=4
  maps.base.colorSpace=T.SRGBColorSpace
  for(const t of [maps.orm,maps.normal,maps.detail])t.colorSpace=T.NoColorSpace
  for(const node of root.children){
   const {partId,finish}=node.userData
   if(!cache.has(partId))cache.set(partId,{})
   const g=node.geometry
   const {uv,uv1}=g.attributes
   g.setAttribute('uv',uv1)
   g.setAttribute('uv1',uv)
   cache.get(partId)[finish]=g
   node.material.dispose()
  }
 }
 // Two sleeves on the original pivot, clear of the rotating cover.
 const profile=[]
 for(const sign of [-1,1]){
  const side=[[0,1.93],[.043,1.93],[.052,1.947],[.052,1.993],[.04,2.001],[.04,2.02],[.055,2.027],[.055,2.335],[.046,2.349],[.046,2.36],[.055,2.371],[.055,2.401],[.045,2.41],[0,2.41]]
  for(const [r,y] of sign<0?side.reverse():side)profile.push(new T.Vector2(r,sign*y))
 }
 const axle=new T.LatheGeometry(profile,20)
 const nickel=new T.MeshStandardMaterial({color:0xbeafa0,metalness:.94,roughness:.245})
 const loader=new T.TextureLoader()
 const seat=loader.load(chrome.runtime.getURL('pages/contact.png'),request)
 seat.flipY=false;seat.format=T.RedFormat;seat.anisotropy=4
 const black=new T.MeshStandardMaterial({color:0x191b22,roughness:.54})
 const thread=new T.MeshStandardMaterial({color:0xeac294,roughness:.79})
 const signal=new T.MeshStandardMaterial({color:0xd54118,roughness:.28})
 const cognac=new T.MeshStandardMaterial({color:0x97462a,roughness:.62})
 const porcelain=new T.MeshPhysicalMaterial({color:0xffedd6,roughness:.34,clearcoat:.44})
 function bind(item){
  // Keep the unmodified tray, window, tabs, hinges and disc of the original GLB.
  const fittings=new T.Group()
  fittings.position.x=2.565
  item.door.add(fittings)
  const front=item.door.children.find(m=>m.material===item.inks.clear)
  const finish=surface(glass,maps)
  const {metal,circular}=hardware(maps)
  const hinge=new T.Mesh(axle,nickel)
  hinge.position.copy(item.door.position)
  item.obj.add(hinge)
  const print=new T.MeshStandardMaterial({roughness:.88,normalMap:item.inks.leaf.normalMap,normalScale:new T.Vector2(.22,.22)})
  const photo=new T.MeshStandardMaterial({roughness:.71})
  const mats={finish:finish.material,metal,print,black,photo,thread,signal,cognac,porcelain}
  for(const m of Object.values(mats)){
   m.aoMap=maps.orm
   m.aoMapIntensity=.62
  }
  const layers=[fittings,...[item.obj,item.door,item.door].map((parent,i)=>{
    const layer=new T.Group()
    parent.add(layer)
    layer.position.x=i?2.565:0
    return layer
  })]
  const pools=layers.map(()=>({}))
  const seatingUniforms={seat:{value:seat},clips:{value:new T.Vector3()},knob:{value:0}}
  for(const m of [finish.material,print,photo]){
   const setup=m.onBeforeCompile
   const key=m.customProgramCacheKey()
   m.customProgramCacheKey=()=>key+'-seated'
   m.onBeforeCompile=(s,r)=>{
    setup.call(m,s,r)
    Object.assign(s.uniforms,seatingUniforms)
    s.vertexShader='varying vec2 seatXY;\n'+s.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nseatXY=position.xy;')
    s.fragmentShader='varying vec2 seatXY;\n'+seating+s.fragmentShader.replace('#include <opaque_fragment>',`
     outgoingLight*=1.-.81*seatShade(vAoMapUv,seatXY);
     #include <opaque_fragment>`)
   }
  }
  const contact=new T.Mesh(pane,new T.ShaderMaterial({
   transparent:true,depthWrite:false,
   uniforms:{...seatingUniforms,atlas:{value:maps.orm},origin:{value:new T.Vector2()}},
   vertexShader:`varying vec2 st,xy;
    uniform vec2 origin;
    void main(){
     xy=position.xy;
     st=origin+vec2(position.x/24.,-position.y/18.);
     gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
    }`,
   fragmentShader:seating+`uniform sampler2D atlas;
    varying vec2 st,xy;
    void main(){
     float amount=.27*(1.-texture2D(atlas,st).r)+.77*seatShade(st,xy);
     gl_FragColor=vec4(.006,.008,.01,min(.79,amount));
    }`
  }))
  contact.renderOrder=4
  contact.position.set(2.565,0,.092)
  item.door.add(contact)
  let style=0
  function mount(layer,id){
   for(const mesh of layers[layer].children)mesh.visible=false
   if(id<0)return
   const pool=pools[layer]
   for(const [name,g] of Object.entries(cache.get(id))){
    if(!pool[name]){
     const mesh=pool[name]=new T.Mesh(g,mats[name])
     if(name==='finish')mesh.renderOrder=6
     layers[layer].add(mesh)
     item.targets.push(mesh)
    }
    pool[name].geometry=g
    pool[name].visible=true
   }
  }
  function equip(parts){
   item.parts=parts
   layers[2].position.z=[2,3,6].includes(style)?.135:0
   layers[2].position.y=style===2?.27:0
   // Keep the title clear on the calibrated bezel and the top rail.
   layers[3].position.x=2.565+(style===2||style===6?1.45:0)
   layers[3].position.y=style===6?-.19:0
   layers[3].position.z=style===6?.16:[2,3].includes(style)?.1:0
   seatingUniforms.clips.value.set(parts[1]?.935+layers[2].position.y:10,
    parts[2]?layers[3].position.x-2.565-.077:10,2.316+layers[3].position.y)
   seatingUniforms.knob.value=Number(parts[2]===4)
   parts.forEach((value,i)=>mount(i+1,value?7+6*i+value:-1))
  }
  let foil
  function colour(m){
   metal.color.set(finishes[m][2])
   finish.apply(m,foil)
   item.finish=m
  }
  function show(on){
   front.visible=!on
   contact.visible=on
   for(const layer of layers)layer.visible=on
  }
  function fit(id,s,material,partsForSong){
   if(id<17){contact.visible=false;for(const layer of layers)layer.visible=false;return}
   const k=style=id-17
   contact.material.uniforms.origin.value.set((k%4+.5)/4,1-(Math.floor(k/4)+.5)/3)
   const parts=cache.get(k)
   show(true)
   circular.value=k===2?1:0
   mount(0,k)
   equip(partsForSong??[[1,1,0],[2,0,2],[4,0,0],[5,4,0],[5,0,0],[0,0,0],[6,0,0],[0,5,0]][k])
   if(parts.photo)refreshCover()
   print.map?.dispose();foil?.dispose()
   print.map=parts.print?artwork(k,s,false):null
   print.needsUpdate=true
   foil=parts.print&&k!==1?null:artwork(k,s,true,!!item.parts[2])
   colour(material??forms[k][3])
  }
  function refreshCover(){photo.map=item.inks.cd.map}
  return {fit,show,colour,equip,refreshCover,dispose(){
   contact.material.dispose()
   foil?.dispose();print.map?.dispose()
   for(const m of [print,photo,metal,finish.material])m.dispose()
  }}
 }
 return {init,bind,dispose(){
  seat.dispose();pane.dispose();axle.dispose();nickel.dispose()
  for(const parts of cache.values())for(const g of Object.values(parts))g.dispose()
  for(const m of [black,thread,signal,cognac,porcelain])m.dispose()
  for(const tex of Object.values(maps||{}))tex.dispose()
 }}
}
