// The first connected standard gamepad in the desktop's names, with stick Y
// up as on desktop, or null. The triggers' pull also reads as leftz and rightz.
const BUTTONS = [
  "south",
  "east",
  "west",
  "north",
  "lefttrigger",
  "righttrigger",
  "lefttrigger2",
  "righttrigger2",
  "select",
  "start",
  "leftthumb",
  "rightthumb",
  "dpadup",
  "dpaddown",
  "dpadleft",
  "dpadright",
  "mode",
];

export function padSample(pads) {
  try {
    pads ??= navigator.getGamepads?.() ?? [];
  } catch {
    // A frame without gamepad permission reads as none connected.
    return null;
  }
  const pad = [...pads].find((p) => p?.connected && p.mapping === "standard");
  if (!pad) return null;
  const finite = (v) => (Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0);
  const axis = (i, sign = 1) => finite(Number(pad.axes[i] ?? 0) * sign);
  const pull = (i) => finite(Number(pad.buttons[i]?.value ?? 0));
  return {
    axes: {
      leftstickx: axis(0),
      leftsticky: axis(1, -1),
      rightstickx: axis(2),
      rightsticky: axis(3, -1),
      leftz: pull(6),
      rightz: pull(7),
    },
    buttons: BUTTONS.filter((_, i) => pad.buttons[i]?.pressed === true),
  };
}
