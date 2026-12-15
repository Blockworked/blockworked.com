// Filter only indirect diffuse light. Leave direct light, text, silhouettes,
// mirror reflections and emissive highlights at their original resolution.
import { UnsignedByteType } from "three/webgpu";
import { mrt, output, uv, vec4, wgslFn } from "three/tsl";

const filter = wgslFn(`
fn loomFilter(samples: texture_2d<f32>, guides: texture_2d<f32>, coord: vec2<f32>) -> vec3<f32> {
  let size = vec2i(textureDimensions(samples));
  let p = clamp(vec2i(coord * vec2f(size)), vec2i(0), size - 1);
  let center = textureLoad(samples,p,0);
  if(center.w<=0.0){return vec3f(0.0);}
  let guide = textureLoad(guides,p,0);
  let normal = guide.xyz*2.0-1.0;
  var sum = center.xyz;
  var weight = 1.0;
  for(var y=-1;y<=1;y++){
    for(var x=-1;x<=1;x++){
      if(x==0 && y==0){continue;}
      let q=p+vec2i(x,y);
      if(any(q<vec2i(0)) || any(q>=size)){continue;}
      let sampleGuide=textureLoad(guides,q,0);
      if(sampleGuide.w!=guide.w){continue;}
      let value=textureLoad(samples,q,0);
      let angle=dot(normal,sampleGuide.xyz*2.0-1.0);
      let depth=abs(value.w-center.w)/center.w;
      let kernel=select(0.5,0.75,x==0 || y==0);
      let w=kernel*smoothstep(0.85,0.99,angle)*(1.0-smoothstep(0.005,0.025,depth));
      sum+=value.xyz*w;
      weight+=w;
    }
  }
  return sum/weight;
}
`);

export function denoise(scenePass, source) {
  const buffers = mrt({ output, indirect: vec4(0), guide: vec4(0) });
  buffers.setClearColor("indirect", 0, 0).setClearColor("guide", 0, 0);
  scenePass.setMRT(buffers);
  scenePass.getTexture("guide").type = UnsignedByteType;
  const light = filter(scenePass.getTextureNode("indirect"), scenePass.getTextureNode("guide"), uv());
  return vec4(source.rgb.add(light), source.a);
}
