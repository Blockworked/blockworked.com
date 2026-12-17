# Local models in Studio chat

Start a server on your computer, load a chat model and choose its provider in Studio.
Keep the server bound to loopback. Only connect to a server you trust. A local server
can forward prompts to a paid service or keep logs. You cover any provider charges.

| Provider | API base | List models (GET) | Send message (POST) |
| --- | --- | --- | --- |
| Ollama | `http://127.0.0.1:11434` | `/api/tags` | `/api/chat` |
| LM Studio or OpenAI-compatible | `http://127.0.0.1:1234/v1` | `/models` | `/chat/completions` |

These are the only four local routes for hosted canary. For OpenAI-compatible,
enter the exact base above, without a trailing slash. Ollama uses its native API.
Supply your own optional bearer key only if the selected compatible server requires it.

Check the permission box and connect to list models. Select a model before sending.
Studio makes no discovery probes. Requests go directly from the browser with no
cookies, redirects or Blockworked proxy. The key, if supplied, goes to both routes
for that server. The adapter keeps it in memory and clears it on disconnect.
Disconnect aborts pending replies. It cannot recall messages already delivered.

Each chat request includes the model ID, generation settings, fixed instructions
and the current message. The adapter does not attach project data or chat history.
The model must return one JSON object containing an answer, an actor-list request
or a coin proposal. Studio validates the result before handling it.

## Troubleshooting

- Allow the exact Studio origin in the server's CORS settings, for example
  `https://loom.canary.blockworked.com`. Allow GET, POST and OPTIONS preflight
  with Content-Type and, when using a key, Authorization. Avoid wildcard origins.
- Check browser local network permission and the Studio page's Content Security
  Policy. A browser may block loopback access even with CORS configured. A page
  with only `connect-src 'self'` cannot use these adapters.
- Check the server port and use a direct URL. A redirect, including one to
  `localhost`, fails. For an empty model list, load a chat model and reconnect.

## Custom deployments

In a custom build of `public/ai-local.js`, populate the operator-controlled
`extraBases` map with the exact Studio origin and approved HTTPS API bases.
For example, a deployment could use the following mapping.

```js
const extraBases = new Map([
  ["https://studio.example.org", ["https://models.example.org/v1"]],
]);
```

The shipped map is empty. Blockworked hosts ignore extra entries. Use canonical
URLs without credentials, query strings, fragments or trailing slashes. Restrict
the Studio document's CSP to the exact approved model-list and chat paths in
addition to its existing sources. Keep player sandbox policies unchanged.
Never derive CSP entries from chat input or put keys in the build.

Run `node --test test/ai-local.test.js` from the Loom app for mocked adapter checks.
These checks do not exercise browser policy enforcement or a running model.
