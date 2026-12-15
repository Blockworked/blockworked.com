export const signal = {
  skeleton: { spine: "3.8", images: "/ignored/on/import" },
  bones: [{ name: "root" }, { name: "arm", parent: "root", x: 0 }],
  slots: [{ name: "lamp", bone: "arm", attachment: "lens" }],
  skins: {
    default: { lamp: { lens: { width: 12, height: 12 } } },
    spare: { lamp: { lens: { width: 12, height: 12, x: 4 } } },
  },
  animations: {
    Left: {
      bones: {
        arm: {
          translate: [
            { time: 0, x: -5 },
            { time: 1, x: -5 },
          ],
        },
      },
    },
    Right: {
      bones: {
        arm: {
          translate: [
            { time: 0, x: 5 },
            { time: 1, x: 5 },
          ],
        },
      },
    },
    Swing: {
      events: [{ time: 0.25, name: "Midpoint" }],
      bones: {
        arm: {
          translate: [
            { time: 0, x: -6 },
            { time: 0.5, x: 6 },
            { time: 1, x: -6 },
          ],
        },
      },
    },
  },
};
