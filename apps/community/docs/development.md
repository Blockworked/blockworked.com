# Development and deployment

[Back to README](../README.md). Run commands from `apps/community`.

## Library routes and rendering

- `GET /index.json` lists each listed pack's newest approved version, in
  the format Blockwork reads. Each entry pins the file's SHA-256, and
  `official` marks the team account's packs (Blockwork shows a verified
  badge for them, from this library only).
- `GET /packs/<sha256>.json` serves an approved pack file.
- `/` lists packs with search (names, blocks, descriptions, authors) and
  filters for permissions, official packs and sort order, all as query
  parameters (`?q=&uses=&official=1&sort=`).
- `/packs/<id>` is a pack's page: its blocks, what they can do, its
  versions and comments. `/packs/<id>/source` shows the pack in Blockwork's
  own editor or as the pack file (`?view=json`, `?v=<sha256>` for an older
  version). `/authors/<public id>` lists one account's packs.
- The site never draws blocks itself. The source view embeds the pack viewer,
  blockworked.com's web build of the editor (`/packview/`, built from
  `apps/website/qt-demo/PackView.qml`), and `/browse.js` hands it the pack.
  Cards and block lists show pictures that viewer drew (`src/renders.ts`):
  opening a version's review page draws and saves them (PNGs per theme in R2
  under `renders/<sha256>/`), and `/admin/renders` draws any still missing.
  `MAIN_SITE_URL` says where the viewer lives (and goes in the CSP's
  `frame-src`).
- Signed-in accounts can comment on a pack; the writer, the pack's owner and
  admins can delete a comment.
- `/submit` takes uploads, `/me` shows their status, `/admin` is the review
  queue (approve, reject with a reason, take a pack down, ban an account).

A pack id belongs to the account that first submitted it, so only that
account can publish new versions. A new upload stays pending, and the
listed version stays up until it's approved.

`packs/` and `index.json` hold the starter packs. Blockwork releases that
still read the legacy community repository use the copies at its original
URLs. `npm run seed:*` loads the monorepo copies into the Worker.

## Running it

Needs Node and a Cloudflare account.

```bash
npm install
npm run migrate:local && npm run seed:local
npm run dev        # http://localhost:8787
npm test           # pack, api, auth, browse and support tests
npm run typecheck
```

What a pack's blocks can do (the "This pack can" list) comes from
`src/capabilities.json`, a copy of Blockwork's `blockwork-core/capabilities.json`.
After a Blockwork change to it, run `node scripts/sync-capabilities.js
[path/to/Blockwork]`; `npm test` fails while a `Blockwork` checkout next to the monorepo disagrees.

Locally, copy `.dev.vars.example` to `.dev.vars` and fill it in. It points
the site, the helpdesk (`localhost:8787/support`) and sign-in at localhost and
makes you an admin.

## The app's API

Blockwork signs in through the browser: it listens on `127.0.0.1`, opens
`/app/login?port&state&challenge&label`, and the page sends a one-time code
back to that port once the person confirms. The app swaps the code and its
PKCE verifier at `POST /api/v1/app/token`. Consent requires sign-in within
ten minutes. Send `rotate: true` to receive a 15-minute access token and
a rotating refresh credential valid for up to 30 days from authorization.
Send `refresh_token` to `POST /api/v1/app/refresh` and replace both credentials
together. Legacy clients receive one day of access. Disconnect an individual
app in Account security. App sessions do not confer staff privileges.
Everything under `/api/v1/` takes that token as `Authorization: Bearer`,
never the site's cookie:

- `GET /api/v1/packs/:id`: a pack's versions and comments
- `POST /api/v1/packs/:id/comments`, `DELETE /api/v1/comments/:id`
- `GET /api/v1/me`: the account and its packs, every upload with its review status
- `POST /api/v1/packs`: upload a `.blockpack` (a new pack or an update), reviewed like the form's
- `POST /api/v1/app/logout`

CI deploys official plugins with `POST /api/v1/catalog/plugins`, a multipart
form with `slug`, `version` and `plugin` fields, and
`Authorization: Bearer <PLUGIN_DEPLOY_TOKEN>`. Releases publish directly under
the official Blockworked account. Reposting the same version and bytes is a
no-op; different bytes under an existing version return 409, so bump
`plugin.json` before pushing. Set `PLUGIN_DEPLOY_TOKEN` as a Worker secret
(`npx wrangler secret put PLUGIN_DEPLOY_TOKEN`) and use the same value as
`BLOCKWORKED_CATALOG_TOKEN` in the Blockloom repository's Actions secrets.

## Deploying

For routine releases, use the root deploy script (see
[deployment](../../../docs/deployment.md)):

```sh
./scripts/deploy.mjs deploy canary community
./scripts/deploy.mjs deploy prod community
```

It checks repository switches and branch state, runs the existing workflows,
and waits for the deploy run. The manual steps below cover first-time setup.

1. `npx wrangler d1 create blockwork-library` and put the id in
   `wrangler.toml`; `npx wrangler r2 bucket create blockwork-library`.
2. Set `SITE_URL` and `ADMINS` in `wrangler.toml`. Adding an admin or
   changing who is told about tickets (`SUPPORT_NOTIFY`) is an edit there and
   a deploy.
3. Create a GitHub OAuth app and a Google OAuth client with callbacks
   `<SITE_URL>/auth/github/callback` and `<SITE_URL>/auth/google/callback`,
   then `npx wrangler secret put` each of the four client values.
4. `npm run migrate:remote && npm run seed:remote && npm run deploy`.

Once `COMMUNITY_DEPLOY_ENABLED` is set to `true` in the monorepo, changes
to the Worker on `master` trigger the [community deploy workflow](../../../.github/workflows/community-deploy.yml).
CI validates the release and publishes a Worker version. Prepare data locally
before the first release and whenever migrations, starter packs, pack parsing,
target resources or staff settings change.

1. Use a clean, trusted release checkout in `apps/community`. Run `npm ci`,
   `npm run i18n:check`, `npm run typecheck`, `npm test` and `npm run test:browser`.
   Sign in locally with Wrangler for the target account and with GitHub CLI
   for environment variable updates. Check backups and follow the
   [account cutover](accounts.md#rollout) before migration 0024.
2. Stop any competing releases. Run `npm run data:canary` for the canary
   checkout. The command verifies storage bindings, migration history and
   staff MFA. Before 0024 it also checks each active staff account for a
   second factor or unused backup codes. Confirm you can access the backup
   method. The command marks the environment pending, applies D1 migrations,
   seeds packs in R2 and D1, then records the matching data revision.
3. Push the release to `dev` or start a fresh canary workflow on that branch.
   Verify account flows on canary before repeating the preparation with
   `npm run data:production` from the production checkout and releasing on
   `master`. A code-only release reuses the matching data revision.

If preparation fails, inspect D1 and the seed output, fix the cause and
repeat the same command. Never set the data revision by hand. Dispatching
a workflow cannot repair data or retry a seed.

Configure separate [environment credentials](../../../docs/deployment.md#workflow-secrets).
Plugin deploys also need the Worker
secret `PLUGIN_DEPLOY_TOKEN`, matching `BLOCKWORKED_CATALOG_TOKEN` in the
Blockloom repository.
