import { icon } from "./icons.js";

// The preview reads local sliders. Play uses the same native weights with live
// variable values instead, so scrubbing never changes the saved project.
export function mountBlend(host, { edit, getWasm, preview }) {
  const group = document.createElement("div");
  group.className = "animation-grid";
  group.innerHTML = `
    <label class="game-wide">Blend space<select name="axes">
      <option value="0">Single clip</option><option value="1">One input</option><option value="2">Two inputs</option>
    </select></label>
    <div class="animation-grid" data-points>
      <label>X variable<input name="inputX" list="animation-vars" maxlength="150" required></label>
      <label>Y variable<input name="inputY" list="animation-vars" maxlength="150" required></label>
      <div class="game-wide animation-row">
        <select name="point" aria-label="Blend point"></select>
        <button name="addPoint" title="Add blend point" aria-label="Add blend point"></button>
        <button name="removePoint" title="Remove blend point" aria-label="Remove blend point"></button>
      </div>
      <label class="game-wide">Point clip<select name="pointClip"></select></label>
      <label>Point X<input name="pointX" type="number" min="-1000000" max="1000000" step="any" required></label>
      <label>Point Y<input name="pointY" type="number" min="-1000000" max="1000000" step="any" required></label>
      <label class="game-wide">Preview X<input type="range" step="any" name="previewX"></label>
      <label class="game-wide">Preview Y<input type="range" step="any" name="previewY"></label>
      <small class="game-wide" role="status"></small>
    </div>`;
  host.before(group);
  const f = Object.fromEntries([...group.querySelectorAll("[name]")].map((el) => [el.name, el]));
  const summary = group.querySelector("small");
  f.addPoint.append(icon("plus"));
  f.removePoint.append(icon("trash-2"));
  let index = 0,
    current,
    lastKey,
    generation = 0;
  f.addPoint.onclick = () =>
    edit(({ clips }, { blend }) => {
      index = blend.points.length;
      const next = clips.find((c) => !blend.points.some((p) => p.clip === c.name)) ?? clips[0];
      const x = Math.min(1e6, Math.max(...blend.points.map((p) => p.x)) + 1);
      blend.points.push({ clip: next.name, x, y: 0 });
    });
  f.removePoint.onclick = () => edit((_, { blend }) => blend.points.splice(index, 1));
  group.onchange = (e) => {
    e.stopPropagation();
    const input = e.target;
    if (!input.reportValidity() || input.type === "range") return;
    if (input === f.point) {
      index = input.selectedIndex;
      return showPoint();
    }
    edit(({ clips }, state) => {
      const value = input.value.trim();
      if (input.required && !value) throw Error("Enter a variable name.");
      if (input === f.axes) {
        if (!Number(value)) return delete state.blend;
        if (!state.blend) {
          const points = [{ clip: state.clip, x: 0, y: 0 }];
          const next = clips.find((c) => c.name !== state.clip);
          if (next) points.push({ clip: next.name, x: 1, y: 0 });
          state.blend = { x: "speed", y: "", points };
          index = 0;
        }
        state.blend.y = value === "2" ? "direction" : "";
        return;
      }
      const { blend } = state;
      const p = blend.points[index];
      if (input === f.inputX) blend.x = value;
      if (input === f.inputY) blend.y = value;
      if (input === f.pointX) p.x = Number(value);
      if (input === f.pointY) p.y = Number(value);
      if (input === f.pointClip) p.clip = value;
    });
  };

  function showPoint() {
    const { points } = current.space;
    index = Math.min(index, points.length - 1);
    f.point.selectedIndex = index;
    const point = points[index];
    f.pointX.value = point.x;
    f.pointY.value = point.y;
    f.pointClip.value = point.clip;
  }
  async function sample() {
    const job = ++generation;
    const { space, clips } = current;
    try {
      const wasm = await getWasm();
      if (job !== generation || !group.isConnected) return;
      const weights = JSON.parse(
        wasm.blend_weights(JSON.stringify(space), Number(f.previewX.value), Number(f.previewY.value)),
      );
      const mix = weights.map(([i, w]) => [clips.indexOf(space.points[i].clip), w]);
      summary.textContent = mix.map(([i, w]) => clips[i] + " " + Math.round(w * 100) + "%").join(", ");
      preview?.(mix);
    } catch {
      summary.textContent = "Preview unavailable. Reload the editor.";
    }
  }
  f.previewX.oninput = f.previewY.oninput = sample;
  return (state, clips, reset) => {
    generation++;
    const space = state?.blend;
    group.querySelector("[data-points]").hidden = !space;
    f.axes.value = !space ? "0" : space.y ? "2" : "1";
    if (!space) {
      current = null;
      return;
    }
    current = { space, clips: clips.map((c) => c.name) };
    const key = state.name + "|" + space.x + "|" + space.y;
    if (reset || key !== lastKey) index = 0;
    f.inputX.value = space.x;
    f.inputY.value = space.y;
    for (const input of [f.inputY, f.pointY, f.previewY]) input.parentElement.hidden = !space.y;
    f.addPoint.disabled = space.points.length >= 16;
    f.removePoint.disabled = space.points.length <= 1;
    f.point.replaceChildren(
      ...space.points.map(
        ({ clip, x, y }, i) => new Option(clip + " (" + x + (space.y ? ", " + y : "") + ")", i),
      ),
    );
    f.pointClip.replaceChildren(...current.clips.map((c) => new Option(c, c)));
    showPoint();
    for (const [axis, input] of [
      ["x", f.previewX],
      ["y", f.previewY],
    ]) {
      const values = space.points.map((p) => p[axis]);
      const value = reset || key !== lastKey ? 0 : +input.value;
      input.min = Math.min(...values);
      input.max = Math.max(...values);
      input.value = value;
      input.disabled = input.min === input.max;
    }
    lastKey = key;
    sample();
  };
}
