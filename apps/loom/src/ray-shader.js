// Primary visibility stays rasterized. Secondary rays use a bounded traversal
// of actual mesh triangles, including objects outside the camera frustum.
import { wgslFn } from "three/tsl";

export const traceLight = wgslFn(`
fn loomTrace(geometry: texture_2d<f32>, instances: texture_2d<f32>,
  point: vec3<f32>, surface: vec3<f32>, eye: vec3<f32>, base: vec3<f32>,
  metallic: f32, rough: f32, sun: vec3<f32>, sunlight: vec3<f32>, sky: vec3<f32>,
  settings: vec4<f32>) -> vec3<f32> {
  let view = normalize(point-eye);
  let mirror = reflect(view,surface);
  let gloss = (1.0-rough)*(1.0-rough);
  let fresnel = pow(1.0-clamp(dot(-view,surface),0.0,1.0),5.0);
  let spec = mix(vec3f(0.04),base,metallic);
  let weight = mix(spec,vec3f(1.0),fresnel)*gloss;
  var result = vec3f(0.0);
  var budget = 400;
  let n = i32(settings.z);
  let objects = i32(settings.x);
  for(var sample=0;sample<n;sample++){
    let isMirror = sample==0;
    var ray = mirror;
    var throughput = weight;
    if(!isMirror) {
      ray = loomDiffuse(surface, point, f32(sample));
      throughput = base * ((1.0-metallic)*0.42/max(1.0,settings.z-1.0));
    }
    var origin = point+surface*0.001;
    for(var bounce=0;bounce<i32(settings.y);bounce++){
      if(budget<=0 || max(max(throughput.r,throughput.g),throughput.b)<0.002){break;}
      let h = loomCast(geometry,instances,origin,ray,objects,settings.w,budget);
      budget -= h.spent;
      if(h.slot<0){
        if(isMirror || bounce>0){ result += throughput*sky; }
        break;
      }
      let color = textureLoad(instances,vec2i(h.slot+3,0),0);
      let glow = textureLoad(instances,vec2i(h.slot+4,0),0);
      origin += ray*h.distance+h.normal*0.001;
      var shade = max(dot(sun,h.normal),0.0);
      if(shade>0.0 && budget>0){
        let shadow=loomCast(geometry,instances,origin,sun,objects,settings.w,budget);
        budget -= shadow.spent;
        if(shadow.slot>=0){shade=0.0;}
      }
      result += throughput*(glow.rgb+color.rgb*(vec3f(.14)+sunlight*shade));
      throughput *= color.rgb * mix(0.36,0.88,color.a);
      ray=select(loomDiffuse(h.normal,origin,f32(bounce+sample+5)),reflect(ray,h.normal),color.a>0.55 && glow.a<0.55);
    }
  }
  return min(result,vec3f(32.0));
}

struct LoomHit {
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

fn loomCast(data:texture_2d<f32>, objects:texture_2d<f32>, start:vec3f, dir:vec3f, count:i32, limit:f32, budget:i32)->LoomHit {
  var result=LoomHit(vec3f(0.0),limit,-1,0);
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
        let v=loomRead(data,node).xyz;
        let e1=loomRead(data,node+1).xyz;
        let e2=loomRead(data,node+2).xyz;
        node+=3;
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
          result.distance=d;
          result.slot=slot;
          let normal=normalize(normalMatrix*cross(e1,e2));
          result.normal=select(normal,-normal,dot(normal,dir)>0.0);
        }
      }
    }
  }
  return result;
}
`);
