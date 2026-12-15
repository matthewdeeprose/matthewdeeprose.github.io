/**
 * Image Maker store - keeps the newest images in IndexedDB (FI-8). NO DOM, no spoken line.
 *
 * Its OWN database ("ImageMakerStore"); it never shares Image Describer's. The pattern is
 * image-describer/image-describer-cache.js: a keyPath store with an index, an IIFE and one
 * window global.
 *
 * EVERY METHOD NEVER REJECTS. On any failure (no IndexedDB, a blocked or failed open, a
 * quota error, a private window) it logs, resolves a plain { ok: false } and the tool goes on
 * with session-only cards. The picture is stored as a Blob, not a data URL.
 *
 * @version 1.0.0 (FI-8)
 * @date 21 November 2026
 */

(function () {
  "use strict";

  // ============================================================================
  // LOGGING CONFIGURATION
  // ============================================================================

  const LOG_LEVELS = {
    ERROR: 0,
    WARN: 1,
    INFO: 2,
    DEBUG: 3,
  };

  const DEFAULT_LOG_LEVEL = LOG_LEVELS.WARN;
  const ENABLE_ALL_LOGGING = false;
  const DISABLE_ALL_LOGGING = false;

  function shouldLog(level) {
    if (DISABLE_ALL_LOGGING) return false;
    if (ENABLE_ALL_LOGGING) return true;
    return level <= DEFAULT_LOG_LEVEL;
  }

  function logError(message, ...args) {
    if (shouldLog(LOG_LEVELS.ERROR))
      console.error(`[ImageMakerStore ERROR] ${message}`, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[ImageMakerStore WARN] ${message}`, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[ImageMakerStore INFO] ${message}`, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[ImageMakerStore DEBUG] ${message}`, ...args);
  }

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  const DB_NAME = "ImageMakerStore";
  const DB_VERSION = 1;
  const STORE_NAME = "images";
  const INDEX_CREATED_AT = "createdAt";

  // The owner's ruling (20 November 2026): the newest 20 are kept.
  const MAX_IMAGES = 20;

  const MODE = Object.freeze({ READ: "readonly", WRITE: "readwrite" });

  // ============================================================================
  // DATABASE CONNECTION
  // ============================================================================

  let database = null;
  let opening = null;

  /** Open (or create) the database. Rejects on any failure; the public methods catch it. */
  function getDatabase() {
    if (database) return Promise.resolve(database);
    if (opening) return opening;

    opening = new Promise((resolve, reject) => {
      let request;
      try {
        if (!window.indexedDB) throw new Error("IndexedDB is not available");
        request = window.indexedDB.open(DB_NAME, DB_VERSION);
      } catch (error) {
        reject(error);
        return;
      }

      request.onupgradeneeded = () => {
        const created = request.result;
        if (created.objectStoreNames.contains(STORE_NAME)) return;
        const store = created.createObjectStore(STORE_NAME, { keyPath: "id" });
        store.createIndex(INDEX_CREATED_AT, INDEX_CREATED_AT, { unique: false });
        logInfo("object store created:", STORE_NAME);
      };
      request.onerror = () => reject(request.error || new Error("The database did not open."));
      request.onblocked = () => reject(new Error("The database open was blocked."));
      request.onsuccess = () => {
        database = request.result;
        // Dropped by the browser (cleared storage) or replaced by a newer version: reopen next time.
        database.onclose = () => {
          database = null;
        };
        database.onversionchange = () => {
          database.close();
          database = null;
        };
        resolve(database);
      };
    });

    const settled = () => {
      opening = null;
    };
    opening.then(settled, settled);
    return opening;
  }

  /**
   * Run one transaction. `work(store, setResult)` queues requests and may call setResult;
   * the promise resolves with that value when the transaction has COMPLETED.
   */
  function run(mode, work) {
    return getDatabase().then(
      (open) =>
        new Promise((resolve, reject) => {
          let result;
          const tx = open.transaction(STORE_NAME, mode);
          tx.oncomplete = () => resolve(result);
          tx.onerror = () => reject(tx.error || new Error("The transaction failed."));
          tx.onabort = () => reject(tx.error || new Error("The transaction was aborted."));
          work(tx.objectStore(STORE_NAME), (value) => {
            result = value;
          });
        })
    );
  }

  /** Newest first. Within one reply the lower number sits on top, as the tool shows it. */
  function newestFirst(a, b) {
    if (a.createdAt !== b.createdAt) return b.createdAt - a.createdAt;
    return a.number - b.number;
  }

  /** A job that must never reject: a failure is logged and becomes { ok: false }. */
  async function safely(label, job) {
    try {
      return await job();
    } catch (error) {
      logWarn(`${label} failed:`, error);
      return { ok: false };
    }
  }

  // ============================================================================
  // PUBLIC API
  // ============================================================================

  /** True when the database opens. */
  async function available() {
    try {
      await getDatabase();
      return true;
    } catch (error) {
      logWarn("IndexedDB is not available:", error);
      return false;
    }
  }

  /** Save one record, and in the same transaction drop the oldest beyond MAX_IMAGES. */
  function put(record) {
    return safely("put", async () => {
      const evicted = await run(MODE.WRITE, (store, setResult) => {
        store.put(record);
        setResult(0);
        const counted = store.count();
        counted.onsuccess = () => {
          const excess = counted.result - MAX_IMAGES;
          if (excess <= 0) return;
          let dropped = 0;
          const cursor = store.index(INDEX_CREATED_AT).openKeyCursor();
          cursor.onsuccess = () => {
            const at = cursor.result;
            if (!at || dropped >= excess) return;
            store.delete(at.primaryKey);
            dropped += 1;
            setResult(dropped);
            at.continue();
          };
        };
      });
      return { ok: true, evicted };
    });
  }

  /** Patch some fields of a record that is already stored. Never creates one. */
  function update(id, fields) {
    return safely("update", async () => {
      const found = await run(MODE.WRITE, (store, setResult) => {
        const read = store.get(id);
        read.onsuccess = () => {
          if (!read.result) {
            setResult(false);
            return;
          }
          store.put({ ...read.result, ...fields });
          setResult(true);
        };
      });
      return { ok: true, found: found === true };
    });
  }

  /** Every record, newest first. */
  function list() {
    return safely("list", async () => {
      const records = await run(MODE.READ, (store, setResult) => {
        const all = store.getAll();
        all.onsuccess = () => setResult(all.result.slice().sort(newestFirst));
      });
      return { ok: true, records };
    });
  }

  function remove(id) {
    return safely("remove", async () => {
      await run(MODE.WRITE, (store) => {
        store.delete(id);
      });
      return { ok: true };
    });
  }

  function clear() {
    return safely("clear", async () => {
      await run(MODE.WRITE, (store) => {
        store.clear();
      });
      return { ok: true };
    });
  }

  window.ImageMakerStore = Object.freeze({
    MAX_IMAGES,
    available,
    put,
    update,
    list,
    remove,
    clear,
  });
  logDebug("ImageMakerStore ready");
})();
