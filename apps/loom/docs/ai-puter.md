# Puter.js for Loom

**Blocked by default.** The shipped provider cannot open a window or contact Puter.
The isolated site sits outside Loom's public assets. Never copy it into Loom,
serve it through Loom's Worker, or load the SDK in Studio or the player.

## Review before enabling

- Complete age, eligibility, privacy, retention, upstream routing and billing review.
  Enforce the approved audience in the deployment. The consent checkbox only
  confirms prompt sharing and cost. The user pays through their own Puter account.
  There is no developer key, proxy, automatic retry or funded fallback.
- Provision a dedicated HTTPS site with no shared cookies, credentials, privileged
  endpoints or user content. Serve only the contents of `isolated-puter/` at its
  root. Require `frame-ancestors 'none'`, no referrer and a reviewed minimal CSP
  for that site. Verify SDK dependencies and popup/opener policies on both sites.
  Keep Loom's CSP unchanged. If the opener is unavailable, leave this disabled.
- Only after approval, set the independent policy literals in
  `public/ai-puter.js` and `isolated-puter/start.js` to the same exact canonical
  HTTPS origins (`studio`, `bridge`, no paths or trailing slashes) and set
  `reviewed: true` on both. Keep these values out of user input. The configured
  provider is experimental. Verify model availability and cost for
  `gpt-4o-mini` before any authorized live test.

## Boundary and lifecycle

Connect requires explicit consent and a user gesture. The first-party popup
removes the random fragment and both windows check the exact origin, window
reference and nonce before transferring a private MessagePort. The popup drops
its opener before loading Puter.js. Sign-in requires a click in the popup.
The SDK is trusted within that isolated site and may maintain its own session.

One request at a time carries a nonce, increasing ID and the current prompt
(up to 4,000 UTF-16 code units). The popup adds fixed instructions and model
options. Loom supplies no project, history, identity, tools or credentials.
Anything typed into the prompt is shared. The popup forwards at most 4,096
code units of model JSON or a generic failure. Studio validates the intent
before normal project checks and review.

Sign-in times out after two minutes and replies after 45 seconds. Cancellation,
timeout, page exit or disconnect closes the channel and popup. Reconnect to
try again. Closing the popup cannot guarantee cancellation of an upstream
charge or sign the user out of Puter.

Run `node --test test/ai-puter.test.js` from this app for offline coverage with
fake windows, a real MessageChannel and a fake SDK. Real browser opener behavior,
SDK sign-in, provider responses, storage and billing remain unverified.
