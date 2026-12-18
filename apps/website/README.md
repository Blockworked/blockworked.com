# blockworked.com

Product site for [Blockwork](https://github.com/Blockworked/Blockwork), built with
[Astro](https://astro.build) and deployed to GitHub Pages. The live editor on the
home page is Blockwork's own Qt/QML editor, compiled to WebAssembly.

Run these commands from `apps/website`.

```bash
pnpm install
pnpm dev          # http://localhost:4321
pnpm build        # astro check && astro build -> dist/
```

The home page's live editor is built separately into `public/demo/` by
`qt-demo/build.sh`, which needs Qt for WebAssembly, Emscripten and Rust (see
below). Pages, styles and copy can be worked on without it: the editor's spot
then says the demo isn't built. `pnpm build` in CI fails if the changelog
can't be fetched; a local build renders a fallback instead.

## Deploying

From the repository root, run `./scripts/deploy.mjs plan canary` or
`./scripts/deploy.mjs deploy prod website` (see [deployment](../../docs/deployment.md)).

Website changes on `master` run the [website workflow](../../.github/workflows/website.yml),
which builds the site and publishes `dist/` to GitHub Pages. It can also be re-run by hand from the
Actions tab (useful after a Blockwork release, to refresh the changelog page).

One-time setup on GitHub:

1. **Settings → Pages → Build and deployment → Source: GitHub Actions.**
2. **Settings → Pages → Custom domain:** `blockworked.com` (also shipped as
   `public/CNAME`), then enable *Enforce HTTPS* once the certificate is issued.
3. At the DNS provider, point the apex domain at GitHub Pages: `A` records to
   `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153`
   (and optionally `www` as a `CNAME` to `<org>.github.io`).

## Layout

- `src/styles/theme.css` - the color, spacing and motion tokens (with their light
  theme) and base control styles the site's markup uses. `global.css` loads it into a cascade layer, so site styles
  win over its app-window globals (fixed-height body, bare `button` styling).
- `qt-demo/` - the home page editor: Blockwork's `EditorPage.qml` and
  blockstitch's QML components, built for the browser with Qt for WebAssembly.
  The QML comes straight from Blockwork, blockstitch and lucide-qt, through each
  repository's own CMake entry point (`blockstitch/cmake/BlockstitchQml.cmake`,
  `Blockwork/blockwork-qt/cmake/BlockworkEditorQml.cmake`), which read the same
  manifests the apps' Cargo builds use, so the page always shows the app's real
  editor and lists none of its files. `sources.env` pins the Blockwork commit
  and the Qt and Emscripten versions; `deps.sh` fetches it and the blockstitch
  and lucide-qt commits its `Cargo.lock` pins. The website-only files are:
  - `DemoBackend.qml` stands in for the Blockwork daemon. EditorPage's
    `invoke(...)` commands and AppBridge calls go to Blockwork's own editor core
    (the `blockwork-web` Rust library, linked in through `core.cpp`), so editing,
    undo and value previews behave as in the app. Nothing runs and nothing
    persists; buttons that need the app say so in a notice bar, and a command it
    doesn't know shows a "not supported" notice instead of doing nothing.
  - `DemoMain.qml` puts a window on each Qt screen: the editor, then the
    feature-card illustrations (`PreviewStage.qml`, drawn by blockstitch's real
    `InstructionBlock`; "snap" is the looping drag-and-snap one).
  - `shims/` replaces the desktop window chrome and the screen picker.
  - `PackView.qml` is the community site's pack viewer, served as
    `public/packview/` from the same build (`window.blockworkEntry = "PackView"`):
    a pack on blockstitch's own `BlockCanvas`, read-only, and the pack's blocks
    rendered palette-style to PNGs for the site's lists. The embedding page talks
    to it with postMessage (see `public/packview/index.html`); natively,
    `blockwork-demo --pack <file> [--render out.json] [--shot out.png]` does the same.
- `src/lib/home.ts` - the home page's script: when the editor starts, unlocking
  it, and the phone preview scale.
- `src/lib/qtDemo.ts` - starts the editor once the page scrolls near it. One Qt
  instance draws every live block on the page: each `[data-qt-screen]` element is
  a Qt screen, in the order `DemoMain.qml` expects. It also keeps Qt from taking
  focus (and scrolling the page) until the editor is clicked, and on phones has
  Qt draw the locked editor as a shrunk thumbnail of the desktop layout.
- `src/lib/site.ts` - the top nav links. community.blockworked.com
  ([the community app](../community)) shows the same header and footer and
  runs the same theme and cross-site fade scripts from its `src/site-nav.ts`, a
  copy of `SiteHeader.astro`, `SiteFooter.astro` and the scripts in `Base.astro`;
  change both together. The theme choice is shared through a `bw-theme` cookie
  on `blockworked.com`. Set `PUBLIC_COMMUNITY_URL` to point the Community link
  at a local `wrangler dev`.
- `src/components/Downloader.astro` - fetches the latest GitHub release in the
  browser and recommends a build for the visitor's OS/arch.
- `src/pages/[...lang]/changelog.astro` - rendered **at build time** from Blockwork's
  `CHANGELOG.md` on `master` (the notes stay in English in every language).
- Translations: pages read their text through `locale(Astro.url)`'s `t()`
  (plain, Astro escapes it), `th()` (HTML for `set:html`, with `{name}` values
  inserted as they are) and `tn()` (plural forms); browser scripts use `ct()`
  from `src/lib/client-i18n.ts`, and each page carries its language's copies of
  those strings. `pnpm i18n:extract` writes `locales/website.pot`, which
  Weblate (translate.blockworked.com, component `blockworked/website`) turns
  into `locales/<code>.po`; `pnpm build` fails while the template is out of
  date. A language is built once half its strings are translated: English
  stays at `/`, the others under `/<tag>/` (`/de/`, `/pt-br/`). The footer gets
  a language menu, and the choice goes in a `bw-lang` cookie that
  community.blockworked.com reads too; an English page sends a visitor without
  that cookie to their browser's best offered language.
- `src/assets/screenshots/` - drop `editor.png`, `recording.png`, `settings.png`
  here; missing ones render as placeholders.

## Building the editor

`qt-demo/build.sh` needs Qt for WebAssembly (single-threaded, so GitHub Pages can
serve it without cross-origin isolation headers), the Emscripten version that Qt
build wants, a desktop Qt of the same version for the host tools, and Rust with
the `wasm32-unknown-emscripten` target for the editor core:

The versions below are the ones in `qt-demo/sources.env`.

```bash
pip install aqtinstall
aqt install-qt all_os wasm 6.12.0 wasm_singlethread -O ~/Qt
git clone https://github.com/emscripten-core/emsdk.git ~/emsdk
~/emsdk/emsdk install 5.0.5 && ~/emsdk/emsdk activate 5.0.5
rustup target add wasm32-unknown-emscripten
```

```bash
QT_WASM=~/Qt/6.12.0/wasm_singlethread EMSDK=~/emsdk QT_HOST_PATH=/usr qt-demo/build.sh
```

`QT_HOST_PATH` is the desktop Qt (`/usr` for a system Qt 6.12). By default the
QML comes from `qt-demo/deps/`, which `deps.sh` fills at the pinned revisions;
set all of `BLOCKWORK_DIR`, `BLOCKSTITCH_DIR` and `LUCIDE_QT_DIR` to build from
your own checkouts (it warns when they differ from the pins). To move the page
to a newer editor, change `BLOCKWORK_REV` in `qt-demo/sources.env`; blockstitch
and lucide-qt follow that commit's `Cargo.lock`. The deploy workflow builds from
the pins, so editor changes reach the site only when the pin moves.

`QT_DESKTOP=~/Qt/6.12.0/gcc_64 qt-demo/check.sh` builds the page natively, loads
it offscreen and fails on any QML warning (a module or file the editor needs
that the build lacks) or on an editor command `DemoBackend.qml` neither handles
(`commands`) nor declares (`needsApp` for app-only actions, `unsupported` for
edits the demo can't do yet); the deploy workflow runs it before the WebAssembly
build. A new QML file EditorPage uses goes into Blockwork's
`blockwork-qt/qml/module.json`, not here.

**Dev-server CSS:** after editing a page's `<style>`, `astro dev` occasionally
keeps serving the previous version to the browser (the change appears for a
moment, then reverts). Restart `pnpm dev` if a style edit doesn't stick - the
production build is unaffected.

## License

[AGPL-3.0](LICENSE).
