import {isGraphId} from "../public/shader-graph.js";
import {defaults} from "../public/surface-defaults.js";
export {validateEnvironment} from "./validate-environment.js";

function requireField(value) {
  if(!value) throw new Error("Unsupported 3D setting: check the material, camera and lights.");
}
function check(value, schema) {
  requireField(value && Object.getPrototypeOf(value)===Object.prototype && Object.keys(value).length===Object.keys(schema).length);
  for(const [key,expected] of Object.entries(schema)) {
    const actual=value[key];
    if(typeof expected==="function") requireField(expected(actual));
    else if(expected && typeof expected==="object") {
      if(Array.isArray(expected)) requireField(JSON.stringify(actual)===JSON.stringify(expected));
      else check(actual,expected);
    } else requireField(actual===expected);
  }
}
const number=(min,max)=>n=>Number.isFinite(n)&&n>=min&&n<=max;
const color=v=>typeof v==="string"&&/^#[0-9a-f]{6}$/i.test(v);
const bool=v=>typeof v==="boolean";
const unit=number(0,1);
const schema={
  Material:{component:"Material",material:{...defaults.Material.material,
    roughness:unit,metallic:unit,emissive:color,emissive_energy:number(0,100),double_sided:bool,
    shader:v=>{
      if(v===null)return true;
      check(v,{mode:m=>["Solid","Wave","Plasma","Pulse","Dissolve"].includes(m),speed:number(0,100),strength:unit,color,source:id=>id===""||isGraphId(id)});
      return true;
    }}},
  Light:{component:"Light",light:{...defaults.Light.light,kind:k=>["Point","Spot"].includes(k),
    intensity:number(0,1e6),color,range:number(0.01,1e4),inner_angle:number(0,89),outer_angle:number(1,89),shadows:bool}},
  Camera:{component:"Camera",camera:{view:v=>["Follow","FirstPerson","ThirdPerson"].includes(v),
    offset:v=>Array.isArray(v)&&v.length===3&&v.every(number(-10000,10000)),
    fov:number(10,150),pitch:number(-89,89),distance:number(0.01,1e4)}}
};
export function validateSurface(part) {
  check(part,schema[part.component]);
  if (part.component==="Light") requireField(part.light.inner_angle<=part.light.outer_angle);
}
