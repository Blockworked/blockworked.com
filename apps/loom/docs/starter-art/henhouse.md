# Henhouse

Kenney made all the models in this starter and released them under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). Dates below are the original release dates. The license files identify the versions used.

| Pack | Released | Models and changes |
| --- | --- | --- |
| [Cube Pets](https://kenney.nl/assets/cube-pets) ([license](licenses/cube-pets.txt)) | March 13, 2026 | `animal-chick`, with the open eyes selected and the body scaled to fit the character controller |
| [Food Kit](https://kenney.nl/assets/food-kit) ([license](licenses/food-kit.txt)) | June 2, 2022 | `egg`, resized for the three collectible eggs |
| [Nature Kit](https://kenney.nl/assets/nature-kit) ([license](licenses/nature-kit.txt)) | April 29, 2020 | `tree_oak`, `cliff_block_rock` and `campfire_logs`, resized for the trees, ground, raised platforms and twig nests |
| [Fantasy Town Kit](https://kenney.nl/assets/fantasy-town-kit) ([license](licenses/fantasy-town-kit.txt)) | June 3, 2022 | `wall-wood-block`, `wall-wood-door` and `roof-gable`, rotated, scaled and combined into the coop |

The OBJ files were converted to Loom meshes in `src/henhouse.json`. The conversion kept the normals, removed duplicate faces and baked the material colors or colormap samples into vertex colors. The yard uses separate models and collision shapes in place of the voxel grid.
