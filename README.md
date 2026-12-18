# Blockworked sites

- [Product website](apps/website) uses Astro and pnpm. GitHub Pages serves `blockworked.com`, including the Qt/Wasm editor demo and the pack viewer.
- [Community app](apps/community) uses npm and Wrangler. A Cloudflare Worker serves the library, support, and translation sites.

Run each app's commands from its directory. The apps keep their own lockfiles and licenses. The [migration guide](docs/monorepo-migration.md) covers the switch to this repository. The [design language](docs/design-language.md) describes how every Blockworked app and site should look.

## Deploying

Use the root deploy script to check state, plan, or deploy any site:

```sh
./scripts/deploy.mjs status
./scripts/deploy.mjs plan canary
./scripts/deploy.mjs deploy canary website community
./scripts/deploy.mjs deploy prod website community
```

Canary deploys from `dev`; production deploys from `master`. See the
[deployment guide](docs/deployment.md) for targets, options, and Loom's local
canary deploy.
