import { icon } from "./icons.js";
import { element as el } from "./ui.js";
import { mapSize } from "./sprites.js";

const clamp = (n, low, high) => Math.max(low, Math.min(high, n));
const rounded = (n, step) => Math.round(Math.round(n / step) * step * 10000) / 10000;

// One uncommitted drag. Positive world rotation is counterclockwise.
export function flatDrag(mode, pose, x, y, zoom) {
  const [px, py] = pose.position;
  const u = (x - px) * zoom,
    v = (y - py) * zoom;
  let previous = Math.atan2(v, u),
    turns = 0;
  return (place, dx, dy, snap) => {
    if (mode === "rotate") {
      const angle = Math.atan2(v - dy, u + dx);
      let delta = angle - previous;
      if (delta > Math.PI) delta -= 2 * Math.PI;
      if (delta < -Math.PI) delta += 2 * Math.PI;
      turns += delta;
      previous = angle;
      // A drag from the very center has no initial direction.
      const degrees = Math.hypot(u, v) < 6 ? dx : (turns * 180) / Math.PI;
      place.rotation[2] = clamp(pose.rotation[2] + rounded(degrees, snap ? 15 : 0.01), -1e6, 1e6);
      return "Rotation " + place.rotation[2].toFixed(1) + "°";
    }
    if (mode === "scale") {
      const start = pose.scale || 0.01;
      const size = Math.abs(start) * 2 ** (-dy / 100);
      place.scale = Math.sign(start) * clamp(rounded(size, snap ? 0.1 : 0.0001), snap ? 0.1 : 0.01, 1000);
      return "Scale " + place.scale.toFixed(2);
    }
    const point = (n) => clamp(rounded(n, snap ? 10 : 0.01), -1e6, 1e6);
    place.position[0] = point(px + dx / zoom);
    place.position[1] = point(py - dy / zoom);
    return "X " + place.position[0] + "   Y " + place.position[1];
  };
}

export function flatHandles(stage) {
  const ring = el("div", "game-turn-ring");
  const size = el("div", "game-scale-grip", icon("move-up"), icon("move-down"));
  for (const handle of [ring, size]) {
    handle.hidden = true;
    handle.setAttribute("aria-hidden", "true");
    stage.append(handle);
  }
  let x, y, r;
  return {
    hit(left, top) {
      if (!ring.hidden) return Math.abs(Math.hypot(left - x, top - y) - r) <= 9;
      return !size.hidden && Math.abs(left - x - r) <= 14 && Math.abs(top - y) <= 25;
    },
    draw(actor, mode, center, zoom) {
      const hidden = !actor || actor.components.some((c) => c.component === "Render" && c.visible === false);
      ring.hidden = hidden || mode !== "rotate";
      size.hidden = hidden || mode !== "scale";
      if (ring.hidden && size.hidden) return;
      const pose = actor.components.find((c) => c.component === "Place").placement;
      const look = actor.components.find((c) => c.component === "Look").visual;
      const [sx, sy] = pose.stretch ?? [1, 1];
      const [w, h] = look.tilemap ? mapSize(look.tilemap) : (look.size ?? [look.radius * 2, look.radius * 2]);
      const radius = Math.max(Math.abs(w * sx), Math.abs(h * sy)) * Math.abs(pose.scale) * zoom / 2;
      x = stage.clientWidth / 2 + (pose.position[0] - center[0]) * zoom;
      y = stage.clientHeight / 2 - (pose.position[1] - center[1]) * zoom;
      r = clamp(radius + 16, 36, 110);
      if (!ring.hidden) {
        ring.style.left = x - r + "px";
        ring.style.top = y - r + "px";
        ring.style.width = ring.style.height = r * 2 + "px";
        ring.style.transform = "rotate(" + -pose.rotation[2] + "deg)";
      } else {
        size.style.left = x + r + "px";
        size.style.top = y + "px";
      }
    },
  };
}
