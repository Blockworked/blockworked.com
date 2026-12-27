// Only the website chooses the account, game and draft namespace.
const limit = 4 * 1024 * 1024;
const encoder = new TextEncoder();
let connection;
function open() {
  return (connection ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("loom-player-saves", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("games");
    request.onblocked = request.onerror = reject;
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        connection = undefined;
      };
      resolve(db);
    };
  }));
}

function valid(key, value) {
  return (
    typeof key === "string" &&
    key.length <= 1024 &&
    /^(blockloom-save:|blockloom-plugin-save:|blockloom:surfaces:).+/.test(key) &&
    typeof value === "string" &&
    value.length <= limit
  );
}

function bounded(entries) {
  if (!(entries instanceof Map) || entries.size > 512) return false;
  let bytes = 0;
  for (const [key, value] of entries) {
    if (!valid(key, value)) return false;
    bytes += encoder.encode(key).length + encoder.encode(value).length;
    if (bytes > limit) return false;
  }
  return true;
}

export function gameStorage(item, draft, profile, kind = draft ? "draft" : "release") {
  const id = draft ? item.id : item.gameId;
  const scope = [profile, kind, id];
  async function change(edit) {
    if (!profile || !id) throw Error("Missing save identity. Reload the game.");
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("games", edit ? "readwrite" : "readonly");
      const store = tx.objectStore("games");
      let entries;
      tx.onabort = () => reject(Error("Browser storage unavailable. Allow site data or free space."));
      tx.oncomplete = () => resolve(entries);
      if (edit === "clear") {
        store.delete(scope);
        return;
      }
      // Read and update in one transaction so tabs cannot replace unrelated slots.
      const request = store.get(scope);
      request.onsuccess = () => {
        entries = request.result ?? new Map();
        if (!(entries instanceof Map)) return tx.abort();
        if (edit) edit(entries);
        if (!bounded(entries)) return tx.abort();
        if (edit) {
          if (entries.size) store.put(entries, scope);
          else store.delete(scope);
        }
      };
    });
  }
  return {
    read: () => change(),
    clear: () => change("clear"),
    async write(key, value) {
      if (!valid(key, value === null ? "" : value)) throw Error("Unsupported save entry.");
      return change((entries) => {
        if (value === null) entries.delete(key);
        else entries.set(key, value);
      });
    },
  };
}

// One save per game, account and role, apart from solo progress.
const roomKey = "blockloom-save:room";
export function roomStorage(item, profile, role) {
  const storage = gameStorage(item, false, profile, "room-" + role);
  return {
    read: async () => (await storage.read()).get(roomKey) ?? "",
    write: (value) => storage.write(roomKey, value),
    clear: storage.clear,
  };
}
