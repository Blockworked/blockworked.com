// Swatches are session tools. Only selected colors become project data.
export function mountPalette({ fields, getWasm, report }) {
  const details = document.createElement("details");
  details.className = "game-plugin";
  details.innerHTML = `
    <summary>Palette plugin</summary>
    <fieldset aria-label="Palette plugin">
      <input type="file" aria-label="Palette file" accept=".gpl" hidden>
      <button type="button" class="game-wide">Import GIMP palette</button>
      <small class="game-wide">Choose a .gpl file to color your scene.</small>
      <label class="game-wide" hidden>Apply to<select></select></label>
      <div class="game-wide palette-swatches"></div>
    </fieldset>`;
  fields.after(details);
  const panel = details.querySelector("fieldset"),
    upload = details.querySelector("input"),
    browse = details.querySelector("button"),
    target = details.querySelector("select");
  const label = details.querySelector("small"),
    swatches = details.querySelector("div");
  for (const [key, title] of Object.entries({
    color: "Selected actor",
    background: "Background",
    light_color: "Sun",
    ambient_color: "Ambient light",
  })) {
    if (fields.elements[key]) target.add(new Option(title, key));
  }
  const byColor = new Map();
  let highlighted;
  function highlight() {
    const value = fields.elements[target.value].value;
    if (value === highlighted) return;
    for (const button of byColor.get(highlighted) ?? []) {
      button.setAttribute("aria-pressed", "false");
      button.style.boxShadow = "";
    }
    for (const button of byColor.get(value) ?? []) {
      button.setAttribute("aria-pressed", "true");
      button.style.boxShadow = "inset 0 0 0 2px white, inset 0 0 0 3px black";
    }
    highlighted = value;
  }
  target.onchange = highlight;
  browse.onclick = () => upload.click();
  upload.onchange = () => {
    const file = upload.files[0];
    upload.value = "";
    if (file) loadPalette(file);
  };
  async function parsePalette(file) {
    // The asset tray stores decoded colors, without the original file or its metadata.
    if (Array.isArray(file?.colors)) {
      if (
        file.colors.length < 1 ||
        file.colors.length > 256 ||
        !file.colors.every((c) => typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c))
      )
        throw new Error("Invalid swatches: reimport the palette.");
      return { name: file.name, colors: file.colors.map((hex) => ({ hex: hex.toLowerCase() })) };
    }
    if ((file.size ?? file.length) > 128 * 1024)
      throw new Error("Palette too large: choose a .gpl file under 128 KiB.");
    const wasm = await getWasm();
    const text = typeof file === "string" ? file : await file.text();
    return JSON.parse(wasm.import_palette(text));
  }
  async function loadPalette(file) {
    if (browse.disabled || panel.disabled) return false;
    browse.disabled = true;
    try {
      const { name, colors } = await parsePalette(file);
      if (!panel.isConnected || panel.disabled) return false;
      const fragment = document.createDocumentFragment();
      byColor.clear();
      highlighted = null;
      for (const { hex, name } of colors) {
        const swatch = document.createElement("button");
        swatch.type = "button";
        if (!byColor.has(hex)) byColor.set(hex, []);
        byColor.get(hex).push(swatch);
        swatch.setAttribute("aria-pressed", "false");
        swatch.title = name ? name + " " + hex : hex;
        swatch.setAttribute("aria-label", swatch.title);
        swatch.style.backgroundColor = hex;
        swatch.onclick = () => {
          const input = fields.elements[target.value];
          if (target.selectedOptions[0].disabled || input.disabled || fields.disabled || input.value === hex)
            return;
          input.value = hex;
          input.dispatchEvent(new Event("change", { bubbles: true }));
        };
        fragment.append(swatch);
      }
      label.textContent = (name || "Palette") + " (" + colors.length + ")";
      label.style.overflowWrap = "anywhere";
      swatches.replaceChildren(fragment);
      target.parentElement.hidden = false;
      highlight();
      details.open = true;
      details.scrollIntoView({ block: "nearest" });
      report();
      return true;
    } catch (error) {
      report(error);
      return false;
    } finally {
      browse.disabled = false;
    }
  }
  function inspect(actor, running) {
    panel.disabled = running;
    const visual = actor.components.find((c) => c.component === "Look")?.visual;
    const unavailable =
      (!visual?.color && !visual?.tint) || actor.components.some((c) => c.component === "Terrain");
    if (unavailable && target.value === "color") target.value = "background";
    target.options[0].disabled = unavailable;
    highlight();
  }
  inspect.loadPalette = loadPalette;
  return inspect;
}
