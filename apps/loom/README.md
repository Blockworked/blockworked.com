# Blockloom on the web

[Loom](https://loom.blockworked.com/) combines
the catalog, account projects, the GPUI Code editor and an editable 2D or 3D
Game View. See [Cloudflare setup](docs/cloudflare.md) for deployment details.
Production runs from `master`. `loom.canary.blockworked.com` runs from `dev` with
its own accounts and projects, and also carries browser AI and the
[connected agents](docs/connected-agents.md) experiment.

## Playable builds from Blockloom

The [hosted Web build guide](docs/hosted-games.md) covers the shared WebGPU
player, scene downloads and desktop publishing. This format requires a
registered player. The Studio import and editing instructions below apply
to editable projects.

## Using Loom

- Select a project card in Discover or My projects to open its play page.
  Fullscreen keeps the same game session running. Edit opens Studio on
  your draft or your browser copy of a starter. Playing a starter from
  Discover always loads the original.
  Create lets guests open separate 2D and 3D browser drafts. Download a copy before
  clearing site data.
- Sign in on Community, then return to Loom. If the tab still shows
  Sign in, reload. Use My projects to upload a web export, or open a local
  draft and explicitly choose Save to account. Account drafts use Save.
  A newer server revision prevents stale writes. Download before reloading
  if a conflict occurs.
- Click the project title to make a new browser project, rename a local
  draft or open a recent copy. **Open from device** (Ctrl+O or Cmd+O)
  checks a downloaded `.blockloom` project on this device and opens a
  separate browser copy. **Download project** writes the current version
  to a file. Clearing site data removes browser copies.
- Choose **Try Lily Pad Launch** in the project menu to open an editable
  example in its own browser copy. Press **Play**, then Space to launch
  and R to return. You can also click the frog and the rocket. Stop the
  game and open either actor's artwork from the inspector.
- In Studio, **Create** adds drawings, models, actors and scenes. Use
  **Search commands** (Ctrl+K or Cmd+K) to find tools, including project
  actions that move out of the toolbar on smaller screens. Alt+1 through
  Alt+4 switch between Code, Game, Interface and Devices.
- Code and Game open side by side, or stacked on small screens. Click
  either tab to expand it and **Split** to bring both back. Drag the panel
  dividers or focus one and press the arrow keys. **Actors**, **Blocks**,
  **Inspector** and **Appearance** toggle panels. On phones, tap **Blocks**
  to open the palette and tap it again to see the full script. Studio remembers panel
  sizes and visibility in this browser. **Reset layout** restores defaults.
- Pick an actor in the tree or on the game canvas to edit its blocks and
  properties. Double-click an actor with an image or model in the tree
  or choose **Show in Assets** from its menu to find the file.
  Use **Add start block** on an empty canvas to begin a script.
  **Play** runs a temporary copy. Game expands the preview while Split
  keeps Code visible. **Pause** to step one frame at a time, **Resume**
  to continue and **Stop** to restore the scene and panels.
  Open **Run log** in the bottom bar to see messages and scene changes.
- Use the scene menu to add, copy, rename, open or delete scenes
  and set the starting scene. Each of the 16 possible scenes can independently
  be 2D or 3D. Choose **Scene type** under **Manage scenes** > **New scene**
  or create one in Assets. Copies keep their original dimension. Use **Switch
  scene** blocks to move between dimensions during play, including in Devices
  and multiplayer. The 2D runtime supports
  rectangles, circles, sprite sheets, tilemaps, keys, speech and Rapier physics.
  The web import format excludes external files and dynamic libraries.
- Interface uses Blockloom's native widget designer. Ctrl-click widgets or
  choose **Select multiple** to align or evenly space them. Set opacity,
  rotation and offsets in the inspector. Game and Devices
  show a passive preview of the layout. Widget actions and bindings do
  not execute. Devices simulates logical screen sizes and rotation.
  Use the desktop editor for Android installation and mirroring.
- In My projects, select Publish on a game and confirm Publish now. Anyone
  can immediately find it in Discover, play it and download its source.
  Apps use Submit for review and appear after a different reviewer approves.
  The Share link in My projects follows the latest approved revision.
  Publishing history has a fixed link for each release. Future saves stay
  private. Withdraw disables that release's link and the main link falls back
  to the newest remaining public revision.

## Assets and flipbooks

Choose **New drawing** or **New model** from Create or Assets. Draw a
sprite with the brush, lines and shapes, then select a shape to move it,
change its style or reorder it. Use **Polygon** (P) to place corners and
click the first corner or press Enter to close the shape. **Reshape** (A)
lets you drag points, add corners by clicking a polygon edge or remove
points with Alt-click. On touch screens, use **Finish** to close a polygon
and **Remove point** to drop a corner. Dragging a rectangle corner in
Reshape turns the rectangle into a polygon. **Draw on image** adds editable strokes
over an imported image. **Export SVG** downloads a vector copy and keeps
the drawing open. Imported backgrounds stay bitmaps in the SVG.
For 3D, combine up to 32 boxes, cylinders, spheres and cones in the model
builder. Use Orbit to check the shape from different angles and Move to
arrange the parts. Front, Side and Top let you align parts in one plane.
The builder edits parts saved by Blockloom. Other GLB and OBJ models
can still be imported and assigned to actors.

To design for a specific actor, open its inspector and choose **Draw for
actor** in 2D or **Build model for actor** in 3D. **Save and use** adds
the asset and puts it on that actor in one undo step.
If the actor's look changes during the edit, Studio saves your artwork
to Assets and leaves the newer look in place.

When starting from the toolbar, save to add the result to Assets.
Select it to edit it again, apply it to the selected actor or download
an editable PNG or GLB for the desktop
editor. You can also open the drawing or model from the actor's inspector.
Reopening and saving updates references across scenes. Undo in
Studio restores the previous asset and its references. Keep the original
file if you use another program that may strip embedded data. Images
resized on import and drawings with a background data URL over 3 MiB
import as flattened images.

Open **Assets** in the bottom bar. Drag the upper divider to resize the tray.
Drop files into it or use **Import**. Double-click a thumbnail, use
**Apply to actor** or drag it onto an actor in Game. Search matches names
and types. Reuse models and palettes across scenes. Actor materials copy
their current settings. Saved materials can stay linked across scenes, with
overrides on individual actors. The model and voxel tools also put in-use
meshes in the tray.

- Use **New folder** and drag assets onto folders, the back arrow or the
  root button. **Move to folder** works with the keyboard. Double-click a
  folder to open it. Search and type filters look across the entire project.
  Press F2 to rename the selection. Remove folders after emptying them.
  A project holds up to 64 imports and 64 folders.
- Use **New scene** or open the **Scenes** folder to switch scenes. Select
  an asset to preview it and follow a **Used by** link to its actor or rig.
  **Reimport** replaces an image, model or palette across scenes in one
  undo step. A replacement sheet must fit the existing grid. Animated
  models must retain the referenced clips and durations.
- **Review imports** compares up to 16 files you select with assets in the
  current folder by name and type. Update the changed files in one undo step.
- Import PNG, JPEG or WebP up to 32 MiB. Studio compresses large images
  losslessly in a worker. A single image can use 16,777,216 pixels (4096 ×
  4096), with up to 8192 along one edge. The image library can use 33,554,432
  pixels. The portable project, including all assets, must fit in 128 MiB.
  When an image won't fit, Studio offers a smaller copy and shows both sizes.
  Cancel to leave the project unchanged. The source file stays untouched.
- Preview and rename sounds in the tray, then use sound blocks in Play,
  Devices or a shared game. Import up to 10 seconds and 4 MiB of WAV, MP3,
  OGG or FLAC supported by the browser. Clips are stored as 22,050 Hz mono.
  Remote guests do not receive an audio stream.
- Use **Resume audio** if the browser pauses playback. A running game can
  resume a loop at its current position and skip expired one-shots. This
  needs the matching Preview and host builds. Older combinations use the
  six-field audio snapshot without a playhead.
- In 3D, fixed solid walls affect positional volume and pan when occlusion
  is enabled. Hearing rules can send a message to a guard and show a
  caption. **Hide captions** changes only this browser's preference.
  Captions and gameplay hearing still work at zero volume.
- Stop or retune sounds on one emitter without changing global copies.
  With strict emitters enabled, deleting the actor stops its sounds.
  With the setting off, Loom keeps playing the copies at global volume.
- In 2D or 3D, **set reverb to** applies a room preset to running sounds.
  The effects bus receives reverb by default. Imported scenes can pick
  which buses feed the room and adjust its mix, size, decay, damping and
  excursion. **Off** clears the tail. Changing scenes restores the next
  scene's settings. Use desktop Play for recorded room responses, sound
  zones, automatic underwater muffling and adaptive scores.
- **Rust script** opens a local text editor for .rs files with find, replace
  and line navigation. Save a file separately. Scripts stay out of project
  uploads and never compile or run on the site.
- On an image actor choose **Add clip**. Set columns and rows to evenly
  divide the sheet. Set the first cell, count, repeat mode and FPS. Select
  a frame for its marker and duration override. Click a thumbnail or use
  Left, Right, Home and End on the strip. The eye toggles the body outline.
  Previewing the clip leaves the running project alone.
- Duplicate a clip or add another to use a different part of the same sheet.
  Without states, the first clip plays automatically. In **States**, add a
  state for each action and pick its clip and speed. Set the initial state
  or leave it empty to start manually with **play animation**. Play checks
  the transitions in order each tick. The first matching marker, trigger,
  variable comparison or clip end takes effect. **After clip ends** is the
  fallback for a Once clip. Leave **Blend (s)** blank to use the default
  crossfade. Root motion applies the clip's X and Y travel per pass.
- A sprite supports 16 clips, 128 frames per clip, 16 states and 16 transitions
  per state. Renaming clips and states updates their links inside the inspector.
  Update names in scripts separately.
- Import Spine or DragonBones JSON and the matching loose images into the
  same tray folder. Use distinct filenames for each region. Double-click
  the skeleton to apply it to an actor. Select a clip, scrub its timeline
  or choose a skin in **Skeleton**. The native player solves bones, IK,
  keyed attachments and pose crossfades. Imported events appear in marker
  transitions. Covers use the setup pose.
  Use one armature, up to 128 bones, 64 slots, 16 skins and 16 animations
  of up to 60 seconds each. The stored rig can use 256 KiB. Use the desktop
  editor for mesh deformation and animation layers.
- In **States**, choose **One input** or **Two inputs** under **Blend space**.
  Set the variables and assign clips to up to 16 points. Drag **Preview X**
  and **Preview Y** to try the mix without editing the variables. Play reads
  motor values such as speed or the actor's variables. The player synchronizes
  clip phases and blends root travel. Skeletal poses use all active points.
  A sprite sheet draws the two highest-weight frames.
- For 3D import OBJ or GLB. GPL palettes work in either mode. Use
  **Load palette** or drag a palette to the inspector.
- Renaming, importing, removing and applying use the shared undo history.
  Replace an asset on its actors before removing it. Unused tray imports
  are part of the saved and published source. Remove private material first.

## Actors and input

In the actor inspector, add, copy, reorder and remove supported components.
Room entry events, conveyor motion and hurt volumes work with the 2D motor.
Room camera confinement and streaming still require desktop. Create a prefab
from one actor and place it from Assets in scenes of the same dimension.
Apply or revert individual overrides, or unpack to break the link. External
joint targets cannot be included.

Use two fingers to pan and zoom while editing. During play, touch blocks
read up to 16 contacts. On a touch screen, a game shows a stick and buttons for
the keys and actions its blocks read, with the pictures and labels set in
Blockloom. A game's own touch controls work too, and replace the automatic ones
they cover. Turn the automatic ones off on Blockloom's Input actions page.
Remote player seats send key input only, so online rooms show neither.

## 2D and 3D tilemaps

Select an image in **Assets** and choose **New tilemap**. In 2D the new
actor starts behind the others, with 32-pixel tiles. In 3D it starts as a
floor with one-metre tiles. Choose **Wall** or **Side wall** under
**Orientation**, or rotate the actor freely. With the Game canvas focused,
press **F** to face the selected map. Alt + drag orbits while painting.

Under **Map and sheet**, set sheet columns and rows to divide the image evenly.
Map columns and rows control the level size. Resizing keeps the overlapping
cells from the top left.

Choose a tile and drag in Game to paint. Right drag erases, Space + drag
pans and **Done** returns to moving actors. Undo reverses a whole stroke.
The brush menu also offers fill, line, rectangle, scatter and pick. Under
**Autotiles**, choose the start of a 16-cell Edge or 47-cell Blob strip
in desktop mask order. Painting that terrain updates adjoining cells.

- **Solid map** adds a static body. Set **Pass through** on decorative tiles.
  Rapier uses the desktop map's merged solid rectangles, rotated and
  scaled with the actor. In 3D these form a 0.2-metre thick surface at
  scale 1. In 2D, select **One-way** to let actors jump through from below.
- **Tile properties** assigns spawn, checkpoint, kill, ladder or water regions.
  For moving water, enter tile numbers such as `3, 4, 5, 4` and set FPS.
  Animations share the running game clock. **Tile at** and **Paint tile**
  use world coordinates and the zero-based block ID shown below the palette.
  An ID of -1 erases. Changes during Play reset on Stop.
- A scene holds up to 4,096 map cells. Each dimension can be up to 256.
  A sheet can contain up to 1,024 tiles. Room guests receive the current
  tile changes and animation clock in both dimensions. A 3D map is a flat
  grid in space. For volumetric blocks, use the voxel tools.

## 3D scenes

Desktop creators can publish the third-person starter from Blockloom.
In the web player, use WASD or the arrow keys to move, Space to jump,
Shift to sprint, drag to orbit and scroll to zoom. The character follows the
boulder with its head. On collision, the go-limp block switches control
to jointed Rapier bodies that hit the ground and other objects. The get-up
block blends back to animation where the character landed. Older releases
of this starter load the missing skin at playback without changing the save.

Desktop publishing converts local OBJ geometry and self-contained GLB files
under the project’s assets folder into web meshes. GLB supports one shared
skin and texture atlas per model, with linear or stepped animation curves.
Bake morph targets and cubic curves before exporting. OBJ carries triangle
geometry and vertex colors. External materials and textures are omitted.

Choose **Create**, then **Scene** and **3D**, or open the
[local 3D draft](https://loom.blockworked.com/studio?mode=3d).
The template uses metres, positive Y up and forward along negative Z.
The actor tree adds boxes, spheres, capsules and finite ground planes.

Choose **Edit** on any starter to open a separate copy with its blocks.
Try [Air hockey](https://loom.blockworked.com/?example=air-hockey)
or [Newton’s cradle](https://loom.blockworked.com/?example=cradle)
to see traced reflections. [Henhouse](https://loom.blockworked.com/?example=henhouse)
uses imported models and a character motor. Press L for headlights in
[Crossing](https://loom.blockworked.com/?example=crossing).
[Desk fan](https://loom.blockworked.com/?example=workshop) uses a
motorized hinge. [Marble run](https://loom.blockworked.com/?example=marble-run)
uses physics and gate triggers.

In [Doorways](https://loom.blockworked.com/?example=doorways&play=1),
press 2 to look from the hall into the shaft. Press D to send the crate
through and A to retract the hall paddle. Press 3 to look back, S to
return the crate and W to retract the shaft paddle. Press 1 for the
overview.

### Game controls

Open **Game** to arrange actors. On small screens the current tool opens
the tool list. **Controls** below the scene shows shortcuts for the current
dimension. **Appearance** opens the selected actor's properties. Use
**Jump to section** to reach physics, world settings and plugin tools.
**Pause** freezes a running preview, **Step** advances one simulation tick
and **Resume** continues. **Stop** returns to editing.

In 2D, drag an actor to move it or use the arrow keys to nudge it.
Hold Shift to nudge by 10 pixels. Choose **Rotate** and drag the ring,
or choose **Scale** and drag up to grow or down to shrink. **Snap**
uses 10 pixels, 15 degrees or 0.1 scale. Hold Ctrl to reverse snapping
for one drag. Drag the background to pan.

In 3D, use the handles on the selected actor or navigate with the mouse.

- Drag a solid along the ground. Shift-drag a solid to lift it. Ctrl-drag
  moves the ground. W, E and R select Move, Rotate and Scale. X toggles
  snapping. F frames the selection and G toggles the grid.
- Middle-drag or Space-drag to pan anywhere. Shift-drag pans over the ground
  or empty space. The Pan tool (H) also works with a single mouse button.
  Drag the background to orbit, Alt-drag over an object or choose Orbit (O).
- Scroll to zoom. Hold the right button to look around and fly with WASD.
  Q and E change height, Shift speeds up flight and scrolling changes speed.
  Escape cancels a drag. Navigation leaves actor transforms alone.
- **Set camera** saves the view. C previews the game camera. An actor camera
  can follow an actor or use first or third person. Gallery and chat covers
  approximate the starting scene with flat polygons and the saved world camera.

### Rendering and assets

- In Game or Appearance, choose Material to set metallic, roughness and
  emission or use a shader preset. **New graph** edits node wiring.
  **Import graph** reads JSON or the graph header from a desktop shader.
  Only the 17 supported node operations run. Shader source is discarded.
  Drag nodes and wire ports on the graph board. Studio checks cycles and
  validates WESL in a worker before export. Finish Bevy-specific shader
  checks on desktop. The renderer accepts up to 48 nodes per graph and
  512 expanded operations.
- Preview and bake normal maps from images, then use them on UV-mapped
  materials. Desktop v1 `.blockmaterial` import and export carry standalone
  PBR settings. External textures and graphs need separate setup.
- Use the environment director to animate time of day and weather. Edit up
  to 15 curves with 64 keys each and save up to 32 weather presets. Link
  environments across scenes and override individual settings. Rain and
  snow values are available to blocks without dedicated particle effects.
- Under **Cloud layers**, choose **Add cloud layer**, then **View sky** to
  paint coverage and flow. Each of four layers has its own paint mask.
  The browser approximates cloud shadows on a plane.
- Add up to eight point or spot lights. Up to two cast shadows in addition
  to the sun. Environment includes gradient skies, wind, height fog, exposure,
  tone mapping, bloom, grading and vignette. Sky lighting uses two hemispheres
  and reflections sample the gradient. Desktop tone mapping and ray tracing
  can produce different results.
- Select a plane and choose **Add terrain**. Sculpt, paint layers or cut
  holes. The renderer and Rapier read the same 129 by 129 grid. Desktop
  reads inline grids. Web import requires inline data for edited tiles.
  Four color layers and one grass layer with up to 10,000 blades are supported.
- **Import model** reads a self-contained OBJ or GLB up to 8 MiB. Meshes
  support up to 16,000 vertices, 24,000 triangles, one embedded color
  texture and sampled animation clips. Models default to box colliders. Mesh
  and graph records travel in the web project. Desktop file-based assets
  still need the original files.
- Select an animated GLB and choose **Animate from model**. The desktop
  animation code creates states for up to eight clips of up to 60 seconds
  each. Idle, walk and run clips form a speed blend when at least two
  match. A jump clip can transition on the motor's grounded reading.
  Set marker frames starting at 1. Root travel uses forward and up in 3D.
  The renderer blends sampled skinned vertex positions. Author the rig
  and its skin weights in your modeling tool.
- For a skinned GLB, choose **Animate from model**, then **Ragdoll physics**.
  Set the mass, radius, joint swing and get-up duration. Check **Simulated
  bones** to adjust the automatic selection. Use **Add R to fall and T to
  get up** to create two key scripts. Each skin supports up to 96 bones,
  four influences per vertex and 2–32 simulated bones. A scene supports
  up to 256 simulated bones. OBJ files contain no skeleton.
- The self-hosted Three.js bundle loads for 3D and uses WebGPU with a
  WebGL2 fallback. The isolated public player runs the block VM and
  Rapier in Wasm. Only the host simulates online rooms. Guests receive
  the scene, transforms, poses, camera, lighting and environment changes.
  Rooms limit a frame to 32 KiB. The host omits ragdoll transforms on frames that exceed this limit.
  The web player cannot run arbitrary plugin scripts.

## Physics in 2D and 3D

Game and the web player run Rapier at 60 fixed steps per second. Distances
are pixels in 2D and metres in 3D. In the **Physics** menu, choose a dynamic
body to fall or bounce, a static body for scenery or a kinematic body for
scripted motion. Enter a mass in kilograms or leave it blank to use density.
Triggers fire contact events without blocking movement. A static 2D body
can be a one-way platform.

Choose **Convert to colliders** on an existing body, or **Add collider**
on an actor with no body. Conversion is undoable. The 2D conversion uses
the default material (0.4 friction and no bounce). A trigger with no
explicit mass starts at 1 kg. Static 3D scenery uses a collider alone.

- Add up to eight colliders per actor and 128 per scene. Each can follow
  the appearance or use a separate shape, offset, rotation, layer, mask,
  trigger, material and query setting. Keep at least one enabled.
- 2D supports rectangles, circles, capsules, convex polygons, edges and
  chains. Enter a pair of coordinates per line, up to 64 points.
  List polygon points counterclockwise. 3D supports boxes, spheres and
  capsules. Terrain, voxels and tilemaps keep their own collision paths.
- Expand **Rigidbody** to adjust mass, damping, gravity, collision detection
  and axis locks. Mesh colliders, parented bodies, custom inertia, project
  physics materials and the full desktop solver settings remain unsupported.

Use **Cast ray**, **Cast ball**, **Overlap ball** or **Find closest** to
query the previous fixed step's colliders. Layers, masks, trigger preferences
and query visibility apply. Each preview keeps its own last hit per actor.
The browser allows up to 512 queries per step and 64 results per query.

### Character movement and joints

Select a solid actor in Game and enable **Character controller**. The
controller replaces its Body with a moving capsule. Set the slope, step
and collision options, then add editable arrow controls or enable the
character motor. Use WASD or the arrow keys, Space to jump, Shift to sprint
and C to crouch. In 2D, enable **Top-down movement** to move in both axes
without gravity. A motor can follow a player seat or script commands.
Remote players have arrows and jump. AI ownership, custom layer overrides
and host gamepad bindings are unavailable.

For objects with physics bodies, **Add joint** connects the selected actor
to another body or the world. The browser accepts up to eight constraints
per actor plus one legacy joint. Fixed, hinge, slider, spring, distance,
wheel and configurable joints work in both dimensions. Ball joints require
3D. Joint blocks read motion and force, set motors and react to breaks.

### Ray tracing and device support

In Game, turn on **Environment** > **Ray tracing** to trace reflections and
indirect light. Adjust bounce count, light samples and distance. Projects
that enable tracing in any scene or contain a tracing switch block show
a device check on the play page. WebGPU is required for tracing. Visitors
can turn it off before play. Software adapters default to standard lighting.
Without WebGPU the same project plays with the WebGL2 lighting path.

Primary surfaces use the existing renderer. Secondary rays traverse triangle
trees in a WebGPU shader. Rigid transforms update a small instance table.
Animated models refit their trees. Up to 65,536 triangles participate in
secondary visibility. Further meshes still draw in the primary view. The
shader limits traversal to 400 node visits per pixel, so complex scenes may
lose distant hits or finish fewer samples. Secondary rays sample vertex colors, GLB textures,
emission, the sun, sky and local lights with shadows. With at least two
light samples, Auto and Filter smooth indirect diffuse light using depth,
object boundaries and surface normals. None leaves the raw samples visible.
Desktop Solari, hardware ray queries, temporal denoising and full path
tracing remain desktop features.

### Built-in plugins

- In **Voxel plugin**, generate an 8, 16 or 32 cell wide world, then
  choose **Edit blocks** to paint, place or remove cells. Drag for a stroke.
  Escape cancels it. The ball tool builds or carves up to four cells in
  radius. Undo removes a whole stroke. Regenerating
  replaces the edits. Up to 512 edited cells per world and 65,536 total
  cells per scene are supported. Static bodies collide with occupied
  voxels. Dynamic models retain their box collider.
- In **Palette plugin**, import a local GIMP palette under 128 KiB and
  choose a swatch for a solid actor, background, sun or ambient color.
  Direct plugin imports last for the session. Tray imports save swatches.

Both plugins share their Rust implementation with desktop. The Wasm build
links them directly. Published projects carry validated data. They cannot
install native libraries, fetch plugins or execute uploaded plugin code.

## Online Penalty kicks

Open [Penalty kicks](https://loom.blockworked.com/?example=penalty-kicks)
and choose Play online. Sign in with a Blockworked account, then
copy the invite link. A friend with a different account opens it and chooses
Join room. Player 1 shoots first. Hold Left or Right while pressing Space to
pick a corner, or press Space alone to shoot down the middle. The other player
moves the keeper with Left and Right. After five shots the players swap.

It is an ordinary multiplayer project. Its blocks hold every rule, and it plays
in the same rooms as any published game. Choose **Edit** to read or change it.
Rooms close after three minutes idle or fifteen minutes in total. The invite
stays in the URL fragment when the browser fetches the page, so chat previews
show only the game.

## Make a multiplayer game

1. Select an actor in Studio, open **Multiplayer** and check **Allow online play**.
   Set the maximum number of players from 2 to 8, including the host.
2. Pick a player under **Add movement blocks** and apply. This inserts an
   editable WHEN STARTED stack with four key checks. Repeat for other actors.
3. Under **Test in Game View**, select a guest. Press Play and use the arrows
   and Space for player 1, and WASD and F for that guest. Other guest seats
   are connected and idle for this test. Choose **Host only** to play alone.
4. Use **Events → Multiplayer** to check keys, count players, check connections
   or respond when a player joins or leaves. A blank player field matches any
   guest. The host is always player 1.
5. Save to your account and publish the game from My projects. Open the
   release, choose **Play online**, and share one invite link with friends.
   Each player signs in separately and uses their own arrows and Space
   or the onscreen buttons. Play solo remains available.

Each guest keeps their player number through a disconnect. In games set for
three or more players, **Leave room** frees that guest's seat. Remaining
players keep their numbers. **End room** closes the room for everyone.
Existing two-player releases stay two-player until you change the limit
and publish an update. Either player can end a two-player room.

My projects shows one Share link to the latest public release. Find earlier
links and withdrawal controls under **Details → Publishing history**.

The host's isolated browser player runs the VM. Keep that tab active.
Reconnecting a guest keeps the host's game going. Reconnecting a host restarts
the game. The host can modify the state, so avoid using this for ranked scores.
Invites work only for the published revision. Edits and local previews never
open a room. To remove online access to an older release, withdraw it.

A playable Web build can be online too, with its own rules and longer rooms.
See [Hosted games](docs/hosted-games.md#online-rooms).

## Edit together

Sign in and choose **Share** in Studio. Studio copies a link. Anyone signed in
with it can edit the project with you, up to eight guests. The link opens a
separate copy in their browser, so it never replaces their own draft. Choose
**Share** again to copy the link, or **Stop sharing** to end it. When the host
stops, guests keep their copy. Undo and Redo affect only your own edits.
Projects with images, sounds or meshes can't be shared yet. Shared projects
expire after 30 minutes without edits or 12 hours in total.

## Local verification

Keep Blockloom and blockworked.com side by side. Cargo uses the pinned
Blockstitch revision. Install Node 24 or newer, Wrangler 4,
Chromium, the Rust 1.100 wasm32-unknown-unknown target and wasm-bindgen-cli
0.2.128. From this directory run:

```sh
npm --prefix ../community ci
npm --prefix ../community run pretest
npm ci
npm run build
npm test
wrangler deploy --dry-run -c wrangler.community.toml
npm run dev
```

For a second checkout, set `BLOCKLOOM_DIR` to the matching Blockloom
checkout before running `npm run build`. The build writes the editor
and its WebAssembly module into this checkout's `public` directory. The
hosted player's launcher also comes from there, for `stage-engine.mjs` and
the browser tests.

The default dev server opens the split studio on port 8796. The Community
tests start both Workers in temporary Miniflare instances with independent
databases and generated creator and reviewer sessions. They never need live
credentials or Cloudflare resources.

In a second terminal here, run `npm run test:browser` for software WebGL2,
or `LOOM_WEBGPU=1 npm run test:browser` for a hardware WebGPU check. Set
`CHROMIUM` for a different executable. Set `LOOM_HEADED=1` in a private
Wayland session to inspect the actual WebGPU presentation, and optionally
`LOOM_SCREENSHOT` and `LOOM_EXPORT` to save the edited frame and project.
The test creates a disposable profile on loopback port 8796. Set
`LOOM_TEST_PORT` for another local build. It also creates a custom block
with an input, drops a call, reloads, edits the definition, and checks undo
and redo. The WebGPU run checks the configured format against the browser
preference.

Run `LOOM_LARGE_PROJECT=1 node --test test-browser/large-model.test.js`
to exercise a roughly 127 MiB animated mesh on isolated local Workers.
The test edits and saves a second revision without uploading the mesh again,
then reads the published source as a guest.

For repeatable performance measurements run
`LOOM_WEBGPU=1 LOOM_PROFILE=1 npm run test:browser`. The profile measures
median and 95th percentile animation callback time and median WebGPU buffer
bytes per submitted frame. It covers pan, palette drag, zoomed-out pan,
112 separate stacks and a single script with 500 steps. Compare the same
browser, GPU and viewport with similar system load. These are CPU callback
timings through submission. GPU execution and presentation happen later.

The hardware test selects Vulkan and ANGLE Vulkan in Chromium. On the
NVIDIA test system, automatic graphics settings could select WebGPU but
give a blank capture and hang on reload. WebGL2 fallback applies when
initialization fails. Check visible frames as well as the adapter before
claiming support for a browser or driver. The bootstrap starts an adapter
request alongside the download because a cold probe can return null.
GPUI retains control of backend selection.

The build stages a self-hosted 3D renderer, generated glue and a gzipped module.
For audio changes, stage the matching browser VM. Run
`node --test test/audio*.test.js` for voice and room data, then
`node --test --test-concurrency=1 test-browser/audio*.test.js` for
Chromium playback. The worker negotiates `audioVersion: 2` for source
time and `roomVersion: 1` for per-voice room sends independently.
`node --test test-browser/audio-profile.js` measures the 32-loop
workshop's Preview and snapshot cost.

Use `npm run build:3d` after editing the renderer alone. Run
`LOOM_3D_WEBGPU=1 node --test test-browser/{assets,library,rig,bodies,tilemap,tilemap3d,scene3d,scenes,models,graph,navigation,terrain,starters,controller,joints,plugins,tracing}.test.js` for Chromium's
software Vulkan WebGPU path in addition to the WebGL2 browser suite. The loader
decompresses a binary stream and feeds Wasm directly to wasm-bindgen.
Keep the compressed file below the [Workers asset limit](https://developers.cloudflare.com/workers/platform/limits/).
Keep exports, test files and build caches outside `public/`. Check for
mixed versions of the module and glue before adding long-lived caching.

## Access and storage

The site Worker serves the gallery at `/`, the studio at `/studio`, and
the GPUI frame at `/code`. Opening a direct link to `/code` opens Studio
in Code view. Use `/code?standalone=1` to test the GPUI frame on its own.
The studio keeps account edits in memory.
The shared browser adapter loads and saves the selected actor and project.
The frame owns the shared Rust undo history. The Game surface commits edits
to that session without reloading Code. Interface changes update the scene
document through the same typed edits as the native designer.

Only session cookies go to the private Community identity RPC. The server
resolves the owner for every private read and mutation and checks the origin
and a per-session CSRF token on writes. Responses under `/api/` use no-store.
Large guest drafts use IndexedDB to store media separately from edits. Wait for
**Saved in this browser** before closing the tab. If storage fails, download
a copy before leaving. The authenticated API accepts up to 50 drafts per
account and **128 MiB per project**. The editor keeps compressed image data,
sound samples, mesh buffers and animation frames outside GPUI undo snapshots.
The remaining document, including scripts, scenes, terrain, small inline images
and metadata, can use 8 MiB. Downloads remain a single JSON `.blockloom` file.

Account projects above 8 MiB upload media in parts of up to 4 MiB. Only the
uploading account can send parts. The Worker checks the media against the
scene document before advancing the revision. A failed upload leaves the
last saved draft available. Studio can reuse the previous revision's media
for scene-only saves. R2 keys stay private. The Worker verifies SHA-256
checksums as it streams projects to authorized readers. D1 pins published
revisions and stores gallery covers. Daily cleanup processes up to 100
unreferenced objects older than a day. Media stays until its final reference
is collected, including references from earlier shared versions.

The saved project type determines the publication path. Both paths require
explicit source sharing consent and validate the pinned project and listing.
Only a game can use `/publish`. Its release records `system:game-publish` as
the decision maker and the publication time in `reviewed_at`. Older clients
using `/submit` for a game must reload and confirm publication. A creator
can publish the current revision of a game already pending review or withdraw
the request before sharing a newer revision. No existing submissions are
automatically made public.

An administrator can select Remove game on a public game page. This rejects
all currently public game revisions of that draft, including older links.
The private draft remains editable. This action does not ban the creator
or prevent publication of a new revision.

### Publication and retry API

- `POST /api/projects` accepts an optional JSON `requestId` UUID. Persist it
  with the exact request body before sending. An identical retry by the same
  owner returns the original `{id, revision: 1}` with HTTP 200, even for a
  sealed upload. A changed body or deleted draft returns 409. Receipts stay
  in D1 after deletion to prevent a delayed retry from recreating a draft.
- `GET /api/uploads/:id` returns `upload`, `expiresAt` in Unix milliseconds,
  sorted `parts` indexes and `details` entries with `index`, byte `size` and
  hex `sha256` of the compact JSON chunks array. Compare hashes before
  skipping parts. `DELETE` cancels an unfinished upload, releases its slot
  and returns `{"cancelled":true}`. Both routes return 404 for another owner,
  an expired upload or a sealed upload.
- `POST /api/projects/:id/publish` and `/submit` return `id`, `state` and
  `gameUrl` with HTTP 201. Repeating the same active release request with
  source consent returns HTTP 200. Stale revisions and attempts to revive
  rejected or withdrawn releases return 409.
- `/?game=<draft UUID>`, `/api/games/:id` and `/preview/game/:id.png` resolve
  the highest approved revision of that game or app. They return 404 when
  none is public. The UUID is public and grants no draft access.
  `/?share=<release UUID>` stays pinned, including in room invites.

## Shared player

Public share and starter links include Open Graph metadata in the initial
HTML. Their 960 × 540 PNG previews use the gallery cover, without loading
project source or running scripts. Draft links only get the generic site
preview. Removing a release disables its preview image, though chat services
may keep their own copies.

Shared project pages start the VM only when a viewer selects Play. A
sandboxed iframe with an opaque origin creates a dedicated worker. The
parent transfers trusted glue and Wasm fetched without credentials, then
sends validated project data through a private port. The frame's CSP denies
network connections. No user JavaScript, plugin or Wasm uploads are accepted.
Only one simulation frame runs at a time, with a two-second response limit.
The viewer draws bounded frame data with WebGPU or WebGL2. Stop disposes
the renderer and worker. The Chromium tests check storage and network
denial, speech escaping, cancellation and timeout recovery.

Before production, add a hard memory budget and consider a dedicated
player domain outside the account cookie scope. Expand device coverage,
add rate and storage limits across revisions, monitor the cleanup backlog,
and integrate reporting and account deletion with Community.
