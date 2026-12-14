import * as T from 'three'
import {HDRLoader} from 'three/addons/loaders/HDRLoader.js'
import {shell} from './shell.js'
import cloud from './jewel.json'
import boxes from './lights.json'

export function optics(scene,invalidate){
 const url=name=>chrome.runtime.getURL('pages/'+name)
 const loader=new T.TextureLoader()
 const image=name=>{
  const tex=loader.load(url(name+'.png'),invalidate)
  tex.anisotropy=4;tex.flipY=false
  return tex
 }
 // Three's PMREM prefilters the six studio softboxes once, for all the jackets.
 const room=new HDRLoader().load(url('gallery.hdr'),texture=>{
  texture.needsPMREMUpdate=true
  invalidate()
 })
 room.mapping=T.EquirectangularReflectionMapping
 scene.environment=room
 const innerInk=new T.Color()
 function lighting(day){
  scene.environmentIntensity=day?.57:.47
  innerInk.set(day?0x292632:0xffffff)
  invalidate()
 }
 function surface(id,opt={}){
  const d=cloud.materials[id]
  return new T.MeshPhysicalMaterial({
   name:id,color:new T.Color(...d.color),metalness:d.Metallic,roughness:d.Roughness,
   ior:d.IOR,clearcoat:d['Coat Weight'],clearcoatRoughness:d['Coat Roughness'],...opt
  })
 }
 const paper={normalMap:image('Paper_NormalGL'),roughnessMap:image('Paper_Roughness'),roughness:1,color:0xffffff}
 const disc={normalScale:new T.Vector2(.42,.42),normalMap:image('Disc_NormalGL'),roughnessMap:image('Disc_Roughness'),roughness:1,anisotropy:.58}
 // The gallery has a transparent drawing buffer over a separate wallpaper canvas.
 // Capture the opaque inserts once, before the first optical surface, preserving alpha.
 const behind={value:null}
 let frame=-1
 function capture(renderer){
  if(frame===renderer.info.render.frame)return
  frame=renderer.info.render.frame
  const {width,height}=renderer.domElement
  if(behind.value?.image.width!==width||behind.value?.image.height!==height){
   behind.value?.dispose()
   const t=behind.value=new T.FramebufferTexture(width,height)
   t.minFilter=t.magFilter=T.LinearFilter
  }
  renderer.copyFramebufferToTexture(behind.value)
 }
 function acrylic(id,thickness){
  const m=surface(id,{transparent:true,depthWrite:false,toneMapped:false})
  m.onBeforeRender=capture
  m.onBeforeCompile=s=>{
   s.uniforms.insert=behind
   s.uniforms.wall={value:thickness}
   s.fragmentShader='uniform sampler2D insert; uniform float wall;\n'+s.fragmentShader.replace('#include <opaque_fragment>',`
    vec3 V=normalize(vViewPosition);
    vec3 ray=refract(-V,normal,1.0/ior);
    float f0=pow2((ior-1.0)/(ior+1.0));
    float f=f0+(1.-f0)*pow(1.-saturate(dot(V,normal)),5.);
    vec2 uv=gl_FragCoord.xy/vec2(textureSize(insert,0));
    // Parallax of the exit point through a thin wall, in screen coordinates.
    vec2 shift=(ray.xy-ray.z*V.xy/max(V.z,.05))*wall/max(.3,abs(ray.z));
    vec2 unitsPerPixel=max(fwidth(vViewPosition.xy),vec2(.0001));
    vec2 offset=clamp(shift/unitsPerPixel,vec2(-3.),vec2(3.))/vec2(textureSize(insert,0));
    vec4 through=texture2D(insert,uv+offset);
    vec3 pigment=sRGBTransferEOTF(through).rgb;
    vec3 shine=totalSpecular/(1.+2.25*totalSpecular);
    float coverage=clamp(f+.72*max(shine.r,max(shine.g,shine.b)),.0,1.);
    // In clear areas allow the CSS wallpaper through. Keep the reflected light visible.
    outgoingLight=mix(shine/max(.035,coverage),pigment*(1.-f)*vec3(.975,.995,1.)+shine,through.a);
    diffuseColor.a=mix(coverage,1.,through.a);
    #include <opaque_fragment>
   `)
  }
  return m
 }
 // The perimeter and centre carry actual mastering marks on the metal layer.
 // A strip keeps them legible in a close-up and mipmaps remove them at shelf scale.
 const plate=document.createElement('canvas')
 plate.width=2048;plate.height=64
 const c=plate.getContext('2d')
 c.fillStyle='#fff';c.font='500 32px Consolas,monospace';c.textBaseline='middle'
 c.fillText('M A R G I N    /    映 间',64,33)
 c.fillText('M G  —  0 1     •     S T E R E O',1056,33)
 for(const start of [615,1726]){
  for(let x=start;x<start+254;x+=9){
   c.fillRect(x,13,2+(x%7)*.72,38)
  }
 }
 const matrix=new T.CanvasTexture(plate)
 matrix.wrapS=T.RepeatWrapping
 matrix.anisotropy=4
 // Directions share the same world frame as the studio HDR. Evaluate the
 // first and second orders along the radius of the physical disc, not its UV tangent.
 const sources=[0,1,4,5].map(i=>new T.Vector3(...boxes[i].center).normalize())
 const grooves=`
 uniform vec3 sources[4];
 varying vec3 cdX,cdY;
 uniform sampler2D matrixMap;
 vec3 spectrum(float wavelength,float width){
  vec3 delta=(wavelength-vec3(.620,.539,.454))/width;
  return exp(-delta*delta);
 }
 vec3 orderLight(vec3 v,vec3 r,vec3 g,vec3 l,float spread,float softness){
  vec3 h=v+l;
  float path=abs(dot(h,r))*1.6;
  float slope=dot(h,g);
  float width=spread+min(.055,fwidth(path)*.50);
  vec3 first=spectrum(path,width);
  vec3 second=spectrum(.5*path,.72*width);
  float energy=exp(-slope*slope/softness);
  return (.9*first+.52*second)*(.09+.91*energy);
 }
 float etch(float r,float centre,float span,float aa){
  return (1.-smoothstep(max(0.,span-aa),span+aa,abs(r-centre)))*min(1.,span/aa);
 }
 `
 function record(reverse){
  const m=reverse
   ?surface('Reflective lacquer',{...disc,iridescence:.39,iridescenceIOR:1.47,anisotropy:.75,normalScale:new T.Vector2(.17,.17)})
   :surface('cd',{...disc,color:0xffffff,iridescence:.25,iridescenceIOR:1.37})
  m.customProgramCacheKey=()=>reverse?'data-side':'print-side'
  m.onBeforeCompile=s=>{
   s.uniforms.sources={value:sources}
   s.uniforms.matrixMap={value:matrix}
   s.vertexShader='varying vec3 cdX,cdY;\n'+s.vertexShader.replace('#include <begin_vertex>',`
    #include <begin_vertex>
    cdX=normalize(normalMatrix[0]);cdY=normalize(normalMatrix[1]);`)
   if(!reverse)s.fragmentShader=s.fragmentShader.replace('#include <metalnessmap_fragment>',`
    #include <metalnessmap_fragment>
    metalnessFactor=mix(.035,.89,smoothstep(.02,.33,diffuseColor.r*diffuseColor.g));
   `)
   s.fragmentShader=grooves+s.fragmentShader.replace('#include <lights_physical_fragment>',`
    #include <lights_physical_fragment>
    vec2 centre=vNormalMapUv-.5;
    float radius=length(centre);
    vec2 d=centre/max(radius,.0001);
    vec3 groove=d.y*cdX+d.x*cdY;
    vec3 radial=d.x*cdX-d.y*cdY;
    material.anisotropyT=groove;
    material.anisotropyB=radial;
    material.iridescenceThickness=${reverse?'290.+530.*radius':'132.+84.*radius'};
   `).replace('#include <opaque_fragment>',`
    vec3 V=normalize(vViewPosition);
    vec3 key=mat3(viewMatrix)*sources[0],foil=mat3(viewMatrix)*sources[1];
    vec3 fill=mat3(viewMatrix)*sources[2],lineLight=mat3(viewMatrix)*sources[3];
    vec3 rays=orderLight(V,radial,groove,key,.093,.105)*vec3(.61,.55,.49)
     +orderLight(V,radial,groove,foil,.069,.047)*vec3(.41,.53,.67)
     +orderLight(V,radial,groove,fill,.127,.22)*vec3(.26,.30,.34)
     +orderLight(V,radial,groove,lineLight,.046,.016)*vec3(.49,.45,.40);
    float aa=max(.00018,fwidth(radius)*.55);
    float start=smoothstep(.197-aa,.197+aa,radius);
    float stop=smoothstep(.485-aa,.485+aa,radius);
    float mask=start-stop;
    float silk=dot(radial,normalize(V+key));
    float glint=pow(abs(silk),6.);
    float ray=dot(groove,V+lineLight);
    float silver=exp(-ray*ray*160.);
    vec3 base=vec3(.169,.184,.205)*(.43+3.2*glint)+min(totalSpecular,vec3(1.))*.45;
    vec3 metal=base+vec3(.57,.53,.465)*silver+.28*rays;
    ${reverse?`
     float turn=atan(-d.y,d.x)*.159154943+.5;
     float code=texture2D(matrixMap,vec2(turn,(radius-.159)*35.+.5)).a;
     // Grooves below the pixel size fade rather than moire during playback.
     float pitch=radius*2220.;
     float fine=sin(pitch)*(1.-smoothstep(.75,3.1,2.*aa*2220.));
     float rings=.012*fine+.010*sin(radius*403.)*(1.-smoothstep(.9,3.,aa*806.));
     vec3 bed=mix(outgoingLight,vec3(.206,.223,.247),.27)+.052*glint;
     bed+=rays*.88+silver*vec3(.12,.135,.16);
     bed*=1.+rings;
     float gap=etch(radius,.125,.0057,aa);
     float wall=etch(radius,.104,.003,aa);
     vec3 spindle=metal*(.71+.25*silver)+.022;
     spindle*=1.-.63*gap-.47*wall;
     spindle+=.19*etch(radius,.119,.00135,aa)+.37*etch(radius,.132,.0013,aa);
     vec3 centreBand=mix(spindle,metal,smoothstep(.135-aa,.135+aa,radius));
     centreBand*=1.-.78*code;
     centreBand*=1.-.7*etch(radius,.178,.0016,aa);
     centreBand+=.34*etch(radius,.181,.0011,aa);
     centreBand=mix(centreBand,base*.7+rays*.65,smoothstep(.184-aa,.184+aa,radius));
     outgoingLight=mix(centreBand,bed,mask);
     outgoingLight=mix(outgoingLight,metal,stop);
     outgoingLight+=vec3(.37,.38,.39)*(etch(radius,.194,.0015,aa)+etch(radius,.492,.0014,aa));
     outgoingLight*=1.-.44*etch(radius,.488,.0011,aa);
    `:`
     // The label ink stays opaque. Only the clear run-out and hub catch the foil.
     float exposed=1.-smoothstep(.088-aa,.088+aa,radius)+smoothstep(.493-aa,.493+aa,radius);
     outgoingLight+=rays*mask*(.019+.077*metalnessFactor);
     outgoingLight=mix(outgoingLight,metal,exposed);
     outgoingLight+=vec3(.31,.31,.32)*etch(radius,.497,.00085,aa);
    `}
    #include <opaque_fragment>
   `)
  }
  return m
 }
 // Shared visibility baked from the tray, retaining the original space of all hub parts.
 const ao=image('Tray_AO')
 const grain=image('atelier-pulp')
 grain.wrapS=grain.wrapT=T.RepeatWrapping
 function mould(id){
  const m=surface(id,{aoMap:ao})
  m.onBeforeCompile=s=>{
   s.uniforms.mould={value:grain}
   s.fragmentShader='uniform sampler2D mould;\n'+s.fragmentShader
    .replace('#include <roughnessmap_fragment>',`
     #include <roughnessmap_fragment>
     float stipple=texture2D(mould,vAoMapUv*1.8).r-.5;
     roughnessFactor=clamp(roughnessFactor+.24*stipple,.2,.5);
     diffuseColor.rgb*=1.+.22*stipple;
    `)
  }
  return m
 }
 const fixed={
  window:shell('window',room,behind,capture),
  walls:shell('walls',room,behind,capture),
  rails:shell('rails',room,behind,capture),
  tabs:shell('tabs',room,behind,capture),
  'Polystyrene rim':acrylic('Polystyrene rim',.052),
  'Reflective lacquer':record(true),
  recess:mould('Graphite ABS'),
  'Graphite shadow':mould('Graphite shadow'),
  'Mould ridges':mould('Mould ridges')
 }
 function prints(){
  const front=surface('clear',{...paper,emissive:0xffffff,emissiveIntensity:.42,transparent:true,depthWrite:false,alphaTest:.015})
  const back=front.clone();back.side=T.BackSide
  back.color=back.emissive=innerInk
  back.specularIntensity=.15
  return {clear:front,back,cd:record(false),leaf:surface('leaf',paper),spine:surface('spine',paper)}
 }
 return {lighting,prints,behind,capture,material(node,inks){
   const {slot,surface:id}=node.userData
   if(node.userData.part==='tray'&&slot==='Graphite ABS')return fixed.recess
   return inks[slot]||(fixed[slot]??=surface(id))
  },dispose(){
   behind.value?.dispose()
   for(const t of [room,grain,matrix,disc.normalMap,disc.roughnessMap,paper.normalMap,paper.roughnessMap,ao])t.dispose()
   for(const m of Object.values(fixed))m.dispose()
  }}
}
