// The game supplies bounded text and stable event IDs. Display preferences stay local.
function readCaptions(json) {
  if (typeof json !== "string" || json.length > 8192) throw Error("Invalid captions: reload the game");
  const rows = JSON.parse(json);
  const ids = new Set();
  if (!Array.isArray(rows) || rows.length > 3) throw Error("Invalid captions: reload the game");
  for (const row of rows) {
    if (!row || !Number.isSafeInteger(row.id) || row.id < 0 || ids.has(row.id) ||
        typeof row.text !== "string" || [...row.text].length > 256)
      throw Error("Invalid caption: reload the game");
    ids.add(row.id);
  }
  return rows;
}

export function soundControls(stage, project, resume) {
  const focusGame = () => stage.querySelector("canvas[tabindex='0']:not([hidden])")?.focus({ preventScroll: true });
  const tools = document.createElement("div");
  tools.className = "sound-controls";
  for (const type of ["pointerdown", "click", "keydown"])
    tools.addEventListener(type, (event) => event.stopPropagation());
  const play = document.createElement("button");
  play.type = "button";
  play.textContent = "Resume audio";
  play.hidden = true;
  play.onclick = async () => {
    try {
      await resume();
    } catch {
      play.title = "Audio is blocked: allow sound in your browser and try again";
    }
  };
  tools.append(play);
  stage.append(tools);

  let log;
  const items = new Map();
  if (project.scenes?.some((s) => s.world.soundscape?.hearing?.some((cue) => cue.caption))) {
    log = document.createElement("div");
    log.className = "sound-captions";
    log.setAttribute("role", "log");
    log.setAttribute("aria-label", "Sound captions");
    log.setAttribute("aria-relevant", "additions text");
    const toggle = document.createElement("button");
    toggle.type = "button";
    const key = "loom.sound-captions";
    function show(on) {
      log.hidden = !on;
      toggle.textContent = on ? "Hide captions" : "Show captions";
    }
    let visible = true;
    try {
      visible = localStorage.getItem(key) !== "off";
    } catch {}
    show(visible);
    toggle.onclick = (event) => {
      show(log.hidden);
      if (event.detail) focusGame();
      try {
        localStorage.setItem(key, log.hidden ? "off" : "on");
      } catch {}
    };
    tools.append(toggle);
    stage.append(log);
  }

  return {
    resume(show) {
      if (play.hidden === !show) return;
      if (!show && document.activeElement === play) focusGame();
      play.hidden = !show;
    },
    captions(json) {
      if (!log || json == null) return;
      const rows = readCaptions(json);
      for (const [id, item] of items) {
        if (rows.some((row) => row.id === id)) continue;
        item.remove();
        items.delete(id);
      }
      for (const [order, { id, text }] of rows.entries()) {
        let item = items.get(id);
        if (!item) {
          item = document.createElement("span");
          item.dir = "auto";
          items.set(id, item);
          log.append(item);
        }
        if (item.textContent !== text) item.textContent = text;
        item.style.order = order;
      }
    },
    destroy() {
      tools.remove();
      log?.remove();
    },
  };
}
