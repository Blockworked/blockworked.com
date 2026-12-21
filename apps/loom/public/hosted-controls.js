import { button, element } from "./ui.js";

// Leave authored touch controls alone until the player opts into keyboard input.
export function touchKeys(scene, frame, channel, signal) {
  const stick = element("div", "move-stick", element("span", "", "WASD"));
  const actions = element("div", "action-keys");
  const pad = element("div", "touch-keys", stick, actions);
  pad.hidden = true;
  scene.append(pad);
  const toggle = button("Controls", "gamepad-2", () => {
    reset();
    pad.hidden = !pad.hidden;
    toggle.setAttribute("aria-pressed", String(!pad.hidden));
    frame.focus();
  });
  toggle.setAttribute("aria-pressed", "false");
  scene.parentElement.querySelector(".tools").firstElementChild.after(toggle);

  function key(code, down) {
    channel.postMessage({ code, down });
  }

  const release = [];
  function hold(target, move, end) {
    let pointer;
    function up(event) {
      if (pointer === undefined || (event && event.pointerId !== pointer)) return;
      pointer = undefined;
      end();
    }
    target.onpointerdown = (event) => {
      event.preventDefault();
      if (pointer !== undefined) return;
      frame.focus();
      pointer = event.pointerId;
      target.setPointerCapture(pointer);
      move(event);
    };
    target.onpointermove = (event) => {
      if (event.pointerId === pointer) move(event);
    };
    target.onlostpointercapture = target.onpointerup = target.onpointercancel = up;
    release.push(up);
  }

  let directions = [];
  function steer(x, y) {
    const next = [];
    if (Math.abs(x) > 0.3) next.push(x > 0 ? "KeyD" : "KeyA");
    if (Math.abs(y) > 0.3) next.push(y > 0 ? "KeyS" : "KeyW");
    for (const code of directions) if (!next.includes(code)) key(code, false);
    for (const code of next) if (!directions.includes(code)) key(code, true);
    directions = next;
    const scale = 50 / Math.max(1, Math.hypot(x, y));
    stick.firstChild.style.transform = "translate(" + x * scale + "%," + y * scale + "%)";
  }
  hold(
    stick,
    (event) => {
      const box = stick.getBoundingClientRect();
      const radius = box.width / 2;
      steer((event.clientX - box.left) / radius - 1, (event.clientY - box.top) / radius - 1);
    },
    () => steer(0, 0),
  );

  for (const [code, label] of Object.entries({
    KeyQ: "Q",
    KeyE: "E",
    KeyF: "F",
    Escape: "Esc",
    ShiftLeft: "Shift",
    Space: "Space",
  })) {
    const action = element("button", "", label);
    actions.append(action);
    hold(
      action,
      () => {
        if (action.classList.contains("held")) return;
        action.classList.add("held");
        key(code, true);
      },
      () => {
        action.classList.remove("held");
        key(code, false);
      },
    );
  }
  function reset() {
    for (const up of release) up();
  }
  window.addEventListener("blur", reset, { signal });
  document.addEventListener("visibilitychange", reset, { signal });
  signal.addEventListener(
    "abort",
    () => {
      toggle.remove();
      pad.remove();
    },
    { once: true },
  );
}
