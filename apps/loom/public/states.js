import { library } from "./model-data.js";
import { mountBlend } from "./blend.js";
import { icon } from "./icons.js";

export const animationOf = (actor) => actor.components.find((c) => c.component === "Animation")?.animation;

const fold = (s) => s.replace(/[A-Z]/g, (ch) => ch.toLowerCase());

export function inUse(items, name, except) {
  return items.some((item) => item !== except && fold(item.name) === fold(name));
}

export function freeName(items, base) {
  let name = base;
  for (let i = 2; inUse(items, name); i++)
    name = base.slice(0, 146).replace(/[\ud800-\udbff]$/, "") + " " + i;
  return name;
}

const compare = { Equal: "=", NotEqual: "≠", Less: "<", LessOrEqual: "≤", Greater: ">", GreaterOrEqual: "≥" };

function summary({ when, to }, i) {
  const { kind, name, value } = when;
  const text =
    kind === "Variable"
      ? [name, compare[when.compare], value].join(" ")
      : kind === "Ended"
        ? "End"
        : kind + " " + name;
  return i + 1 + ". " + text + " → " + to;
}

function options(select, items, value) {
  select.replaceChildren(...items.map((item) => new Option(...(Array.isArray(item) ? item : [item, item]))));
  select.value = value;
}

function markerNames(clip, rig) {
  const names = clip.markers.map(({ name }) => name);
  if (rig) {
    const list = (value) => (Array.isArray(value) ? value : []);
    const animation = list(rig.armature?.[0]?.animation).find((a) => a?.name === clip.rig_animation);
    const collect = (events) => names.push(...list(events).map((event) => event?.name));
    collect(rig.animations?.[clip.rig_animation]?.events);
    for (const frame of list(animation?.frame)) {
      collect(frame?.events);
      names.push(frame?.event);
    }
  }
  return names.filter(
    (name) => typeof name === "string" && name.trim() && name.length <= 150 && !/[\x00-\x1f]/.test(name),
  );
}

function rename(animation, state, name) {
  if (!name || inUse(animation.states, name, state)) throw Error("Choose a unique state name.");
  if (animation.initial === state.name) animation.initial = name;
  for (const other of animation.states) {
    if (other.next === state.name) other.next = name;
    for (const t of other.transitions) if (t.to === state.name) t.to = name;
  }
  state.name = name;
}

export function mountStates({ fields, change, selected, refresh, getWasm, preview }) {
  const group = document.createElement("fieldset");
  group.setAttribute("aria-label", "Animation states");
  group.className = "animation-states";
  group.innerHTML = `
    <small class="game-wide" data-empty>Start with a clip, then choose when to switch to another state.</small>
    <div class="game-wide animation-row">
      <select aria-label="State" name="state"></select>
      <button name="addState" aria-label="Add state" title="Add state"></button>
      <button name="deleteState" aria-label="Remove state" title="Remove state"></button>
    </div>
    <div class="animation-grid" data-state>
      <label>State name<input name="stateName" maxlength="150" required></label>
      <label>Play clip<select name="playClip"></select></label>
      <label>Speed<input type="number" name="speed" min="0" max="8" step="any" required></label>
      <label class="game-visible"><input type="checkbox" name="rootMotion">Root motion</label>
      <label title="Horizontal distance per pass of this clip">Motion X<input name="motionX" type="number" min="-1000" max="1000" step="any" required></label>
      <label title="Vertical distance per pass of this clip">Motion Y<input name="motionY" type="number" min="-1000" max="1000" step="any" required></label>
      <label>Initial state<select name="initial"></select></label>
      <label>Crossfade (s)<input name="crossfade" type="number" min="0" max="10" step="any" required></label>
      <label class="game-wide">After clip ends<select name="nextState"></select></label>
      <div class="game-wide sprite-title game-background">
        <strong>Transitions</strong>
        <button name="addTransition" aria-label="Add transition" title="Add transition"></button>
        <button name="earlier" aria-label="Move transition up" title="Move transition up"></button>
        <button name="later" aria-label="Move transition down" title="Move transition down"></button>
        <button name="deleteTransition" aria-label="Remove transition" title="Remove transition"></button>
      </div>
      <div class="animation-grid" data-transition>
        <select class="game-wide" aria-label="Transition" name="transition"></select>
        <label>When<select name="kind">
          <option value="Ended">Clip ends</option><option value="Marker">Marker</option><option>Trigger</option><option>Variable</option>
        </select></label>
        <label>Go to<select name="to"></select></label>
        <label class="game-wide">Trigger name<input name="triggerName" maxlength="150" required></label>
        <label class="game-wide">Marker name<select name="markerName"></select></label>
        <label class="game-wide">Variable name<input name="variableName" list="animation-vars" maxlength="150" required></label>
        <datalist id="animation-vars"></datalist>
        <label>Compare<select name="compare"></select></label>
        <label>Value<input name="threshold" maxlength="150"></label>
        <label class="game-wide">Blend (s)<input name="blend" type="number" min="0" max="10" step="any"></label>
        <small class="game-wide" data-hint></small>
      </div>
    </div>`;
  const f = group.elements;
  for (const name of ["addState", "addTransition"]) f[name].append(icon("plus"));
  for (const name of ["deleteState", "deleteTransition"]) f[name].append(icon("trash-2"));
  for (const name of ["earlier", "later"]) f[name].append(icon("chevron-down"));
  options(
    f.compare,
    Object.entries(compare).map(([value, text]) => [text, value]),
    "Equal",
  );
  let index = 0,
    edge = 0,
    activeClip = 0,
    preferredClip,
    markers = [],
    variables = [];
  function edit(fn) {
    change((next) => {
      const animation = animationOf(selected(next)),
        state = animation.states[index];
      fn(animation, state, state?.transitions[edge]);
    });
  }
  const blend = mountBlend(group.querySelector(".sprite-title"), { edit, getWasm, preview });
  f.addState.onclick = () =>
    edit((a) => {
      const unused = (clip) => !a.states.some((s) => s.clip === clip.name);
      const current = a.clips[preferredClip] ?? a.clips[activeClip];
      preferredClip = undefined;
      const clip = unused(current) ? current : (a.clips.find(unused) ?? current);
      const name = freeName(a.states, clip.name);
      index = a.states.length;
      edge = 0;
      a.states.push({ name, clip: clip.name, speed: 1, next: "", transitions: [], root_motion: false });
      if (!index) a.initial = name;
    });
  f.deleteState.onclick = () =>
    edit((a, state) => {
      a.states.splice(index, 1);
      for (const other of a.states) {
        if (other.next === state.name) other.next = "";
        other.transitions = other.transitions.filter((t) => t.to !== state.name);
      }
      if (a.initial === state.name) a.initial = a.states[0]?.name ?? "";
      edge = 0;
    });
  f.addTransition.onclick = () =>
    edit((a, state) => {
      const to = a.states[(index + 1) % a.states.length].name;
      const clip = a.clips[activeClip];
      const when = clip.loop_mode === "Once" ? { kind: "Ended" } : { kind: "Trigger", name: to };
      edge = state.transitions.length;
      state.transitions.push({ to, when, blend: -1 });
    });
  f.deleteTransition.onclick = () => edit((_, state) => state.transitions.splice(edge, 1));
  function move(delta) {
    edit((_, { transitions }) => {
      const [t] = transitions.splice(edge, 1);
      edge += delta;
      transitions.splice(edge, 0, t);
    });
  }
  f.earlier.onclick = () => move(-1);
  f.later.onclick = () => move(1);
  group.onkeydown = (e) => {
    if (e.key === "Enter" && e.target.tagName === "INPUT") e.target.blur();
  };
  group.onchange = ({ target }) => {
    if (!target.reportValidity()) return;
    const key = target.name,
      value = target.value.trim();
    if (key === "state") {
      index = target.selectedIndex;
      edge = 0;
      return refresh();
    }
    if (key === "transition") {
      edge = target.selectedIndex;
      return refresh();
    }
    edit((a, state, t) => {
      const clip = a.clips[activeClip];
      if (target.required && !value) throw Error("Enter a name.");
      switch (key) {
        case "stateName":
          return rename(a, state, value);
        case "initial":
          a.initial = value;
          break;
        case "crossfade":
          a.crossfade = Number(value);
          break;
        case "speed":
          state.speed = Number(value);
          break;
        case "nextState":
          state.next = value;
          break;
        case "rootMotion":
          state.root_motion = target.checked;
          break;
        case "motionX":
          clip.motion[0] = Number(value);
          break;
        case "motionY":
          clip.motion[1] = Number(value);
          break;
        case "playClip":
          state.clip = value;
          break;
        case "to":
          t.to = value;
          break;
        case "blend":
          t.blend = value ? Number(value) : -1;
          break;
        case "kind":
          if (value === "Variable")
            t.when = { kind: value, name: variables[0] ?? "speed", compare: "Greater", value: "0" };
          else if (value === "Trigger") t.when = { kind: value, name: t.to };
          else if (value === "Marker") t.when = { kind: value, name: markers[0] };
          else t.when = { kind: value };
          break;
        case "triggerName":
        case "variableName":
        case "markerName":
          t.when.name = value;
          break;
        case "compare":
          t.when.compare = value;
          break;
        case "threshold":
          t.when.value = value;
          break;
      }
    });
  };

  return (a, clipIndex, running, reset, draft, actor) => {
    if (!a) {
      blend(null);
      group.remove();
      return;
    }
    if (reset) {
      preferredClip = clipIndex;
      index = Math.max(
        0,
        a.states.findIndex((s) => s.clip === a.clips[clipIndex].name),
      );
      edge = 0;
    }
    if (!group.isConnected) fields.before(group);
    group.disabled = running;
    const states = a.states.map((s) => s.name);
    index = Math.min(index, Math.max(0, states.length - 1));
    const state = a.states[index];
    variables = [...new Set([...actor.variables, ...draft.project.globals].map((v) => v.name))];
    group.querySelector("datalist").replaceChildren(...variables.map((v) => new Option(v, v)));
    blend(state, a.clips, reset);
    group.querySelector("[data-empty]").hidden = !!state;
    f.state.hidden = f.deleteState.hidden = group.querySelector("[data-state]").hidden = !state;
    f.addState.disabled = states.length >= 16;
    f.addState.replaceChildren(icon("plus"), state ? "" : "Add state");
    if (!state) {
      activeClip = clipIndex;
      return;
    }
    activeClip = a.clips.findIndex((c) => c.name === state.clip);
    const clip = a.clips[activeClip];
    options(f.state, states, state.name);
    f.stateName.value = state.name;
    options(
      f.playClip,
      a.clips.map((c) => c.name),
      state.clip,
    );
    f.playClip.parentElement.hidden = !!state.blend;
    f.speed.value = state.speed;
    f.rootMotion.checked = state.root_motion;
    f.motionX.parentElement.hidden = f.motionY.parentElement.hidden =
      !state.root_motion || (!!a.rig && !state.blend);
    [f.motionX.value, f.motionY.value] = clip.motion;
    options(f.initial, [["Manual", ""], ...states], a.initial);
    f.crossfade.value = a.crossfade;
    f.nextState.parentElement.hidden = clip.loop_mode !== "Once" && !state.next;
    options(f.nextState, [["Stay here", ""], ...states], state.next);
    const transitions = state.transitions;
    f.addTransition.disabled = transitions.length >= 16;
    edge = Math.min(edge, Math.max(0, transitions.length - 1));
    const t = transitions[edge];
    group.querySelector("[data-transition]").hidden = f.deleteTransition.hidden = !t;
    f.earlier.hidden = f.later.hidden = transitions.length < 2;
    if (!t) return { activeClip, speed: state.speed, pin: state.root_motion };
    options(
      f.transition,
      transitions.map((item, i) => [summary(item, i), i]),
      edge,
    );
    f.transition.title = summary(t, edge);
    f.earlier.disabled = !edge;
    f.later.disabled = edge === transitions.length - 1;
    const { kind, name, compare, value } = t.when;
    f.kind.value = kind;
    const rig = a.rig && library(draft.project)[a.rig]?.rig;
    const sources = state.blend
      ? a.clips.filter((c) => state.blend.points.some((p) => p.clip === c.name))
      : [clip];
    markers = sources.flatMap((c) => markerNames(c, rig));
    f.kind.querySelector('[value="Marker"]').disabled = !markers.length;
    options(f.to, states, t.to);
    f.blend.value = t.blend < 0 ? "" : t.blend;
    f.blend.placeholder = "Default (" + a.crossfade + ")";
    f.markerName.parentElement.hidden = kind !== "Marker";
    f.triggerName.parentElement.hidden = kind !== "Trigger";
    f.variableName.parentElement.hidden =
      f.compare.parentElement.hidden =
      f.threshold.parentElement.hidden =
        kind !== "Variable";
    const hint = group.querySelector("[data-hint]");
    hint.textContent = transitions.length > 1 ? "The first matching transition runs." : "";
    if (kind === "Variable") {
      f.variableName.value = name;
      f.compare.value = compare;
      f.threshold.value = value;
      if (t.to === state.name)
        hint.textContent = "Choose another state. A variable cannot restart its own state.";
    } else if (kind === "Marker") {
      const names = new Set(markers);
      if (!names.has(name)) hint.textContent = "This clip has no matching marker. Set one in Clips.";
      options(f.markerName, [...names.add(name)], name);
    } else if (kind === "Trigger") {
      f.triggerName.value = name;
      if (!hint.textContent) hint.textContent = "Use the fire animation trigger block to switch states.";
    } else if (clip.loop_mode !== "Once")
      hint.textContent = "Set Repeat to Once in Clips so this clip can end.";
    hint.hidden = !hint.textContent;
    return { activeClip, speed: state.speed, pin: state.root_motion };
  };
}
