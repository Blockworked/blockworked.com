import { touchFirst } from "./ui.js";

// Only the page receives the Play and Fullscreen gestures. Canvas clicks lock inside the frame.
export function hostedInput(scene, frame, channel, signal) {
  const stage = scene.closest(".play-stage") ?? scene;
  const locked = () => document.pointerLockElement === frame;
  const full = () => document.fullscreenElement === stage || stage.classList.contains("filled");
  let wanted = false,
    native = false,
    resume = false,
    menu = false,
    escaped = false,
    pending = false,
    raw = true,
    held = false,
    dropped = -Infinity,
    timer;
  function focus() {
    if (document.activeElement !== frame) frame.focus({ preventScroll: true });
    channel.postMessage("focus");
  }
  function hide() {
    clearTimeout(timer);
    stage.classList.remove("show-tools");
  }
  function reveal() {
    if (!full() || native || locked()) return;
    clearTimeout(timer);
    stage.classList.add("show-tools");
    timer = setTimeout(hide, 2500);
  }
  function changed() {
    pending = false;
    if (held && !locked()) dropped = Date.now();
    held = locked();
    if (menu && locked()) {
      document.exitPointerLock();
      return;
    }
    channel.postMessage({ captured: locked(), menu });
    if (locked()) {
      hide();
      focus();
    } else if (menu) hide();
    else if (!escaped && full() && !document.hasFocus()) resume = true;
    else if (!resume) reveal();
  }
  // Raw input skips the pointer warping that can make movement jump. Ask for it
  // second: a refused request still uses up the click.
  async function lock() {
    await frame.requestPointerLock();
    if (!raw || !locked()) return;
    try {
      await frame.requestPointerLock({ unadjustedMovement: true });
    } catch {
      raw = false;
    }
  }
  function capture() {
    if (!wanted || native || locked() || pending || signal.aborted || document.hidden) return;
    pending = true;
    lock().catch(changed);
  }
  stage.addEventListener("gamefullscreen", capture, { signal });
  stage.addEventListener(
    "fullscreenchange",
    () => {
      resume = false;
      hide();
      focus();
      // A finger can't hover over the edge to find the way out, so show it once.
      if (touchFirst()) reveal();
    },
    { signal },
  );
  function away() {
    if (!escaped && full() && !document.hasFocus() && (locked() || native)) resume = true;
  }
  function back() {
    if (!full() || !resume || !document.hasFocus() || document.hidden) return;
    focus();
    resume = false;
    capture();
  }
  // Browsers keep Ctrl+W for themselves, and games use both keys. Some drop
  // the mouse just before closing.
  window.addEventListener(
    "beforeunload",
    (event) => {
      if (native || locked() || Date.now() - dropped < 1000) event.preventDefault();
    },
    { signal },
  );
  window.addEventListener("blur", away, { signal });
  window.addEventListener("focus", back, { signal });
  document.addEventListener("visibilitychange", () => (document.hidden ? away() : back()), { signal });
  document.addEventListener("pointerlockchange", changed, { signal });
  document.addEventListener("pointerlockerror", changed, { signal });
  signal.addEventListener(
    "abort",
    () => {
      hide();
      stage.classList.remove("playing");
      if (locked()) document.exitPointerLock();
    },
    { once: true },
  );
  function forward(event) {
    if (!locked()) return;
    event.preventDefault();
    const { type, pointerId, button, buttons, movementX, movementY, deltaX, deltaY, deltaMode } = event;
    // The engine lets go of a held Shift or Ctrl when a mouse event says it is up.
    const { shiftKey, ctrlKey, altKey, metaKey } = event;
    const keys = { shiftKey, ctrlKey, altKey, metaKey };
    channel.postMessage({
      pointer: { type, pointerId, button, buttons, movementX, movementY, deltaX, deltaY, deltaMode, ...keys },
    });
  }
  for (const type of ["pointermove", "pointerdown", "pointerup", "wheel"])
    frame.addEventListener(type, forward, { signal, passive: false });
  frame.addEventListener("contextmenu", (event) => event.preventDefault(), { signal });
  return (message) => {
    switch (message) {
      case "started":
        stage.classList.add("playing");
        focus();
        break;
      case "unlock":
        menu = true;
        resume = wanted = native = false;
        if (locked()) document.exitPointerLock();
        hide();
        break;
      case "capture":
        menu = escaped = false;
        wanted = true;
        capture();
        break;
      case "captured":
        menu = escaped = false;
        native = wanted = true;
        hide();
        break;
      case "escape":
        escaped = true;
        resume = false;
        if (locked()) document.exitPointerLock();
        break;
      case "return":
        if (resume) back();
        break;
      case "lost":
        if (native) dropped = Date.now();
        native = false;
        resume = full() && !menu && !escaped;
        break;
      case "released":
        if (native) dropped = Date.now();
        native = false;
        if (!resume && !menu) reveal();
        break;
      case "tools":
        reveal();
        break;
    }
  };
}
