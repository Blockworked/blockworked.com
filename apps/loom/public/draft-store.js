// GPUI writes synchronously. Large drafts keep a revision in the original slot
// so another tab can reject a stale edit before it enters undo history.
const prefix = "loom-idb:";
const bucket = "drafts";
const changed = "Another tab changed this draft. Reload before editing.";
const failure = "Draft not saved. Download your project before leaving, then free browser storage.";

export function isStoredDraft(value) {
  return value?.startsWith(prefix);
}

function database() {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("blockloom-guest", 1);
    open.onupgradeneeded = () => open.result.createObjectStore(bucket);
    open.onerror = open.onblocked = reject;
    open.onsuccess = () => {
      const db = open.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
  });
}

function load(db, key) {
  return new Promise((resolve, reject) => {
    const request = db.transaction(bucket).objectStore(bucket).get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = reject;
  });
}

export async function openDraft(key, report) {
  const db = await database().catch(() => null);
  let slot = localStorage.getItem(key);
  let raw = slot;
  if (isStoredDraft(slot)) {
    const stored = await load(db, key).catch(() => {
      throw Error("Cannot open this browser draft. Enable site storage and reload.");
    });
    const separator = slot.indexOf("\n");
    const revision = separator < 0 ? slot : slot.slice(0, separator);
    const backup = separator < 0 ? null : slot.slice(separator + 1);
    const current = localStorage.getItem(key);
    if (current !== slot && current !== revision) throw Error(changed);
    slot = current;
    if (stored?.revision === revision) {
      raw = stored.raw;
      if (backup && slot !== revision) localStorage.setItem(key, revision);
      slot = revision;
    } else {
      // A tab closed during an aborted write. Keep the last committed edit.
      raw = stored?.raw ?? backup;
      if (!raw) throw Error("Draft unavailable. Restore a downloaded copy before editing.");
      slot = stored?.revision ?? backup;
      localStorage.setItem(key, slot);
      report("The last edit did not finish saving. Restored the previous draft.");
    }
  }
  let durable = slot,
    saving = false,
    failed = false;
  function write(next) {
    if (localStorage.getItem(key) !== slot) throw Error(changed);
    try {
      localStorage.setItem(key, next);
      const wasLarge = isStoredDraft(slot);
      durable = slot = next;
      saving = failed = false;
      if (wasLarge) {
        try {
          db.transaction(bucket, "readwrite").objectStore(bucket).delete(key);
        } catch {
          /* The local copy is already durable. */
        }
      }
      return;
    } catch (err) {
      if (err.name !== "QuotaExceededError" || !db) throw Error(failure);
    }
    const revision = prefix + crypto.randomUUID();
    // Retain the small draft until its first large replacement commits.
    let pending = revision + (!durable || isStoredDraft(durable) ? "" : "\n" + durable);
    let tx;
    try {
      tx = db.transaction(bucket, "readwrite", { durability: "strict" });
      tx.objectStore(bucket).put({ revision, raw: next }, key);
      try {
        localStorage.setItem(key, pending);
      } catch (err) {
        // Even the revision prefix can overflow an already full slot.
        if (err.name !== "QuotaExceededError" || pending === revision) throw err;
        pending = revision;
        localStorage.setItem(key, pending);
      }
      // Hand off before yielding so an immediate navigation can finish this write.
      tx.commit?.();
    } catch {
      try {
        tx?.abort();
      } catch {
        /* Already aborted. */
      }
      if (localStorage.getItem(key) === pending) restore(slot);
      throw Error(failure);
    }
    slot = pending;
    saving = true;
    failed = false;
    tx.oncomplete = () => {
      if (!isStoredDraft(slot)) return;
      durable = revision;
      if (slot !== pending) return;
      saving = false;
      if (pending !== revision) {
        const current = localStorage.getItem(key);
        if (current === pending) localStorage.setItem(key, revision);
        if (current === pending || current === revision) slot = revision;
      }
      report();
    };
    tx.onabort = () => {
      if (slot !== pending) return;
      saving = false;
      failed = true;
      try {
        if (localStorage.getItem(key) === pending) {
          restore(durable);
          slot = durable;
        }
      } finally {
        report(failure);
      }
    };
  }
  function restore(value) {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  }
  return {
    raw,
    write,
    get dirty() {
      return saving || failed;
    },
    get status() {
      return failed ? "Unsaved changes" : saving ? "Saving…" : "Saved in this browser";
    },
  };
}
