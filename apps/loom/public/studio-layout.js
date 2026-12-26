const key = "blockloom.studio.layout.v1";
const clamp = (n, min, max) => Math.max(min, Math.min(n, max));

// Never include project or account data in workspace preferences.
export function readLayout() {
  const prefs = {},
    sizes = {};
  try {
    const stored = JSON.parse(localStorage.getItem(key));
    for (const prop of ["actors", "inspector", "palette", "look", "preferActors"])
      if (typeof stored?.prefs?.[prop] === "boolean") prefs[prop] = stored.prefs[prop];
    for (const prop of ["actor", "palette", "split", "vertical", "tray"])
      if (Number.isFinite(stored?.sizes?.[prop])) sizes[prop] = stored.sizes[prop];
  } catch {
    // Storage may be unavailable in a private window.
  }
  return { prefs, sizes };
}

export function rememberLayout(prefs, sizes) {
  try {
    localStorage.setItem(key, JSON.stringify({ prefs, sizes }));
  } catch {
    // The current session's layout still works.
  }
}

// Keep the native iframe and Game in agreement about every panel edge.
export function workspaceLayout(view, width, height, prefs, sizes) {
  const both = view === "split";
  const showCode = both || view === "code";
  const showGame = both || view === "game";
  const editing = showCode || showGame;
  const stacked = both && width < 910;
  const sideBySide = both && !stacked;

  // Fold panels automatically. Even on a phone, an explicit toggle must work.
  const minCenter = sideBySide ? 650 : width >= 610 ? 370 : 80;
  const actorThreshold = sideBySide ? 1160 : showCode ? 800 : 640;
  const inspectorThreshold = both ? 1424 : showCode ? 1056 : 920;
  const wantActors = editing && (prefs.actors ?? width >= actorThreshold);
  const wantRight = editing && (prefs.inspector ?? width >= inspectorThreshold);
  const wantLook = showGame && (prefs.look ?? view === "game");
  const reserveRight = wantLook && (stacked || width < 610) ? 0 : 240;
  const canFitBoth = width >= minCenter + 208 + reserveRight;
  const right = wantRight && (!wantActors || canFitBoth || !prefs.preferActors);
  const look = right && wantLook;
  const room = width - (right ? reserveRight : 0);
  const actors =
    wantActors && room >= minCenter + 208
      ? clamp(sizes.actor ?? 224, 208, Math.min(480, room - minCenter))
      : 0;
  const center = Math.max(1, room - actors);
  // Keep room for a typical script beside the palette on laptop screens.
  const defaultCode = Math.max(Math.round(center * 0.56), Math.min(704, center - 326));
  const code = !showCode
    ? 0
    : sideBySide
      ? clamp(sizes.split ? Math.round(center * sizes.split) : defaultCode, 370, center - 262)
      : center;
  const maxPalette = Math.min(600, code - (code < 370 ? 120 : 180));
  const palette =
    maxPalette >= 190 && (prefs.palette ?? code >= 560)
      ? clamp(sizes.palette ?? Math.min(304, Math.round(code * 0.45)), 190, maxPalette)
      : 0;
  const top = stacked ? Math.round(height * clamp(sizes.vertical ?? 0.55, 0.25, 0.75)) : 0;
  return {
    actors,
    code,
    palette,
    inspector: right && !look,
    interface: view === "interface",
    look,
    editing,
    both,
    showCode,
    showGame,
    center,
    stacked,
    top,
    stageLeft: stacked ? 0 : actors + (sideBySide ? code + 6 : 0),
    stageRight: right && !look && !stacked ? 240 : 0,
  };
}
