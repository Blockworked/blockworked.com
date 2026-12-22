# Deployment access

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
