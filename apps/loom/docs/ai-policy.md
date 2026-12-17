# Browser AI policy

Studio defaults to the static self-only connection policy. To opt in on the
isolated canary, set the Worker binding `LOOM_BROWSER_AI` to the string `"1"`.
Both `SITE_URL` and the request origin must equal
`https://loom.canary.blockworked.com`. Only the canary configuration enables
this by default. Remove the binding and redeploy to disable the selector for external providers.

For a disposable Worker, use `await local(0, { browserAI: true })` from
`scripts/local.js` and call `close()` when done. This selects a separate
`"local"` binding valid only on the configured HTTP 127.0.0.1 origin with an
explicit non-default port. The local Worker blocks outbound traffic. **Browser
requests go directly to providers**, so intercept them in browser tests.

Only a top-level `GET /studio` navigation with `Sec-Fetch-Dest: document` and
a successful HTML asset receives the extra `connect-src` entries. Query
parameters cannot enable providers or change destinations. Enabled pages carry
`<meta name="loom-browser-ai" content="1">` and use `Cache-Control: no-store`.
Browsers omitting the destination header keep the strict page.

| Origin | Allowed paths |
| --- | --- |
| https://api.anthropic.com | `/v1/messages` |
| https://openrouter.ai | `/api/v1/auth/keys`, `/api/v1/key`, `/api/v1/chat/completions` |
| http://127.0.0.1:11434 | `/api/tags`, `/api/chat` |
| http://127.0.0.1:1234 | `/v1/models`, `/v1/chat/completions` |

The OpenRouter sign-in popup uses a navigation. Its `/openrouter-callback`
page keeps the static CSP, no-referrer policy and opener relationship. Frames,
worker scripts and all other routes retain their existing policies.

CSP applies to every script in the enabled document. It cannot enforce user
consent, request bodies, methods, query parameters or spending limits. Keep
adapter URLs fixed, omit ambient credentials and reject redirects because CSP
path checks can be skipped after redirects. An HTTP source can also match
HTTPS on the same port. Local services must allow the specific Studio origin
through CORS and the browser may require local network permission. Studio
provides no proxy.

Run `node --test test/ai-policy.test.js` from `apps/loom` to check the Worker
responses without sending any provider requests.
