import { element as el } from "./ui.js";

function groupAxes(fields, names, label) {
  const axes = el("div", "game-wide game-axes");
  axes.role = "group";
  axes.setAttribute("aria-label", label);
  const inputs = names.map((key) => fields.elements[key]);
  inputs[0].parentElement.before(axes);
  for (const [i, input] of inputs.entries()) {
    const field = input.parentElement;
    if (label !== "Position") {
      input.setAttribute("aria-label", field.firstChild.data);
      field.firstChild.data = "XYZ"[i];
    }
    axes.append(field);
  }
  axes.prepend(el("span", "game-wide", label));
}

export function sceneInspector(fields, threeD) {
  const pane = fields.parentElement;
  const title = pane.querySelector(".game-heading h2");
  const components = title.nextElementSibling;
  const jump = el("select", "game-jump");
  jump.setAttribute("aria-label", "Jump to section");
  jump.add(new Option("Jump to section…", ""));
  title.parentElement.append(jump);
  if (threeD) {
    groupAxes(fields, ["x", "y", "z"], "Position");
    groupAxes(fields, ["rx", "ry", "rotation"], "Rotation (°)");
    groupAxes(fields, ["sunX", "sunY", "sunZ"], "Sun direction");
    groupAxes(fields, ["gravityX", "gravityY", "gravityZ"], "Gravity");
    fields.elements.scale.parentElement.classList.add("game-wide");
  }

  let sections = new Map();
  function jumpTo(label) {
    const showComponents = label === "Components";
    if ((components.ariaExpanded === "true") !== showComponents) components.click();
    const target = showComponents ? pane.querySelector(".component-editor") : sections.get(label);
    if (!target) return;
    const details = target.matches("details") ? target : target.querySelector(":scope > details:only-child");
    if (details) details.open = true;
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "start", inline: "nearest" });
  }
  jump.onchange = () => {
    if (!jump.value) return;
    jumpTo(jump.value);
    jump.value = "";
  };

  function update(actor) {
    title.textContent = actor.name;
    title.title = actor.name;
    const body = fields.elements.body.parentElement;
    fields.querySelector(".game-physics").hidden = body.hidden && fields.querySelector(".body-editor").hidden;

    // Include plugin panels only while they apply to this actor.
    const items = new Map();
    for (const section of pane.children) {
      if (section.hidden || section.style.display === "none" || section.matches(".game-heading, .component-editor"))
        continue;
      const headings = section.querySelectorAll(":scope > .game-section, :scope > [data-scene-section]");
      if (headings.length) {
        for (const heading of headings)
          if (!heading.hidden) items.set(heading.dataset.sceneSection ?? heading.textContent, heading);
        continue;
      }
      const label = section.getAttribute("aria-label") ?? section.querySelector("summary")?.textContent;
      if (label) items.set(label, section);
    }
    sections = items;
    const labels = [...items.keys()];
    if (jump.length === labels.length + 1 && labels.every((label, i) => jump.options[i + 1].value === label)) return;
    jump.replaceChildren(jump.options[0], ...labels.map((label) => new Option(label, label)));
  }
  return { update, jumpTo, sections: () => ["Components", ...sections.keys()] };
}
