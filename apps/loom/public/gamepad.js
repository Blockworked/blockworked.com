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

// A game's `rumble gamepad`: JSON [strength 0..1, seconds], or [0, 0] to
// stop. Like desktop it reaches every connected pad; browsers play at most
// five seconds of one effect. Returns false for a malformed request.
export function padRumble(text, pads) {
  if (typeof text !== "string" || text.length > 100) return false;
  const rumble = JSON.parse(text);
  if (
    !Array.isArray(rumble) ||
    rumble.length !== 2 ||
    !rumble.every(Number.isFinite) ||
    rumble[0] < 0 ||
    rumble[0] > 1 ||
    rumble[1] < 0
  )
    return false;
  const [strength, seconds] = rumble;
  try {
    pads ??= navigator.getGamepads?.() ?? [];
  } catch {
    return true;
  }
  for (const pad of pads) {
    const motor = pad?.connected && pad.vibrationActuator;
    if (!motor) continue;
    const played =
      strength > 0 && seconds > 0
        ? motor.playEffect?.("dual-rumble", {
            duration: Math.min(5000, seconds * 1000),
            strongMagnitude: strength,
            weakMagnitude: strength,
          })
        : motor.reset?.();
    // A pad that can't rumble turns the effect down; the game plays on.
    Promise.resolve(played).catch(() => {});
  }
  return true;
}
