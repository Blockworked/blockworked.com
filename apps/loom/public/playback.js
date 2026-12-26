import { createRenderer } from "./gpu.js";
import { mapSize } from "./sprites.js";
import { applyDirector } from "./scene-frame.js";

// Keep a tap until the simulation has had a full tick to see it.
export class PlaybackKeys extends Set {
  #pending = new Map();

  press(code) {
    if (this.has(code) || this.size >= 64) return;
    this.add(code);
    if (this.#pending.size < 64) this.#pending.set(code, 0);
  }

  clear() {
    super.clear();
    this.#pending.clear();
  }

  sample(seconds, rate) {
    const codes = [...this];
    const tick = 1 / (rate >= 10 && rate <= 240 ? Math.fround(rate) : 60);
    for (const [code, elapsed] of this.#pending) {
      if (!this.has(code) && codes.length < 64) codes.push(code);
      if (elapsed + seconds >= tick) this.#pending.delete(code);
      else this.#pending.set(code, elapsed + seconds);
    }
    return codes;
  }
}

// Scenes and heavy static components stay in the source document. The VM sends
// the active index and live actor state, never terrain grids on each frame.
export function playbackScenes(project) {
  const scenes = project.scenes.map((scene) => ({ ...scene, plugin_resources: project.plugin_resources }));
  // Clones carry their template's id in "of", so they share its static parts.
  const staticParts = scenes.map(
    (scene) =>
      new Map(
        scene.actors.map((actor) => [
          actor.id,
          actor.components.filter((c) => ["Terrain", "Animation"].includes(c.component)),
        ]),
      ),
  );
  // Render settings last for the whole run, across scene switches.
  let render;
  return {
    scenes,
    actors(index, json, environment) {
      const scene = scenes[index];
      const actors = JSON.parse(json);
      if (!scene || !Array.isArray(actors) || actors.length > 128)
        throw new Error("Invalid scene frame");
      if (environment) {
        const [post, fog, tracing, director, layers, settings] = JSON.parse(environment);
        if (settings !== undefined) {
          const [quality, scale, shadows] = settings;
          if (
            !["Low", "Medium", "High", "Ultra"].includes(quality) ||
            !(scale >= 0.25 && scale <= 1) ||
            (shadows !== null && !(shadows >= 1 && shadows <= 10000))
          )
            throw Error("Invalid render settings");
          render = { quality, scale, shadows };
        }
        scene.world = { ...scene.world, post, fog };
        if (director && scene.world.mode === "ThreeD") {
          if (!applyDirector(scene.world, director, layers)) throw Error("Invalid Director frame");
          if (
            scene.world.director.enabled ||
            scene.world.clouds.enabled ||
            layers.length ||
            scene.world.wind.speed !== project.scenes[index].world.wind.speed ||
            scene.world.wind.direction !== project.scenes[index].world.wind.direction
          )
            scene.world.directorFrame = [director, layers];
        }
        if (tracing) scene.world.lighting = { ...scene.world.lighting, ray_tracing: tracing };
      }
      if (render) scene.world.render = render;
      for (const actor of actors) {
        const parts = staticParts[index].get(actor.of ?? actor.id);
        if (parts) actor.components.push(...parts);
      }
      return actors;
    },
  };
}

const component = (actor, name) => actor.components.find((c) => c.component === name);
export function sceneBounds(actors) {
  let left = Infinity,
    right = -Infinity,
    top = -Infinity,
    bottom = Infinity;
  for (const actor of actors) {
    if (component(actor, "Render")?.visible === false) continue;
    const {
      position: [x, y],
      scale,
      stretch = [1, 1],
      rotation,
    } = component(actor, "Place").placement;
    const { size: base, radius, tilemap } = component(actor, "Look").visual;
    const size = tilemap ? mapSize(tilemap) : base;
    const angle = (rotation[2] * Math.PI) / 180,
      c = Math.abs(Math.cos(angle)),
      s = Math.abs(Math.sin(angle));
    const sx = Math.abs(stretch[0] * scale) * (size ? size[0] / 2 : radius);
    const sy = Math.abs(stretch[1] * scale) * (size ? size[1] / 2 : radius);
    const w = sx * c + sy * s,
      h = sx * s + sy * c;
    left = Math.min(left, x - w);
    right = Math.max(right, x + w);
    bottom = Math.min(bottom, y - h);
    top = Math.max(top, y + h);
  }
  if (!Number.isFinite(left)) return { center: [0, 0], width: 960, height: 720 };
  return {
    center: [(left + right) / 2, (bottom + top) / 2],
    width: Math.max(1, right - left),
    height: Math.max(1, top - bottom),
  };
}

// GPU canvas contexts are permanent. Prepare at most one canvas per dimension
// so a scene change never starts a device request inside a simulation step.
export async function prepareViews(canvas, project, signal, renderer) {
  const items = [];
  let active;
  function select(world) {
    if (active.mode === world.mode) return active;
    const next = items.find((item) => item.mode === world.mode);
    if (!next) throw new Error("Missing scene renderer. Reopen the project.");
    const focused = document.activeElement === active.canvas;
    active.canvas.replaceWith(next.canvas);
    active = next;
    if (focused) active.canvas.focus({ preventScroll: true });
    return active;
  }
  function destroy() {
    signal.removeEventListener("abort", destroy);
    if (renderer && active) select(items[0]);
    for (const item of items) if (item.renderer !== renderer) item.renderer.destroy();
    items.length = 0;
    active = null;
  }
  try {
    signal.throwIfAborted();
    const { world } = project;
    const other = project.scenes.find((s) => s.world.mode !== world.mode);
    const second = other && canvas.cloneNode();
    active = { canvas, mode: world.mode, renderer: renderer ?? (await createRenderer(canvas, world)) };
    items.push(active);
    signal.throwIfAborted();
    if (other) {
      items.push({
        canvas: second,
        mode: other.world.mode,
        renderer: await createRenderer(second, other.world),
      });
      signal.throwIfAborted();
    }
    signal.addEventListener("abort", destroy);
    return {
      select,
      items,
      destroy,
      get tracing() {
        return items.some((item) => item.renderer.tracing);
      },
    };
  } catch (error) {
    destroy();
    throw error;
  }
}

// Upgrade the known first-generation desktop character only in a playback
// copy. This leaves account drafts, pinned snapshots and Undo unchanged.
export async function withLegacySkin(project){
  const id="mesh-2f931d7c703e485885e1116dcc333ce0";
  const record=project.plugin_resources?.[0];
  const model=record?.payload?.[id];
  if(!model || model.skeleton || model.positions?.reduce((n,c)=>n+c.length,0)!==4651*12 ||
    model.clips?.map(c=>c.name).join(",")!=="Idle,Walk,Run,Jump,Punch,Death" ||
    model.clips.some(c=>c.frames.length!==11)) return project;
  const {legacyHumanSkin}=await import("./renderer3d.js");
  const payload={...record.payload,[id]:{...model,skeleton:legacyHumanSkin}};
  return {...project,plugin_resources:[{...record,payload},...project.plugin_resources.slice(1)]};
}
