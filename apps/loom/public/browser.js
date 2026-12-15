// Called once GPUI has opened the editor, after graphics initialization.
export function ready() {
  document.getElementById("status")?.remove();
  document.documentElement.dataset.editor = "ready";
}

export function download(project) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([project], { type: "application/json" }));
  link.download = "Untitled.blockloom";
  try {
    link.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
}
