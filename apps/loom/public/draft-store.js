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
    const tx = db.transaction(bucket);
    const request = tx.objectStore(bucket).get(key);
    const assets = tx.objectStore(bucket).get(key + "#media");
    tx.oncomplete = () => resolve({ stored: request.result, assets: assets.result });
    tx.onabort = reject;
  });
}

// Erase the revision and its media together. Open tabs will reject stale writes.
export async function removeDraft(key) {
  const slot = localStorage.getItem(key);
  if (isStoredDraft(slot)) {
    const db = await database();
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(bucket, "readwrite");
        const store = tx.objectStore(bucket);
        if (slot !== localStorage.getItem(key)) return reject(Error(changed));
        store.delete(key);
        store.delete(key + "#media");
        tx.oncomplete = resolve;
        tx.onabort = () => reject(Error("Cannot remove this draft: reload Studio and try again."));
      });
    } finally {
      db.close();
    }
  }
  if (slot !== localStorage.getItem(key)) throw Error(changed);
  localStorage.removeItem(key);
}

export async function openDraft(key, report) {
  const db = await database().catch(() => null);
  let slot = localStorage.getItem(key);
  let raw = slot,
    media;
  if (isStoredDraft(slot)) {
    const { stored, assets } = await load(db, key).catch(() => {
      throw Error("Cannot open this browser draft. Enable site storage and reload.");
    });
    if (stored?.separate) {
      if (!(assets instanceof Map)) throw Error("Missing browser assets. Restore a downloaded copy.");
      media = assets;
    }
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
  let committedMedia = media;
  function write(next, assets) {
    if (localStorage.getItem(key) !== slot) throw Error(changed);
    if (!assets)
      try {
        localStorage.setItem(key, next);
        committedMedia = undefined;
        const wasLarge = isStoredDraft(slot);
        durable = slot = next;
        saving = failed = false;
        if (wasLarge) {
          try {
            const store = db.transaction(bucket, "readwrite").objectStore(bucket);
            store.delete(key);
            store.delete(key + "#media");
          } catch {
            /* The local copy is already durable. */
          }
        }
        return;
      } catch (err) {
        if (err.name !== "QuotaExceededError" || !db) throw Error(failure);
      }
    if (!db) throw Error(failure);
    const revision = prefix + crypto.randomUUID();
    // Retain the small draft until its first large replacement commits.
    let pending = revision + (!durable || isStoredDraft(durable) ? "" : "\n" + durable);
    let tx;
    try {
      tx = db.transaction(bucket, "readwrite", { durability: "strict" });
      const store = tx.objectStore(bucket);
      store.put({ revision, raw: next, separate: !!assets }, key);
      // Commit bytes and references together. Scene-only edits reuse the last
      // durable media set. An earlier pending transaction may still abort.
      if (assets) {
        if (saving || assets !== committedMedia) store.put(assets, key + "#media");
      } else store.delete(key + "#media");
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
      committedMedia = assets;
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
    media,
    write,
    get dirty() {
      return saving || failed;
    },
    get status() {
      return failed ? "Unsaved changes" : saving ? "Saving…" : "Saved in this browser";
    },
  };
}
