# Deploying

Use one command from the repository root. The script shows what will deploy,
checks the branch and tool state, and then either triggers the existing GitHub
Actions workflow or runs the local Loom deploy.

```sh
./scripts/deploy.mjs status
./scripts/deploy.mjs check website community
./scripts/deploy.mjs plan canary
./scripts/deploy.mjs deploy canary website community
./scripts/deploy.mjs deploy prod website community
```

## Sites and targets

| Site | Canary (`dev`) | Production (`master`) |
| --- | --- | --- |
| Website | `https://canary.blockworked.com` through the `Website canary` workflow (Cloudflare static assets) | `https://blockworked.com` through the `Website` workflow (GitHub Pages and the Qt/Wasm build) |
| Community | `https://community.canary.blockworked.com` through the `Community canary` workflow | `https://community.blockworked.com`, with support and translate on the same Worker, through the `Community deploy` workflow |
| Loom | `https://loom.canary.blockworked.com` through a local build and Wrangler deploy | `https://loom.blockworked.com` through the same local build and deploy |

GitHub Actions already deploys on pushes to `dev` (canary) and `master`
(production) when the app paths change. The script reuses a run started by the
push, an active run, or dispatches the workflow by hand when needed. Loom has
no deploy workflow, so both of its deploys run from the local checkout. The first
production deploy needs the [provisioning steps](../apps/loom/docs/cloudflare.md#production).

## Commands

- `status`: current branch and changed files, `dev`/`master` divergence, tool
  login state, workflow switches, latest runs, and live URLs.
- `check [apps]`: local checks. Website runs its production build, Community
  runs i18n, typecheck and tests, and Loom builds the editor, checks assets and
  runs its tests. Defaults to all three apps.
- `plan <canary|prod> [apps]`: prints the branch, local state, deploy steps,
  workflow switches and blockers without changing anything.
- `deploy <canary|prod> [apps]`: checks the branch, runs preflight, asks for
  confirmation, deploys, waits for workflows to finish, and prints the URLs.
  Apps default to all apps that have that target.

Options:

- `--push`: push the local `dev` or `master` branch when it is ahead of origin.
- `-y`, `--yes`: skip the confirmation prompt.
- `--allow-dirty`: let a local Loom deploy include uncommitted files in
  `apps/loom` or the sibling `Blockloom` checkout. Workflow deploys still
  refuse uncommitted files in the app directory because those files are not in
  the pushed branch.
- `--skip-tests`: skip Loom unit tests during the local Loom deploy.

## Branch and safety rules

- Canary deploys from `dev`; production deploys from `master`. The script
  refuses to run from a different checkout.
- Local commits must be pushed before the script runs, or use `--push`.
- Uncommitted files under the selected app directory block workflow deploys.
  They would not be part of the branch GitHub deploys.
- `COMMUNITY_CANARY_ENABLED`, `WEBSITE_CANARY_ENABLED` and
  `COMMUNITY_DEPLOY_ENABLED` must be `true` in repository variables. The script
  fails before deploying when a required switch is off.
- The script does not merge `dev` into `master` or cherry-pick commits. Land
  the release on `master`, push it, then run `deploy prod`. `plan prod` and
  `status` show when the two branches have diverged.
- Prepare [Community data](../apps/community/docs/development.md#deploying) locally before deployment.
  Loom lists and applies its D1 migrations before deploying the site Worker, and
  on canary the identity bridge first.
- The Website production workflow builds the Qt/Wasm editor from
  `apps/website/qt-demo/sources.env`; editor changes reach the site by moving
  `BLOCKWORK_REV` there.

## Loom prerequisites

Loom's deploys need:

- the `Blockloom` checkout next to `blockworked.com`;
- `wasm-bindgen-cli` 0.2.128;
- Node dependencies in `apps/loom` and `apps/community` (`npm ci` in each);
- a Wrangler login for the Blockworked Cloudflare account. The script uses
  `apps/community/node_modules/.bin/wrangler` when present, otherwise `wrangler`
  from `PATH`.

## Workflow secrets

Restrict `community-production` to `master` and `community-canary` to `dev`.
Set `COMMUNITY_PRODUCTION_DEPLOY_TOKEN` and `COMMUNITY_CANARY_DEPLOY_TOKEN`
only in their corresponding environments. Give each Individual Workers Editor
on its own Worker, `blockwork-library` or `blockwork-library-canary` respectively.
Keep direct D1, R2 and route permissions out of CI. Treat deployment access
as sensitive because uploaded code can use the Worker's bindings. Review
binding changes before release.

Run the [local data preparation](../apps/community/docs/development.md#deploying)
with Wrangler and GitHub CLI. Each environment has its own
`COMMUNITY_DATA_REVISION` variable. The workflow stops before upload if
the recorded revision is missing, pending or stale. The check guards against
accidental releases and assumes a trusted workflow and protected branches.

The static site uses
`WEBSITE_CANARY_DEPLOY_TOKEN` in the canary environment. Restrict it to Individual Workers Editor on
`blockworked-website-canary`. The website job publishes only the version
it just uploaded. Manage the existing custom domain separately. Supply
`CLOUDFLARE_ACCOUNT_ID` for the respective target. Keep token-creation
permissions outside CI. Build and test jobs run without deployment credentials.

Verify effective Worker, route, D1 and R2 permissions before activation.
Different token names alone do not isolate resources. Use separate accounts
or a constrained deployment service if the policy grants account-wide edits.
Remove this repository from the shared organization secret's scope and rotate
the old credential after migrating its other consumers. Confirm that dev
cannot access production and that each rollback uses the same environment
restrictions. Follow the [account cutover](../apps/community/docs/accounts.md#rollout)
before promoting a migration.
