# Air hockey

Kenney released [Mini Arcade](https://kenney.nl/assets/mini-arcade) on
July 3, 2024, with additional credits to Fleur Keijsers and Guus Vermeulen.
Version 1.2, July 22, 2024, uses [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).
See the [pack license](licenses/mini-arcade.txt).

All model parts come from `air-hockey.glb` and its colormap.

- The playing surface and four rails are separated and scaled to the
  court. The overhead bar, underside and legs are omitted.
- The two mallets use the same mallet mesh, narrowed and lengthened to
  match the hit zones. Its vertex colors are neutralized for the blue
  and orange team tints from the pack palette.
- The puck is scaled to the original playing diameter. Flatter
  copies hold the six score lights. The domes use spherical light surfaces
  so the score blocks can switch their glow in both players.

The converted Studio meshes are compressed in `src/starter-objects/hockey.json`.
