// Called once GPUI has opened the editor, after graphics initialization.
export function ready() {
  document.getElementById("status")?.remove();
  document.documentElement.dataset.editor = "ready";
  if (isStudio()) queueMicrotask(() => window.parent.loomWorkspace.connect(window.studio));
}

export function download(project) {
  if (isStudio()) return window.parent.loomWorkspace.download();
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([project], { type: "application/json" }));
  link.download = "Untitled.blockloom";
  try {
    link.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
}

// The same-origin workspace keeps account edits in memory. Standalone tabs
// continue to use their local draft, including the stale-tab check.
export function isStudio() {
  return window.parent !== window && Boolean(window.parent.loomWorkspace);
}
export function readDraft() {
  return isStudio() ? window.parent.loomWorkspace.readEditor() : localStorage.getItem("blockloom.draft.v1");
}
export function writeDraft(saved, action, limit) {
  if (isStudio()) window.parent.loomWorkspace.writeEditor(saved, action, limit);
  else localStorage.setItem("blockloom.draft.v1", saved);
}
export function openInspector(section) {
  // Let the GPUI click finish before updating the iframe layout.
  if (isStudio()) queueMicrotask(() => window.parent.loomWorkspace.inspect(section));
}
export function revealAsset(id) {
  if (isStudio()) queueMicrotask(() => window.parent.loomWorkspace.revealAsset(id));
}
export function openGame() {
  location.assign("/studio?view=game");
}
export function previewOnly() {
  return typeof document === "undefined" || !document.getElementById("status");
}

export function studioState(undo, redo, modal) {
  if (isStudio()) window.parent.loomWorkspace.state(undo, redo, modal);
}

export function studioDark() {
  return window.parent.document.documentElement.dataset.theme === "dark";
}

// Co-editing updates from this editor, for the studio's relay socket.
export function sendEdits(bytes) {
  if (isStudio()) window.parent.loomWorkspace.sendEdits(bytes);
}
