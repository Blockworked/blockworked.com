import { projectBytes } from "./limits.js";
import { deviceRequirement, graphicsSettings } from "./requirements.js";
import { playerLimit } from "./multiplayer.js";
import {
  $,
  addFullscreen,
  api,
  button,
  element as el,
  enterFullscreen,
  exitFullscreen,
  exportFile,
  link,
  localKey,
  notice,
  touchFirst,
} from "./ui.js";
import { icon } from "./icons.js";

const params = new URLSearchParams(location.search);
const tab = params.get("tab");
const main = $("main");
const label = (item) => (item.kind === "game" ? "Game" : "App");
const studio = (id) => "/studio?id=" + id;
const gameLink = (id) => "/?game=" + id;
const share = (id) => "/?share=" + id;
let session;

function external(text, glyph, path) {
  return Object.assign(link(text, glyph, session.community + path, "button"), {
    target: "_blank",
    rel: "noopener noreferrer",
  });
}
function signIn() {
  return external(
    "Sign in",
    "circle-user-round",
    "/login?next=" + encodeURIComponent(location.origin + "/?tab=mine"),
  );
}

function heading(title, subtitle, ...actions) {
  return el(
    "div",
    "head",
    el("div", "", el("h1", "", title), el("p", "", subtitle)),
    el("div", "tools", ...actions),
  );
}
function empty(title, message, ...actions) {
  return el(
    "section",
    "empty",
    el("div", "", el("h2", "", title), el("p", "", message), el("div", "tools", ...actions)),
  );
}
// What a reviewer tells the creator when rejecting or removing.
function reasonField() {
  const note = Object.assign(el("textarea"), {
    maxLength: 500,
    placeholder: "Only the creator sees this.",
  });
  return { note, field: el("label", "", "Reason for the creator (optional)", note) };
}
function modal(title, fields, action, glyph, fn, style = "primary") {
  const parent = $("dialog[open]");
  const dialog = parent ? el("dialog", "", el("form")) : $("dialog");
  if (parent) {
    document.body.append(dialog);
    dialog.onclose = () => dialog.remove();
  }
  const form = dialog.querySelector("form");
  const error = el("div");
  error.role = "alert";
  const cancel = button("Cancel", "x", () => dialog.close());
  const submit = el("button", style, icon(glyph), action);
  form.replaceChildren(el("h2", "", title), ...fields, error, el("div", "buttons", cancel, submit));
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    cancel.disabled = submit.disabled = true;
    error.textContent = "";
    try {
      await fn();
      dialog.close();
      parent?.close();
    } catch (err) {
      error.textContent = err.message;
    } finally {
      cancel.disabled = submit.disabled = false;
    }
  };
  dialog.oncancel = (event) => {
    if (submit.disabled) event.preventDefault();
  };
  dialog.showModal();
}
function dimension() {
  const select = el("select");
  select.add(new Option("2D", "2d"));
  select.add(new Option("3D", "3d"));
  return el("label", "", "Scene", select);
}
function browserDraft() {
  const mode = dimension();
  modal(
    "Open browser draft",
    [mode, el("p", "", "Your 2D and 3D drafts are saved separately on this device.")],
    "Open",
    "folder-open",
    () => location.assign(mode.lastChild.value === "3d" ? "/studio?mode=3d" : "/studio"),
  );
}
function projectForm(source) {
  const title = Object.assign(el("input"), {
    required: true,
    maxLength: 100,
    value: source?.title || "",
    placeholder: "Untitled",
  });
  const kind = el("select");
  kind.add(new Option("Game", "game"));
  kind.add(new Option("App", "app"));
  kind.value = source?.kind || "game";
  const description = Object.assign(el("textarea"), {
    maxLength: 800,
    value: source?.description || "",
    placeholder: "What can people do? Which keys should they use?",
  });
  const fields = [
    el("label", "", "Title", title),
    el("label", "", "Type", kind),
    el("label", "", "Description", description),
  ];
  const upload = source === "upload";
  const editing = Boolean(source?.id);
  const mode = dimension();
  if (!editing && !upload) fields.splice(2, 0, mode);
  const file = Object.assign(el("input"), { type: "file", accept: ".blockloom,.json", required: true });
  async function imported() {
    if (!file.files.length || file.files[0].size > projectBytes)
      throw new Error("Choose a web project under 128 MiB.");
    try {
      return JSON.parse(await file.files[0].text());
    } catch {
      throw new Error("Choose a valid .blockloom export.");
    }
  }
  if (upload) {
    file.onchange = async () => {
      try {
        const data = await imported();
        title.value = typeof data.name === "string" ? data.name : "";
        file.setCustomValidity("");
      } catch (e) {
        file.setCustomValidity(e.message);
        file.reportValidity();
      }
    };
    fields.unshift(el("label", "", "Web project (.blockloom)", file));
  }
  const action = editing ? "Save details" : upload ? "Upload" : "Create project";
  if (editing && source.releases.length) {
    fields.push(
      el("details", "history", el("summary", "", "Publishing history"), ...source.releases.map(releaseRow)),
    );
  } else {
    fields.push(el("p", "", "Saving keeps your draft private. You can share it later from My projects."));
  }
  modal(
    editing ? "Edit details" : upload ? "Upload project" : "New project",
    fields,
    action,
    editing ? "save" : upload ? "upload" : "plus",
    async () => {
      const project = editing
        ? (await api("projects/" + source.id)).project
        : upload
          ? await imported()
          : await api("starter?mode=" + mode.lastChild.value);
      const result = await api(editing ? "projects/" + source.id : "projects", editing ? "PUT" : "POST", {
        title: title.value,
        kind: kind.value,
        description: description.value,
        project,
        revision: source?.revision,
      });
      if (editing) await mine();
      else location.assign(studio(result.id));
    },
  );
}

function cover(item) {
  if (item.hosted) {
    const src = item.gameId ? "/preview/share/" + item.id + ".png" : "/api/projects/" + item.id + "/cover";
    return Object.assign(el("img", "cover"), { src, alt: "", loading: "lazy", decoding: "async" });
  }
  const { background, shapes, polygons = [] } = JSON.parse(item.cover);
  function svg(tag, attrs) {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    return node;
  }
  const scene = svg("svg", { class: "cover", viewBox: "-480 -270 960 540", "aria-hidden": "true" });
  scene.append(svg("rect", { x: -480, y: -270, width: 960, height: 540, fill: background }));
  for (const [points, fill] of polygons) scene.append(svg("polygon", { points: points.join(" "), fill }));
  for (const [x, y, w, h, angle, shape, fill] of shapes) {
    const attrs = { fill, transform: `translate(${x} ${-y}) rotate(${-angle})` };
    scene.append(
      shape === "Circle"
        ? svg("ellipse", { ...attrs, rx: w / 2, ry: h / 2 })
        : svg("rect", { ...attrs, x: -w / 2, y: -h / 2, width: w, height: h }),
    );
  }
  return scene;
}
function metadata(first, second) {
  return el("span", "metadata", el("span", "", first), " ", el("span", "", second));
}
function card(item, href, byline, ...actions) {
  const info = el(
    "div",
    "info",
    el("h3", "", item.title),
    el("small", "", byline),
    el("p", "", item.description),
  );
  const contents = el(href ? "a" : "div", "", cover(item), info);
  if (href) contents.href = href;
  const node = el("article", "card", contents);
  if (actions.length) node.append(el("div", "buttons", ...actions));
  return node;
}
function gallery(items) {
  return el("div", "gallery", ...items);
}
function releaseRow(release) {
  const status = release.state === "approved" ? "published" : release.state;
  const row = el("div", "line", el("span", "", "v" + release.revision + " " + status));
  if (release.state === "rejected" && release.review_note)
    row.append(el("span", "", "Reason: " + release.review_note));
  if (release.state === "approved") row.append(link("Share", "share-2", share(release.id), "button"));
  if (["pending", "approved"].includes(release.state))
    row.append(
      button("Withdraw", "x", () => {
        modal(
          "Withdraw revision " + release.revision + "?",
          [
            el(
              "p",
              "",
              release.state === "pending"
                ? "This cancels the review request."
                : "The link to this revision will stop working. Other published revisions stay public.",
            ),
          ],
          "Withdraw",
          "x",
          async () => {
            await api("submissions/" + release.id + "/withdraw", "POST", {});
            await mine();
          },
          "danger",
        );
      }),
    );
  return row;
}
function privateCard(item) {
  const published = item.releases.find((r) => r.state === "approved");
  const pending = item.releases.find((r) => r.state === "pending");
  const status = pending
    ? "In review"
    : !published
      ? "Private draft"
      : published.revision === item.revision
        ? "Published"
        : "Unpublished changes";
  const node = card(
    item,
    "/?draft=" + item.id,
    metadata(label(item), status),
    ...(item.hosted
      ? [link("Play", "play", "/?draft=" + item.id, "button primary")]
      : [
          link("Edit", "pencil", studio(item.id), "button primary"),
          button("Details", "settings", () => projectForm(item)),
        ]),
  );
  const actions = node.querySelector(".buttons");
  if (item.hosted && item.releases.length) {
    node.append(
      el("details", "history", el("summary", "", "Publishing history"), ...item.releases.map(releaseRow)),
    );
  }
  const game = item.kind === "game";
  // Creators can explicitly publish a game already waiting in the old review queue.
  const current = item.releases.find((r) => r.revision === item.revision);
  if (published) actions.append(link("Share", "share-2", gameLink(item.id), "button"));
  if ((!current && !pending) || (game && current?.state === "pending")) {
    actions.append(
      button(game ? "Publish" : "Submit for review", "upload", () => {
        const consent = Object.assign(el("input"), { type: "checkbox", required: true });
        const check = el(
          "label",
          "consent",
          consent,
          item.hosted
            ? "I agree to share this build, including its compiled scripts, data and unused assets."
            : "I agree to share the complete project, including scripts, comments, data and unused assets.",
        );
        modal(
          game ? "Publish game?" : "Submit for review",
          [
            el("p", "", item.title),
            el(
              "p",
              "",
              (game
                ? "Anyone can play and download this version immediately."
                : "After approval, anyone can open and download this version.") +
                " Your display name will be public. Remove personal information and secrets first. Future edits stay private.",
            ),
            check,
          ],
          game ? "Publish now" : "Submit",
          "upload",
          async () => {
            await api("projects/" + item.id + (game ? "/publish" : "/submit"), "POST", {
              revision: item.revision,
              ...(item.hosted ? { shareBuild: consent.checked } : { shareSource: consent.checked }),
            });
            await mine();
            if (game) notice("Game published. Choose Share to open its public page.");
          },
        );
      }),
    );
  }
  if (!item.releases.some((r) => r.state === "pending" || r.state === "approved"))
    actions.append(
      button(
        "Delete",
        "trash-2",
        () => {
          modal(
            "Delete project?",
            [el("p", "", "Permanently delete “" + item.title + "” from your account?")],
            "Delete",
            "trash-2",
            async () => {
              await api("projects/" + item.id, "DELETE", { revision: item.revision });
              await mine();
            },
            "danger",
          );
        },
        "danger",
      ),
    );
  return node;
}
async function mine() {
  const local = button("Open browser draft", "folder-open", browserDraft);
  if (!session.user) {
    main.replaceChildren(
      heading("My projects", "Your browser draft stays on this device."),
      empty(
        "Save projects to your account",
        "Sign in with Blockworked to upload, edit and publish your projects. Return to this tab after signing in.",
        signIn(),
        local,
      ),
    );
    return;
  }
  const items = await api("projects");
  main.replaceChildren(
    heading(
      "My projects",
      "Drafts are private. Games publish immediately. Apps go through review.",
      local,
      button("Upload", "file-up", () => projectForm("upload")),
    ),
    items.length
      ? gallery(items.map(privateCard))
      : empty(
          "Start a project",
          "Build a game or app, or upload a project from the web editor.",
          button("Create project", "plus", () => projectForm(), "primary"),
        ),
  );
}

async function review() {
  const queue = await api("review");
  main.replaceChildren(
    heading("Review projects", "Inspect the source and listing before approving a public download."),
    queue.length
      ? gallery(
          queue.map((item) => {
            const decide = (state, action, glyph) =>
              button(action, glyph, () => {
                const reason = state === "rejected" ? reasonField() : null;
                modal(
                  action + " this revision?",
                  [
                    el("p", "", item.title + " by " + item.author),
                    el("p", "", item.description),
                    ...(reason ? [reason.field] : []),
                  ],
                  action,
                  glyph,
                  async () => {
                    await api(
                      "review/" + item.id,
                      "POST",
                      reason ? { state, note: reason.note.value } : { state },
                    );
                    await review();
                  },
                );
              });
            return card(
              item,
              null,
              label(item) + " by " + item.author,
              button("Source", "download", async () => exportFile((await api("review/" + item.id)).project)),
              decide("approved", "Approve", "check"),
              decide("rejected", "Reject", "x"),
            );
          }),
        )
      : empty("All caught up", "There are no projects waiting for your review."),
  );
}

// A room plays a public release or a starter.
function onlinePlay(item, play, stage, starter) {
  const invite = location.hash.match(
    /^#room=([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/,
  )?.[1];
  const label = invite ? "Join room" : "Play online";
  const build = item.build?.online;
  const details =
    (invite
      ? "Join the room or return to your seat. "
      : "Play online with up to " + (build?.players ?? playerLimit(item.project)) + " players. ") +
    (build
      ? "Players sign in and share their display names, what they do in the game and room chat. The host’s browser runs and saves the room, separate from solo saves."
      : "Players sign in and share their display names. The host runs the game and receives guests’ arrow key and Space inputs.");
  const enter = async () => {
    const { openGameRoom } = await import("./game-room.js");
    const query = (starter ? "?example=" : "?share=") + encodeURIComponent(item.id);
    const room = invite || (await api("rooms" + query, "POST", {})).room;
    await exitFullscreen(stage);
    history.replaceState(null, "", "/" + query + "#room=" + room);
    await openGameRoom({
      main,
      item,
      room,
      csrf: session.csrf,
      query,
      tracing: stage.dataset.tracing,
      profile: session.saveProfile,
      invited: !!invite,
    });
  };
  const online = button(
    label,
    "gamepad-2",
    () => {
      if (session.user) {
        play.disabled = true;
        return enter().finally(() => {
          play.disabled = false;
        });
      }
      modal(
        "Play online",
        [
          el("p", "", details),
          el("p", "", "Sign in to Blockworked and return to this tab to play with a friend."),
          signIn(),
        ],
        "Check sign-in",
        "refresh-cw",
        async () => {
          session = await api("session");
          if (!session.user) throw new Error("Sign in before joining a room.");
          location.reload();
        },
      );
    },
    invite ? "primary" : "",
  );
  if (invite) play.classList.remove("primary");
  play.replaceChildren(icon("play"), "Play solo");
  return { online, details, invite };
}

async function projectPage(source, id) {
  const draft = source === "draft";
  const starter = source === "example";
  const published = source === "share" || source === "game";
  let item;
  if (starter) {
    const listing = (await api("examples?id=" + encodeURIComponent(id)))[0];
    if (!listing) throw new Error("Starter project unavailable.");
    item = { ...listing, gameId: "example:" + listing.id, project: await api("examples/" + listing.id) };
  } else {
    item = await api(
      (draft ? "projects/" : source === "game" ? "games/" : "shared/") + encodeURIComponent(id),
    );
  }
  document.title = item.title + " - Blockloom";
  if (item.build) item.hosted = true;
  const scene = el("div", "player", cover(item));
  const saveInfo = el("p");
  saveInfo.role = "status";
  const hosted = starter || !!item.build;
  const graphics = hosted ? graphicsSettings(item) : null;
  const { gameStorage, roomStorage } = hosted ? await import("./hosted-saves.js") : {};
  const saves = hosted ? gameStorage(item, draft, session.saveProfile) : null;
  const kept = hosted ? [saves] : [];
  if (item.build?.online && !draft && session.user)
    for (const role of ["host", "guest"]) kept.push(roomStorage(item, session.saveProfile, role));
  const report = (message) => {
    saveInfo.textContent = message;
  };
  const saveHint = draft
    ? "Preview saves stay in this browser, separate from published games."
    : session.user
      ? "Saves stay in this browser for your account."
      : "Guest saves stay in this browser, separate from signed-in saves.";
  report(saveHint);
  const clear = button("Clear saves", "trash-2", () => {
    modal(
      "Clear saves for this game?",
      [el("p", "", "This deletes every save for this game in this browser, online rooms included. You cannot undo this.")],
      "Clear saves",
      "trash-2",
      async () => {
        await Promise.all(kept.map((storage) => storage.clear()));
        clear.hidden = true;
        report("Saves cleared.");
      },
      "danger",
    );
  });
  clear.hidden = true;
  async function showSaves() {
    if (!saves) return;
    const found = await Promise.all(kept.map((storage) => storage.read().catch(() => null)));
    // A room's save is text. A solo game's is a map of its slots.
    clear.hidden = !!controller || !found.some((save) => save?.size || save?.length);
  }
  let controller, dispose, capture;
  const thumbnail = button("Set thumbnail", "monitor", async () => {
    const pixels = await capture();
    const preview = el("canvas", "cover");
    preview.width = 640;
    preview.height = 360;
    preview.getContext("2d").putImageData(new ImageData(pixels, 640, 360), 0, 0);
    modal("Use this thumbnail?", [
      preview,
      el("p", "", "This image appears on this revision, including any public links. Check it for private information."),
    ], "Use thumbnail", "check", async () => {
      const rgb = new Uint8Array(640 * 360 * 3);
      for (let i = 0, j = 0; i < pixels.length; i++) if (i % 4 !== 3) rgb[j++] = pixels[i];
      let text = "";
      for (let i = 0; i < rgb.length; i += 16384) text += String.fromCharCode(...rgb.subarray(i, i + 16384));
      await api("projects/" + id + "/cover", "PUT", { revision: item.revision, pixels: btoa(text) });
      notice("Thumbnail saved.");
    });
  });
  thumbnail.hidden = true;
  showSaves();
  const status = el("span");
  status.role = "status";
  const reset = (message = "") => {
    thumbnail.hidden = true;
    if (hosted && touchFirst()) exitFullscreen(stage);
    graphics?.lock(false);
    controller?.abort();
    dispose?.();
    dispose = controller = null;
    showSaves();
    scene.replaceChildren(cover(item));
    play.replaceChildren(icon("play"), message ? "Retry" : multiplayer ? "Play solo" : "Play");
    status.textContent = message;
    if (multiplayer) multiplayer.online.disabled = false;
  };
  const play = button(
    "Play",
    "play",
    async () => {
      if (controller) return reset();
      // The page leaves a phone too little room for a game and its touch controls.
      if (hosted && touchFirst()) enterFullscreen(stage, true).catch(() => {});
      if (multiplayer) multiplayer.online.disabled = true;
      controller = new AbortController();
      const { signal } = controller;
      if (hosted) {
        graphics.lock(true);
        clear.hidden = true;
        report(saveHint);
        play.replaceChildren(icon("square"), "Cancel");
        const retrying = !!status.textContent;
        status.textContent = "Loading player…";
        try {
          const { playHosted } = await import("./hosted.js");
          if (starter && (!item.build || retrying)) {
            const [{ exampleBuild }, player] = await Promise.all([
              import("./example-build.js"),
              api("engines/current"),
            ]);
            if (signal.aborted) return;
            const { build, data } = await exampleBuild(item.project, player, item.player_world);
            if (signal.aborted) return;
            item.build = build;
            item.opening = data;
          }
          if (signal.aborted) return;
          capture = playHosted(
            scene,
            item,
            draft,
            signal,
            () => {
              thumbnail.hidden = false;
              play.replaceChildren(icon("square"), "Stop");
              status.textContent = "";
            },
            reset,
            retrying,
            saves,
            report,
          );
        } catch (error) {
          if (!signal.aborted) reset(error.message);
        }
        return;
      }
      try {
        const { playShared } = await import("./player.js");
        dispose = await playShared(scene, item.project, controller.signal, null, null, source + ":" + id);
        play.replaceChildren(icon("square"), "Stop");
      } catch (e) {
        if (multiplayer) multiplayer.online.disabled = false;
        controller.abort();
        controller = null;
        scene.replaceChildren(cover(item));
        throw e;
      }
    },
    "primary",
  );
  window.addEventListener("pagehide", () => controller?.abort(), { once: true });
  const controls = el("div", "tools", play);
  if (hosted) controls.append(status);
  const stage = el("div", "play-stage", scene, controls);
  const enabled =
    !draft && item.kind === "game" && (item.build ? item.build.online : item.project?.multiplayer?.enabled);
  const multiplayer = enabled ? onlinePlay(item, play, stage, starter) : null;
  if (multiplayer) {
    controls.replaceChildren(el("div", "buttons", play, multiplayer.online), status);
    window.addEventListener("hashchange", () => location.reload());
  }
  addFullscreen(stage, controls, hosted);
  const actions = el("div", "tools");
  if (!published && item.project) {
    actions.append(link("Edit", "pencil", draft ? studio(item.id) : "/studio?example=" + item.id, "button"));
  }
  if (draft && item.build) actions.append(thumbnail);
  if (item.project) actions.append(button("Download source", "download", () => exportFile(item.project)));
  if (!draft) {
    actions.append(
      button(multiplayer?.invite ? "Copy game link" : "Copy link", "link", async () => {
        await navigator.clipboard.writeText(
          location.origin +
            (starter ? "/?example=" + item.id : source === "game" ? gameLink(id) : share(item.id)),
        );
        notice("Link copied.");
      }),
    );
  }
  if (published && session.user?.admin && item.kind === "game") {
    actions.append(
      button(
        "Remove game",
        "trash-2",
        () => {
          const reason = reasonField();
          modal(
            "Remove “" + item.title + "”?",
            [
              el(
                "p",
                "",
                "All published game revisions will leave Discover and their links will stop working. The creator keeps the private draft.",
              ),
              reason.field,
            ],
            "Remove game",
            "trash-2",
            async () => {
              await api("submissions/" + item.id + "/remove", "POST", { note: reason.note.value });
              location.replace("/");
            },
            "danger",
          );
        },
        "danger",
      ),
    );
  }
  const author = draft ? session.user.name : starter ? "Blockworked" : item.author;
  const credit = label(item) + " by " + author;
  const byline = published ? credit : metadata(credit, draft ? "Private draft" : "Starter project");
  const requirement = hosted ? graphics.box : deviceRequirement(item.project, stage);
  const info = el(
    "section",
    "",
    el("h1", "", item.title),
    el("p", "", byline),
    el("p", "", item.description),
    ...(enabled ? [el("p", "", multiplayer.details)] : []),
    ...(hosted ? [el("p", "", "This Web build needs WebGPU."), saveInfo, clear] : []),
    ...(requirement ? [requirement] : []),
    actions,
  );
  main.replaceChildren(
    draft
      ? link("My projects", "arrow-left", "/?tab=mine", "quiet")
      : link("Discover", "arrow-left", "/", "quiet"),
    el("div", "details", stage, info),
  );
  if (starter && params.get("play") === "1" && !location.hash) play.click();
}
async function discover() {
  const filters = el("nav", "filters");
  const kind = params.get("kind") || "",
    q = params.get("q") || "";
  for (const [value, text] of [
    ["", "All"],
    ["game", "Games"],
    ["app", "Apps"],
  ]) {
    const next = new URLSearchParams();
    if (value) next.set("kind", value);
    if (q) next.set("q", q);
    const a = Object.assign(el("a", "", text), { href: "/?" + next });
    if (value === kind) a.setAttribute("aria-current", "page");
    filters.append(a);
  }
  const input = Object.assign(el("input"), {
    value: q,
    maxLength: 100,
    type: "search",
    placeholder: "Search projects and creators",
    name: "q",
  });
  input.setAttribute("aria-label", "Search projects and creators");
  const search = el("form", "search", icon("search"), input);
  if (kind) search.append(Object.assign(el("input"), { type: "hidden", name: "kind", value: kind }));
  filters.setAttribute("aria-label", "Project type");
  const [items, examples] = await Promise.all([api("discover?" + params), api("examples")]);
  main.replaceChildren(el("h1", "catalog-title", "Discover"), filters, search);
  if (items.length)
    main.append(
      gallery(items.map((item) => card(item, gameLink(item.gameId), label(item) + " by " + item.author))),
    );

  const starters = examples.filter(
    (x) =>
      (!kind || x.kind === kind) &&
      [x.title, x.description, x.dimension ?? "2D"].join(" ").toLowerCase().includes(q.trim().toLowerCase()),
  );
  if (!items.length && !starters.length)
    main.append(
      empty(
        "No matching projects",
        "Try a different title or creator.",
        link("Clear search", "x", "/", "button"),
      ),
    );
  if (starters.length)
    main.append(
      el("h2", "section-title", "Starter projects"),
      gallery(
        starters.map((item) => {
          const href = "/?example=" + item.id;
          const node = card(item, href, label(item));
          node.classList.add("starter");
          const title = node.querySelector("h3");
          if (item.dimension)
            title.replaceChildren(el("span", "", item.title), el("small", "dimension", item.dimension));
          title.append(icon(item.kind === "game" ? "gamepad-2" : "panels-top-left"));
          node.querySelector("small:not(.dimension)").remove();
          node.append(
            el(
              "div",
              "buttons",
              link("Play", "play", href + "&play=1", "button"),
              link("Edit", "pencil", "/studio?example=" + item.id, "quiet"),
            ),
          );
          return node;
        }),
      ),
    );
}
async function open() {
  session = await api("session");
  const user = session.user;
  function nav(title, key) {
    const a = Object.assign(el("a", "", title), { href: key ? "/?tab=" + key : "/" });
    if (tab === key) a.setAttribute("aria-current", "page");
    $("nav").append(a);
  }
  nav("Discover", null);
  nav("My projects", "mine");
  if (user?.admin) nav("Review", "review");
  $("#actions").append(
    user
      ? button("Create", "plus", () => projectForm(), "primary")
      : button("Create", "plus", browserDraft, "primary"),
    user
      ? el(
          "details",
          "account",
          el("summary", "", icon("circle-user-round"), user.name, icon("chevron-down")),
          el("section", "", external("Blockworked account", "external-link", "/account")),
        )
      : signIn(),
  );
  window.addEventListener("focus", async () => {
    try {
      if ((await api("session")).csrf !== session.csrf) location.reload();
    } catch {
      notice("Could not verify your account. Reload to try again.");
    }
  });
  for (const source of ["share", "game", "draft", "example"]) {
    if (params.has(source)) return projectPage(source, params.get(source));
  }
  if (tab === "mine") await mine();
  else if (tab === "review" && user?.admin) await review();
  else await discover();
}
window.addEventListener("pageshow", (e) => {
  if (e.persisted) location.reload();
});
open().catch((e) =>
  main.replaceChildren(
    empty("Unable to open projects", e.message, link("Discover", "compass", "/", "button")),
  ),
);
