import { $, element as el } from "./ui.js";
import { icon } from "./icons.js";

export function mountTray(assets, tool) {
  const log = $("#run-log");
  const logToggle = $("#log-toggle");
  const lines = $("#log-lines");
  const files = $("#assets-toggle");
  const tray = $(".asset-tray");
  const clear = $("#clear-log");
  const selection = $("#selection");
  files.setAttribute("aria-controls", "project-assets");
  files.setAttribute("aria-keyshortcuts", "Control+Shift+a Meta+Shift+a");
  files.title = "Project assets";
  tray.id = "project-assets";
  logToggle.prepend(icon("terminal"));
  $("#close-log").append(icon("x"));
  $("#close-log").onclick = () => {
    showLog(false);
    logToggle.focus();
  };
  clear.onclick = () => {
    lines.replaceChildren();
    clear.disabled = true;
  };
  clear.disabled = true;
  logToggle.onclick = () => showLog(log.hidden);
  new MutationObserver(() => {
    if (!tray.hidden && !log.hidden) showLog(false);
  }).observe(tray, { attributes: true, attributeFilter: ["hidden"] });

  function showLog(on) {
    if (on && !tray.hidden) assets.display(false);
    log.hidden = !on;
    logToggle.setAttribute("aria-expanded", String(on));
    if (on) lines.scrollTop = lines.scrollHeight;
  }
  function record(line, status = false) {
    const follow = !log.hidden && lines.scrollHeight - lines.scrollTop <= lines.clientHeight + 8;
    lines.append(el("div", status ? "dim" : "", String(line).slice(0, 2048)));
    while (lines.childElementCount > 256) lines.firstElementChild.remove();
    clear.disabled = false;
    if (follow) lines.scrollTop = lines.scrollHeight;
  }

  function importFiles() {
    assets.display(true);
    tray.querySelector("[data-import]").click();
  }
  for (const [name, glyph, action] of [
    ["Draw", "paintbrush", () => assets.newArt()],
    ["Build model", "box", () => assets.newArt(true)],
    ["Import files", "file-up", importFiles],
  ]) {
    const button = tool(name, glyph, action, "#quick-assets");
    button.append(name);
    button.disabled = true;
  }

  return {
    record,
    importFiles,
    update(ready, editing, playing) {
      assets.update(ready, editing);
      files.hidden = !editing;
      $("#quick-assets").hidden = !editing;
      for (const button of $("#quick-assets").children) button.disabled = !ready || playing;
      tray.inert = playing;
    },
    select({ project, selected_actor }) {
      const actor = project.actors.find((actor) => actor.id === selected_actor);
      selection.textContent = actor ? "Selected actor: " + actor.name : "";
    },
  };
}
