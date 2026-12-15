import { library, unpack } from "./model-data.js";
import { animationOf, freeName, inUse, mountStates } from "./states.js";
import { icon } from "./icons.js";

export function spriteCanvas(item) {
  const source = document.createElement("canvas");
  source.width = item.width;
  source.height = item.height;
  source
    .getContext("2d")
    .putImageData(new ImageData(unpack(item.pixels, Uint8ClampedArray), item.width, item.height), 0, 0);
  return source;
}

function animationFor(image) {
  const sheet = { image, columns: 1, rows: 1, first: 0, count: 1 };
  const clip = {
    name: "Idle",
    frames: [],
    sheet,
    fps: 8,
    loop_mode: "Loop",
    durations: [],
    markers: [],
    motion: [0, 0],
    rig_animation: "",
    seconds: 0,
  };
  return {
    component: "Animation",
    animation: { clips: [clip], states: [], initial: "", crossfade: 0, rig: "", skin: "", slot_tints: [] },
  };
}

const look = (actor) => actor.components.find((c) => c.component === "Look").visual;

export function mountClips({ fields, change, selected, getDraft }) {
  const panel = document.createElement("fieldset");
  panel.setAttribute("aria-label", "Sprite sheet");
  panel.className = "sprite-panel";
  panel.innerHTML = `
    <div class="game-wide sprite-title"><strong>Sprite sheet</strong><button name="outline" title="Show collider" aria-label="Show collider" aria-pressed="false"></button></div>
    <canvas class="game-wide" width="400" height="206"></canvas>
    <button class="game-wide" name="create">Add clip</button>
    <button name="clips" aria-pressed="true">Clips</button>
    <button name="states" aria-pressed="false">States</button>
    <div class="game-wide animation-row clip-picker">
      <select name="activeClip" aria-label="Clip"></select>
      <button name="addClip" aria-label="Add clip" title="Add clip"></button>
      <button name="copyClip" aria-label="Duplicate clip" title="Duplicate clip"></button>
    </div>
    <div class="game-wide clip-strip" tabindex="0" role="group" aria-label="Clip frames"></div>
    <div class="game-wide clip-transport"><button name="preview" aria-label="Preview clip"></button><output></output><button name="remove" aria-label="Remove clip" title="Remove clip"></button></div>
    <label class="game-wide">Clip name<input name="clip" maxlength="150" required></label>
    <label>Columns<input type="number" name="columns" min="1" max="64" required></label>
    <label>Rows<input type="number" name="rows" min="1" max="64" required></label>
    <label>First cell<input type="number" name="first" min="1" required></label>
    <label>Frames<input type="number" name="count" min="1" max="128" required></label>
    <label>FPS<input type="number" name="fps" min="0.1" max="60" step="any" required></label>
    <label>Repeat<select name="loop_mode"><option>Loop</option><option>Once</option><option value="PingPong">Ping pong</option></select></label>
    <label>Marker<input name="marker" maxlength="64"></label>
    <label>Seconds<input type="number" name="duration" min="0.016" max="60" step="any" placeholder="Auto"></label>`;

  const f = panel.elements,
    strip = panel.querySelector(".clip-strip"),
    canvas = panel.querySelector("canvas");
  f.outline.append(icon("eye-off"));
  f.remove.append(icon("trash-2"));
  f.addClip.append(icon("plus"));
  f.copyClip.append(icon("copy"));
  const states = mountStates({ fields, change, selected, refresh });
  let current = 0,
    clipIndex = 0,
    editingStates = false,
    previewSpeed = 1,
    source,
    clip,
    timer,
    direction = 1,
    actorId,
    collider = false,
    visual;
  function stop() {
    clearTimeout(timer);
    timer = undefined;
    f.preview.replaceChildren(icon("play"));
    f.preview.setAttribute("aria-label", "Preview clip");
  }
  function draw(dest, i) {
    const { columns = 1, rows = 1, first = 0 } = clip?.sheet ?? {};
    const ctx = dest.getContext("2d"),
      w = source.width / columns,
      h = source.height / rows;
    const [width, height] = visual.size;
    const scale = Math.min((dest.width - 8) / width, (dest.height - 8) / height);
    const dx = width * scale,
      dy = height * scale,
      x = (dest.width - dx) / 2,
      y = (dest.height - dy) / 2;
    ctx.clearRect(0, 0, dest.width, dest.height);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(
      source,
      ((first + i) % columns) * w,
      Math.floor((first + i) / columns) * h,
      w,
      h,
      x,
      y,
      dx,
      dy,
    );
    if (collider && !f.outline.hidden) {
      ctx.strokeStyle = "#19d7a5";
      ctx.lineWidth = 3;
      ctx.strokeRect(x, y, dx, dy);
    }
  }
  function display(i) {
    current = i;
    draw(canvas, i);
    if (!clip) return;
    for (const [j, btn] of [...strip.children].entries()) btn.setAttribute("aria-pressed", String(i === j));
    const btn = strip.children[i];
    if (btn) {
      const delta = btn.getBoundingClientRect().left - strip.getBoundingClientRect().left;
      if (delta < 0) strip.scrollLeft += delta;
      else if (delta + btn.offsetWidth > strip.clientWidth)
        strip.scrollLeft += delta + btn.offsetWidth - strip.clientWidth;
    }
    panel.querySelector("output").value = i + 1 + " / " + clip.sheet.count;
    f.marker.value = clip.markers.find((m) => m.frame === i)?.name ?? "";
    f.duration.value = clip.durations[i] || "";
  }
  function thumbnails() {
    strip.replaceChildren();
    for (let i = 0; i < (clip?.sheet.count ?? 0); i++) {
      const b = document.createElement("button"),
        cell = document.createElement("canvas");
      cell.width = cell.height = 76;
      b.append(cell);
      draw(cell, i);
      b.setAttribute("aria-label", "Frame " + (i + 1));
      b.tabIndex = -1;
      const marker = clip.markers.find((m) => m.frame === i);
      if (marker) {
        b.dataset.marker = "";
        b.title = marker.name;
      }
      b.onclick = () => {
        stop();
        display(i);
        strip.focus({ preventScroll: true });
      };
      strip.append(b);
    }
    display(current);
  }
  strip.onkeydown = (e) => {
    const last = clip.sheet.count - 1;
    const frame = {
      ArrowLeft: Math.max(0, current - 1),
      ArrowRight: Math.min(last, current + 1),
      Home: 0,
      End: last,
    }[e.key];
    if (frame === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    stop();
    display(frame);
  };
  f.outline.onclick = () => {
    collider = !collider;
    f.outline.setAttribute("aria-pressed", String(collider));
    thumbnails();
  };
  f.preview.onclick = () => {
    if (timer) return stop();
    direction = 1;
    if (current === clip.sheet.count - 1) display(0);
    f.preview.replaceChildren(icon("pause"));
    f.preview.setAttribute("aria-label", "Pause clip");
    function step() {
      timer = setTimeout(
        () => {
          if (!panel.getClientRects().length) return stop();
          const last = clip.sheet.count - 1;
          if (current === last && clip.loop_mode === "Once") return stop();
          if (clip.loop_mode === "PingPong") {
            if (current === last) direction = -1;
            if (!current) direction = 1;
          }
          display((current + direction + last + 1) % (last + 1));
          step();
        },
        Math.min(2147483647, (1000 * (clip.durations[current] || 1 / clip.fps)) / previewSpeed),
      );
    }
    step();
  };
  f.create.onclick = () =>
    change((next) => {
      const a = selected(next);
      a.components.push(animationFor(look(a).path));
    });
  function refresh(reset = false) {
    inspect(selected(getDraft()), false, reset);
  }
  f.states.onclick = () => {
    editingStates = true;
    refresh(true);
  };
  f.clips.onclick = () => {
    editingStates = false;
    refresh();
  };
  function addClip(copy) {
    change((next) => {
      const { clips } = animationOf(selected(next));
      const base = clips[clipIndex];
      const added = copy ? structuredClone(base) : animationFor(base.sheet.image).animation.clips[0];
      added.name = freeName(clips, copy ? base.name : "Clip");
      if (!copy) {
        const { first, count, rows, columns } = base.sheet;
        added.sheet = { ...base.sheet, first: (first + count) % (rows * columns), count: 1 };
      }
      clipIndex = clips.length;
      current = 0;
      clips.push(added);
    });
  }
  f.addClip.onclick = () => addClip(false);
  f.copyClip.onclick = () => addClip(true);
  f.remove.onclick = () =>
    change((next) => {
      const a = selected(next);
      const { clips, states } = animationOf(a);
      const used = states.find((s) => s.clip === clips[clipIndex].name);
      if (used) throw Error("Clip in use: change the clip in state " + used.name + " first.");
      clips.splice(clipIndex, 1);
      current = 0;
      if (!clips.length) a.components = a.components.filter((c) => c.component !== "Animation");
    });
  panel.onkeydown = (e) => {
    if (e.key === "Enter" && e.target.tagName === "INPUT") e.target.blur();
  };
  panel.addEventListener("focusin", (e) => {
    if (e.target.matches("input,select")) stop();
  });
  panel.onchange = ({ target }) => {
    if (!target.reportValidity()) return;
    const value = target.value.trim(),
      key = target.name;
    if (key === "activeClip") {
      clipIndex = target.selectedIndex;
      current = 0;
      return refresh();
    }
    change((next) => {
      const a = selected(next),
        animation = animationOf(a),
        c = animation.clips[clipIndex],
        s = c.sheet;
      if (key === "clip") {
        if (!value || inUse(animation.clips, value, c)) throw Error("Choose a unique clip name.");
        for (const state of animation.states) if (state.clip === c.name) state.clip = value;
        c.name = value;
      } else if (key === "marker") {
        const old = c.markers.find((m) => m.frame === current)?.name;
        c.markers = c.markers.filter((m) => m.frame !== current);
        if (old && value && !c.markers.some((m) => m.name === old)) {
          for (const state of animation.states) {
            if (state.clip !== c.name) continue;
            for (const { when } of state.transitions)
              if (when.kind === "Marker" && when.name === old) when.name = value;
          }
        }
        if (value) c.markers.push({ frame: current, name: value });
      } else if (key === "duration") {
        while (c.durations.length <= current) c.durations.push(0);
        c.durations[current] = Number(value);
      } else if (key === "fps") c.fps = Number(value);
      else if (key === "loop_mode") c.loop_mode = value;
      else {
        s[key] = Number(value) - (key === "first" ? 1 : 0);
        if (source.width % s.columns || source.height % s.rows)
          throw Error("Choose rows and columns that divide the image evenly.");
        if (key === "columns" || key === "rows") {
          const image = look(a);
          image.size[0] = Math.max(
            0.001,
            Math.min(100000, (image.size[1] * source.width * s.rows) / (source.height * s.columns)),
          );
          s.first = 0;
          s.count = Math.min(128, s.columns * s.rows);
        }
        s.count = Math.min(s.count, s.columns * s.rows - s.first);
        c.markers = c.markers.filter((m) => m.frame < s.count);
        c.durations = c.durations.slice(0, s.count);
      }
    });
  };
  function inspect(actor, running, reset = false) {
    stop();
    visual = look(actor);
    const animation = animationOf(actor);
    if (actor.id !== actorId || !animation) {
      clipIndex = current = 0;
      editingStates = false;
    }
    if (!editingStates) states(null);

    if (visual.shape !== "Image") {
      panel.remove();
      return;
    }
    if (!panel.isConnected) fields.before(panel);
    panel.disabled = running;
    const previous = clipIndex;
    clipIndex = Math.min(clipIndex, (animation?.clips.length ?? 1) - 1);
    const state = editingStates ? states(animation, clipIndex, running, reset, getDraft(), actor) : null;
    clipIndex = state?.activeClip ?? clipIndex;
    previewSpeed = state?.speed ?? 1;
    f.preview.disabled = previewSpeed === 0;
    if (clipIndex !== previous) current = 0;
    clip = animation?.clips[clipIndex];
    panel.toggleAttribute("data-states", editingStates);
    f.clips.setAttribute("aria-pressed", String(!editingStates));
    f.states.setAttribute("aria-pressed", String(editingStates));
    f.clips.hidden = f.states.hidden = !clip;
    if (source?.dataset.id !== visual.path) {
      source = spriteCanvas(library(getDraft().project)[visual.path]);
      source.dataset.id = visual.path;
    }
    current = actor.id === actorId && clip ? Math.min(current, clip.sheet.count - 1) : 0;
    actorId = actor.id;
    f.outline.hidden = !actor.components.some((c) => c.component === "Body" && c.physics.body !== "None");
    f.create.hidden = !!clip;
    for (const item of panel.querySelectorAll("label,.clip-strip,.clip-transport,.clip-picker"))
      item.hidden = !clip;
    if (clip) {
      f.activeClip.replaceChildren(...animation.clips.map((c) => new Option(c.name, c.name)));
      f.activeClip.selectedIndex = clipIndex;
      f.addClip.disabled = f.copyClip.disabled = animation.clips.length >= 16;
      const s = clip.sheet;
      f.clip.value = clip.name;
      f.fps.value = clip.fps;
      f.loop_mode.value = clip.loop_mode;
      f.first.max = s.rows * s.columns;
      f.first.value = s.first + 1;
      f.count.max = Math.min(128, s.rows * s.columns - s.first);
      for (const k of ["columns", "rows", "count"]) f[k].value = s[k];
    }
    thumbnails();
  }
  return inspect;
}
