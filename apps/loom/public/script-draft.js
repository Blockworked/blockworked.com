// A local editor. Source stays in this dialog until the author exports a file.
const maxBytes = 256 * 1024;
const encoder = new TextEncoder();
const size = (s) => encoder.encode(s).length;

export function checkSource(text) {
  if (size(text) > maxBytes || text.replace(/\n$/, "").split("\n").length > 2500)
    throw Error("Use a script up to 256 KiB and 2,500 lines.");
  if (text.includes("\0")) throw Error("Choose a UTF-8 Rust source file.");
}

export function destination(text, position) {
  const parsed = /^(\d+)(?:\s*:\s*(\d+))?$/.exec(position.trim());
  const line = Number(parsed?.[1]),
    column = Number(parsed?.[2] ?? 1);
  const lines = text.split("\n");
  if (!line || line > lines.length || !column || !Number.isSafeInteger(column))
    throw Error("Enter a line in this file, such as 1 or 1:4.");
  const start = lines.slice(0, line - 1).reduce((n, s) => n + s.length + 1, 0);
  return (
    start +
    Array.from(lines[line - 1])
      .slice(0, column - 1)
      .join("").length
  );
}

// The browser's selection indices are UTF-16. Keep non-overlapping matches in that space.
export function matches(text, query) {
  const found = [];
  if (query)
    for (let i = text.indexOf(query); i >= 0; i = text.indexOf(query, i + query.length)) found.push(i);
  return found;
}

export function replaceMatches(text, query, replacement) {
  const count = matches(text, query).length;
  if (!count) return text;
  if (size(text) + count * (size(replacement) - size(query)) > maxBytes)
    throw Error("Replacement exceeds 256 KiB. Use a shorter replacement.");
  const next = text.replaceAll(query, () => replacement);
  checkSource(next);
  return next;
}

export function openScriptDraft() {
  if (document.querySelector("#script-draft")) return;
  const dialog = document.createElement("dialog");
  dialog.id = "script-draft";
  dialog.setAttribute("aria-label", "Rust script");
  dialog.innerHTML = `
    <div class="script-row">
      <strong>Rust script</strong>
      <input data-name aria-label="File name" maxlength="128" value="script.rs" spellcheck="false">
      <input hidden type="file" accept=".rs" aria-label="Rust file">
      <button data-open>Open</button>
      <button data-find title="Find and replace (Ctrl+F)">Find</button>
      <button data-jump title="Go to line (Ctrl+G)">Go to line</button>
      <button data-export class="primary" title="Export .rs (Ctrl+S)">Export</button>
      <button data-close>Close</button>
    </div>
    <div class="script-row" data-search hidden>
      <input data-query aria-label="Find text" placeholder="Find text" maxlength="4096" spellcheck="false">
      <small data-count role="status"></small>
      <button data-prev>Previous</button><button data-next>Next</button>
      <input data-with aria-label="Replace with" placeholder="Replace with" maxlength="4096" spellcheck="false">
      <button data-one>Replace</button><button data-all>Replace all</button>
    </div>
    <div class="script-row" data-line hidden>
      <input data-location aria-label="Line and column" placeholder="Line or line:column" maxlength="32">
      <button data-go>Go</button>
    </div>
    <div class="script-editor">
      <pre aria-hidden="true"></pre>
      <textarea autofocus aria-label="Rust source" spellcheck="false" autocorrect="off" autocapitalize="off" autocomplete="off" wrap="off"></textarea>
    </div>
    <div class="script-row">
      <small data-caret></small><small data-state></small>
      <small>Local only. Export to attach and compile in Blockloom desktop.</small>
    </div>
    <div role="alert"></div>
    <div class="script-row" data-confirm hidden>
      <strong>Discard unexported changes?</strong>
      <button data-keep>Keep editing</button>
      <button data-discard class="danger">Discard</button>
    </div>`;
  document.body.append(dialog);
  const find = (selector) => dialog.querySelector(selector);
  const get = (key) => find("[data-" + key + "]");
  const source = find("textarea"),
    gutter = find("pre"),
    file = find('[type="file"]');
  const name = get("name"),
    query = get("query"),
    replacement = get("with"),
    position = get("location");
  const error = find("[role=alert]");
  let saved = "",
    savedName = name.value,
    eol = "\n",
    pending,
    lineCount;
  const dirty = () => source.value !== saved || name.value !== savedName;
  const encode = (text) => text.replaceAll("\n", eol);
  function unload(event) {
    if (dirty()) {
      event.preventDefault();
      event.returnValue = true;
    }
  }
  window.addEventListener("beforeunload", unload);
  function close() {
    window.removeEventListener("beforeunload", unload);
    dialog.close();
    dialog.remove();
  }
  function protect(action) {
    if (!dirty()) return action();
    pending = action;
    get("confirm").hidden = false;
    get("keep").focus();
  }
  function keep() {
    pending = null;
    get("confirm").hidden = true;
    source.focus();
  }
  get("keep").onclick = keep;
  get("discard").onclick = () => {
    const action = pending;
    keep();
    action?.();
  };
  function guard(action) {
    error.textContent = "";
    try {
      action();
    } catch (err) {
      error.textContent = err.message;
    }
  }
  function caret() {
    const before = source.value.slice(
      0,
      source.selectionDirection === "backward" ? source.selectionStart : source.selectionEnd,
    );
    get("caret").textContent =
      "Ln " +
      before.split("\n").length +
      ", Col " +
      (1 + Array.from(before.slice(before.lastIndexOf("\n") + 1)).length);
  }
  function refresh() {
    const lines = Math.min(2501, source.value.split("\n").length);
    if (lines !== lineCount) {
      lineCount = lines;
      gutter.textContent = Array.from({ length: lines }, (_, i) => i + 1).join("\n");
    }
    get("state").textContent = dirty() ? "Modified" : "";
    caret();
  }
  function select(start, end = start) {
    source.setSelectionRange(start, end);
    const rows = source.value.slice(0, start).split("\n");
    const line = rows.length - 1;
    const row = parseFloat(getComputedStyle(source).lineHeight);
    source.scrollTop = line * row - source.clientHeight / 2;
    const ruler = document.createElement("canvas").getContext("2d");
    ruler.font = getComputedStyle(source).font;
    source.scrollLeft = ruler.measureText(rows[line].replaceAll("\t", "    ")).width - source.clientWidth / 2;
    caret();
  }
  function search(direction) {
    const hits = matches(source.value, query.value);
    const start = source.selectionStart,
      end = source.selectionEnd;
    let index =
      direction < 0
        ? hits.findLastIndex((i) => i + query.value.length <= start)
        : hits.findIndex((i) => i >= (direction ? end : start));
    if (index < 0) index = direction < 0 ? hits.length - 1 : 0;
    if (hits.length) select(hits[index], hits[index] + query.value.length);
    get("count").textContent = !query.value
      ? ""
      : hits.length
        ? index + 1 + " of " + hits.length
        : "No matches";
  }
  function show(line, replace = false) {
    get("search").hidden = line;
    get("line").hidden = !line;
    const selected = source.value.slice(source.selectionStart, source.selectionEnd);
    if (!line && selected && !selected.includes("\n") && selected.length <= 4096) query.value = selected;
    if (!line) search(0);
    const field = line ? position : replace && query.value ? replacement : query;
    field.focus();
    field.select();
  }
  function hide() {
    get("search").hidden = get("line").hidden = true;
    error.textContent = "";
    source.focus();
  }
  function jump() {
    guard(() => {
      const offset = destination(source.value, position.value);
      hide();
      select(offset);
    });
  }
  function replace(all) {
    guard(() => {
      const text = source.value,
        term = query.value,
        value = replacement.value;
      const start = source.selectionStart,
        end = source.selectionEnd;
      if (!term || value === term) return;
      if (!all && (text.slice(start, end) !== term || !matches(text, term).includes(start))) return search(0);
      const next = all ? replaceMatches(text, term, value) : text.slice(0, start) + value + text.slice(end);
      checkSource(encode(next));
      if (next === text) return;
      const field = document.activeElement;
      source.focus();
      if (all) source.select();
      // Keep each replacement in the textarea's native undo history.
      const insert = all ? next : value;
      if (!document.execCommand(insert ? "insertText" : "delete", false, insert))
        source.setRangeText(insert, source.selectionStart, source.selectionEnd, "end");
      refresh();
      search(1);
      if (field instanceof HTMLInputElement) field.focus();
    });
  }
  file.onchange = async () => {
    const selected = file.files[0];
    file.value = "";
    if (!selected) return;
    try {
      if (!/\.rs$/i.test(selected.name) || selected.size > maxBytes)
        throw Error("Open a .rs file up to 256 KiB.");
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await selected.arrayBuffer());
      checkSource(text);
      if (!dialog.open) return;
      protect(() => {
        eol = text.includes("\r\n") ? "\r\n" : "\n";
        name.value = savedName = selected.name;
        source.value = saved = text.replace(/\r\n?/g, "\n");
        hide();
        select(0);
        refresh();
      });
    } catch (err) {
      error.textContent = err instanceof TypeError ? "Open a UTF-8 Rust file." : err.message;
    }
  };
  function download() {
    guard(() => {
      const text = encode(source.value);
      checkSource(text);
      const filename = name.value.trim();
      if (!/^[^/\\\x00-\x1f]+\.rs$/i.test(filename)) throw Error("Enter a file name ending in .rs.");
      const link = document.createElement("a");
      link.download = filename;
      link.href = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      savedName = name.value = filename;
      saved = source.value;
      keep();
      refresh();
    });
  }
  source.oninput = name.oninput = () => {
    if (pending) keep();
    refresh();
    guard(() => checkSource(encode(source.value)));
  };
  source.onselectionchange = caret;
  source.onscroll = () => {
    gutter.scrollTop = source.scrollTop;
  };
  get("open").onclick = () => file.click();
  get("find").onclick = () => show(false);
  get("jump").onclick = () => show(true);
  get("go").onclick = jump;
  get("next").onclick = () => search(1);
  get("prev").onclick = () => search(-1);
  get("one").onclick = () => replace(false);
  get("all").onclick = () => replace(true);
  get("export").onclick = download;
  get("close").onclick = () => protect(close);
  query.oninput = () => search(0);
  dialog.oncancel = (event) => {
    event.preventDefault();
    if (pending) keep();
    else if (!get("line").hidden || !get("search").hidden) hide();
    else protect(close);
  };
  dialog.onkeydown = (event) => {
    event.stopPropagation();
    if (event.isComposing) return;
    const key = event.key.toLowerCase();
    const command = event.ctrlKey || event.metaKey;
    if (command && key === "f") show(false);
    else if (command && key === "h") show(false, true);
    else if (command && key === "g") show(true);
    else if (command && key === "s") download();
    else if (command && key === "o") file.click();
    else if (key === "f3" || (key === "enter" && event.target === query)) {
      if (!query.value || get("search").hidden) show(false);
      else search(event.shiftKey ? -1 : 1);
    } else if (key === "enter" && event.target === replacement) replace(false);
    else if (key === "enter" && event.target === position) jump();
    else return;
    event.preventDefault();
  };
  refresh();
  dialog.showModal();
}
