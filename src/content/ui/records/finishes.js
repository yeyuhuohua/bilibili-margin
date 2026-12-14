import * as T from 'three'

// Base tint, hardware, imprint, roughness, metalness, lacquer.
export const finishes=[
 ['拉丝铝','#c0c2c4','#ddd6c4','#202631',.32,.95,.12],
 ['青瓷','#5fada3','#e2ba76','#f7eed0',.31,0,.83],
 ['碳纤维','#282b37','#afafb5','#ffb85a',.39,.09,.62],
 ['胡桃木','#975930','#e6bf79','#ffdfa2',.52,0,.24],
 ['植鞣革','#b15c31','#ebc984','#ffe1ab',.65,0,.11],
 ['朱漆','#cf301f','#f8c977','#ffeed6',.31,.01,.94],
 ['珠母贝','#ddd3ee','#f8edcb','#432a58',.26,.15,.36],
 ['水晶','#a1dbed','#e4f7ff','#eaffff',.12,0,.66]
]
const program=`
varying vec3 jp,jn;
varying vec3 axisX,axisY;
uniform sampler2D relief,metalRough,albedoMap,detailMap;
uniform sampler2D inkMap, captured;
uniform vec3 inkTone;
uniform float recipe,printed;
float salt(vec2 x){
 vec3 q=fract(x.xyx*vec3(.1031,.1030,.0973));
 q+=dot(q,q.yzx+33.33);
 return fract((q.x+q.y)*q.z);
}
float valueAt(vec2 p){
 vec2 a=floor(p),b=fract(p);
 b=b*b*(3.-2.*b);
 return mix(mix(salt(a),salt(a+vec2(1.,0.)),b.x),mix(salt(a+vec2(0.,1.)),salt(a+1.),b.x),b.y);
}
float haze(vec2 p){
 return .56*valueAt(p)+.28*valueAt(p*2.13+7.1)+.16*valueAt(p*4.24);
}
`
// Only normal, reflectance and roughness change here. Light and specular come
// from Three's GGX lighting pass, in the same space as the HDR environment.
const finish=`
 vec2 p=jp.xy;
 float front=smoothstep(.64,.98,jn.z);
 vec2 local=.5+vec2(p.x,-p.y)/5.6;
 vec2 delta=vec2(0.);
 #ifdef USE_AOMAP
 if(recipe==0.||recipe==3.||recipe==4.){
  float sheet=recipe==0.?0.:recipe-2.;
  vec2 st=clamp(local,vec2(.006),vec2(.994));
  st.x=(st.x+sheet)/3.;
  vec3 scan=texture2D(albedoMap,st).rgb;
  vec3 field=texture2D(detailMap,st).rgb;
  // An oxidised steel scan supplies machining marks. Aluminium uses its own F0.
  float r=field.b;
  if(recipe==0.){
   float brush=mix(.5,valueAt(p*vec2(1.7,156.)),1.-smoothstep(.6,1.8,fwidth(p.y)*156.));
   float y=dot(scan,vec3(.2126,.7152,.0722));
   diffuseColor.rgb=vec3(.78,.81,.85)*clamp(.91+1.4*(y-.067)+.08*brush,.62,1.);
   roughnessFactor=clamp(.32+.245*(r-.65)+.079*(brush-.5),.19,.49);
   delta=(field.rg*2.-1.)*.28+vec2(0.,.038*(brush-.5));
  }else if(recipe==3.){
   diffuseColor.rgb=pow(scan,vec3(1.15))*vec3(1.12,1.02,.91);
   roughnessFactor=clamp(r-.13,.28,.76);
   delta=(field.rg*2.-1.)*1.06;
  }else{
   diffuseColor.rgb=scan*vec3(1.53,1.43,1.39);
   roughnessFactor=clamp(.08+.88*r,.38,.86);
   delta=(field.rg*2.-1.)*.96;
  }
 }else
 #endif
 if(recipe==1.){
  float glaze=haze(1.36*p+.48*haze(3.3*p));
  diffuseColor.rgb*=mix(vec3(.41,.62,.67),vec3(1.45,1.23,1.12),smoothstep(.17,.84,glaze));
  roughnessFactor=.26+.13*glaze;
  delta=.022*(vec2(valueAt(5.1*p),valueAt(6.7*p))-.5);
 }else if(recipe==2.){
  vec2 mat=mat2(.707,.707,-.707,.707)*p*12.;
  float fade=1.-smoothstep(.34,1.15,max(fwidth(mat.x),fwidth(mat.y)));
  float side=mod(floor(mat.x)+floor(mat.y),2.);
  float t=mix(mat.x,mat.y,side);
  float thread=.5-.5*cos(6.283185*t);
  diffuseColor.rgb*=mix(1.24,.42+1.62*thread,fade);
  delta=mix(vec2(1.,-1.),vec2(1.,1.),side)*(.17*sin(6.283185*t)*fade);
  roughnessFactor=mix(.38,.31+.12*side,fade);
 }else if(recipe==5.){
  float pigment=haze(p*2.);
  diffuseColor.rgb*=.76+.32*pigment;
  roughnessFactor=.245+.11*pigment;
 }else if(recipe==6.){
  float pearl=haze(p*2.9+vec2(haze(1.2*p),.26));
  diffuseColor.rgb*=mix(vec3(.65,.69,.88),vec3(1.,.91,.74),pearl);
  delta=(vec2(pearl,haze(p*1.7))-.5)*.16;
 }
 #ifdef USE_AOMAP
  vec3 packedSurface=texture2D(metalRough,vAoMapUv).rgb;
  vec2 slope=texture2D(relief,vAoMapUv).rg*2.-1.;
  // The bake is shared across interchangeable finishes. Preserve contact variation,
  // but never transfer the original object's metalness to wood or leather.
  delta+=slope*.25;
  roughnessFactor=clamp(roughnessFactor+.12*(1.-packedSurface.r),.09,.96);
 #endif
 normal=normalize(normal+front*(delta.x*axisX+delta.y*axisY));
 vec2 uvPrint=.5+vec2(jn.z<0.?-p.x:p.x,-p.y)/5.6;
 float mark=printed<.5?0.:texture2D(inkMap,uvPrint).a*smoothstep(.87,.998,jn.z);
 diffuseColor.rgb=mix(diffuseColor.rgb,inkTone,mark);
 metalnessFactor=mix(metalnessFactor,.29,mark);
 roughnessFactor=mix(roughnessFactor,.33,mark);
`
const glaze=`
 if(recipe==7.){
  // A thin refracting sheet over a transparent CSS background. Captured light
  // is already display-referred, so apply the neutral tone curve only to solids.
  vec2 screen=vec2(textureSize(captured,0));
  vec3 V=normalize(vViewPosition);
  float mu=saturate(dot(V,normal));
  float fresnel=.043+.957*pow(1.-mu,5.);
  vec3 ray=refract(-V,normal,1./1.52);
  vec2 slopeUV=ray.xy/max(.23,-ray.z)+V.xy/max(.23,V.z);
  vec2 shift=clamp(.072*slopeUV/max(fwidth(vViewPosition.xy),vec2(.00001)),vec2(-5.),vec2(5.));
  vec4 raw=texture2D(captured,clamp((gl_FragCoord.xy+shift)/screen,0.,1.));
  vec3 transmitted=sRGBTransferEOTF(raw).rgb*exp(-vec3(.26,.055,.02)/max(mu,.33));
  vec3 reflected=totalSpecular/(1.+totalSpecular);
  float coverage=clamp(.19+fresnel+max(reflected.r,max(reflected.g,reflected.b)),.0,1.);
  vec3 body=mix(vec3(.09,.22,.27)*.4+reflected/coverage,transmitted*(1.-fresnel)+reflected,raw.a);
  outgoingLight=mix(body,outgoingLight,mark);
  diffuseColor.a=mix(coverage,1.,max(raw.a,mark));
 }
`
export function surface(glass,maps){
 const material=new T.MeshPhysicalMaterial({clearcoatRoughness:.16,clearcoat:.28})
 const uniforms={recipe:{value:0},printed:{value:0},inkMap:{value:null},inkTone:{value:new T.Color()},captured:glass.behind}
 material.onBeforeCompile=s=>{
  Object.assign(s.uniforms,uniforms)
  if(maps)Object.assign(s.uniforms,{relief:{value:maps.normal},metalRough:{value:maps.orm},albedoMap:{value:maps.base},detailMap:{value:maps.detail}})
  s.vertexShader='varying vec3 jp,jn,axisX,axisY;\n'+s.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\njp=position;jn=normal;axisX=normalize(normalMatrix[0]);axisY=normalize(normalMatrix[1]);')
  s.fragmentShader=program+s.fragmentShader.replace('#include <normal_fragment_maps>','#include <normal_fragment_maps>\n'+finish)
   .replace('#include <clearcoat_normal_fragment_maps>',`#include <clearcoat_normal_fragment_maps>
    #ifdef USE_CLEARCOAT
     // A top coat partly fills the pores. It still follows the substrate.
     clearcoatNormal=normalize(mix(clearcoatNormal,normal,recipe==3.?.44:recipe==4.?.68:.24));
    #endif`)
   .replace('#include <lights_physical_fragment>',`#include <lights_physical_fragment>
    #ifdef USE_IRIDESCENCE
     material.iridescenceThickness=280.+340.*haze(2.45*p+vec2(.64,.31));
    #endif
    #ifdef USE_ANISOTROPY
     vec3 along=axisX-normal*dot(axisX,normal);
     if(dot(along,along)>.0001){
      material.anisotropyT=normalize(along);
      material.anisotropyB=normalize(cross(normal,material.anisotropyT));
     }
    #endif`)
   .replace('#include <opaque_fragment>',glaze+'\n#include <opaque_fragment>')
 }
 material.onBeforeRender=r=>{if(material.transparent)glass.capture(r)}
 function apply(id,texture){
  const [,color,,ink,roughness,metalness,coat]=finishes[id]
  material.color.set(color)
  material.roughness=roughness;material.metalness=metalness;material.clearcoat=coat
  material.clearcoatRoughness=[.29,.116,.18,.34,.53,.092,.16,.09][id]
  material.anisotropy=id===0?.57:0
  material.iridescence=id===6?.79:0
  material.iridescenceIOR=1.51
  material.ior=id===7?1.52:1.49
  material.toneMapped=id!==7
  if(material.transparent!==(id===7)){
   material.transparent=id===7;material.depthWrite=!material.transparent;material.needsUpdate=true
  }
  uniforms.inkTone.value.set(ink)
  uniforms.recipe.value=id
  uniforms.printed.value=Number(!!texture)
  uniforms.inkMap.value=texture
 }
 return {material,apply}
}

// Shared shader program for the hardware. Change brushing direction along turned parts.
export function hardware(maps){
 const metal=new T.MeshPhysicalMaterial({metalness:.93,roughness:.322,anisotropy:.55})
 const circular={value:0}
 metal.onBeforeCompile=s=>{
  s.uniforms.crown=circular
  s.uniforms.machined={value:maps.detail}
  s.vertexShader='varying vec3 hp,hx,hy;\n'+s.vertexShader.replace('#include <begin_vertex>',
   '#include <begin_vertex>\nhp=position;hx=normalize(normalMatrix[0]);hy=normalize(normalMatrix[1]);')
  s.fragmentShader='varying vec3 hp,hx,hy;uniform float crown;uniform sampler2D machined;\n'+s.fragmentShader
   .replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
    vec2 q=hp.xy-vec2(.0,.13);
    float r=length(q);
    float rim=crown*smoothstep(1.76,1.795,r)*(1.-smoothstep(2.03,2.055,r));
    vec2 radial=q/max(r,.001);
    vec2 dir=mix(vec2(1.,0.),radial,rim);
    vec3 across=dir.x*hx+dir.y*hy;
    vec3 along=dir.x*hy-dir.y*hx;
    float a=mix(hp.x,r,rim);
    float fine=sin(571.*a)*(1.-smoothstep(.45,2.7,571.*fwidth(a)));
    vec3 sampleMetal=texture2D(machined,clamp(vec2((.5+hp.x/5.8)/3.,.5-hp.y/5.8),vec2(.002),vec2(.331,.998))).rgb;
    float face=abs(dot(normal,cross(hx,hy)));
    vec2 grain=sampleMetal.xy*2.-1.;
    float roll=sin(6.283185*(r-1.932)/.19);
    normal=normalize(normal+face*(across*(.012*fine+.032*rim*roll+.062*grain.x)+along*.035*grain.y));
    float sheen=.057*(1.-face);
    roughnessFactor=clamp(.325+.108*(sampleMetal.b-.66)-sheen+.018*fine,.165,.48);`)
   .replace('#include <lights_physical_fragment>',`#include <lights_physical_fragment>
    vec3 tangent=across-normal*dot(normal,across);
    if(dot(tangent,tangent)>.0001){
     material.anisotropyT=normalize(tangent);
     material.anisotropyB=normalize(cross(normal,material.anisotropyT));
    }`)
 }
 return {metal,circular}
}
