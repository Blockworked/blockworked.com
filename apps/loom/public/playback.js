import { createRenderer } from "./gpu.js";
import { mapSize } from "./sprites.js";
const component = (actor, name) => actor.components.find((c) => c.component === name);
export function sceneBounds(actors) {
  let left = Infinity,
    right = -Infinity,
    top = -Infinity,
    bottom = Infinity;
  for (const actor of actors) {
    if (component(actor, "Render")?.visible === false) continue;
    const {
      position: [x, y],
      scale,
      stretch = [1, 1],
      rotation,
    } = component(actor, "Place").placement;
    const { size: base, radius, tilemap } = component(actor, "Look").visual;
    const size = tilemap ? mapSize(tilemap) : base;
    const angle = (rotation[2] * Math.PI) / 180,
      c = Math.abs(Math.cos(angle)),
      s = Math.abs(Math.sin(angle));
    const sx = Math.abs(stretch[0] * scale) * (size ? size[0] / 2 : radius);
    const sy = Math.abs(stretch[1] * scale) * (size ? size[1] / 2 : radius);
    const w = sx * c + sy * s,
      h = sx * s + sy * c;
    left = Math.min(left, x - w);
    right = Math.max(right, x + w);
    bottom = Math.min(bottom, y - h);
    top = Math.max(top, y + h);
  }
  if (!Number.isFinite(left)) return { center: [0, 0], width: 960, height: 720 };
  return {
    center: [(left + right) / 2, (bottom + top) / 2],
    width: Math.max(1, right - left),
    height: Math.max(1, top - bottom),
  };
}

// Prepare one canvas per dimension for the device editor.
export async function prepareViews(canvas, project, signal, renderer) {
  const items = [];
  let active;
  function select(world) {
    if (active.mode === world.mode) return active;
    const next = items.find((item) => item.mode === world.mode);
    if (!next) throw new Error("Missing scene renderer. Reopen the project.");
    const focused = document.activeElement === active.canvas;
    active.canvas.replaceWith(next.canvas);
    active = next;
    if (focused) active.canvas.focus({ preventScroll: true });
    return active;
  }
  function destroy() {
    signal.removeEventListener("abort", destroy);
    if (renderer && active) select(items[0]);
    for (const item of items) if (item.renderer !== renderer) item.renderer.destroy();
    items.length = 0;
    active = null;
  }
  try {
    signal.throwIfAborted();
    const { world } = project;
    const other = project.scenes.find((s) => s.world.mode !== world.mode);
    const second = other && canvas.cloneNode();
    active = { canvas, mode: world.mode, renderer: renderer ?? (await createRenderer(canvas, world)) };
    items.push(active);
    signal.throwIfAborted();
    if (other) {
      items.push({
        canvas: second,
        mode: other.world.mode,
        renderer: await createRenderer(second, other.world),
      });
      signal.throwIfAborted();
    }
    signal.addEventListener("abort", destroy);
    return {
      select,
      items,
      destroy,
      get tracing() {
        return items.some((item) => item.renderer.tracing);
      },
    };
  } catch (error) {
    destroy();
    throw error;
  }
}
