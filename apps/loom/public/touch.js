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
