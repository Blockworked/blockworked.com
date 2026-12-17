// Speech bubbles drawn like the desktop's: the world's colors, text size,
// width, padding and offset, a 2 pixel border with 12 pixel corners, and a
// turned square for the tail that shares the bubble's colors.
const SHEET = `.loom-speech{position:absolute;width:max-content;box-sizing:border-box;overflow-wrap:anywhere;white-space:pre-wrap;text-align:center;line-height:1.2;border:2px solid var(--bubble-border);border-radius:12px;background:var(--bubble-background);color:var(--bubble-text);pointer-events:none}
.loom-speech::after{content:"";position:absolute;left:50%;bottom:-7px;width:12px;height:12px;box-sizing:border-box;background:var(--bubble-background);border:solid var(--bubble-border);border-width:0 2px 2px 0;transform:translateX(-50%) rotate(45deg)}`;

export function speechSheet() {
  const sheet = document.createElement("style");
  sheet.textContent = SHEET;
  return sheet;
}

// The inline style for one bubble, from a world's `speech_bubble`.
export function bubbleStyle(style) {
  const { background, border, text, font_size, max_width, padding, offset } =
    style;
  return [
    `--bubble-background:${background}`,
    `--bubble-border:${border}`,
    `--bubble-text:${text}`,
    `font-size:${Math.max(1, font_size)}px`,
    `max-width:min(${Math.max(40, max_width)}px,90%)`,
    `padding:${Math.max(0, padding[1])}px ${Math.max(0, padding[0])}px`,
    `transform:translate(calc(-50% + ${offset[0]}px),calc(-100% + ${offset[1]}px))`,
  ].join(";");
}
