import { measure } from "./media.js";
import { separate, restore } from "./media.js";
import { projectBytes } from "./limits.js";
// Prefab sources live in the portable project library. Instances remain playable actors.
import { validateSceneBodies, physicsMaterials } from "./body-data.js";

const prefabId = /^prefab-[a-f0-9]{32}$/;
const link = (actor) => actor.components.find((c) => c.component === "Prefab")?.prefab;
const uid = () => crypto.randomUUID().replaceAll("-", "");

function entries(project, create = false) {
  let library = project.plugin_resources?.find((r) => r.type_id === "Library");
  if (!library && create) {
    library = { plugin: "com.blockworked.loom", type_id: "Library", schema_version: 1, payload: {} };
    (project.plugin_resources ??= []).push(library);
  }
  return library?.payload ?? {};
}

export function prefabScenes(project) {
  const scenes = [];
  for (const [id, item] of Object.entries(entries(project))) {
    if (prefabId.test(id))
      scenes.push({
        id,
        name: item.name,
        world: { mode: item.mode, cloud_layers: [] },
        actors: [item.prefab],
      });
  }
  return scenes;
}

function check(ok, message = "Invalid prefab: unpack the actor or restore its source.") {
  if (!ok) throw Error(message);
}

function canSave(actor) {
  check(
    !actor.components.some((part) => part.joint || part.constraint?.target),
    "This joint connects to another actor. Remove it before saving a prefab.",
  );
}

function paths(actor) {
  const names = new Set(Object.keys(actor).filter((key) => !["name", "components", "id"].includes(key)));
  const count = new Map();
  for (const c of actor.components) {
    if (["Place", "Parent", "Prefab"].includes(c.component)) continue;
    const index = count.get(c.component) ?? 0;
    count.set(c.component, index + 1);
    const slot = c.component + (index ? "#" + index : "");
    const keys = Object.keys(c).filter((k) => k !== "component");
    if (!keys.length) names.add(slot);
    for (const key of keys) names.add(slot + "." + key);
  }
  return names;
}

export function validatePrefabs(project, validateActor) {
  const sources = new Map();
  for (const scene of prefabScenes(project)) {
    check(["TwoD", "ThreeD"].includes(scene.world.mode) && !project.scenes.some((s) => s.id === scene.id));
    const threeD = scene.world.mode === "ThreeD";
    const source = scene.actors[0];
    validateActor(source, threeD, scene);
    check(!source.components.some((c) => c.component === "Prefab"));
    canSave(source);
    validateSceneBodies(scene.actors, threeD, physicsMaterials(project));
    sources.set(scene.id, { mode: scene.world.mode, paths: paths(source) });
  }
  for (const scene of project.scenes)
    for (const actor of scene.actors) {
      const part = actor.components.find((c) => c.component === "Prefab");
      if (!part) continue;
      const value = part.prefab;
      check(Object.keys(part).length === 2 && value && Object.hasOwn(value, "source"));
      const { source, overrides } = value;
      check(Object.keys(value).every((k) => ["source", "overrides"].includes(k)));
      check(source && Object.keys(source).length === 1 && sources.has(source.path));
      const base = sources.get(source.path);
      check(base.mode === scene.world.mode, "Prefab dimension mismatch: choose a prefab for this scene.");
      if (overrides === undefined) continue;
      check(Array.isArray(overrides) && overrides.length > 0 && overrides.length <= 96);
      const own = paths(actor);
      let previous = "";
      for (const path of overrides) {
        check(typeof path === "string" && path > previous && (own.has(path) || base.paths.has(path)));
        previous = path;
      }
    }
}

function projection(project) {
  const active = project.scenes.find((s) => s.id === project.active_scene);
  active.actors = project.actors;
  check(
    measure(project).bytes <= projectBytes,
    "Project over 128 MiB: remove unused assets before adding a prefab.",
  );
}

export function makePrefab(draft) {
  const { project, selected_actor } = draft;
  const actor = project.actors.find((a) => a.id === selected_actor);
  check(
    actor && !link(actor) && actor.components.length < 26,
    "Choose an unlinked actor with room for a prefab.",
  );
  canSave(actor);
  const assets = entries(project, true);
  check(
    Object.keys(assets).filter((id) => !id.startsWith("folder-")).length < 64,
    "Asset tray full: remove an unused asset first.",
  );
  const id = "prefab-" + uid();
  const name = actor.name.replace(/[\\/]/g, " ").trim().slice(0, 64) || "Prefab";
  assets[id] = { name, mode: project.world.mode, prefab: structuredClone(actor) };
  actor.components.push({ component: "Prefab", prefab: { source: { path: id } } });
  projection(project);
  return id;
}

function checkScene(scene, materials) {
  const count = { Terrain: 0, Camera: 0, Light: 0 };
  let cells = 0;
  const hasBody = (a) => a?.components.some((c) => ["Body", "Collider"].includes(c.component));
  for (const actor of scene.actors) {
    check(actor.components.length <= 26, "Too many components: remove one before editing the prefab.");
    for (const c of actor.components) {
      if (Object.hasOwn(count, c.component)) count[c.component]++;
      cells += c.visual?.tilemap?.tiles.length ?? 0;
      if (c.joint || c.constraint) {
        const target = (c.joint ?? c.constraint).target;
        check(
          hasBody(actor) && (!target || hasBody(scene.actors.find((a) => a.id === target))),
          "Connected body: remove the joint before changing physics.",
        );
      }
    }
    const has = (tag) => actor.components.some((c) => c.component === tag);
    check(!has("CharacterMotor") || has("CharacterController"), "Revert the motor and controller together.");
    const visual = actor.components.find((c) => c.component === "Look").visual;
    if (has("Terrain")) check(visual.shape === "Plane", "Revert the terrain and shape together.");
    if (scene.world.mode === "ThreeD" && visual.tilemap) {
      const body = actor.components.find((c) => c.component === "Body");
      check(
        visual.tilemap.solid ? body?.physics.body === "Static" : !body,
        "Revert the tilemap and physics together.",
      );
    }
    if (has("CharacterController"))
      check(
        !["Body", "Terrain", "Constraint", "Joint"].some(has) && !["Plane", "Tilemap"].includes(visual.shape),
        "Revert the controller and physics together.",
      );
  }
  check(
    count.Camera <= 1 && count.Terrain <= 4 && count.Light <= 8 && cells <= 4096,
    "Scene full: reduce the number of cameras, terrain, lights or tiles.",
  );
  validateSceneBodies(scene.actors, scene.world.mode === "ThreeD", materials);
}

export function instantiatePrefab(draft, id) {
  const { project } = draft;
  const asset = entries(project)[id];
  check(prefabId.test(id) && asset?.prefab && !link(asset.prefab));
  check(
    asset.mode === project.world.mode,
    "Open a " + (asset.mode === "ThreeD" ? "3D" : "2D") + " scene to place this prefab.",
  );
  check(project.actors.length < 128, "Scene full: remove an actor first.");
  const actor = structuredClone(asset.prefab);
  canSave(actor);
  actor.id = uid();
  const names = new Set(project.actors.map((a) => a.name.toLowerCase()));
  actor.name = asset.name;
  for (let i = 2; names.has(actor.name.toLowerCase()); i++) actor.name = asset.name + " " + i;
  for (const c of actor.components) {
    const part = c.collider ?? c.rigidbody ?? c.constraint ?? c.controller ?? c.motor;
    if (part) part.id = uid();
  }
  const point = actor.components.find((c) => c.component === "Place").placement.position;
  const offset = project.world.mode === "ThreeD" ? 1 : 32;
  const occupied = new Set(
    project.actors.map((a) => a.components.find((c) => c.component === "Place").placement.position.join()),
  );
  const direction = point[0] > 0 ? -offset : offset;
  while (occupied.has(point.join())) point[0] += direction;
  actor.components.push({ component: "Prefab", prefab: { source: { path: id } } });
  project.actors.push(actor);
  draft.selected_actor = actor.id;
  projection(project);
  checkScene(project, physicsMaterials(project));
  return actor;
}

export function mountPrefabs({ fields, change, getDraft, getWasm, report }) {
  const box = document.createElement("fieldset");
  box.className = "prefab-box";
  box.setAttribute("aria-label", "Prefab");
  fields.before(box);
  let collapsed = false;
  let previous;
  return function inspect(actor, running) {
    box.disabled = !!running || fields.disabled;
    const project = getDraft().project;
    const value = link(actor);
    const source = value?.source.path;
    const item = entries(project)[source];
    const overrides = value?.overrides ?? [];
    const scene = project.active_scene;
    const selection = [scene, actor.id, source].join("/");
    if (previous !== selection) collapsed = false;
    previous = selection;
    box.replaceChildren();
    function button(parent, label, click) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      b.onclick = click;
      parent.append(b);
      return b;
    }
    if (!value) {
      button(box, "Create prefab", () => change(makePrefab)).title =
        "Save this actor to Assets as a reusable prefab";
      return;
    }
    const summary = document.createElement("details");
    const title = document.createElement("summary");
    title.textContent = "Prefab: " + (item?.name ?? "Missing source");
    title.title = title.textContent;
    summary.append(title);
    box.append(summary);
    summary.open = !collapsed;
    summary.ontoggle = () => {
      if (summary.isConnected) collapsed = !summary.open;
      if (collapsed && prompt.isConnected) inspect(actor, running);
    };
    function row() {
      const el = document.createElement("div");
      summary.append(el);
      return el;
    }
    function edit(action, property = "") {
      const snapshot = getDraft();
      if (snapshot.project !== project) return;
      const apply = (wasm, model) =>
        change((next) => {
          check(
            getDraft() === snapshot && next.selected_actor === actor.id,
            "Selection changed: review this actor before editing its overrides.",
          );
          const selected = next.project.actors.find((a) => a.id === actor.id);
          if (action === "unpack") {
            selected.components = selected.components.filter((c) => c.component !== "Prefab");
            return;
          }
          if (action === "apply") canSave(selected);
          const { manifest, media } = separate(next.project);
          next.project = restore(
            JSON.parse(wasm.edit_prefab(JSON.stringify(manifest), actor.id, action, property)),
            media,
          );
          for (const scene of next.project.scenes) checkScene(scene, physicsMaterials(next.project));
          model.validateModels(next.project);
        });
      if (action === "unpack") return apply();
      box.disabled = true;
      Promise.all([getWasm(), import("./model-data.js")])
        .then(([wasm, model]) => {
          if (getDraft() === snapshot) apply(wasm, model);
        })
        .catch((error) => {
          report(error);
          if (getDraft() === snapshot) inspect(actor, running);
        });
    }
    const prompt = document.createElement("div");
    function confirm(action) {
      const applying = action === "apply";
      summary.replaceChildren(title, prompt);
      prompt.textContent = applying
        ? "Update every copy of this prefab? Each keeps its own overrides."
        : "Keep this actor and stop following its prefab?";
      const buttons = row();
      button(buttons, "Cancel", () => inspect(actor, running));
      button(buttons, applying ? "Apply" : "Unpack", () => edit(action)).className = "primary";
    }
    const actions = row();
    button(actions, "Apply to prefab", () => confirm("apply")).disabled = !item || !overrides.length;
    button(actions, "Unpack", () => confirm("unpack"));
    const count = row();
    const label = document.createElement("span");
    label.textContent =
      overrides.length === 0
        ? "No overrides on this actor"
        : overrides.length === 1
          ? "1 override"
          : overrides.length + " overrides";
    count.append(label);
    if (overrides.length && item) {
      button(count, "Revert all", () => edit("revert"));
      for (const path of overrides) {
        const line = row();
        const name = document.createElement("span");
        name.textContent = name.title = path;
        line.append(name);
        button(line, "Revert", () => edit("revert", path)).setAttribute("aria-label", "Revert " + path);
      }
    }
  };
}
