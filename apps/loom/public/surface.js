import {mountNormals} from "./normals.js";
import {markMaterial} from "./materials.js";
import {mountMaterialAssets} from "./material-inspector.js";
import {mountGraph} from "./graph-editor.js";
import {defaults} from "./surface-defaults.js";

const get=(actor,type)=>actor.components.find(c=>c.component===type);
const numeric=(name,title,min,max)=>`<label>${title}<input name="${name}" type="number" step="any" min="${min}" max="${max}" required></label>`;
const tint=(name,title)=>`<label>${title}<input type="color" name="${name}"></label>`;
const toggle=(name,title)=>`<label class="game-visible"><input type="checkbox" name="${name}">${title}</label>`;
const select=(name,title,options)=>`<label class="game-wide">${title}<select name="${name}">${options.map(([v,t])=>`<option value="${v}">${t||v}</option>`).join("")}</select></label>`;

export function mountSurfaces(options) {
  const {fields,change,selected}=options;
  const editMaterial=edit=>change(next=>{
    edit(next);
    markMaterial(next.project,selected(next));
  });
  const panel=document.createElement("div");
  panel.className="actor-surface";
  fields.after(panel);
  const groups={};
  for(const [type,controls] of Object.entries({
    Material: numeric("metallic","Metallic",0,1)+numeric("roughness","Roughness",0,1)+
      tint("emissive","Emission")+numeric("emissive_energy","Strength",0,100)+toggle("double_sided","Two sided")+
      select("effect","Effect",[["","None"],["Wave"],["Plasma"],["Pulse"],["Dissolve"],["Solid"]])+
      tint("shader.color","Effect color")+numeric("shader.speed","Speed",0,100)+numeric("shader.strength","Amount",0,1),
    Camera: select("view","View",[["Follow"],["FirstPerson","First person"],["ThirdPerson","Third person"]])+
      numeric("fov","Field of view",10,150)+numeric("pitch","Pitch (°)",-89,89)+numeric("distance","Distance",0.01,10000)+
      [0,1,2].map(i=>numeric("offset."+i,"Offset "+"XYZ"[i],-10000,10000)).join(""),
    Light: select("kind","Light type",[["Point"],["Spot"]])+tint("color","Light color")+
      numeric("intensity","Lumens",0,1e6)+numeric("range","Range",0.01,1e4)+toggle("shadows","Shadows")+
      numeric("inner_angle","Inner (°)",0,89)+numeric("outer_angle","Outer (°)",1,89),
  })) {
    const key=type.toLowerCase();
    const group=document.createElement("fieldset");
    group.dataset.sceneSection=type;
    group.innerHTML=`<label class="game-wide game-visible game-background"><input type="checkbox" name="enabled">${type}</label>${controls}`;
    panel.append(group);
    groups[type]=group;
    group.onkeydown=e=>{ if(e.key==="Enter")e.target.blur(); };
    group.onchange=({target})=>{
      if(!target.reportValidity())return;
      const update=type==="Material"?editMaterial:change;
      update(next=>{
        const actor=selected(next), name=target.name;
        if(name==="enabled"){
          if(!target.checked) actor.components=actor.components.filter(c=>c.component!==type);
          else{
            if(type==="Light" && next.project.actors.filter(a=>get(a,type)).length>=8) throw Error("This scene already has eight lights.");
            if(type==="Camera")for(const a of next.project.actors)a.components=a.components.filter(c=>c.component!=="Camera");
            actor.components.push(structuredClone(defaults[type]));
          }
          return;
        }
        const part=get(actor,type)[key];
        if(name==="effect") {
          part.shader=target.value?{speed:1,strength:0.5,color:"#FFFFFF",...part.shader,source:"",mode:target.value}:null;
          return;
        }
        const path=name.split(".");
        const value=target.type==="number"?target.valueAsNumber:target.type==="checkbox"?target.checked:target.value;
        if(path.length===2)part[path[0]][path[1]]=value;
        else part[name]=value;
        if(type==="Light" && part.inner_angle>part.outer_angle)part.inner_angle=part.outer_angle;
      });
    };
  }
  const custom=new Option("Shader graph","Graph");
  custom.hidden=true;
  groups.Material.elements.effect.add(custom);
  const materialOptions={...options,change:editMaterial};
  const inspectGraph=mountGraph(groups.Material,materialOptions);
  const inspectNormals=mountNormals(groups.Material,materialOptions);
  const inspectAssets=mountMaterialAssets(groups.Material,options);
  const inspect=(actor,running)=>{
    inspectAssets(actor,running);
    inspectNormals(actor,running);
    inspectGraph(actor,running);
    for(const [type,group] of Object.entries(groups)) {
      const part=get(actor,type)?.[type.toLowerCase()];
      group.disabled=running;
      for(const field of group.elements){
        if(field.name==="enabled"){field.checked=!!part;continue;}
        const name=field.name;
        const value=name==="effect"?(part?.shader?.source?"Graph":part?.shader?.mode??""):name.split(".").reduce((o,k)=>o?.[k],part);
        field.parentElement.hidden=!part || value===undefined ||
          (name.endsWith("_angle")&&part.kind!=="Spot") || (name==="distance"&&part.view!=="ThirdPerson") ||
          ((name==="pitch"||name.startsWith("offset."))&&part.view==="Follow");
        if(field.type==="checkbox") field.checked=!!value;
        else field.value=value??(field.type==="color"?"#ffffff":"");
      }
    }
  };
  inspect.dispose=inspectNormals.dispose;
  return inspect;
}
