import * as T from 'three'

// The clear pieces are batched, but each vertex carries the bounds of the
// individual moulding. Trace the internal ray in that part's local frame.
import boxes from './lights.json'

export function shell(kind,room,behind,capture){
 const m=new T.ShaderMaterial({
  name:kind,transparent:true,depthWrite:false,
  defines:{[kind.toUpperCase()]:1},
  uniforms:{edition:{value:0},studio:{value:room},insert:behind,
   lightsPS:{value:boxes.map(b=>({
    centre:new T.Vector3(...b.center),x:new T.Vector3(...b.x),y:new T.Vector3(...b.y),
    halfSize:new T.Vector2(b.w*.5,b.h*.5),
    power:new T.Vector3(...b.rgb).multiplyScalar(b.watts/(Math.PI*b.w*b.h))
   }))}
  },
  vertexShader:`
   attribute vec2 uv1;
   attribute vec2 uv2;
   varying vec3 P,extent,N,eye,world;
   void main(){
    world=(modelMatrix*vec4(position,1.)).xyz*.025;
    P=position-vec3(uv,uv1.x);
    extent=vec3(uv1.y,uv2);
    N=normal;
    vec4 mv=modelViewMatrix*vec4(position,1.);
    eye=-mv.xyz*mat3(modelViewMatrix);
    gl_Position=projectionMatrix*mv;
   }
  `,
  fragmentShader:`
   uniform mat4 modelMatrix;
   uniform float edition;
   uniform sampler2D studio,insert;
   varying vec3 P,extent,N,eye,world;
   struct Softbox { vec3 centre,x,y; vec2 halfSize; vec3 power; };
   uniform Softbox lightsPS[6];
   // Evaluate the rectangular sources continuously at the hit position. The small
   // rolloff accounts for the softbox diffuser and the polished plastic surface.
   vec3 lamps(vec3 r){
    vec3 sum=vec3(.055,.078,.10);
    for(int i=0;i<6;i++){
     Softbox b=lightsPS[i];
     vec3 axis=cross(b.x,b.y);
     vec3 rel=b.centre-world;
     float q=dot(axis,r);
     float dist=dot(axis,rel)/max(.0001,q);
     vec3 u=r*dist-rel;
     vec2 local=vec2(dot(u,b.x),dot(u,b.y));
     vec2 d=abs(local)-b.halfSize;
     float soft=.006+.035*dist;
     vec2 glow=1.-smoothstep(vec2(-soft),vec2(soft),d);
     if(q>.03&&dist>0.)sum+=b.power*glow.x*glow.y;
    }
    // Feathered bounce card for the gallery's higher viewing angle.
    float h=dot(r,vec3(1.,-.7,-.78));
    vec3 span=r-vec3(.49,-.24,.84);
    float weight=exp(-dot(span,span)/.024);
    float roll=exp(-pow(abs(h+.012)*19.,2.));
    float strip=1.-smoothstep(.001,.012,abs(h-.021));
    return sum+weight*vec3(.83,.94,1.)*(.08+1.35*roll+8.1*strip);
   }
   float fresnel(float cosine){
    float a=1.-clamp(cosine,.0,1.);
    return .049+.951*a*a*a*a*a;
   }
   vec3 radiance(vec3 direction){
    vec3 r=normalize(mat3(modelMatrix)*direction);
    vec2 uv=vec2(atan(r.z,r.x)*.15915494,asin(clamp(r.y,-1.,1.))*.31830989)+.5;
    return texture2D(studio,uv).rgb;
   }
   void main(){
    vec3 v=normalize(eye),n=normalize(N);
    vec3 ray=refract(-v,n,1./1.57);
    vec3 side=sign(ray);
    vec3 t=(extent-P*side)/max(abs(ray),vec3(.00001));
    float depth=max(.0,min(t.z,min(t.x,t.y)));
    vec3 exitN=t.z<=min(t.x,t.y)?vec3(0.,0.,side.z):
      (t.x<t.y?vec3(side.x,0.,0.):vec3(0.,side.y,0.));
    float c=clamp(dot(ray,exitN),.0,1.);
    float inside=1.-smoothstep(.742,.803,c);
    float F=fresnel(dot(n,v));
    vec3 reflectRay=reflect(-v,n);
    #ifdef WINDOW
     vec3 r=normalize(mat3(modelMatrix)*reflectRay);
     // Very shallow mould strain, fixed to the sheet rather than the camera.
     vec2 flow=sin(P.xy*2.6+sin(P.yx*1.6));
     r.xy+=flow*.00074+sin(P.yx*18.+flow)*.00008;
     vec3 env=lamps(normalize(r))*.78+radiance(reflectRay)*.22;
     // Return from the rear wall and refract back into air. Its second image
     // shifts along the sheet with thickness, unlike a second screen highlight.
     vec3 reflected=reflect(ray,exitN);
     vec3 secondary=refract(reflected,-n,1.57);
     float valid=smoothstep(.01,.95,dot(secondary,secondary))*(1.-inside);
     vec3 ghost=normalize(mat3(modelMatrix)*(secondary+.0001*reflectRay));
     vec3 travel=mat3(modelMatrix)*(ray+reflected)*depth*.025;
     ghost=normalize(ghost+travel/.39);
     // A grazing strip and broad diffuser are reflected in both surfaces.
     vec3 broad=vec3(-.405,-.238,.885);
     vec3 crossAxis=vec3(.81,-.466,.258);
     float h=dot(r,crossAxis);
     float rear=dot(ghost,crossAxis);
     float falloff=exp(-dot(r-broad,r-broad)*4.6);
     float blur=max(.0045,.6*fwidth(h));
     float lip=1.-smoothstep(.004,.004+blur,abs(h+.011));
     float echo=1.-smoothstep(.005,.005+blur,abs(rear+.011));
     float strip=exp(-h*h*74.)*(1.-smoothstep(-.018,.044,h));
     float softbox=falloff*(.042+1.48*strip+.89*lip+.59*echo*valid);
     env+=softbox*vec3(.94,1.04,1.1);
     vec3 secondaryLamp=radiance(secondary+.0001*reflectRay);
     env+=min(secondaryLamp,vec3(2.8))*.42*valid*(1.-F)*(1.-F);
    #else
     vec3 env=radiance(reflectRay);
    #endif
    vec3 bounce=radiance(reflect(ray,exitN));
    // The thin central window needs only a weak secondary reflection.
    // Thick edges retain their contrasting internal reflections.
    vec3 linear=F*env;
    float path=depth*25.;
    #ifdef WINDOW
     linear=linear/(1.+linear*9.8);
     float peak=max(linear.r,max(linear.g,linear.b));
     vec2 d=extent.xy-abs(P.xy);
     float dist=min(d.x,d.y);
     float edge=1.-smoothstep(.0,.085,dist);
     // Area-filter both edges of the mould parting line at gallery scale.
     float footprint=max(.0004,fwidth(dist));
     float line=1.-smoothstep(.0,.007+footprint,abs(dist-.052));
     float facing=dot(r,vec3(.9,.5,-.23));
     float sheen=.26+.74*smoothstep(.02,.72,abs(facing));
     linear+=vec3(.74,.91,1.)*sheen*(edge*.08+.31*line*.007/(footprint+.007));
     float groove=1.-smoothstep(.0,.006+footprint,abs(dist-.076));
     linear*=1.-.32*groove*.006/(footprint+.006);
     float shade=.043+.10*edge;
    #else
     float edge=1.;
     float shade=.145+.078*min(path,3.);
     vec3 face=abs(n);
     float facet=1.-max(face.x,max(face.y,face.z));
     float bevel=smoothstep(.002,.19,facet);
     float rollOff=.5+.5*sin(dot(reflectRay,vec3(7.1,3.7,.8)));
     linear+=.022*min(bounce,vec3(4.));
     linear+=vec3(.76,.89,.99)*(.008+.13*bevel)*(.28+rollOff);
     linear=linear/(1.+linear*2.7);
     #ifdef TABS
      shade+=.04;
     #endif
    #endif
    // Total internal reflection replaces transmission where the ray meets a side wall.
    linear+=inside*.4*bounce/(1.+bounce);
    float alpha=clamp(shade+.55*F+.45*inside+.83*max(linear.r,max(linear.g,linear.b)),.0,.99);
    vec3 tint=exp(-min(path,8.)*vec3(.036,.019,.011));
    vec3 result=(linear+vec3(.001,.002,.003)*shade)/(alpha*sqrt(alpha));
    #ifdef WINDOW
     // A narrow highlight on a clear lid, and a softer reflection over a printed disc.
     alpha+=.048*smoothstep(.035,.087,peak);
     vec3 rayView=normalize(mat3(viewMatrix*modelMatrix)*ray);
     vec3 V=normalize(mat3(viewMatrix*modelMatrix)*v);
     vec2 size=vec2(textureSize(insert,0));
     vec2 shift=(rayView.xy-rayView.z*V.xy/max(V.z,.06))*depth;
     vec2 pixel=max(fwidth((mat3(viewMatrix*modelMatrix)*P).xy),vec2(.00005));
     vec2 ripple=vec2(0.);
     vec3 veil=vec3(0.);
     if(edition==5.){
      float flute=P.x*37.+ray.x*2.;
      float k=1.-smoothstep(.6,3.,pixel.x*37.);
      ripple.x=sin(flute)*.038*k/pixel.x;
      linear+=vec3(.37,.84,1.)*(.035+.18*pow(.5+.5*cos(flute+.45),9.)*k);
      tint*=vec3(.56,.87,1.);
     }else if(edition==6.){
      tint*=vec3(1.,.52,.18);veil=vec3(.145,.039,.002);
     }else if(edition==7.){
      float phase=8.*v.x+4.*v.y+P.x*1.8+P.y*2.2+sin(P.x+P.y*.6)*1.65;
      veil=(.52+.48*cos(phase+vec3(1.5,3.6,5.9)))*(.09+.23*pow(.5+.5*sin(phase*.58),3.));
      tint*=vec3(.78,.72,.87);
     }else if(edition==8.){
      tint*=vec3(.32,.27,.54);veil=vec3(.027,.012,.068);
     }
     vec2 travelPx=clamp(shift/pixel,vec2(-6.),vec2(6.));
     vec2 st=(gl_FragCoord.xy+ripple+travelPx)/size;
     vec4 old=texture2D(insert,st);
     // Dispersion is confined to the thick rim. Keep the artwork and small print neutral.
     if(edge>.035 && old.a>.98){
      vec2 split=(.055*travelPx+.35*rayView.xy)*edge/size;
      old.r=texture2D(insert,st+split).r;
      old.b=texture2D(insert,st-split).b;
      tint*=exp(-edge*vec3(.21,.084,.042));
     }
     if(old.a>.98){
      result=sRGBTransferEOTF(old).rgb*tint*(1.-F)*(1.-inside*.85)+linear*mix(.53,1.,edge);
      result+=veil;alpha=1.;
     }else if(edition>0.){
      result+=veil*1.65;alpha=min(.99,alpha+.22);
     }
    #endif
    gl_FragColor=vec4(result,alpha);
    #include <colorspace_fragment>
   }
  `
 })
 if(kind==='window')m.onBeforeRender=capture
 return m
}
