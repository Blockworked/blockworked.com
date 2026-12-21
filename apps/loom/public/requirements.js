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
  const reflections = document.createElement("input");
  reflections.type = "checkbox";
  const supported = item.project ? usesTracing(item.project) : item.reflections;
  reflections.disabled = !supported;
  if (!item.project || supported) {
    const lighting = document.createElement("label");
    const hint = document.createElement("span");
    lighting.append(reflections, "Screen-space ray tracing");
    hint.textContent = supported
      ? "Reflects objects visible on screen. Turn off for better performance."
      : "This build uses standard lighting. Ray tracing is unavailable.";
    box.append(lighting, hint);
  }
  item.graphics = {};
  preset.onchange = () => {
    item.graphics.preset = preset.value;
  };
  reflections.onchange = () => {
    item.graphics.reflections = reflections.checked ? "on" : "off";
  };
  return {
    box,
    lock(active) {
      preset.disabled = active;
      reflections.disabled = active || !supported;
    },
  };
}
