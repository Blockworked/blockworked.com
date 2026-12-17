import { applyGraph } from "./material-graph.js";
import { Color, DoubleSide, FrontSide, MeshStandardNodeMaterial, PointLight, SpotLight, Raycaster, Vector3, MathUtils } from "three/webgpu";
import { materialColor, mix, sin, time, uv, uniform, fract, step, vec2, dot } from "three/tsl";

const part=(a,type)=>a.components.find(c=>c.component===type);
const {degToRad}=MathUtils;

// The four built-in graphs use the desktop GraphEffect inputs. Custom graphs
// are restricted to the operations implemented in material-graph.js.
export function materialFor(actor, look, terrain, resources) {
  const mat=new MeshStandardNodeMaterial();
  mat.vertexColors=!!terrain;
  const shader=part(actor,"Material")?.material.shader;
  if(shader?.source){applyGraph(mat,shader,resources);return mat;}
  if(!shader || shader.mode==="Solid")return mat;
  const phase=time.mul(uniform(shader.speed));
  const strength=uniform(shader.strength);
  const tint=uniform(new Color(shader.color));
  const pulse=x=>x.mul(.5).add(.5).mul(strength);
  let amount=pulse(sin(phase));
  if(shader.mode==="Wave")amount=pulse(sin(uv().x.mul(8).add(phase)));
  if(shader.mode==="Plasma")amount=pulse(sin(uv().x.mul(6).add(phase)).mul(sin(uv().y.mul(6).sub(phase.mul(1.3)))));
  if(shader.mode==="Dissolve") {
    const noise=fract(sin(dot(uv(),vec2(12.9898,78.233))).mul(43758.5453));
    mat.opacityNode=step(amount,noise);
    mat.alphaTest=0.5;
    amount=step(noise,amount.add(0.04));
  }
  const base=mix(materialColor.rgb,tint,amount);
  mat.colorNode=shader.mode==="Pulse"?base.mul(amount.add(1)):base;
  return mat;
}

export function applySurface(mesh, actor, look, terrain) {
  const m=mesh.material;
  const spec=part(actor,"Material")?.material;
  m.side=spec?.double_sided || terrain || ["Model","Plane","Tilemap"].includes(look.shape) ? DoubleSide : FrontSide;
  m.roughness=spec?.roughness ?? mesh.geometry.userData.roughness ?? 0.78;
  m.metalness=spec?.metallic ?? mesh.geometry.userData.metalness ?? 0;
  m.emissive.set(spec?.emissive ?? 0);
  m.emissiveIntensity=spec?.emissive_energy ?? 0;
  m.color.set(terrain || look.tilemap ? "#FFFFFF" : look.tint ?? look.color);
}

export function lights(scene) {
  const active=new Map();
  function remove(id,light){
    scene.remove(light);
    if(light.target)scene.remove(light.target);
    light.dispose();
    active.delete(id);
  }
  return function sync(actors,meshes) {
    const used=new Set();
    let shadows=0;
    for(const actor of actors) {
      const spec=part(actor,"Light")?.light;
      if(!spec || used.size>=8) continue;
      const {id}=actor;
      const mesh=meshes.get(id);
      used.add(id);
      let light=active.get(id);
      if(light && !!light.isSpotLight !== (spec.kind==="Spot")){
        remove(id,light);
        light=null;
      }
      if(!light) {
        light=spec.kind==="Spot"?new SpotLight():new PointLight();
        scene.add(light);
        if(light.target)scene.add(light.target);
        light.shadow.mapSize.set(512,512);
        light.shadow.normalBias=0.02;
        active.set(id,light);
      }
      light.position.copy(mesh.position);
      light.distance=spec.range;
      light.color.set(spec.color);
      light.power=spec.intensity;
      light.castShadow=spec.shadows && shadows++<2;
      if(light.target){
        light.angle=degToRad(spec.outer_angle);
        light.penumbra=1-spec.inner_angle/spec.outer_angle;
        light.target.position.set(0,0,-1).applyQuaternion(mesh.quaternion).add(mesh.position);
      }
    }
    for(const [id,light] of active)if(!used.has(id))remove(id,light);
  };
}

// `trail` keeps a smoothed eye between frames while the game plays; pass none when editing.
export function gameCamera(actors,meshes,world,trail) {
  const owner=actors.find(a=>part(a,"Camera"));
  if(!owner)return world.camera;
  const spec=part(owner,"Camera").camera;
  const mesh=meshes.get(owner.id);
  const rig=part(owner,"PlayerCamera")?.player_camera;
  // A first-person eye drops with a crouch when the rig follows the stance, as on desktop.
  const drop=spec.view==="FirstPerson"&&rig?.enabled&&rig.eye_follows_stance?owner.crouch??0:0;
  const pivot=new Vector3(spec.offset[0],spec.offset[1]-drop,spec.offset[2]).applyQuaternion(mesh.quaternion).add(mesh.position);
  const offset=new Vector3().fromArray(world.camera.position).sub(new Vector3().fromArray(world.camera.look_at));
  let eye=pivot.clone().add(offset), target=pivot;
  if(spec.view!=="Follow"){
    const first=spec.view==="FirstPerson";
    const yaw=new Vector3(0,0,-1);
    if (Number.isFinite(owner.orbitYaw)) yaw.applyAxisAngle(new Vector3(0,1,0),-degToRad(owner.orbitYaw));
    else yaw.applyQuaternion(mesh.quaternion);
    const dir=new Vector3(0,0,-1).applyAxisAngle(new Vector3(1,0,0),degToRad(first?spec.pitch:-spec.pitch))
      .applyAxisAngle(new Vector3(0,1,0),Math.atan2(-yaw.x,-yaw.z));
    if(first){
      mesh.visible=false;
      eye=pivot;
      target=pivot.clone().add(dir);
    } else {
      let distance=spec.distance;
      if (rig?.enabled && rig.collision) {
        const ray=new Raycaster(pivot,dir.clone().negate(),0,distance+rig.collision_radius);
        const hit=ray.intersectObjects([...meshes.values()].filter(m=>m!==mesh && m.visible),false)[0];
        if(hit) distance=Math.min(distance,Math.max(rig.min_distance,hit.distance-rig.collision_radius));
      }
      eye=pivot.clone().addScaledVector(dir,-distance);
    }
  }
  if(trail){
    const now=performance.now();
    if(rig?.enabled && rig.smoothing>0 && trail.eye && trail.owner===owner.id){
      // Smoothing trails the position; the view direction stays exact, as on desktop.
      const dt=Math.min(0.25,Math.max(0,(now-trail.at)/1000));
      const ahead=target.clone().sub(eye);
      eye=trail.eye.clone().lerp(eye,1-Math.exp(-dt/rig.smoothing));
      target=eye.clone().add(ahead);
    }
    Object.assign(trail,{eye:eye.clone(),at:now,owner:owner.id});
  }
  return {position:eye.toArray(),look_at:target.toArray(),zoom:1,fov:spec.fov};
}
