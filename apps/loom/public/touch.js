// Keep press order independent of browser pointer IDs. Reproject held fingers
// each frame because the camera can move without any pointer events.
export function hasOrbit(scene) {
  return scene?.actors.some((a) =>
    a.components.some((c) => c.component === "PlayerCamera" && c.player_camera.enabled),
  );
}

// Whether this device is one people touch, before anyone has.
export const touchScreen = () => matchMedia("(pointer: coarse)").matches;

// A finger turns the view through the core, which knows whose finger it is.
export function gameTouches(canvas, signal, active, orbiting = () => false) {
  let pointer,
    dx = 0,
    dy = 0,
    zoomBy = 0;
  function orbit() {
    if (!dx && !dy && !zoomBy) return;
    const change = [dx, dy, zoomBy];
    dx = dy = zoomBy = 0;
    return change;
  }
  // A held pointer lock turns the view with every mouse move, without a drag.
  const locked = () => canvas.ownerDocument?.pointerLockElement === canvas;
  on(canvas, "pointerdown", (e) => {
    if (e.pointerType === "touch" || !active() || !orbiting() || !e.isPrimary || e.button !== 0 || locked()) return;
    pointer = e;
    canvas.setPointerCapture(e.pointerId);
  });
  on(canvas, "pointermove", (e) => {
    if (locked() && e.pointerType === "mouse") {
      if (active() && orbiting()) {
        dx += e.movementX;
        dy += e.movementY;
      }
      return;
    }
    if (e.pointerId !== pointer?.pointerId || !active() || !orbiting()) return;
    dx += e.clientX - pointer.clientX;
    dy += e.clientY - pointer.clientY;
    pointer = e;
  });
  on(canvas, "lostpointercapture", (e) => {
    if (e.pointerId === pointer?.pointerId) pointer = undefined;
  });
  canvas.addEventListener(
    "wheel",
    (e) => {
      if (!active() || !orbiting() || e.ctrlKey) return;
      e.preventDefault();
      zoomBy -= Math.sign(e.deltaY);
    },
    { signal, passive: false },
  );
  const held = new Map();
  let started = false,
    dirty = false;
  function on(target, type, handler) {
    target.addEventListener(type, handler, { signal });
  }
  function clear() {
    pointer = undefined;
    dx = dy = zoomBy = 0;
    held.clear();
    started = null;
    dirty = true;
  }
  function move(event) {
    if (!held.has(event.pointerId)) return;
    held.set(event.pointerId, [event.clientX, event.clientY]);
  }
  on(canvas, "pointerdown", (event) => {
    if (event.pointerType !== "touch" || !active() || held.size >= 16) return;
    event.preventDefault();
    canvas.focus({ preventScroll: true });
    canvas.setPointerCapture(event.pointerId);
    held.set(event.pointerId, [event.clientX, event.clientY]);
    started = true;
  });
  on(canvas, "pointermove", move);
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
    on(canvas, type, (event) => {
      if (!held.delete(event.pointerId)) return;
      dirty = true;
      if (!held.size && type !== "pointerup") clear();
    });
  }
  on(canvas, "blur", clear);
  on(window, "blur", clear);
  on(document, "visibilitychange", () => {
    if (document.hidden) clear();
  });
  function sample(renderer, center, zoom) {
    if (!held.size && !dirty) return;
    const rect = canvas.getBoundingClientRect();
    const points = [];
    for (const [id, [x, y]] of held) {
      const position = renderer.groundPoint
        ? renderer.groundPoint(x, y)
        : [
            center[0] + (x - rect.left - rect.width / 2) / zoom,
            center[1] - (y - rect.top - rect.height / 2) / zoom,
          ];
      if (position?.every(Number.isFinite)) points.push({ id: id >>> 0, position });
    }
    const data = JSON.stringify([points, started]);
    started = dirty = false;
    return data;
  }
  return { clear, sample, orbit };
}

// Keep the world point under the initial midpoint between both fingers.
export function editorPinch(canvas, first, second, renderer, center, zoom) {
  const rect = canvas.getBoundingClientRect();
  const cx = rect.left + rect.width / 2,
    cy = rect.top + rect.height / 2;
  const pair = new Map([
    [first.pointerId, first],
    [second.pointerId, second],
  ]);
  const midpoint = () => {
    const [a, b] = pair.values();
    return {
      clientX: (a.clientX + b.clientX) / 2,
      clientY: (a.clientY + b.clientY) / 2,
      distance: Math.max(4, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)),
    };
  };
  const start = midpoint();
  const pan = renderer.gesture?.(start, "pan", true);
  const initial = pan ? renderer.camera().zoom : zoom;
  canvas.setPointerCapture(second.pointerId);
  return {
    has: (id) => pair.has(id),
    end() {
      for (const id of pair.keys()) {
        if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
      }
    },
    move(event) {
      pair.set(event.pointerId, event);
      const now = midpoint();
      const target = (initial * now.distance) / start.distance;
      if (pan) {
        renderer.zoom(target / renderer.camera().zoom);
        const factor = initial / renderer.camera().zoom;
        pan.move({ clientX: cx + (now.clientX - cx) * factor, clientY: cy + (now.clientY - cy) * factor });
        return;
      }
      const next = Math.min(20, Math.max(0.02, target));
      const x = center[0] + (start.clientX - cx) / zoom - (now.clientX - cx) / next;
      const y = center[1] - (start.clientY - cy) / zoom + (now.clientY - cy) / next;
      return { center: [x, y], zoom: next };
    },
  };
}
