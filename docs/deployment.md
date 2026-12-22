# Deployment access

## Workflow secrets

Restrict `community-production` to `master` and `community-canary` to `dev`.
Set `COMMUNITY_PRODUCTION_DEPLOY_TOKEN` and `COMMUNITY_CANARY_DEPLOY_TOKEN`
only in their corresponding environments. The static site uses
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
