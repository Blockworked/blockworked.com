# Connected agents in Loom

Studio chat and a local sample client can propose one collectible for a saved
project. Both use the Community identity binding and Loom's D1 and private R2.
Built-in commands need no AI account or model.

## Try Studio chat

Open [Platformer in Studio](https://loom.canary.blockworked.com/studio?example=platformer).
Choose **Chat** and try **List actors**. To request edits, sign in, save a copy
to your account and open that saved project. Send “Add a coin worth 5 points
at -355, -82” and approve the 15-minute project connection. Walk right in the
private preview. Apply is one undoable edit. Save separately. Revoke access
from **Connections**. This recipe requires one 2D scene with one Player.

Commands run locally. Where the browser offers a built-in language model,
creators can optionally enable or download it to interpret other messages.
Only the current message is included in the model prompt. The editor sends
structured tool arguments to Loom. Chat history and credentials stay in tab
memory. Reloading clears them but does not revoke the server grant.

Creators may be children, so the on-device model gets a strict filter in
[chat-filter.js](../public/chat-filter.js). Studio checks the message before
the model sees it and every free-text answer before showing it. Swearing,
sexual content, slurs, drugs, alcohol and gambling, self-harm, real-world
violence, requests for personal details or secrecy, links, email addresses and
phone numbers are blocked, including spaced-out, accented and look-alike
spellings. A blocked answer is replaced with a fixed line and never shown.
Self-harm gets a fixed message pointing to a trusted adult. Answers over 500
characters are dropped. The filter is word based and strict, so it misses
meaning it can't spell out and sometimes blocks harmless words such as
shiitake. Coin and actor requests are unchanged.

## Use your own AI chat

Creators who already use ChatGPT, Claude or Gemini can choose **Chat → Your own
AI chat** in a saved account project. It works in any browser and on every Loom
deployment because Studio makes no provider request, offers no provider login
and needs no connection policy change. Studio shows a prompt with fixed
instructions and only the current message, never the project, history or any
Loom credential. Copy it into the provider's own site in another tab, then
paste the reply back. The provider's own plan, free allowance and terms apply.

Studio treats the pasted text as data. It accepts one JSON object, optionally
inside one Markdown code fence, and the same intent checks as other models
reject prose, extra fields and out-of-range values. Studio then builds the coin
itself and the usual project connection, private preview, undoable Apply and
separate Save follow. Cancel or close chat to stop without changes. Run
`node --test test/ai-handoff.test.js` from `apps/loom` to check the prompt,
the paste parser and the built-in command baseline.

## Optional cloud models

Adults with a saved account project can choose **Chat → OpenRouter** and approve a
key with a maximum $5 limit and one-hour expiry. Choose GPT-4o mini, Claude Haiku
4.5, Gemini 3 Flash Preview or DeepSeek V4.1 Flash 1214 in the model menu.
OpenRouter credits pay for requests. Existing consumer subscriptions do not
transfer. Prices vary. Only the current prompt and fixed instructions go to
OpenRouter and the selected service. No retries or provider fallback occur.
Disconnect clears the tab's key. Revoke it in OpenRouter settings to end access
at the provider.

## Connect T3 Code

Open a saved project and choose **Connected agents → Use T3 Code instead (optional)**. Download
the [standalone Node connector](../public/loom-mcp.mjs) and copy the setup
prompt. The website and T3 Code must run on the same computer for approval.
For manual configuration, use a project-scoped stdio server with Node 24.2+
as the command. Pass the absolute path of loom-mcp.mjs and the project UUID
from the Studio URL as separate arguments. No token goes in the configuration.

Ask T3 to call `connect` and give you the link. Open it within two minutes,
verify the project and approve access. Ask T3 to call `get_project` and
`propose_coin` with the saved revision, points, x and y. Review the returned
link or refresh Connected agents. Your agent provider can receive tool results
including saved names. You control Apply and Save. Access ends after 15 minutes
or revocation. A restarted connector needs fresh approval. Only one consent
flow can use port 43210 at a time.

## Try the local sample client

Sign in to [Loom canary](https://loom.canary.blockworked.com/) and save a copy
of Platformer to your account. Open that saved project in Studio and copy
the project ID from the Studio URL (the id parameter). Run the sample client on the same
computer as the browser, from the Loom app directory with Node 26.

```sh
node scripts/agent-client.mjs https://loom.canary.blockworked.com "$PROJECT_ID"
```

Open the printed consent link, check the project and approve only if you
started the client. Open the review link printed in the terminal. Try the
pickup with Right. Apply is one undoable edit. Save is separate. Revoke
access from Connected agents when finished. The loopback callback requires
port 43210. This client proposes a fixed edit and does not run a model.

## Try it locally

Run these commands from the Loom app directory with the existing Loom and
Community npm dependencies, Node 26 and Chromium. Set `CHROMIUM` if the browser
is elsewhere than `/usr/bin/chromium`. Leave TCP port 43210 free.

```sh
node --test test/agents.test.js test/worker.test.js
LOOM_CONNECTED_AGENTS=1 node scripts/agent-demo.mjs --smoke
LOOM_CONNECTED_AGENTS=1 node scripts/agent-demo.mjs
```

The demo starts two disposable Miniflare Workers, applies all local migrations
through [0004](../migrations/0004_studio_chat.sql), creates a local creator
and saves the platformer. The harness runs Wrangler in dry-run mode and blocks
outbound Worker requests. It opens an isolated Chromium profile. No personal
session or account is needed. The smoke run automatically approves only this
disposable project and checks the private proposal through the creator API.

In the interactive run, verify the project on the consent page and choose Allow
within two minutes. Decline ends the run. The deterministic client reads the
saved summary, proposes Test Coin and opens the private Studio link. Studio
review needs a current GPUI web bundle containing the agent edit. Check the
proposal before applying it. Save remains a separate creator action. Revoke
the connection in Studio or close the browser to discard the entire demo.

For a separate signed-in local Worker, set the Worker binding
`LOOM_CONNECTED_AGENTS` to the string `1` only after migrating its local D1.
Use the saved draft UUID from Studio's id parameter. For example, with the
local Community Worker setup on port 8795, run the following in a second shell.

```sh
node scripts/agent-client.mjs http://127.0.0.1:8795 "$PROJECT_ID"
```

Open the printed authorization address in that local browser. The client prints
the Studio link after approval. Use disposable local sessions only. Browser
cookies scoped to the entire loopback host can also reach other ports. The
bundled demo scopes the cookie to the API and consent paths.

## Access and storage

The switch defaults off. Agent routes then return 404 and the session omits
`connectedAgents`. When enabled, signed-in sessions receive `connectedAgents: true`.
Only wrangler.canary.toml enables the experiment on a hosted site.

- The challenge on `/mcp` advertises `/.well-known/oauth-protected-resource/mcp`.
  Issuer metadata is at `/.well-known/oauth-authorization-server`.
  [The sample client](../scripts/agent-client.mjs) shows the authorization code
  flow, including the required project_id, state and S256 PKCE. Client `loom-local`
  uses the exact callback `http://127.0.0.1:43210/callback`. The first-party
  client `loom-studio` binds the redirect URI to the canonical `/studio` URL
  and requires a session CSRF header. Its inline consent returns code and
  state as JSON. Both token exchanges check the grant's client ID.
  Both clients require the canonical Loom origin plus `/mcp` as
  resource. The fixed scope set is `project:read project:stage project:preview`.
- Consent checks the signed-in owner's session, origin, project and revision.
  A code lasts 60 seconds and can be exchanged once. Access lasts five minutes.
  Refresh rotates both tokens within a 15-minute grant. D1 stores hashes of
  credentials. The client keeps tokens in memory. Bearers only authorize MCP.
- JSON-RPC POST supports initialization, ping, tool discovery and three tools.
  `get_project` returns the saved revision, project ID, scene document digest,
  first actor ID and actor and global variable names. It can read later saves
  during the grant. `stage_candidate` accepts only the typed version 1
  add-collectible proposal defined in [the schema](../src/agent-tools.js).
  It reads the integrity-checked document and atomically checks access, owner,
  revision and immutable object key when inserting the proposal. No media or
  replacement document is stored. `preview_candidate` returns a private
  `/studio?id=PROJECT_ID&candidate=CANDIDATE_ID` URL. The URL grants no access.
- A project can have eight active grants including pending codes. Each grant
  can hold ten active proposals. Proposals expire after three minutes or at
  grant expiry, whichever comes first. The enabled scheduled job deletes up
  to 500 expired rows per table per invocation. A disabled Worker skips this
  cleanup. Expiry checks apply independently of cleanup.
- With the creator session, GET `/api/projects/:id/agents` lists grants and
  current proposals. Append `/:candidateId` to retrieve one. POST to
  `/api/projects/:id/agents/:grantId/revoke` with the same-origin session
  and X-Loom-CSRF header to delete a grant and its candidates. A draft
  deletion also cascades. Revocation cannot recall an already read summary
  or remove a change already applied locally.

## Verification boundary

Local tests exercise the Worker routes, Community session checks, D1 and R2,
including stale revisions, changed ownership, denied consent, bad PKCE,
credential replay, expiry and revocation. The Chromium smoke run covers the
real form redirect and loopback client through creator retrieval. It stops
before rendering Studio or applying edits. Run
`node --test test-browser/agents.test.js` to exercise inline consent, MCP,
playable review, Apply, Undo, revocation and a simulated browser model. The Worker only stages proposals.
Studio and core must independently validate the final edit and size limits.

There is no external MCP client certification, streaming transport, dynamic
registration, live Cloudflare test, production rate limiting or audit history
for these routes. A grant is independent of its originating browser session.
Signing out alone does not revoke a bearer. Revoke explicitly before signing
out. Disabling the switch hides routes but does not erase unexpired grants.
Keep this limited to the canary pending review of lifecycle, abuse limits and operations.
