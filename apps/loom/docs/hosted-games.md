# Playable Web builds

Blockloom's **Publish to Loom** dialog has two formats. An editable project opens
in Studio. **Use playable Web build** runs the desktop game's Web export in an
isolated frame. Use it for games with supported scripts, plugins and streamed
scenes. It requires WebGPU and an engine registered for that exact build.
Switching formats for an existing link requires publishing as a new game.

1. Choose **Use playable Web build** and **Check again**. The local exporter
   compiles the project. The compatibility request sends the player filename
   and size. No project assets leave the computer during this check.
2. Choose **Test privately** to upload a draft and open its private play link.
   Check the menu, scene switches, controls and loading behavior on the target device.
3. Review the files in the game's assets folder. A playable release exposes
   the packaged game data, compiled scripts and assets, including unused files.
   Keep secrets and private files out of the build. Confirm sharing and publish.
4. Save future revisions privately or publish an update to the same game link.
   In **My projects**, expand **Publishing history** to copy a fixed link or
   withdraw a revision. Withdrawal requires the signed-in browser. A game link
   follows the newest remaining public release.

The website runs one game per sandboxed frame. Browser editing and source
download are available only for compatible editable projects. Hosted games use
the registered player's Web capabilities. A project-specific engine plugin needs
a separately reviewed and registered player.

## Controls and replay

To choose a thumbnail, open the build under **My projects**, press **Play**
and choose **Set thumbnail**. Check the captured frame before confirming.
The image also appears on public links for that revision. Later uploads
start with a copy. Changing the new thumbnail leaves earlier links alone.

Choose **Graphics quality** and **Ray tracing** before Play. Compatible
3D games trace reflections and indirect light against scene geometry,
including objects outside the camera view. Open a game menu to use the
cursor. Closing the menu lets the game capture it again.

With **Ray tracing** checked, set **Lighting** to **Path tracing** for
direct and bounced light. Start at one path per pixel with **Filter**
denoising. More paths reduce noise and more bounces let light travel
farther through a scene. Both increase GPU work. **Game default** keeps
each scene's authored settings. **Hybrid** costs less. Stop the game to
change these options. They only change the in-memory launch copy.

To upgrade a reviewed build, stage the compatible player and launcher,
matching the game's engine plugins. Test each scene with tracing on and
off. Store the new player's `{file, bytes}` descriptor as JSON at
`engines/<original player.file>.<opening.file>.rays.json`. The override
applies to this exact pair. Removing it restores the exported player.
The original build, save identity and published revisions stay intact.
Stage the matching player and launcher together. For a full material
test, set `LOOM_TEST_RAY_GAME` to a trusted 3D export such as Belly Blast
and run `node --test test-browser/scene-rays.test.js`. The test installs
the upgrade in the local bucket only.

Play and Fullscreen focus the game. Switching back to a fullscreen game
restores mouse capture if it was active and the browser allows it. Press
Escape to release the mouse and click the game to capture it again. Move
the pointer to the top edge or tap there to see fullscreen controls.

A new tab or Alt+Tab also releases the mouse. The view then ignores the free
cursor and the game asks for a click. Browsers keep some shortcuts, such as
Ctrl+W and Ctrl+T, for themselves. Loom asks before the tab closes while the
game holds the mouse. In Chromium browsers, Loom's **Fullscreen** passes those
keys to the game. F11 and Firefox do not. Avoid Ctrl as a default key in a
game meant for the Web.

On a phone, **Play** and **Join room** also fill the screen and request
landscape when the browser supports it. iPhones only allow that for video,
so there the game covers the page instead. Tap the top edge to see **Exit
fullscreen** and **Stop**. A room's host chooses **Fullscreen** after
sharing the invite link. The player draws the touch controls itself: the
game's own, plus a stick and buttons for the other keys and actions its
blocks read. A player built before Blockloom had touch controls shows none,
so those games need a new player release.

Public game packs can stay in this browser across visits. Private preview
packs stay in memory for the current page only. Each reuse needs an online
access check for the requested revision and file. Retry downloads a fresh
copy. Blocking cache storage still allows play.

## Online rooms

A playable build can offer **Play online** when its project allows multiplayer
and one of its engine plugins calls `export_room!`. The export then lists
`online.players` in its manifest, from 2 to 8 seats. Nothing on Loom is written
for one game. The plugin's side is under **Engine plugins** in Blockloom's
`docs/architecture/plugins.md`.

Every seat runs the whole game. The host's messages reach every guest and a
guest's reach only the host, both as text Loom passes on unread. Loom owns the
rest: sign-in, invites, seats, disconnects, chat and limits. A game must check
everything it receives, because a guest can send anything.

| Limit | Value |
| --- | --- |
| Host message | 64 KiB |
| Guest message | 4 KiB |
| Messages per player | 30 a second |
| Chat line | 200 characters, one every half second |
| Room | 12 hours, or 3 minutes after the host leaves |

Chat goes through the same filter as the rest of the site and reaches everyone
in the same order, the sender included.

The host's browser keeps the room's save and each guest's keeps their own
progress, one per game and account. The page asks for a last save before
**End room** or **Leave room**. Reloading the host restarts from that save, and
guests start over with it. Solo saves stay separate.

## Browser saves

The game decides what to save. Use **Save variable** or the corresponding
script call for progress that should survive Stop and a browser restart.
The game can also use named slots, plugin storage and saved surfaces.
Players can choose **Clear saves** after stopping to erase this game's
progress in the current browser.

Loom stores saves in IndexedDB on this device. Signed-in players and guests
have separate records. Private previews use a separate record from releases.
A game's fixed links and latest release share saves, so keep the project ID,
variable names and actor IDs stable across updates. A new game link starts
fresh. Clearing site data or ending a private browser session can erase saves.
There is no cross-device sync.

The parent page selects the viewer and game before opening a private save
channel to the sandbox. It sends only that game's entries and accepts changes
to variable slots, plugin data and surfaces. Each record is limited to 512
entries and 4 MiB of UTF-8 keys and values. A rejected write leaves the last
committed data intact. Loom warns if storage is blocked, full or unavailable.
Older players without `connect_saves` only keep progress until Stop.

## Registering a player

Use only an operator-built, trusted Blockloom release. Stage its Web player
and export a small game with `streamScenes=true`. From this directory's
parent, run the following with a separate output directory.

```sh
node scripts/stage-engine.mjs "/path/to/Trusted (Web)" /tmp/loom-stage
```

The optional third argument is the matching Blockloom `blockloom-core/src`
directory. The script verifies the compressed player digest and assembles
the launcher from the matching source template and Loom bridge. It writes
two objects under `engines/`. Install both in the environment's private
`PROJECTS` R2 bucket at those exact keys before enabling that release.
The staging script only writes local files. Never register a player supplied
by a creator.

## Starter games

All starter links play through the same sandbox and player cache. The
Blockloom release job verifies the pack and launcher before updating
`engines/current.json` in the private bucket. Its contents are the `player`
object from the export's `scenes.json`. Local test sites need all three keys.
The website reads that selection at Play. A new release updates the whole
catalog without republishing each starter.

The browser builds the opening pack in memory from the single-scene starter.
The editable project and download retain their original components and meshes.
The opening pack includes a glTF file for each mesh and tint pair. The shared
Web player enables ray tracing for Air hockey and Newton's cradle by default.
A catalog entry can set `player_world` to adjust its world for this player.
Touch controls come from the player, so the page adds none.
Set `LOOM_TEST_RAY_BUILD` to a compatible WebGPU export and run
`node --test test-browser/scene-rays.test.js` to check off-camera reflections.
Run `node --test test-browser/example-player.test.js` with `LOOM_TEST_BUILD`
set to a trusted export to check every starter link.

## Transport and isolation

- The desktop grant or browser session can check a player at
  `POST /api/builds/check`. `POST /api/builds` reserves an owner-bound upload.
  Each `PUT /api/builds/{upload}/{filename}` sends an opening or scene pack
  as raw bytes. R2 checks SHA-256 before accepting the immutable object.
- The manifest is limited to 1 MiB, 128 later scenes and 16,384 deferred files.
  Each compressed part can be up to 96 MiB and the game upload up to 128 MiB.
  The player limits each expanded archive to 512 MiB.
- The existing draft and release tables pin the manifest and its parts.
  A conditional save checks revision, ownership and completeness. Public
  links resolve approved snapshots only. A private preview checks the owner
  and revision on every request. The existing cleanup job collects abandoned
  uploads and unreferenced objects. The engine is stored separately.
- The website keeps two engines and up to 256 MiB or 256 public game parts
  in separate caches. Only game files named by the
  manifest can cross the frame's private message channel. The opaque frame
  has no direct network or account storage access. The launcher verifies
  compressed hashes, rejects replacements for player code and loads compiled
  WebAssembly scripts inside the sandbox. A failed scene stays pending until
  Retry succeeds. Stop aborts outstanding requests.

## Local checks

The local harness uses disposable D1, R2 and identity bindings. Set
`LOOM_TEST_BUILD` to the absolute path of a trusted hosted export. Optionally
set `LOOM_TEST_SECOND` to a second export using the same player. Set `CHROMIUM`
to a WebGPU-capable Chromium executable if needed.

```sh
node scripts/build-3d.mjs --image-only
node --test test/hosted.test.js test-browser/hosted.test.js test-browser/save-storage.test.js
node scripts/test-hosted-desktop.mjs "$LOOM_TEST_BUILD"
```

The last command uses the sibling Blockloom checkout to exercise its Rust
publisher, two revisions and browser withdrawal against a local server.

For the saved-variable test, set `BLOCKLOOM_SHELL` to the absolute path of
the matching desktop shell and `BLOCKLOOM_PLAYERS` to its staged players
directory. `test-browser/hosted-touch.test.js` takes the same two and plays a
game's touch controls on a phone-sized page. Set `LOOM_SOFTWARE_GPU=1` if
headless Chromium leaves the game blank.
Run `node --test test-browser/hosted-saves.test.js`. This exports a
small game and checks progress across a real Chromium restart, updated and
fixed links, worker and direct simulation, separate profiles, blocked
storage and confirmed deletion.
