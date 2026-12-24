# Blockloom desktop sign-in

Production Loom and canary accept desktop publishing only with `LOOM_DESKTOP_PUBLISH=1`.
Local tests enable the same code with `local(0, { desktopPublish: true })`.
No other public host can turn it on. The Worker needs migration 0005 and
Community's LoomIdentity RPC with its read-only desktopAccount method. Canary
reaches it through a private bridge.
The local harness builds that bridge and Community against the same disposable
account database. It blocks outbound Worker traffic.

Blockloom opens the system browser at `/authorize` as `loom-desktop`.
Community handles sign-in. Loom requires explicit approval for the fixed
`loom:drafts loom:submissions` scope and the issuing origin's `/api` resource.
The exact IPv4 loopback callback, S256 challenge and account security version
are bound to a one-minute code. The client checks state and exchanges the code
at `/token`. The local listener times out after ten minutes.

Access lasts up to 15 minutes. Refresh rotates within a fixed 30-day grant.
Replaying a spent refresh token revokes the whole connection. D1 stores hashes
of the code and tokens. The editor keeps the access token in memory and the
refresh token in the OS credential store, so a restart signs in again without
the browser. With no usable store it keeps both in memory and asks for browser
sign-in after restart; it never writes a token to a plain file. It uses the
opaque owner_id from the token response to separate project links.

Desktop requests use a bearer without cookies. The permitted operations are
listing, reading, creating and updating owned drafts, starting uploads,
writing parts, checking and canceling owned uploads, publishing games and
submitting apps. For [playable Web builds](hosted-games.md), the grant also
allows checking a registered player and uploading game packs. Publishing
requires the current revision and explicit consent for the selected format.
Browser writes retain their origin and CSRF checks. Review, withdrawal, draft
deletion, rooms and agent operations are outside the grant.

Sign out posts the refresh token to `/revoke` and forgets local credentials
even if offline. Open `/connections` in Loom to revoke a lost device.
Closing the editor or signing out of a single browser leaves the server grant
in place until revoked or expired. Account-wide sign-out and security changes
invalidate grants through Community's auth_version. Access and refresh also
check current account status. Disabling the feature blocks access but retains
stored grants: on a host that offers desktop publishing, `/token`, `/revoke`
and API calls with a desktop grant's bearer answer 503 `temporarily_unavailable`
with `Retry-After`, so Blockloom keeps its stored refresh token until the feature
returns. Other bearers, such as connected agents', still get 401. Only a 400
from `/token` tells it to forget. The daily cleanup deletes expired rows
when enabled.

Run the local checks from the Loom app directory.

```sh
node --test test/desktop.test.js test-browser/desktop.test.js
node --test test/agents.test.js test/worker.test.js
```

The browser test uses disposable Chromium and a temporary loopback listener.
It does not launch the native editor or contact deployed services. Before a
wider rollout, test platform browser launch and firewall behavior, and review
rate limits. Each host is its own issuer, so canary sign-ins never work on production.
