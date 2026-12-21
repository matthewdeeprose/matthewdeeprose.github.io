/**
 * @fileoverview MathPix Line-Tie Store - the open session's stored line ties, kept beside its text
 * @module MathPixLineTieStore
 * @version 1.0.0
 * @since LT-2c-2 (18 December 2026)
 *
 * The AI correction (LT-2b) ties the lines of the typed text to the handwriting
 * lines it came from. Those ties used to live in memory only. This store keeps
 * them with the session: one list per open session, in the stored form that
 * MathPixLineTies.toStored makes (LT-2c-1). It holds no marker text and none of
 * the document's words.
 *
 * NOTHING HERE IS SHOWN OR SPOKEN. No toast, no announcement, no live region, no
 * new element. The only output is the console at WARN. Keeping the ties is
 * behind the page-check trial switch (off by default): with it off, `record`
 * holds nothing and a ties file a ZIP already carries is kept as raw text, unread,
 * to be written back unchanged.
 *
 * THE LIST BELONGS TO THE OPEN SESSION, bound as the notes store binds its list:
 * by the identity of the restorer's `restoredSession` object. A held list, and
 * any carried text, is dropped the first time it is read after that object has
 * been replaced or nulled.
 *
 * Kept in the browser record (a named `lineTies` field, session-restorer-
 * confidence.js) and in the session ZIP (`metadata/line-ties.json`, written by
 * mathpix-total-downloader.js and read by session-restorer-restore.js).
 *
 * Every public function never throws.
 *
 * Load order: after mathpix-line-ties.js (it calls MathPixLineTies for the
 * stored form). Every caller guards this store's absence.
 *
 * @accessibility Nothing is shown or spoken (AGENTS.md § Announcements).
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
      console.error(`[LineTieStore] ${message}`, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[LineTieStore] ${message}`, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[LineTieStore] ${message}`, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[LineTieStore] ${message}`, ...args);
  }

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  /** The session ZIP entry that carries the ties. */
  const SAVED_PATH = "metadata/line-ties.json";

  /** The stored form's format number, read from the pure module (1 when it is absent). */
  const SAVED_FORMAT =
    window.MathPixLineTies && Number.isInteger(window.MathPixLineTies.STORED_FORMAT)
      ? window.MathPixLineTies.STORED_FORMAT
      : 1;

  /** Spaces in the written JSON, as the notes file is written. */
  const JSON_INDENT = 2;

  /** Fired on `document` after the held ties change (LT-3b), so a note card can draw or drop its "Show on page" button. */
  const CHANGE_EVENT = "mathpix:line-ties-changed";

  // ============================================================================
  // STATE
  // ============================================================================

  /** { stored, session } or null: the held stored wrapper and the session it belongs to. */
  let held = null;

  /** { text, session } or null: a file the ZIP carried that was not read, to be written back unchanged. */
  let carried = null;

  /** The open session object, or null. */
  function currentSession() {
    try {
      if (typeof window.getMathPixSessionRestorer !== "function") return null;
      const restorer = window.getMathPixSessionRestorer();
      return (restorer && restorer.restoredSession) || null;
    } catch (e) {
      logWarn("Could not read the open session", e);
      return null;
    }
  }

  /** Is the page-check trial switch on? Read at call time, never cached. */
  function switchOn() {
    try {
      const cfg = window.MATHPIX_CONFIG && window.MATHPIX_CONFIG.MMD_PREVIEW;
      return !!cfg && typeof cfg.isPageCheckTrialOn === "function" && cfg.isPageCheckTrialOn() === true;
    } catch (e) {
      return false;
    }
  }

  const copyOf = (value) => JSON.parse(JSON.stringify(value));

  /**
   * Tell the page the held ties changed. Sent a tick later, never while the caller is still working: a reader of the
   * ties (a note card being drawn) can be the very thing that found them gone, and an answer inside its own draw would
   * start a second draw inside the first. Nothing is shown or spoken by this event.
   */
  function emitChange() {
    try {
      Promise.resolve().then(() => {
        try {
          document.dispatchEvent(new CustomEvent(CHANGE_EVENT));
        } catch (e) {
          logWarn("The line-ties change event could not be sent", e);
        }
      });
    } catch (e) {
      logWarn("The line-ties change event could not be queued", e);
    }
  }

  /** Drop a held list or carried text whose session has gone. */
  function dropIfStale() {
    const session = currentSession();
    if (held && held.session !== session) {
      logInfo("The session changed, so the held line ties were cleared");
      held = null;
      emitChange();
    }
    if (carried && carried.session !== session) {
      logInfo("The session changed, so the carried line-ties file was cleared");
      carried = null;
    }
  }

  // ============================================================================
  // PUBLIC API
  // ============================================================================

  /**
   * At Apply, with the switch on: hold the ties of the correction just applied, in
   * the stored form. Replaces anything held (the second-correction rule). Empty or
   * absent ties, the switch off, a missing pure module or no open session: nothing
   * is held and what was held stays as it was.
   * @param {{ ties: Array<object>, text: string, tally?: object, sent?: number, appliedAt?: number }} applied - the frozen record of LT-2b
   * @returns {boolean} true when a list is now held from this call
   */
  function record(applied) {
    try {
      if (!switchOn()) return false;
      const pure = window.MathPixLineTies;
      if (!pure || typeof pure.toStored !== "function") return false;
      if (!applied || !Array.isArray(applied.ties) || applied.ties.length === 0) return false;
      if (typeof applied.text !== "string") return false;
      const session = currentSession();
      if (!session) return false;

      const tally = applied.tally;
      const stored = pure.toStored(applied.ties, applied.text, {
        savedAt: new Date().toISOString(),
        appliedAt: Number.isFinite(applied.appliedAt) ? new Date(applied.appliedAt).toISOString() : null,
        sent: applied.sent,
        tally: tally && typeof tally === "object" ? { hosts: tally.hosts, tied: tally.tied, untied: tally.untied } : null,
      });
      held = { stored: copyOf(stored), session };
      carried = null;
      logInfo(`Line ties held: ${stored.ties.length}`);
      emitChange();
      return true;
    } catch (e) {
      logError("Line ties could not be recorded", e);
      return false;
    }
  }

  /**
   * The held stored wrapper (a copy) for the open session, or undefined when nothing is held.
   * @returns {object|undefined}
   */
  function tiesForSession() {
    try {
      dropIfStale();
      return held ? copyOf(held.stored) : undefined;
    } catch (e) {
      logWarn("Held line ties could not be read", e);
      return undefined;
    }
  }

  /**
   * The text of metadata/line-ties.json for the session being saved: the held wrapper as JSON; else the raw text a
   * restore carried; else null (nothing is written, so a session without ties builds the same archive as before).
   * @returns {string|null}
   */
  function savedText() {
    try {
      dropIfStale();
      if (held) return JSON.stringify(held.stored, null, JSON_INDENT);
      return carried ? carried.text : null;
    } catch (e) {
      logWarn("The line-ties file could not be made", e);
      return null;
    }
  }

  /**
   * Hold a stored list read from a ZIP's file or a browser record. A refused file holds nothing; the caller carries its
   * raw text. A hostile list is dropped tie by tie (MathPixLineTies.cleanStored). Needs an open session.
   * @param {string|object} raw - the file's text, or its parsed value
   * @returns {{ ok: boolean, stored: (object|null), dropped: number, reason: (string|null) }} the cleanStored result
   */
  function restoreSaved(raw) {
    const refuse = (reason) => ({ ok: false, stored: null, dropped: 0, reason });
    try {
      const pure = window.MathPixLineTies;
      if (!pure || typeof pure.cleanStored !== "function") return refuse("no stored-ties reader");
      const result = pure.cleanStored(raw);
      if (!result || !result.ok) {
        logWarn(`Saved line ties refused: ${result ? result.reason : "no result"}`);
        return result || refuse("no result");
      }
      const session = currentSession();
      if (!session) return refuse("no open session");
      held = { stored: copyOf(result.stored), session };
      carried = null;
      emitChange();
      if (result.dropped > 0) logWarn(`${result.dropped} saved line tie(s) were dropped (not valid)`);
      logInfo(`Saved line ties held: ${result.stored.ties.length} kept, ${result.dropped} dropped`);
      return result;
    } catch (e) {
      logError("Saved line ties could not be restored", e);
      return refuse("unexpected error");
    }
  }

  /**
   * Keep a file's raw text, unread, to be written back unchanged by the next save (switch off, or a file that could not
   * be read). Needs an open session; with none, nothing is kept.
   * @param {string} text
   * @returns {void}
   */
  function carryRaw(text) {
    try {
      const session = currentSession();
      carried = typeof text === "string" && text !== "" && session ? { text, session } : null;
    } catch (e) {
      logWarn("The line-ties file could not be carried", e);
    }
  }

  /**
   * Forget the held list and any carried text (no unsaved mark, no save). Clear Local Saves uses it before it reads the
   * ZIP's own file again; a new restore uses it before it reads.
   * @returns {void}
   */
  function discard() {
    const had = held !== null;
    held = null;
    carried = null;
    if (had) emitChange();
  }

  /**
   * Where each held tie is NOW in `currentText`: MathPixLineTies.resolveStored over the held list, or [] when nothing
   * is held. Nothing in this build calls it but the rows; LT-3 will.
   * @param {string} currentText
   * @returns {Array<object>}
   */
  function resolveNow(currentText) {
    try {
      dropIfStale();
      const pure = window.MathPixLineTies;
      if (!held || !pure || typeof pure.resolveStored !== "function") return [];
      return pure.resolveStored(copyOf(held.stored), String(currentText || ""));
    } catch (e) {
      logWarn("Held line ties could not be resolved", e);
      return [];
    }
  }

  logDebug("Line-tie store ready");

  window.MathPixLineTieStore = Object.freeze({
    SAVED_PATH,
    SAVED_FORMAT,
    CHANGE_EVENT,
    record,
    tiesForSession,
    savedText,
    restoreSaved,
    carryRaw,
    discard,
    resolveNow,
  });
})();
