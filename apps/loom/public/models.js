import { measure } from "./media.js";
import { projectBytes } from "./limits.js";
import { animationOf, mountStates } from "./states.js";
import { library, meshRecord, validateModels, pruneModels, unpack } from "./model-data.js";
export { pruneModels } from "./model-data.js";

function look(draft) {
  return draft.project.actors
    .find((a) => a.id === draft.selected_actor)
    ?.components.find((c) => c.component === "Look");
}

export function applyModel(draft, { model, scale, builder, name }) {
  const { project } = draft;
  project.plugin_resources ??= [];
  if (project.plugin_resources[0]?.type_id !== meshRecord.type_id)
    project.plugin_resources.unshift({ ...meshRecord, payload: {} });
  const path = "mesh-" + crypto.randomUUID().replaceAll("-", "");
  project.plugin_resources[0].payload[path] = model;
  if (builder) library(project, true)[path] = { name, scale: [...scale], builder };
  const actor = project.actors.find((a) => a.id === draft.selected_actor);
  actor.components = actor.components.filter((c) => !["Terrain", "Animation"].includes(c.component));
  look(draft).visual = {
    shape: "Model",
    path,
    tint: "#FFFFFF",
    scale,
    animation: model.clips[0]?.name ?? "",
  };
  project.scenes.find((s) => s.id === project.active_scene).actors = project.actors;
  pruneModels(project);
  if (measure(project).bytes > projectBytes)
    throw new Error(
      "This model would exceed the 128 MiB project limit. Reduce the triangle count or shorten the animation.",
    );
  validateModels(project);
}

export function installModels({ fields, change, getDraft, report, selected, schedule, getWasm }) {
  const controls = document.createElement("fieldset");
  controls.setAttribute("aria-label", "Model and animation");
  controls.innerHTML = `
    <input type="file" accept=".obj,.glb" aria-label="Model file" hidden>
    <button type="button" class="game-wide" title="Replace the selected actor’s shape with an OBJ or GLB file">Import model</button>
    <small class="game-wide"></small>
    <label class="game-wide">Animation<select></select></label>
    <button type="button" class="game-wide" name="generate">Animate from model</button>
    <div class="animation-grid" data-ragdoll hidden>
      <label class="game-wide"><input type="checkbox" name="rag"> Ragdoll physics</label>
      <label>Mass (kg)<input name="mass" type="number" min="0.01" max="10000" step="any"></label>
      <label>Radius (m)<input name="radius" type="number" min="0.005" max="2" step="any"></label>
      <label>Swing (°)<input name="swing" type="number" min="0" max="180" step="any"></label>
      <label>Get up (s)<input name="get_up" type="number" min="0" max="10" step="any"></label>
      <details class="game-wide" data-bones><summary>Simulated bones</summary>
        <small>Choose 2 to 32 bones. Other bones follow their nearest simulated parent.</small>
        <div style="max-height:12rem;overflow:auto"></div>
      </details>
      <button type="button" name="ragKeys" class="game-wide">Add R to fall and T to get up</button>
      <small class="game-wide" data-rag-info></small>
    </div>
    <div class="animation-grid" data-timed>
      <label>Repeat<select name="repeat"><option>Loop</option><option>Once</option><option value="PingPong">Ping pong</option></select></label>
      <label>Marker frame<input name="frame" type="number" min="1" step="1" required></label>
      <label class="game-wide">Marker<input name="marker" maxlength="64"></label>
      <button name="remove" class="game-wide">Remove animation states</button>
    </div>`;
  fields.before(controls);
  const input = controls.querySelector("input");
  const open = controls.querySelector("button");
  const info = controls.querySelector("small");
  const animation = controls.querySelector("select");
  open.onclick = () => input.click();
  input.onchange = async () => {
    const file = input.files[0];
    input.value = "";
    if (!file) return;
    open.disabled = true;
    const before = getDraft();
    try {
      if (file.size > 8 * 1024 * 1024) throw new Error("Choose an OBJ or GLB file under 8 MiB.");
      const { readModelFile } = await import("./art-file.js");
      const result = await readModelFile(file);
      result.name = file.name.replace(/\.[^.]+$/, "").replace(/[\x00-\x1f\\/]/g, " ").trim().slice(0, 64) || "Model";
      const current = getDraft();
      if (
        !controls.isConnected ||
        fields.disabled ||
        before.selected_actor !== current.selected_actor ||
        before.project.active_scene !== current.project.active_scene
      )
        return;
      change((next) => applyModel(next, result));
    } catch (error) {
      report(error);
    } finally {
      open.disabled = false;
    }
  };
  const f = controls.elements;
  let actorId,
    clipIndex = 0,
    start = 0,
    speed = 1,
    mix = [],
    spec,
    frame = 0;
  const states = mountStates({
    fields,
    change,
    selected,
    getWasm,
    refresh: () => inspect(getDraft()),
    preview(weights) {
      mix = weights;
      schedule();
    },
  });
  f.generate.onclick = async () => {
    const draft = getDraft();
    const path = look(draft).visual.path;
    f.generate.disabled = true;
    try {
      const wasm = await getWasm();
      if (
        fields.disabled ||
        draft.selected_actor !== getDraft().selected_actor ||
        look(getDraft()).visual.path !== path
      )
        return;
      change((next) => {
        const actor = selected(next);
        if (animationOf(actor)) return;
        const motor = actor.components.find((c) => c.component === "CharacterMotor")?.motor;
        const clips = next.project.plugin_resources[0].payload[path].clips.map(({ name, duration }) => ({
          name,
          seconds: duration,
        }));
        const data = JSON.parse(
          wasm.model_states(JSON.stringify(clips), motor?.walk_speed ?? 5, motor?.sprint_speed ?? 8),
        );
        actor.components.push({ component: "Animation", animation: data });
      });
    } catch (e) {
      report(e);
    } finally {
      f.generate.disabled = false;
    }
  };
  const ragFields = ["mass", "radius", "swing", "get_up"];
  f.rag.onchange = () =>
    change((next) => {
      const spec = animationOf(selected(next));
      if (!f.rag.checked) {
        delete spec.ragdoll;
        return;
      }
      const v = look(next).visual,
        skin = next.project.plugin_resources[0].payload[v.path].skeleton;
      const major = skin.names.filter((n) => /hips|pelvis|spine|head$|arm|leg|thigh|shin|calf/i.test(n));
      const bones = (major.length >= 2 ? major : skin.names).slice(0, 32);
      spec.ragdoll = {
        bones,
        mass: 70,
        radius: Math.max(0.005, Math.min(2, Number((v.scale[1] * 0.045).toFixed(4)))),
        swing: 60,
        get_up: 0.5,
      };
    });
  for (const key of ragFields)
    f[key].onchange = () => {
      const input = f[key];
      if (!input.checkValidity() || !Number.isFinite(input.valueAsNumber)) {
        input.value = spec.ragdoll[key];
        return;
      }
      change((next) => {
        animationOf(selected(next)).ragdoll[key] = input.valueAsNumber;
      });
    };
  const bonePicker = controls.querySelector("[data-bones]");
  const choices = bonePicker.querySelector("div");
  choices.onchange = (event) => {
    const boxes = Array.from(choices.querySelectorAll("input:checked"));
    if (boxes.length < 2 || boxes.length > 32) {
      event.target.checked = !event.target.checked;
      report(new Error("Choose between 2 and 32 simulated bones."));
      return;
    }
    change((next) => {
      animationOf(selected(next)).ragdoll.bones = boxes.map((box) => box.value);
    });
  };
  f.ragKeys.onclick = () =>
    change((next) => {
      const actor = selected(next);
      for (const [key, verb] of [
        ["r", "go_limp"],
        ["t", "get_up"],
      ]) {
        const kinds = [
          { type: "WhenKeyPressed", key },
          { type: "Verb", verb, args: [] },
        ];
        actor.strands.push({
          id: crypto.randomUUID(),
          x: 40,
          y: 40 + actor.strands.length * 180,
          instructions: kinds.map((kind) => ({ id: crypto.randomUUID(), kind })),
        });
      }
    });
  f.remove.onclick = () =>
    change((next) => {
      const actor = selected(next);
      actor.components = actor.components.filter((c) => c.component !== "Animation");
    });
  animation.onchange = () =>
    change((next) => {
      look(next).visual.animation = animation.value;
    });
  f.repeat.onchange = () =>
    change((next) => {
      animationOf(selected(next)).clips[clipIndex].loop_mode = f.repeat.value;
    });
  function showMarker() {
    const clip = spec.clips[clipIndex];
    f.frame.max = Math.ceil(clip.fps * clip.seconds);
    frame = Math.min(frame, Number(f.frame.max) - 1);
    f.frame.value = frame + 1;
    f.marker.value = clip.markers.find((m) => m.frame === frame)?.name ?? "";
  }
  f.frame.onchange = () => {
    if (!f.frame.reportValidity()) return;
    frame = Number(f.frame.value) - 1;
    showMarker();
  };
  f.marker.onchange = () =>
    change((next) => {
      const clip = animationOf(selected(next)).clips[clipIndex];
      clip.markers = clip.markers.filter((m) => m.frame !== frame);
      if (f.marker.value.trim()) {
        if (clip.markers.length >= 128) throw Error("Remove a marker before adding another.");
        clip.markers.push({ frame, name: f.marker.value.trim() });
      }
    });
  controls.onkeydown = (e) => {
    if (e.key === "Enter" && e.target.tagName === "INPUT") e.target.blur();
  };
  function inspect(draft) {
    controls.disabled = fields.disabled;
    const visual = look(draft)?.visual;
    const model = visual?.shape === "Model" && draft.project.plugin_resources?.[0]?.payload[visual.path];
    controls.hidden = !!visual?.tilemap;
    const actor = selected(draft);
    const previous = spec;
    spec = model && animationOf(actor);
    const reset = actorId !== actor.id || !previous;
    actorId = actor.id;
    mix = [];
    const state = states(spec, reset ? 0 : clipIndex, fields.disabled, reset, draft, actor);
    if (reset || clipIndex !== (state?.activeClip ?? 0)) {
      start = performance.now();
      frame = 0;
    }
    clipIndex = state?.activeClip ?? 0;
    speed = state?.speed ?? 1;
    open.textContent = model ? "Replace model" : "Import model";
    info.textContent = model
      ? unpack(model.indices, Uint16Array).length / 3 + " triangles"
      : "OBJ or GLB for the selected actor";
    f.generate.hidden = animation.parentElement.hidden = !!spec || !model?.clips?.length;
    controls.querySelector("[data-timed]").hidden = !spec;
    controls.querySelector("[data-ragdoll]").hidden = !(spec && model.skeleton?.names.length >= 2);
    f.rag.checked = !!spec?.ragdoll;
    bonePicker.hidden = !f.rag.checked;
    if (f.rag.checked && model.skeleton) {
      const names = model.skeleton.names;
      if (choices.dataset.model !== visual.path) {
        choices.dataset.model = visual.path;
        choices.replaceChildren(
          ...names.map((name) => {
            const label = document.createElement("label"),
              box = document.createElement("input");
            label.style.display = "flex";
            box.type = "checkbox";
            box.value = name;
            label.append(box, document.createTextNode(name));
            return label;
          }),
        );
      }
      for (const box of choices.querySelectorAll("input"))
        box.checked = spec.ragdoll.bones.includes(box.value);
    }
    for (const key of ragFields) {
      f[key].parentElement.hidden = !f.rag.checked;
      f[key].value = spec?.ragdoll?.[key] ?? "";
    }
    const taken = actor.strands.some(
      (s) =>
        s.instructions[0]?.kind.type === "WhenKeyPressed" && ["r", "t"].includes(s.instructions[0].kind.key),
    );
    f.ragKeys.hidden = !f.rag.checked || taken;
    controls.querySelector("[data-rag-info]").textContent = f.rag.checked
      ? spec.ragdoll.bones.length +
        " simulated bones. " +
        (taken ? "See the R or T key scripts in Code." : "Add keyboard controls or use existing scripts.")
      : "";
    if (!spec && model.skeleton?.names.length >= 2)
      info.textContent += " · Choose Animate from model to set up ragdoll physics.";
    if (spec) {
      const clip = spec.clips[clipIndex];
      f.repeat.value = clip.loop_mode;
      info.textContent = clip.name + " / " + Number(clip.seconds.toFixed(3)) + " s at " + clip.fps + " fps";
      showMarker();
    } else if (model?.clips?.length) {
      animation.replaceChildren(...model.clips.map(({ name }) => new Option(name, name)));
      animation.value = visual.animation || model.clips[0].name;
    }
  }
  inspect.preview = (scene, time) => {
    if (!spec || fields.disabled) return scene;
    const samples = mix.length ? mix : [[clipIndex, 1]];
    const length = samples.reduce((sum, [i, w]) => sum + spec.clips[i].seconds * w, 0);
    const cycles = (Math.max(0, time - start) * speed) / 1000 / Math.max(0.001, length);
    const modelPose = samples.map(([i, weight]) => {
      const c = spec.clips[i];
      const phase =
        c.loop_mode === "Once"
          ? Math.min(1, cycles)
          : c.loop_mode === "PingPong"
            ? 1 - Math.abs((cycles % 2) - 1)
            : cycles % 1;
      return [c.rig_animation || c.name, phase * c.seconds, weight];
    });
    return { ...scene, actors: scene.actors.map((a) => (a.id === actorId ? { ...a, modelPose } : a)) };
  };
  return inspect;
}
