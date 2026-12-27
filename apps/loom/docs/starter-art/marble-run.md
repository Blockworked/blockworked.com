# Marble run

Kenney released [Marble Kit](https://kenney.nl/assets/marble-kit) on
August 8, 2022. The models come from version 2.0, May 22, 2024.
[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)
covers the [pack](licenses/marble-kit.txt).

- `marble-high` is the rolling ball. Studio uses an opaque finish
  and a sphere collider. The Web player uses the matching sphere surface
  for the ball so the color blocks can show a collision or a clear run.
  Imported glTF colors are fixed when that player loads.
- `straight-wide` is the table. The flat lane is wider to fit the original
  slalom. The end banks are crops of the same track edge.

Kenney released [Racing Kit](https://kenney.nl/assets/racing-kit) on
November 7, 2018. Version 2.0 uses [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).
See the [pack license](licenses/racing-kit.txt).

- `barrierWall` is scaled to the original three gate colliders.
- The arrow marking from `roadStraightArrow` is cropped and tinted for contrast.
- Two scaled `flagCheckers` mark the finish. The cloth uses the supplied
  checkers image, with triangles split at color changes for vertex coloring.

The GLB models and palette colors are stored as compressed Studio mesh
records in `src/starter-objects/marble.json`.
