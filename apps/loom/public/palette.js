// Swatches are session tools. Only a selected color becomes project data.
export function mountPalette({ fields, getWasm, report }) {
  const details = document.createElement("details");
  details.className = "game-plugin";
  details.innerHTML = `
    <summary>Palette plugin</summary>
    <fieldset aria-label="Palette plugin">
      <input type="file" aria-label="Palette file" accept=".gpl" hidden>
      <button type="button" class="game-wide">Import GIMP palette</button>
      <small class="game-wide">Choose a .gpl file to color actors.</small>
      <div class="game-wide palette-swatches"></div>
    </fieldset>`;
  fields.after(details);
  const panel = details.querySelector("fieldset"),
    upload = details.querySelector("input"),
    browse = details.querySelector("button");
  const label = details.querySelector("small"),
    swatches = details.querySelector("div");
  browse.onclick = () => upload.click();
  upload.onchange = async () => {
    const file = upload.files[0];
    upload.value = "";
    if (!file) return;
    browse.disabled = true;
    try {
      if (file.size > 128 * 1024) throw new Error("Palette too large: choose a .gpl file under 128 KiB.");
      const wasm = await getWasm();
      const { name, colors } = JSON.parse(wasm.import_palette(await file.text()));
      const fragment = document.createDocumentFragment();
      for (const { hex, name } of colors) {
        const swatch = document.createElement("button");
        swatch.type = "button";
        swatch.title = name ? name + " " + hex : hex;
        swatch.setAttribute("aria-label", swatch.title);
        swatch.style.backgroundColor = hex;
        swatch.onclick = () => {
          const input = fields.elements.color;
          if (input.disabled || fields.disabled) return;
          input.value = hex;
          input.dispatchEvent(new Event("change", { bubbles: true }));
        };
        fragment.append(swatch);
      }
      label.textContent = (name || "Palette") + " (" + colors.length + ")";
      label.style.overflowWrap = "anywhere";
      swatches.replaceChildren(fragment);
      report();
    } catch (error) {
      report(error);
    } finally {
      browse.disabled = false;
    }
  };
  return (actor, running) => {
    panel.disabled = running;
    details.hidden = actor.components.some((c) => c.component === "Terrain");
  };
}
