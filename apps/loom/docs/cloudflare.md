# Blockloom Community canary

The public canary address is `https://loom.canary.blockworked.com`. Run commands from
`apps/loom`. The standalone editor and local development configs have no canary
bindings. No workflow deploys this directory on push. For routine canary
updates, run `./scripts/deploy.mjs deploy canary loom` from the repository root
(see [deployment](../../../docs/deployment.md)); it builds the editor, runs the
asset and Cloudflare checks, applies pending D1 migrations, and deploys the
identity bridge then the site Worker.

| Purpose | Canary resource |
| --- | --- |
| HTTP and static assets | `blockloom-community-canary`, configured by `wrangler.canary.toml` |
| Project metadata | D1 `blockloom-projects-canary`, binding `DB` |
| Private project bytes | R2 `blockloom-projects-canary`, binding `PROJECTS` |
| Multiplayer rooms | SQLite Durable Object `PenaltyRoom` on the site Worker, binding `ROOMS` |
| Co-editing rooms | SQLite Durable Object `EditRoom` on the site Worker, binding `EDITS` |
| Room creation and join attempts | Worker rate limiter `ROOM_LIMIT`, separate keys per account and operation |
| Account RPC | `blockloom-identity-canary#LoomIdentity`, binding `ACCOUNT` |
| Existing sign-in UI | `https://community.canary.blockworked.com` |

The private bridge re-exports Community's session lookup. The only data binding
is the existing Community canary D1. The lookup performs reads only. D1 bindings
can technically write, so review any changes to this method before rollout.
Never run migrations against the bridge config. There are no routes, previews,
workers.dev hostname, mail handler or scheduled jobs on the bridge. Neither Worker
needs a copy of sign-in secrets.

Use a separate canary account and test projects. The parent domain cookie may
arrive alongside the canary cookie. The lookup matches only the canary session
table. If signing in leaves you at Community, return to Loom and reload. Automatic
return and cross-host sign-out require the updated Community canary with its
exact Loom origin configured. Once Community itself exports the RPC, the extra
bridge can be retired after switching the service binding, updating preflight
and testing sign-in on the direct binding.

## Match hosting

The site's `v1-penalty-rooms` migration adds the Durable Object class.
Keep its migration history on subsequent deployments. This uses the site
Worker's existing origin and requires no D1 schema changes. Use
`wrangler deploy --dry-run -c wrangler.canary.toml` and check both room
bindings before updating the canary. Live matches can incur usage charges.

The Worker authenticates both creation and WebSocket upgrades through
the account bridge and checks the request origin and session token.
The binding allows 12 attempts per minute per operation and account at
each location. Treat the invite URL, socket path and WebSocket protocol
headers as sensitive. Avoid logging them. Rooms store hashed account IDs
and game state, and use socket attachments for connected display names.
Idle rooms can hibernate. A room alarm clears expired state.

Creator games use the same room binding with a published game ID on creation
and every upgrade. The site checks the immutable release and the project's
multiplayer switch. Withdrawal blocks new joins and the room rechecks the
release every minute. The host runs the VM in the existing network-isolated
player. Each guest sends only arrow and Space inputs. The room tags each input with
the assigned seat and sends it to the host. The host returns a
bounded list of transforms, colors, visibility and short speech bubbles
in the release's actor order. The room relays each frame to all connected
guests, rejects other message types, caps each peer at 30 messages per
second and stores no scene frames.

Run `npm test` and `npm run test:browser` for the simulation, admission
checks and a complete two-browser round on isolated local Workers.
The tests cover eight authenticated sockets, overflow, reconnects and
published games with two, three and eight browsers. For live verification, use separate canary
accounts and check that each actor moves on all devices.

## Verification

Install the dependencies of both apps, compile Community translations and build
the editor as described in the app README. Use a current Wrangler 4 login scoped
to the account containing the active `blockworked.com` zone.

```sh
npm --prefix ../community ci
npm --prefix ../community run pretest
npm ci
npm run build
node scripts/cloudflare.mjs check-assets
npm test
wrangler deploy --dry-run -c wrangler.identity-canary.toml
wrangler deploy --dry-run -c wrangler.canary.toml
node scripts/cloudflare.mjs check
wrangler d1 migrations list blockloom-projects-canary --remote -c wrangler.canary.toml
```

The offline asset check catches missing entry points, unexpected file types,
symlinks and embedded home directory paths in the compressed Wasm. Review the
contents as well. The separate `check` command reads Cloudflare metadata using
the current Wrangler session. It checks
the zone, service names, Community host, database UUIDs, bucket privacy and
Workers routes. It fails closed on incomplete inventories and requires review
if the zone starts using path or wildcard routes. It cannot inspect zone redirects,
private DNS records or certificates without those API permissions. Independently
check DNS before attachment and verify actual TLS and HTTP afterward.

## Provisioning and first deployment

The dedicated resources already exist. For a fresh authorized setup, first
verify the account, ensure the two resource names are unused, then create D1
and R2 with `wrangler d1 create blockloom-projects-canary --update-config=false`
and `wrangler r2 bucket create blockloom-projects-canary --update-config=false`.
Set the returned database UUID only in the site config. Keep the R2 development
URL disabled and leave bucket custom domains empty. Never upload a project into
`public/`. Review every asset there, including ignored build files.

Test each migration locally with a temporary persistence directory before applying
it to the canary. Review the SQL, verify preflight, and apply approved migrations
only to the named project database.

```sh
wrangler d1 migrations apply blockloom-projects-canary --local --persist-to "$(mktemp -d)" -c wrangler.canary.toml
wrangler d1 migrations apply blockloom-projects-canary --remote -c wrangler.canary.toml
```

The creation commands are for authorized first deployments after local tests.
Use an interactive terminal. Decline any prompt to replace a Worker, DNS record
or origin. Wrangler can override conflicting records without prompting in a
noninteractive deployment. These commands deliberately refuse an existing Worker.

```sh
node scripts/cloudflare.mjs create-identity
node scripts/cloudflare.mjs create-site
node scripts/cloudflare.mjs check
```

After DNS and certificate issuance, test HTTPS on the exact hostname without
bypassing certificate checks. Expect a signed-out session from `/api/session`,
401 from `/api/projects`, and only approved releases from `/api/discover`. Verify
that a fabricated cookie still produces a signed-out session. Check the editor,
Game View and private drafts with disposable canary data. Never automate logins
using production sessions. Check migration and schema compatibility separately
before rolling back a Worker version. Keep both data stores intact.

## Co-editing

The `v2-edit-rooms` migration adds the `EditRoom` class. Sharing a project
from the browser editor posts a Loro snapshot (at most 24 MiB) to
`/api/edits`, which returns a room UUID for the invite link. Any signed-in
account with the link can join, up to eight guests. Creation and upgrades use
the same origin, session token and `ROOM_LIMIT` checks as match rooms, with
the `loom.edit.v1` WebSocket protocol and separate rate-limit keys.

The room never decodes edits. It stores the host's latest snapshot in 1 MiB
parts plus every Loro update since, numbers each update, and relays it to
every other peer. A joiner receives the snapshot, then the stored updates.
Past 8 MiB of updates the room asks the host for a fresh snapshot and drops
what it covers. At 32 MiB it refuses further updates until the host sends one.
Frames are capped at 1 MiB and 60 per second per peer. Rooms end after 30
minutes idle, 12 hours, or when the host ends sharing. Rooms store hashed
account IDs and project contents, so treat invite links as sensitive.

## Production remains separate

The eventual `loom.blockworked.com` host needs its own route review, service,
D1, private R2, account origin and explicit authorization. Do not repoint this
canary or copy test data. Resolve moderation and account lifecycle coverage,
storage quotas, request limits and isolation for untrusted project execution
before opening production.
