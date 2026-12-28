import { api, element as el, notice } from "./ui.js";
import { mountChat } from "./studio-chat.js";
import { playDraft } from "./draft-player.js";

const validId = (value) => typeof value === "string" && /^[A-Za-z0-9_-]+$/.test(value);
const expired = "Access or proposal expired. Ask the agent for a new proposal.";
const changed = "The proposal changed. Close this review and open it again.";
const time = (value) => new Date(value).toLocaleString();

// Only account projects whose Worker advertises support reach this dialog.
export async function mountAgents({
  id,
  candidate,
  csrf,
  tool,
  snapshot,
  command,
  project,
  stop,
  getProject,
}) {
  const path = "projects/" + id + "/agents";
  let trigger, current;
  async function read(suffix = "") {
    const response = await fetch("/api/" + path + suffix, {
      cache: "no-store",
      redirect: "error",
    });
    if (!suffix && response.status === 404) trigger?.remove();
    if (!response.ok) throw Error("Access unavailable. Check the connection and saved revision.");
    return response.json();
  }
  // Never replace the editor's original CSRF token if accounts changed in another tab.
  async function checkSession() {
    const response = await fetch("/api/session", {
      cache: "no-store",
      redirect: "error",
    });
    const session = response.ok && (await response.json());
    if (!session.user || !session.connectedAgents || !csrf || session.csrf !== csrf)
      throw Error("Session changed. Reload Studio before reviewing proposals.");
  }
  const initial = await read();
  const dialog = el("dialog");
  dialog.id = "agents";
  dialog.setAttribute("aria-labelledby", "agents-heading");
  const title = el("h2", "", "Connected agents");
  title.id = "agents-heading";
  const content = el("div");
  const error = el("p");
  error.role = "alert";
  const close = el("button", "", "Close");
  close.onclick = () => dialog.close();
  const buttons = el("div", "buttons");
  dialog.append(title, content, error, buttons);
  document.body.append(dialog);
  function discard() {
    current?.abort();
    current = null;
    command("discard_agent", "");
  }
  dialog.onclose = () => {
    discard();
    content.replaceChildren();
    buttons.replaceChildren();
  };
  window.addEventListener("pagehide", discard);

  function begin() {
    discard();
    current = new AbortController();
    error.textContent = "";
    return current.signal;
  }
  function action(label, run, style = "") {
    const button = el("button", style, label);
    button.onclick = async () => {
      button.disabled = true;
      try {
        await run();
      } finally {
        button.disabled = false;
      }
    };
    return button;
  }
  function fail(signal, reason) {
    if (signal.aborted || !dialog.open) return;
    discard();
    content.replaceChildren();
    buttons.replaceChildren(
      action("Back to connections", () => list()),
      close,
    );
    error.textContent = reason.message || String(reason);
  }
  function row(text, button) {
    content.append(el("div", "agent-row", el("span", "", text), button));
  }
  function setup() {
    const panel = el("details", "agent-setup");
    const download = el("a", "", "Download loom-mcp.mjs");
    download.href = "/loom-mcp.mjs";
    download.download = "loom-mcp.mjs";
    const prompt =
      "Set up the downloaded loom-mcp.mjs as a project-only MCP server in T3 Code. Inspect the file before running it. Use Node.js 24.2+ with the absolute file path and project ID " +
      id +
      " as separate arguments. Name it loom-" +
      id.slice(0, 8) +
      ". Preserve existing servers. Then call its connect tool and show me the consent link. Let me approve it myself.";
    const instructions = el("code", "", prompt);
    const copy = action("Copy setup prompt", async () => {
      try {
        await navigator.clipboard.writeText(prompt);
        copy.textContent = "Copied";
      } catch {
        const selection = window.getSelection();
        instructions.parentElement.open = true;
        selection.selectAllChildren(instructions);
        copy.textContent = "Selected · copy manually";
      }
    });
    panel.append(
      el("summary", "", "Use T3 Code instead (optional)"),
      el(
        "p",
        "",
        "Already set up? Ask T3 Code to “Connect to Loom and show me the approval link.” Open the link on this computer and choose Allow.",
      ),
      el("h3", "", "First time using T3 Code with this project?"),
      el(
        "p",
        "",
        "This small script lets T3 Code request access to your saved project and suggest edits. Studio Chat works without it.",
      ),
      el(
        "ol",
        "",
        el(
          "li",
          "",
          download,
          " on the computer running T3 Code. Save it somewhere you’ll keep it. Requires Node.js 24.2 or newer.",
        ),
        el(
          "li",
          "",
          "Paste this prompt into T3 Code in your project. Tell it where you saved the file.",
          copy,
          el("details", "setup-text", el("summary", "", "Read setup prompt"), instructions),
        ),
        el(
          "li",
          "",
          "If needed, start a new T3 chat and ask it to connect to Loom. Open the link within two minutes, verify this project and choose Allow.",
        ),
        el(
          "li",
          "",
          "Ask T3 to read your project or propose a coin. Choose Refresh here to review proposals.",
        ),
      ),
      el(
        "p",
        "dim",
        "Your agent provider may see actor and variable names. Access lasts 15 minutes. Ask T3 Code to reconnect when access expires.",
      ),
    );
    return panel;
  }
  async function list(data) {
    const signal = begin();
    title.textContent = "Connected agents";
    content.replaceChildren(el("p", "", "Checking connections…"));
    buttons.replaceChildren(close);
    if (!dialog.open) {
      stop();
      dialog.showModal();
    }
    try {
      const { grants, candidates } = data ?? (await read());
      if (signal.aborted) return;
      content.replaceChildren(
        el(
          "div",
          "agent-row",
          el("span", "", "Chat in your browser. No installation needed."),
          action("Open Chat", () => {
            dialog.close();
            document.getElementById("open-chat").click();
          }),
        ),
        el(
          "p",
          "dim",
          "Connected agents can read a saved project summary and propose edits. You decide what to apply and save.",
        ),
        el("h3", "", "Who has access"),
      );
      if (!grants.length) content.append(el("p", "dim", "No agents have access."));
      for (const grant of grants) {
        if (!validId(grant.id)) continue;
        row(
          grant.clientName + " · Expires " + time(grant.expiresAt),
          action(
            "Revoke",
            async () => {
              const pending = begin();
              content.replaceChildren(el("p", "", "Revoking access…"));
              try {
                await api(path + "/" + grant.id + "/revoke", "POST", {});
                forgetChat(grant.id);
                if (!pending.aborted) await list();
              } catch (e) {
                fail(pending, e);
              }
            },
            "danger",
          ),
        );
      }
      content.append(el("h3", "", "Proposals"));
      if (!candidates.length) content.append(el("p", "dim", "No proposals to review."));
      for (const item of candidates) {
        const grant = grants.find((g) => g.id === item.grantId);
        if (!grant || !validId(item.id)) continue;
        row(
          grant.clientName + " · Revision " + item.baseRevision + " · Expires " + time(item.expiresAt),
          action("Review", () => review(item.id, { grants, candidates })),
        );
      }
      content.append(setup());
      buttons.replaceChildren(
        action("Refresh", () => list()),
        close,
      );
    } catch (e) {
      fail(signal, e);
    }
  }

  async function review(key, data) {
    const signal = begin();
    title.textContent = "Review proposal";
    content.replaceChildren(el("p", "", "Checking proposal…"));
    buttons.replaceChildren(close);
    try {
      const base = snapshot();
      data ??= await read();
      if (signal.aborted) return;
      const item = data.candidates.find((c) => c.id === key);
      const grant = data.grants.find((g) => g.id === item?.grantId);
      if (!validId(key) || !item || !grant || !validId(grant.id)) throw Error(expired);
      if (item.baseRevision !== base.revision)
        throw Error("This proposal is for another revision. Ask for a new proposal.");
      const [record] = await Promise.all([read("/" + key), checkSession()]);
      const { proposal } = record;
      const until = Math.min(
        Date.parse(record.expiresAt),
        Date.parse(item.expiresAt),
        Date.parse(grant.expiresAt),
      );
      function check() {
        signal.throwIfAborted();
        if (!dialog.open || !(until > Date.now())) throw Error(expired);
        const now = snapshot();
        if (now.raw !== base.raw || now.revision !== base.revision || now.media !== base.media)
          throw Error("Draft changed. Save your changes and request a new proposal.");
      }
      check();
      if (
        record.id !== key ||
        record.grantId !== grant.id ||
        proposal.projectId !== id ||
        proposal.baseRevision !== base.revision ||
        proposal.recipe !== "add-collectible"
      )
        throw Error(changed);
      const wire = JSON.stringify(proposal);
      const staged = project(command("stage_agent", wire));
      const { name, player, points, counter, x, y } = proposal.args;
      const preview = el("div", "agent-preview");
      const status = el("p", "dim", "Starting private preview…");
      content.replaceChildren(
        el("p", "dim", grant.clientName + " · Saved revision " + base.revision + " · Expires " + time(until)),
        el("h3", "", "Add " + name + " at (" + x + ", " + y + ")"),
        el(
          "p",
          "",
          "When " +
            player +
            " collects it, add " +
            points +
            " to a new variable named " +
            counter +
            " once. Add a " +
            counter +
            " display actor to show the score.",
        ),
        preview,
        status,
      );
      const timer = setTimeout(() => fail(signal, Error(expired)), Math.min(until - Date.now(), 2147483647));
      signal.addEventListener("abort", () => clearTimeout(timer), {
        once: true,
      });
      const apply = action(
        "Apply to editor",
        async () => {
          try {
            check();
            await checkSession();
            const fresh = await read("/" + key);
            check();
            if (JSON.stringify(fresh) !== JSON.stringify(record)) throw Error(changed);
            command("apply_agent", wire);
            dialog.close();
            notice("Applied to this draft. Use Undo to revert or Save to update your account.");
          } catch (e) {
            fail(signal, e);
          }
        },
        "primary",
      );
      apply.disabled = true;
      buttons.replaceChildren(
        action("Back", () => list()),
        close,
        apply,
      );
      await playDraft(preview, staged, signal, () => {
        try {
          check();
          status.textContent =
            "Playing a private copy. Apply adds one undoable edit. Save separately to update your account.";
          apply.disabled = false;
        } catch (error) {
          fail(signal, error);
        }
      }, (error) => fail(signal, error));
    } catch (e) {
      fail(signal, e);
    }
  }
  trigger = tool("Connected agents", "link", () => list(), "#actions");
  const forgetChat = mountChat({
    id,
    csrf,
    tool,
    stop,
    snapshot,
    getProject,
    checkSession,
    connections: () => list(),
    async review(key) {
      stop();
      if (!dialog.open) dialog.showModal();
      await review(key);
    },
  });
  if (candidate) {
    await list(initial);
    if (dialog.open) await review(candidate, initial);
  }
}
