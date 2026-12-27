# Third-person character

The desktop sample uses [Animated Human by Quaternius](https://opengameart.org/content/animated-human-low-poly), published November 3, 2017 under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). Blockloom's `scripts/convert-human.py` converts the Blender file to `res/models/human.glb` with six animations. The character mesh and clothing texture ship with Blockloom.

Loom keeps three supporting files in `src/`.

- `third-person.json` records the desktop sample's input, camera, movement and animation settings. The project validator uses its animation layers and inverse kinematics settings. Controller and scene tests also use this preset.
- `scripts/bake-loom-human.mjs` extracts the head influences from the GLB into `human-head.json`. The renderer uses them in `model-geometry.js` to turn the head toward a target.
- The same script saves the imported skeleton as `human-skin.json`. The renderer exports it for `withLegacySkin` in `public/playback.js`, which restores the rig in a playback copy of older releases.

These files contain settings and rig data. Replacing the weights would break their correspondence to the vertices in existing projects.
