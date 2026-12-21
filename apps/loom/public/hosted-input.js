// Only the page receives the Play and Fullscreen gestures. Canvas clicks lock inside the frame.
export function hostedInput(scene, frame, channel, signal) {
  const stage = scene.closest(".play-stage");
  const locked = () => document.pointerLockElement === frame;
  const full = () => document.fullscreenElement === stage;
  let wanted = false,
    native = false,
    resume = false,
    pending = false,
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
    channel.postMessage({ captured: locked() });
    if (locked()) {
      hide();
      focus();
    } else if (full() && !document.hasFocus()) resume = true;
    else if (!resume) reveal();
  }
  function capture() {
    if (!wanted || native || locked() || pending || signal.aborted || document.hidden) return;
    pending = true;
    try {
      frame.requestPointerLock()?.catch(changed);
    } catch {
      changed();
    }
  }
  stage.addEventListener("gamefullscreen", capture, { signal });
  stage.addEventListener(
    "fullscreenchange",
    () => {
      resume = false;
      hide();
      focus();
    },
    { signal },
  );
  function away() {
    if (full() && !document.hasFocus() && (locked() || native)) resume = true;
  }
  function back() {
    if (!full() || !resume || !document.hasFocus() || document.hidden) return;
    focus();
    resume = false;
    capture();
  }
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
    channel.postMessage({
      pointer: { type, pointerId, button, buttons, movementX, movementY, deltaX, deltaY, deltaMode },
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
      case "capture":
        wanted = true;
        capture();
        break;
      case "captured":
        native = wanted = true;
        hide();
        break;
      case "escape":
        resume = false;
        if (locked()) document.exitPointerLock();
        break;
      case "return":
        if (resume) back();
        break;
      case "lost":
        native = false;
        resume = full();
        break;
      case "released":
        native = false;
        if (!resume) reveal();
        break;
      case "tools":
        reveal();
        break;
    }
  };
}
