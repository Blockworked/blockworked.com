// A project can enable tracing at runtime, including in a later scene.
export function usesTracing(project) {
  return project.scenes.some(
    ({ world, actors }) =>
      world.mode === "ThreeD" &&
      (world.lighting.ray_tracing.enabled ||
        actors.some((a) => JSON.stringify([a.strands, a.block_defs]).includes('"type":"SetRayTracing"'))),
  );
}

export async function tracingSupport(gpu) {
  try {
    const adapter = await gpu?.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter || adapter.limits.maxTextureDimension2D < 1024) return "unavailable";
    return adapter.info?.isFallbackAdapter || adapter.isFallbackAdapter ? "software" : "hardware";
  } catch {
    return "unavailable";
  }
}

export function deviceRequirement(project, stage) {
  if (!usesTracing(project)) return;
  const box = document.createElement("div");
  box.className = "device-requirement";
  const label = document.createElement("label");
  const use = document.createElement("input");
  use.type = "checkbox";
  use.disabled = true;
  label.append(use, "Ray tracing");
  const status = document.createElement("span");
  status.setAttribute("role", "status");
  status.textContent = "Checking WebGPU support…";
  box.append(label, status);
  stage.dataset.tracing = "off";
  function setChoice() {
    stage.dataset.tracing = use.checked ? "on" : "off";
  }
  use.onchange = setChoice;
  tracingSupport(navigator.gpu).then((support) => {
    const available = support !== "unavailable";
    use.checked = support === "hardware";
    use.disabled = !available || !!stage.querySelector("canvas");
    setChoice();
    status.textContent = !available
      ? "Ray tracing requires WebGPU. This device will use standard lighting."
      : support === "software"
        ? "Software WebGPU detected. Hardware acceleration is recommended for ray tracing."
        : "WebGPU available. Turn off ray tracing for better performance.";
    const observe = new MutationObserver(() => {
      use.disabled = !available || !!stage.querySelector("canvas");
    });
    observe.observe(stage.querySelector(".player") ?? stage, { childList: true });
  });
  return box;
}

export function graphicsSettings(item) {
  const box = document.createElement("div");
  box.className = "device-requirement";
  const label = document.createElement("label");
  const preset = document.createElement("select");
  preset.add(new Option("Game default", ""));
  for (const level of ["Low", "Medium", "High", "Ultra"]) preset.add(new Option(level, level));
  label.append("Graphics quality", preset);
  box.append(label);
  const tracing = document.createElement("input");
  tracing.type = "checkbox";
  const supported = item.project ? usesTracing(item.project) : !!item.rayPlayer;
  tracing.checked = supported && !!item.project?.world.lighting.ray_tracing.enabled;
  item.graphics = {};
  const controls = [preset, tracing];
  if (supported) {
    const lighting = document.createElement("label");
    const hint = document.createElement("span");
    lighting.append(tracing, "Ray tracing");
    const options = document.createElement("div");
    const detail = document.createElement("div");
    function choice(parent, label, key, values) {
      const row = document.createElement("label");
      const control = document.createElement("select");
      for (const [value, name] of values) control.add(new Option(name, value));
      row.append(label, control);
      parent.append(row);
      controls.push(control);
      control.onchange = () => {
        item.graphics.rayTracing = "on";
        item.graphics[key] = ["paths", "bounces"].includes(key) ? Number(control.value) : control.value;
        update();
      };
      return control;
    }
    const mode = choice(options, "Lighting", "tracingMode", [
      ["", "Game default"],
      ["Hybrid", "Hybrid"],
      ["PathTraced", "Path tracing"],
    ]);
    const counts = (limit) => [
      ["", "Game default"],
      ...Array.from({ length: limit }, (_, i) => [i + 1, i + 1]),
    ];
    choice(detail, "Paths per pixel", "paths", counts(16));
    choice(detail, "Bounces", "bounces", counts(8));
    choice(detail, "Denoising", "denoiser", [
      ["", "Game default"],
      ["Filter", "Filter"],
      ["None", "Off"],
    ]);
    function update() {
      const path = (mode.value || item.project?.world.lighting.ray_tracing.mode) === "PathTraced";
      options.hidden = !tracing.checked;
      detail.hidden = !path;
      hint.textContent =
        tracing.checked && path
          ? "More paths and bounces can slow the game. Start with one path per pixel."
          : "Traces scene geometry for reflections and indirect light.";
    }
    options.append(detail);
    box.append(lighting, options, hint);
    tracing.onchange = () => {
      item.graphics.rayTracing = tracing.checked ? "on" : "off";
      update();
    };
    update();
  }
  preset.onchange = () => {
    item.graphics.preset = preset.value;
  };
  return {
    box,
    lock(active) {
      for (const control of controls) control.disabled = active;
    },
  };
}
