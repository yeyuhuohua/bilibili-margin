import * as T from 'three'
import {apertures,editions,print} from './editions.js'

const W=5.18,H=4.99
const x=u=>(u-500)*W/1000,y=v=>(500-v)*H/1000
function border(p,left,top,w,h,r,foot=r){
 const a=x(left),b=x(left+w),c=y(top),d=y(top+h),k=r*H/1000,l=foot*H/1000
 p.moveTo(a+k,c);p.lineTo(b-k,c);p.quadraticCurveTo(b,c,b,c-k)
 p.lineTo(b,d+l);p.quadraticCurveTo(b,d,b-l,d)
 p.lineTo(a+l,d);p.quadraticCurveTo(a,d,a,d+l)
 p.lineTo(a,c-k);p.quadraticCurveTo(a,c,a+k,c)
}
function panel(id){
 const cut=new T.Shape()
 border(cut,0,0,1000,1000,id===14?66:id>=13?42:id===3?45:9)
 for(const spec of apertures(id)){
  const hole=new T.Path()
  if(Array.isArray(spec[0])){
   for(const [i,[u,v]] of spec.entries())hole[i?'lineTo':'moveTo'](x(u),y(v))
   hole.closePath()
  }else if(spec.length===3)hole.absellipse(x(spec[0]),y(spec[1]),spec[2]*W/1000,spec[2]*H/1000,0,Math.PI*2)
  else if(id===3){
   hole.moveTo(x(250),y(815));hole.lineTo(x(250),y(370))
   hole.absellipse(x(500),y(370),W*.25,H*.25,Math.PI,0,true)
   hole.lineTo(x(750),y(815));hole.closePath()
  }else border(hole,...spec)
  cut.holes.push(hole)
 }
 const g=new T.ExtrudeGeometry(cut,{depth:id>=13?.089:.065,curveSegments:id===16?6:36,
   bevelEnabled:true,bevelSegments:3,bevelSize:.012,bevelThickness:.012})
 const {position:p,normal:n,uv}=g.attributes
 const count=g.groups[0].count
 // Leave the chamfer and cut walls unprinted. The underside reads normally when opened.
 let split=0
 for(let i=0;i<count;i++){
  const back=n.getZ(i)<0
  if(back)split++
  uv.setXY(i,.5+(back?-1:1)*p.getX(i)/W,.5-p.getY(i)/H)
 }
 g.clearGroups()
 g.addGroup(0,split,1);g.addGroup(split,count-split,0);g.addGroup(count,p.count-count,2)
 return g
}
function mapFor(c){
 const t=new T.CanvasTexture(c)
 t.flipY=false;t.colorSpace=T.SRGBColorSpace;t.anisotropy=4
 return t
}
export function dressing(){
 const dies=new Map()
 // The inset brass lip follows the actual ellipse all the way around the die.
 const lip=new T.TorusGeometry(1,.023,10,128)
 const stud=new T.CylinderGeometry(.074,.08,.018,28).rotateX(Math.PI*.5)
 const groove=new T.BoxGeometry(.103,.015,.006)
 const strip=new T.BoxGeometry(.082,4.99,.08)
 const velum=new T.BoxGeometry(.75,5.014,.018)
 const band=new T.BoxGeometry(5.2,.643,.018)
 function bind(item){
  const {door,inks,targets,obj}=item
  const original=door.children.slice()
  const lens=original.find(o=>o.material.name==='window')
  const nativeLens=lens.material
  const window=nativeLens.clone()
  window.uniforms.insert=nativeLens.uniforms.insert
  window.uniforms.studio=nativeLens.uniforms.studio
  window.onBeforeRender=nativeLens.onBeforeRender
  lens.material=window
  const coat=new T.Group()
  door.add(coat)
  coat.position.set(2.562,0,.066)
  const paper=inks.leaf
  const front=new T.MeshPhysicalMaterial({normalMap:paper.normalMap,normalScale:new T.Vector2(.54,.54),roughnessMap:paper.roughnessMap,
   emissive:0xffffff,emissiveIntensity:.145,roughness:.91})
  const inner=front.clone()
  const edge=new T.MeshStandardMaterial({color:0xd1b683,metalness:.63,roughness:.32})
  const detail=new T.MeshStandardMaterial({color:0x212428,roughness:.64})
  const bezel=new T.Mesh(lip,edge)
  bezel.scale.set(1.315,1.267,.94);bezel.position.set(x(498),y(515),.075)
  coat.add(bezel)
  const foil=new T.Mesh(strip,edge)
  foil.position.set(-2.65,0,.136);obj.add(foil)
  let slab
  const studs=new T.Group()
  for(const u of [-1,1])for(const v of [-1,1]){
   const screw=new T.Mesh(stud,edge),line=new T.Mesh(groove,detail)
   screw.position.set(u*2.36,v*2.26,.108);line.position.set(u*2.36,v*2.26,.119)
   line.rotation.z=u*v*.8+.28
   studs.add(screw,line)
  }
  coat.add(studs)
  // Brass type, polished black grooves and the foil rings catch a narrower light
  // than the uncoated stock. The mask follows the same print at both resolutions.
  front.onBeforeCompile=shader=>{
   shader.uniforms.finish={value:front.userData.id}
   front.userData.uniform=shader.uniforms.finish
   shader.fragmentShader='uniform float finish;\n'+shader.fragmentShader.replace('#include <metalnessmap_fragment>',`
    #include <metalnessmap_fragment>
    float gold=0.;
    if(finish==2.)gold=smoothstep(.08,.32,diffuseColor.r);
    if(finish==1.)gold=smoothstep(.025,.16,diffuseColor.r-diffuseColor.b)*(1.-smoothstep(.37,.46,diffuseColor.r));
    if(finish==15.){
      vec2 centred=vMapUv-vec2(.5);
      vec2 grain=normalize(centred);
      float arc=abs(dot(grain,normalize(vec2(-.37,.66)+normalize(vViewPosition).xy*2.)));
      gold=.35+.48*smoothstep(.016,.034,diffuseColor.g);
      diffuseColor.rgb+=.13*pow(arc,21.)*gold;
    }
    metalnessFactor=mix(metalnessFactor,.78,gold);
    roughnessFactor=mix(roughnessFactor,.265,gold);
   `)
  }
  const obi=new T.Mesh(velum,front.clone())
  obi.position.set(-1.678,0,.089);coat.add(obi)
  const set=(m,c)=>{
   m.map?.dispose();m.emissiveMap=m.map=mapFor(c)
  }
  function fit(id,s){
   const isLens=id>4&&id<9
   item.style=id
   item.slide=id>=9&&id<=12
   original.forEach(o=>o.visible=!id||isLens)
   window.uniforms.edition.value=isLens?id:0
   coat.visible=!!id&&!isLens
   foil.visible=!!id
   bezel.visible=id===2
   const [,,,,ink,gold]=editions[id]
   edge.color.set(gold||ink)
   edge.metalness=id===13||id===14||id===16?.75:.43
   if(id===13||id===14)edge.color.set('#8c8985')
   if(id===16)edge.color.set(ink)
   // The original glass and the opaque boards share the same hinge.
   if(!coat.visible){
    if(isLens){
     set(inks.clear,print(id,s));set(inks.back,print(id,s,true))
     inks.back.map.repeat.x=-1;inks.back.map.offset.x=1
    }
    return
   }
   if(!dies.has(id))dies.set(id,panel(id))
   if(!slab){
    slab=new T.Mesh(dies.get(id),[front,inner,edge])
    coat.add(slab);targets.push(slab)
   }
   slab.geometry=dies.get(id)
   const steel=id>=13,cover=print(id,s)
   front.userData.id=id
   if(front.userData.uniform)front.userData.uniform.value=id
   front.roughness=steel?.49:.96
   front.metalness=id===13?.66:id===15?.64:steel?.24:0
   front.clearcoat=steel?.26:.04
   front.normalScale.setScalar(steel?.08:id===2?1.45:.61)
   front.color.setScalar(steel?.94:(id===2?.84:.71))
   front.emissiveIntensity=steel?.105:.078
   obi.material.color.copy(front.color)
   obi.material.emissiveIntensity=front.emissiveIntensity
   set(front,cover);set(inner,print(id,s,true))
   studs.visible=steel&&id!==15
   obi.visible=id===9||id===12
   if(obi.visible){
    const vertical=id===9
    obi.geometry=vertical?velum:band
    obi.position.set(vertical?-1.678:0,vertical?0:-.193,.091)
    const belt=cover.ownerDocument.createElement('canvas')
    const [l,t,w,h]=vertical?[103,0,146,1000]:[0,473,1000,129]
    belt.width=w;belt.height=h
    const k=cover.width/1000
    belt.getContext('2d').drawImage(cover,l*k,t*k,w*k,h*k,0,0,w,h)
    set(obi.material,belt)
    obi.material.map.flipY=true
   }
  }
  return {fit,hide(){original.forEach(o=>o.visible=false)},dispose(){
   window.dispose();edge.dispose();detail.dispose()
   for(const m of [front,inner,obi.material]){m.map?.dispose();m.dispose()}
  }}
 }
 return {bind,dispose(){for(const g of [...dies.values(),lip,stud,groove,strip,velum,band])g.dispose()}}
}
