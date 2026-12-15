# Blockloom on the web

This is the local host for the GPUI editor at the planned address
`loom.blockworked.com`. Wrangler serves static assets. There is no HTTP
API, session lookup, remote draft, public player or deploy workflow yet.
The schema and statements are for local development only.

## Local verification

Keep the three sibling checkouts. Install Node 24 or newer, Wrangler 4,
Chromium, the Rust 1.100 wasm32-unknown-unknown target and wasm-bindgen-cli
0.2.128. From this directory run:

```sh
npm ci
npm run build
npm test
wrangler deploy --dry-run
npm run dev
```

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

The build stages only generated glue and a gzipped module. The loader
decompresses a binary stream and feeds Wasm directly to wasm-bindgen.
Keep the compressed file below the [Workers asset limit](https://developers.cloudflare.com/workers/platform/limits/).
Keep exports, test files and build caches outside `public/`. Check for
mixed versions of the module and glue before adding long-lived caching.

## Hosting boundary

A separate static Worker keeps the editor independent from the Astro
Pages build and the Community Worker. Workers.dev and preview URLs are
off. The custom domain is commented out. Do not attach it until the zone
owner has verified DNS records, Workers routes, custom domains, redirects
and Pages assignments. The initial read-only check found no matching
Worker, route or custom domain. Public DNS returned NXDOMAIN. Wrangler's
OAuth scope could read the active zone but the DNS record API returned
403. Recheck immediately before provisioning. Test first on a separate
canary with separate data. There is no reason to run Community migrations
for the editor.

## Account and project integration

1. Add an internal service binding to Community for identity. Implement
   a narrow RPC there using `apps/community/src/auth.ts::currentUser`.
   Forward only the session cookies. Return the minimum account identity.
   Production already shares its HttpOnly session on blockworked.com.
   Keep canary isolated under canary.blockworked.com. Add the exact Loom
   origin to Community's configured `safeNext` targets before enabling
   sign-in redirects. Keep provider callbacks on Community. Never use a
   posted owner ID, an app bearer token or a second password store.
2. Add a Worker for same-origin account and draft endpoints. Validate
   Origin and CSRF tokens on mutations. Recheck account state on every
   private read and write. Use no-store responses and fail closed when
   identity is missing. Offer explicit import of a browser draft after
   sign-in. Never silently link a shared computer's local draft to a user.
3. Provision dedicated D1 and private R2 bindings. Validate project schema,
   decoded size, nesting, file count, canonical paths, allowed asset types
   and quotas before accepting uploads. Assign fresh server-side object keys.
   Store immutable bytes with checksums before advancing the draft revision.
   Bind the verified user ID in `src/projects.js`. Treat zero changed rows
   as stale or unauthorized. Collect orphan uploads after a grace period,
   retaining objects referenced by any submission.
4. Publish explicitly into a review queue. Community's current submission
   table accepts only macros and models. Loom's separate schema pins each
   submitted revision. Expose only approved metadata in discovery, with a
   game/app filter and a stable share URL per release. A later private save
   cannot change a share. Add reviewer authorization, reporting, takedown,
   account deletion, rate limits and cache invalidation before opening
   public access. Withdrawal applies to one release. Hide every release
   for a whole-project takedown.
5. Build a validated GamePack from reviewed data. Keep uploaded HTML,
   arbitrary script Wasm, native plugins and executables out of the editor
   and the first player. Serve a trusted player on a separate registrable
   domain outside the shared cookie scope. Use a restrictive CSP, no
   ambient credentials, and a [sandboxed iframe](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/iframe)
   with scripts only. Transfer approved bytes via a one-use MessageChannel
   to the intended frame. Disable network, popups, navigation, persistent
   storage and privileged APIs. Limit memory, VM steps and runtime. Test
   isolation and cancellation before accepting untrusted projects.
   Blockloom's existing Web player needs an in-memory save adapter for
   opaque origins and a restricted launch path without scripts or a server.
