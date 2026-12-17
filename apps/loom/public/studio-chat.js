import { element as el } from "./ui.js";
import { consent } from "./studio-client.js";
import { collectible, intent } from "./chat-intent.js";
import { commands, chromeProvider, loadProviders, modelReply } from "./ai-providers.js";
import { handoff, handoffPrompt, parseHandoff, sites } from "./ai-handoff.js";

const help =
  "Try “List actors” to see what’s in your scene, or ask me to add a coin worth 5 points. You can play the preview before deciding whether to keep it.";
export function mountChat({ id, csrf, tool, stop, snapshot, review, checkSession, connections, getProject }) {
  const dialog = el("dialog");
  dialog.id = "studio-chat";
  dialog.setAttribute("aria-labelledby", "chat-title");
  const title = el("h2", "", "Studio chat");
  title.id = "chat-title";
  const close = el("button", "", "Close");
  close.onclick = () => dialog.close();
  const log = el("div", "chat-log");
  log.setAttribute("role", "log");
  log.setAttribute("aria-label", "Conversation");
  const input = el("textarea");
  input.rows = 2;
  input.maxLength = 1000;
  input.placeholder = "Try “List actors” or “Add a coin”…";
  input.setAttribute("aria-label", "Message Studio");
  const send = el("button", "primary", "Send");
  const form = el("form", "", input, send);
  const providers = new Map();
  const picker = el("select");
  picker.setAttribute("aria-label", "Provider");
  function register(provider) {
    if (!provider || providers.has(provider.id) || provider.availability === "blocked") return;
    if (["openrouter", "claude", "handoff"].includes(provider.id) && !id) {
      provider = {
        ...provider,
        availability: "blocked",
        reason: "Sign in, save to your account and open that project to use " + provider.label + ".",
      };
    }
    providers.set(provider.id, provider);
    const suffix =
      provider.availability === "blocked"
        ? " (sign in required)"
        : provider.availability === "experimental"
          ? " (experimental)"
          : "";
    const option = new Option(provider.label + suffix, provider.id);
    if (["ollama", "lm-studio", "openai-compatible"].includes(provider.id)) {
      localServers.append(option);
      if (!localServers.isConnected) picker.append(localServers);
    } else picker.insertBefore(option, localServers.parentNode ? localServers : null);
  }
  const localServers = el("optgroup");
  localServers.label = "Requires a local server";
  register(commands);
  register(handoff);
  const shortcut = el("button", "", "Use on-device AI");
  shortcut.hidden = true;
  chromeProvider()
    .then((chrome) => {
      if (!chrome) return;
      register(chrome);
      if (chrome.reason) shortcut.textContent = "Download on-device AI";
      shortcut.hidden = selected !== commands;
    })
    .catch(() => {});
  const modelList = el("select");
  const manual = el("input");
  manual.placeholder = "Model ID";
  manual.autocomplete = "off";
  manual.maxLength = 256;
  manual.setAttribute("aria-label", "Model ID");
  modelList.setAttribute("aria-label", "Model");
  const status = el("div", "dim");
  status.setAttribute("role", "status");
  const settings = el("div", "chat-settings");
  const fields = el("div", "chat-fields");
  const start = el("button", "primary", "Connect");
  const disconnect = el("button", "", "Disconnect");
  const configure = el("button", "", "Settings");
  configure.setAttribute("aria-label", "Provider settings");
  const privacy = el(
    "p",
    "dim",
    "Commands stay local. The model gets only this message, without project data or history. Studio clears credentials on switch, disconnect or reload. Revoke access at the provider.",
  );
  settings.append(
    status,
    privacy,
    fields,
    el("div", "chat-options", start, modelList, manual, configure, disconnect),
  );
  let selected = commands,
    session,
    controls = [],
    loaded = false;
  function clearFields() {
    for (const [, control] of controls) {
      control.value = "";
      control.checked = false;
    }
  }
  function select(provider) {
    reset();
    session?.disconnect();
    session = null;
    client = null;
    clearFields();
    selected = provider;
    picker.value = provider.id;
    shortcut.hidden = provider !== commands || !providers.has("chrome");
    modelList.replaceChildren();
    manual.value = "";
    modelList.hidden = manual.hidden = configure.hidden = disconnect.hidden = true;
    settings.hidden = provider === commands;
    status.textContent = [provider.payer, provider.reason].filter(Boolean).join(" ");
    start.hidden = privacy.hidden =
      settings.hidden || provider.availability === "blocked" || provider.id === "handoff";
    fields.hidden = false;
    fields.replaceChildren();
    controls = [];
    if (!start.hidden) {
      for (const field of provider.fields) {
        const control = el("input");
        control.type = field.type;
        control.placeholder = field.placeholder || "";
        control.autocomplete = "off";
        control.spellcheck = false;
        fields.append(el("label", "", field.label, control));
        controls.push([field.key, control]);
      }
    }
    busy(false);
  }
  picker.onchange = () => {
    select(providers.get(picker.value));
    picker.focus();
  };
  configure.onclick = () => {
    fields.hidden = !fields.hidden;
    privacy.hidden = fields.hidden;
    configure.setAttribute("aria-expanded", String(!fields.hidden));
  };
  disconnect.onclick = () => {
    select(selected);
    start.focus();
  };
  function connectProvider() {
    for (const [, control] of controls) {
      if (control.type === "checkbox" && !control.checked) {
        control.required = true;
        control.reportValidity();
        return;
      }
      if (!control.reportValidity()) return;
    }
    run(async (signal) => {
      const provider = selected;
      const values = Object.fromEntries(
        controls.map(([key, control]) => [
          key,
          control.type === "checkbox" ? control.checked : control.value,
        ]),
      );
      clearFields();
      status.textContent = "Connecting to " + provider.label + "…";
      let connected;
      try {
        if (provider.id === "claude") {
          await checkSession();
          signal.throwIfAborted();
        }
        connected = await provider.connect(values, signal);
      } catch {
        if (!signal.aborted)
          status.textContent = [
            provider.payer,
            provider.reason,
            provider.id === "openrouter"
              ? "Connection failed. Allow popups, check the key limit and expiry, and revoke unused keys in OpenRouter settings."
              : "Connection failed. Check your settings and try again.",
          ].join(" ");
        return;
      }
      if (signal.aborted) return connected.disconnect();
      session = connected;
      status.textContent = (provider.id === "claude" ? "Key ready. " : "Connected. ") + provider.payer;
      start.hidden = true;
      fields.replaceChildren();
      controls = [];
      privacy.hidden = fields.hidden = true;
      fields.append(
        el(
          "span",
          "dim",
          [provider.reason, "Disconnect to change connection settings."].filter(Boolean).join(" "),
        ),
      );
      configure.setAttribute("aria-expanded", "false");
      configure.hidden = disconnect.hidden = false;
      for (const name of session.models) modelList.add(new Option(session.modelLabel?.(name) ?? name, name));
      manual.hidden = session.models.length > 0;
      modelList.hidden = !manual.hidden;
    });
  }
  start.onclick = connectProvider;
  shortcut.onclick = () => {
    select(providers.get("chrome"));
    connectProvider();
  };
  const access = el("button", "", "Connections");
  access.hidden = !id;
  access.title = "Set up T3 Code or manage project access";
  access.onclick = () => {
    dialog.close();
    connections();
  };
  const examples = el("div", "chat-options");
  for (const prompt of ["List actors", "Add a coin worth 5 points"]) {
    const button = el("button", "", prompt);
    button.onclick = () => {
      input.value = prompt;
      input.focus();
    };
    examples.append(button);
  }
  const pending = el("div", "chat-permission");
  const mode = el("div", "chat-options", picker, shortcut);
  dialog.append(
    el("div", "chat-options", title, access, close),
    mode,
    settings,
    log,
    pending,
    examples,
    form,
  );
  document.body.append(dialog);
  function say(text, self = false) {
    log.append(el("p", self ? "chat-user" : "chat-reply", text));
    if (log.children.length > 40) log.firstElementChild.remove();
    log.scrollTop = log.scrollHeight;
  }
  say(
    id
      ? help
      : "Try “List actors” to see what’s in this scene. To add a coin, sign in and open a project saved to your account.",
  );
  let client, job;
  function busy(value) {
    input.disabled =
      send.disabled =
      shortcut.disabled =
      modelList.disabled =
      manual.disabled =
      start.disabled =
        value;
    for (const [, control] of controls) control.disabled = value;
    examples.hidden = value;
    send.textContent = value ? "Working…" : "Send";
    if (!value && dialog.open) (session && !manual.hidden && !manual.value ? manual : input).focus();
  }
  function reset() {
    job?.abort();
    job = null;
    pending.replaceChildren();
    busy(false);
  }
  select(commands);
  dialog.onclose = () => {
    clearFields();
    if (selected.id === "claude") select(commands);
    else if (!session && selected !== commands) select(selected);
    else reset();
  };
  window.addEventListener("pagehide", () => {
    select(commands);
  });
  function run(fn) {
    if (job) return;
    const controller = new AbortController();
    job = controller;
    busy(true);
    fn(controller.signal)
      .catch((e) => {
        if (!controller.signal.aborted) say(e.message || "Please try again.");
      })
      .finally(() => {
        if (job === controller) {
          job = null;
          reset();
        }
      });
  }
  async function connect(base, signal) {
    const flow = await consent(id, csrf, signal);
    if (flow.revision !== base.revision) throw Error("Reload this project before connecting.");
    signal.throwIfAborted();
    const allow = el("button", "primary", "Allow for 15 minutes");
    const cancel = el("button", "", "Cancel");
    pending.replaceChildren(
      el("strong", "", "Connect Studio chat to " + flow.title + "?"),
      el(
        "p",
        "",
        "Let Studio Chat read a summary of this saved project and prepare a private preview. You decide what to apply and save. You can stop access in Connections.",
      ),
      el("div", "chat-options", cancel, allow),
    );
    cancel.focus();
    await new Promise((resolve, reject) => {
      allow.onclick = resolve;
      cancel.onclick = () => reject(Error("Cancelled. No proposal was sent."));
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
    pending.replaceChildren();
    return flow.allow();
  }
  async function relay(text, signal) {
    const prompt = handoffPrompt(text);
    const shown = el("textarea");
    shown.readOnly = true;
    shown.rows = 4;
    shown.value = prompt;
    shown.setAttribute("aria-label", "Prompt to copy");
    const copy = el("button", "", "Copy prompt");
    copy.type = "button";
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(prompt);
        copy.textContent = "Copied";
      } catch {
        shown.select();
        copy.textContent = "Selected · copy manually";
      }
    };
    const links = sites.map(([name, url]) => {
      const link = el("a", "", "Open " + name);
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      return link;
    });
    const paste = el("textarea");
    paste.rows = 3;
    paste.maxLength = 4096;
    paste.placeholder = '{"type":"coin","points":5}';
    paste.setAttribute("aria-label", "Reply from your AI chat");
    const problem = el("p", "dim");
    problem.setAttribute("role", "alert");
    const use = el("button", "primary", "Use reply");
    const cancel = el("button", "", "Cancel");
    use.type = cancel.type = "button";
    pending.replaceChildren(
      el("strong", "", "Ask your own AI chat"),
      el(
        "p",
        "",
        "Copy this prompt into ChatGPT, Claude or Gemini in another tab. It holds only your message, not your project. Then paste the whole reply below.",
      ),
      shown,
      el("div", "chat-options", copy, ...links),
      paste,
      problem,
      el("div", "chat-options", cancel, use),
    );
    copy.focus();
    try {
      return await new Promise((resolve, reject) => {
        use.onclick = () => {
          try {
            resolve(parseHandoff(paste.value));
          } catch (e) {
            problem.textContent = e.message;
            paste.focus();
          }
        };
        cancel.onclick = () => reject(Error("Cancelled. Nothing was changed."));
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    } finally {
      pending.replaceChildren();
    }
  }
  async function respond(text, task, signal) {
    if (!task && selected.id === "handoff") task = await relay(text, signal);
    if (!task && selected !== commands) {
      const model = manual.hidden ? modelList.value : manual.value.trim();
      if (["openrouter", "claude"].includes(selected.id)) {
        await checkSession();
        signal.throwIfAborted();
      }
      task = await modelReply(session, text, model, signal);
    }
    signal.throwIfAborted();
    if (task?.type === "answer") return say(task.answer);
    if (task?.type === "actors") {
      const actors = getProject().actors;
      return say(
        actors.length
          ? actors.length + " actors in this scene\n" + actors.map((a) => a.name).join(", ")
          : "This scene has no actors.",
      );
    }
    if (task?.type !== "coin") return say(help);
    if (!id) return say("Open a project saved to your Blockworked account to connect Studio chat.");
    const base = snapshot();
    const args = collectible(getProject(), task);
    await checkSession();
    signal.throwIfAborted();
    if (!client) {
      const grant = await connect(base, signal);
      signal.throwIfAborted();
      client = grant;
    }
    signal.throwIfAborted();
    const call = async (name, params) => {
      try {
        return await client.call(name, params, signal);
      } catch (e) {
        if (!signal.aborted && e.message.includes("access ended")) client = null;
        throw e;
      }
    };
    const summary = await call("get_project", {});
    if (summary.revision !== base.revision || summary.projectId !== id || snapshot().raw !== base.raw)
      throw Error("The project changed. Reload before requesting a new proposal.");
    const { candidateId } = await call("stage_candidate", {
      version: 1,
      baseRevision: base.revision,
      recipe: "add-collectible",
      args,
    });
    await call("preview_candidate", { candidateId });
    signal.throwIfAborted();
    say(
      "Proposed Chat Coin at (" +
        args.x +
        ", " +
        args.y +
        ") for " +
        args.points +
        " point" +
        (args.points === 1 ? "" : "s") +
        ". Review the preview before applying.",
    );
    dialog.close();
    await review(candidateId);
  }
  form.onsubmit = (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text || job) return;
    const task = intent(text);
    if (
      !task &&
      selected !== commands &&
      selected.id !== "handoff" &&
      (!session || (!manual.hidden && !manual.value.trim()))
    ) {
      if (!session) {
        say(start.hidden ? "Choose an available provider." : "Connect a model or choose Built-in commands.");
        (start.hidden ? picker : start).focus();
      } else {
        manual.required = true;
        manual.value = "";
        manual.reportValidity();
      }
      return;
    }
    say(text, true);
    input.value = "";
    run((signal) => respond(text, task, signal));
  };
  input.onkeydown = (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      form.requestSubmit();
    }
  };
  const open = tool(
    "Studio chat",
    "message-square",
    () => {
      stop();
      if (
        !loaded &&
        window === window.top &&
        document.querySelector('meta[name="loom-browser-ai"][content="1"]')
      ) {
        loaded = true;
        loadProviders().then((entries) => entries.forEach(register));
      }
      dialog.showModal();
      input.focus();
      log.scrollTop = log.scrollHeight;
    },
    "#actions",
  );
  open.id = "open-chat";
  open.append("Chat");
  return (grantId) => {
    if (client?.grantId === grantId) client = null;
  };
}
