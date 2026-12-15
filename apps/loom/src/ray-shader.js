// Primary visibility stays rasterized. Secondary rays use a bounded traversal
// of actual mesh triangles, including objects outside the camera frustum.
import { wgslFn } from "three/tsl";

export const traceLight = wgslFn(`
fn loomTrace(geometry: texture_2d<f32>, instances: texture_2d<f32>, atlas: texture_2d<f32>,
  point: vec3<f32>, surface: vec3<f32>, eye: vec3<f32>, base: vec3<f32>,
  metallic: f32, rough: f32, sun: vec3<f32>, sunlight: vec3<f32>, sky: vec3<f32>,
  settings: vec4<f32>) -> mat3x3<f32> {
  let view = normalize(point-eye);
  let mirror = reflect(view,surface);
  let gloss = (1.0-rough)*(1.0-rough);
  let fresnel = pow(1.0-clamp(dot(-view,surface),0.0,1.0),5.0);
  let spec = mix(vec3f(0.04),base,metallic);
  let weight = mix(spec,vec3f(1.0),fresnel)*gloss;
  var reflection = vec3f(0.0);
  var indirect = vec3f(0.0);
  var diffuseSamples = 0.0;
  var budget = 400;
  let n = select(i32(settings.z),1,metallic>=1.0);
  let objects = i32(settings.x);
  let ambient = textureLoad(instances,vec2i(768,0),0);
  let lamps = i32(ambient.x);
  for(var sample=0;sample<n && budget>0;sample++){
    var result = vec3f(0.0);
    let isMirror = sample==0;
    var ray = mirror;
    var throughput = weight;
    if(!isMirror) {
      ray = loomDiffuse(surface, point, f32(sample));
      throughput = base * ((1.0-metallic)*0.42);
      diffuseSamples += 1.0;
    }
    var origin = point+surface*0.001;
    for(var bounce=0;bounce<i32(settings.y);bounce++){
      if(budget<=0 || max(max(throughput.r,throughput.g),throughput.b)<0.002){break;}
      let h = loomCast(geometry,instances,atlas,origin,ray,objects,settings.w,budget,false);
      budget -= h.spent;
      if(h.slot<0){
        if(isMirror || bounce>0){ result += throughput*sky; }
        break;
      }
      let color = textureLoad(instances,vec2i(h.slot+3,0),0);
      var albedo = color.rgb*h.tint;
      if(h.map.z>0.0){albedo*=loomTexture(atlas,h.map);}
      let glow = textureLoad(instances,vec2i(h.slot+4,0),0);
      origin += ray*h.distance+h.normal*0.001;
      var shade = max(dot(sun,h.normal),0.0);
      if(shade>0.0 && budget>0 && any(sunlight>vec3f(0.0))){
        let shadow=loomCast(geometry,instances,atlas,origin,sun,objects,settings.w,budget,true);
        budget -= shadow.spent;
        if(shadow.slot>=0){shade=0.0;}
      }
      var lighting = ambient.yzw + sunlight*shade;
      for(var j=0;j<lamps;j++){
        let i=769+j*3;
        let lamp=textureLoad(instances,vec2i(i,0),0);
        let delta=lamp.xyz-origin;
        let d2=max(dot(delta,delta),0.0001);
        let d=sqrt(d2);
        if(lamp.w>0.0 && d>=lamp.w){continue;}
        let towards=delta/d;
        let intensity=textureLoad(instances,vec2i(i+1,0),0);
        let cone=textureLoad(instances,vec2i(i+2,0),0);
        var cosine=dot(h.normal,towards);
        if(cone.w>=0.0){
          let edge=dot(-towards,cone.xyz);
          cosine*=smoothstep(cone.w,max(cone.w+1e-5,abs(intensity.w)),edge);
        }
        if(cosine<=0.0){continue;}
        if(intensity.w<0.0 && budget>0){
          let shadow=loomCast(geometry,instances,atlas,origin,towards,objects,d,budget,true);
          budget-=shadow.spent;
          if(shadow.slot>=0){continue;}
        }
        let ratio=select(0.0,d/max(0.001,lamp.w),lamp.w>0.0);
        let falloff=1.0-ratio*ratio*ratio*ratio;
        lighting+=intensity.rgb*(cosine*falloff*falloff/max(d2,0.01));
      }
      result += throughput*(glow.rgb+albedo*lighting);
      if(budget<=0 || bounce+1>=i32(settings.y)){break;}
      throughput *= albedo * mix(0.36,0.88,color.a);
      ray=select(loomDiffuse(h.normal,origin,f32(bounce+sample+5)),reflect(ray,h.normal),color.a>0.55 && glow.a<0.55);
    }
    if(isMirror){reflection=result;}else{indirect+=result;}
  }
  // Normalize by paths actually launched before hitting the traversal budget.
  let gi=indirect/max(diffuseSamples,1.0);
  return mat3x3f(min(reflection,vec3f(32.0)),min(gi,vec3f(32.0)),vec3f(0.0));
}

struct LoomHit {
  map: vec4f,
  tint: vec3f,
  normal: vec3f,
  distance: f32,
  slot: i32,
  spent: i32,
}

fn loomDiffuse(normal:vec3f,p:vec3f,s:f32)->vec3f {
  let phase = fract(sin(dot(floor(p*130.0),vec3f(12.98,78.23,41.7)))*43758.5);
  let a = 6.283185*(phase+s*0.618034);
  let z = fract(phase+s*0.371)*1.8-0.9;
  let r = sqrt(1.0-z*z);
  return normalize(normal+vec3f(cos(a)*r,sin(a)*r,z)*0.98);
}

fn loomRead(data:texture_2d<f32>, i:i32)->vec4f{
  return textureLoad(data,vec2i(i%1024,i/1024),0);
}

// Bilinear interpolation stays inside the selected image, even at UV seams.
fn loomTexture(atlas:texture_2d<f32>, info:vec4f)->vec3f{
  let size=vec2i(i32(info.z)%2048,i32(info.z)/2048);
  let coord=fract(info.xy)*vec2f(size)-0.5;
  let a=(vec2i(floor(coord))+size)%size;
  let b=(a+vec2i(1))%size;
  let row0=i32(info.w)+a.y*size.x;
  let row1=i32(info.w)+b.y*size.x;
  let f=fract(coord);
  let lo=mix(loomRead(atlas,row0+a.x),loomRead(atlas,row0+b.x),f.x);
  let hi=mix(loomRead(atlas,row1+a.x),loomRead(atlas,row1+b.x),f.x);
  return mix(lo,hi,f.y).rgb;
}

fn loomColor(packed:f32)->vec3f{
  return unpack4x8unorm(u32(packed)).xyz;
}

fn loomCast(data:texture_2d<f32>, objects:texture_2d<f32>, atlas:texture_2d<f32>, start:vec3f, dir:vec3f, count:i32, limit:f32, budget:i32, shadow:bool)->LoomHit {
  var result=LoomHit(vec4f(0.0),vec3f(1.0),vec3f(0.0),limit,-1,0);
  for(var i=0;i<count;i++){
    if(result.spent>=budget){break;}
    let slot=i*6;
    let range=textureLoad(objects,vec2i(slot+5,0),0);
    let a=textureLoad(objects,vec2i(slot,0),0);
    let b=textureLoad(objects,vec2i(slot+1,0),0);
    let c=textureLoad(objects,vec2i(slot+2,0),0);
    let normalMatrix=mat3x3f(a.xyz,b.xyz,c.xyz);
    let inv=transpose(normalMatrix);
    let origin=inv*start+vec3f(a.w,b.w,c.w);
    let ray=inv*dir;
    let recip=1.0/select(ray,vec3f(1e-10),abs(ray)<vec3f(1e-10));
    var node=i32(range.x);
    for(var visit=0;visit<128;visit++){
      if(node>=i32(range.y) || result.spent>=budget){break;}
      result.spent++;
      let lo=loomRead(data,node);
      let hi=loomRead(data,node+1);
      let first=(lo.xyz-origin)*recip;
      let last=(hi.xyz-origin)*recip;
      let near=min(first,last);
      let far=max(first,last);
      if(max(max(near.x,near.y),max(near.z,0.0001))>min(min(far.x,far.y),min(far.z,result.distance))){
        node+=i32(lo.w);
        continue;
      }
      node+=2;
      for(var tri=0;tri<i32(hi.w);tri++){
        let a0=loomRead(data,node);
        let a1=loomRead(data,node+1);
        let a2=loomRead(data,node+2);
        let v=a0.xyz;
        let e1=a1.xyz;
        let e2=a2.xyz;
        node+=select(3,5,range.z>0.0);
        let p=cross(ray,e2);
        let det=dot(e1,p);
        if(abs(det)<1e-9){continue;}
        let s=origin-v;
        let u=dot(s,p)/det;
        if(u<0.0 || u>1.0){continue;}
        let q=cross(s,e1);
        let w=dot(ray,q)/det;
        if(w<0.0 || u+w>1.0){continue;}
        let d=dot(e2,q)/det;
        if(d>0.0001 && d<result.distance){
          var image=vec4f(0.0);
          var tint=loomColor(a0.w)*(1.0-u-w)+loomColor(a1.w)*u+loomColor(a2.w)*w;
          if(range.z>0.0){
            let st=loomRead(data,node-2);
            let tex=st.xy*(1.0-u-w)+st.zw*u+loomRead(data,node-1).xy*w;
            if(range.w<0.0){
              let size=vec2i(i32(range.z)%2048,i32(range.z)/2048);
              let coord=clamp(vec2i(tex*vec2f(size)),vec2i(0),size-vec2i(1));
              let cell=loomRead(atlas,-1-i32(range.w)+coord.y*size.x+coord.x);
              if(cell.a<0.5){continue;}
              tint*=cell.rgb;
            } else {
              image=vec4f(tex,range.zw);
            }
          }
          result.distance=d;
          result.slot=slot;
          if(shadow){return result;}
          result.map=image;
          result.tint=tint;
          let normal=normalize(normalMatrix*cross(e1,e2));
          result.normal=select(normal,-normal,dot(normal,dir)>0.0);
        }
      }
    }
  }
  return result;
}
`);
