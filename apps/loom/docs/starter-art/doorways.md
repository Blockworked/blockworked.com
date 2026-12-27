# Doorways

Kenney released the [Factory Kit](https://kenney.nl/assets/factory-kit) on February 14, 2023 under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). See the [included license](licenses/factory-kit.txt) for the pack version.

| Models | Changes |
| --- | --- |
| `conveyor`, `conveyor-long-part-middle` | Scaled and rotated for the track beds, rails and stops |
| `conveyor-bars-stripe`, `arrow` | Tiled the rollers along both tracks and pointed the arrows through the openings |
| `structure-yellow-short` | Resized and rotated to mark the doorway edges |
| `button-floor-square` | Turned the two buttons toward the crate and sized them to the moving paddles |
| `box-small` | Scaled the parcel to fit the original crate collider |

The OBJ files were converted to Loom meshes in `src/doorways.json`. The conversion kept the normals, removed duplicate faces and baked colormap samples into vertex colors.
