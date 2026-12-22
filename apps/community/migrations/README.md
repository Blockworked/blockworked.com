# Migrations

Use `npm run migrate:local` for local D1. Follow the [release steps](../docs/development.md#deploying)
to apply migrations in name order with `npm run data:canary` or `npm run data:production` from a trusted checkout.
There is no 0004 (it never made it into the repo); new migrations continue from
the highest number. Never edit one that has been applied to the live database.
