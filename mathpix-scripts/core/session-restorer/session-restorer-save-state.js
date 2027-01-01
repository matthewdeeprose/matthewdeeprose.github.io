/**
 * @fileoverview MS-3: the two save lines under the Resume heading, kept true.
 * "In this browser: ..." (the badge) says whether the text on screen is the text in this browser's store.
 * "As a file you can keep or send: ..." says whether a ZIP holds this version of the work: the ZIP that was
 * opened, or the last one saved from this page. It is worked out in memory by comparing what a ZIP would take
 * now with what it took then. Nothing new is stored. Neither line is a live region.
 *
 * The restore, the status writer and the ZIP-original load call in here. Nothing is wrapped: several tests
 * read those methods' own source.
 */
(function () {
  "use strict";

  const LOG_LEVELS = { ERROR: 0, WARN: 1, INFO: 2, DEBUG: 3 };
  const DEFAULT_LOG_LEVEL = LOG_LEVELS.WARN;
  const ENABLE_ALL_LOGGING = false;
  const DISABLE_ALL_LOGGING = false;

  function shouldLog(level) {
    if (DISABLE_ALL_LOGGING) return false;
    if (ENABLE_ALL_LOGGING) return true;
    return level <= DEFAULT_LOG_LEVEL;
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) console.warn("[SaveState]", message, ...args);
  }

  const Restorer = window.MathPixSessionRestorer;
  if (typeof Restorer !== "function") {
    logWarn("MathPixSessionRestorer is not loaded; the save lines stay as they are");
    return;
  }
  const proto = Restorer.prototype;

  const REFRESH_MS = 500;
  const IDS = Object.freeze({ BADGE: "resume-session-status", LINE: "resume-file-save-line" });
  const BADGE = Object.freeze({
    saved: "In this browser: kept",
    modified: "In this browser: not yet kept",
    saving: "In this browser: keeping…",
  });
  const FILE_LABEL = "As a file you can keep or send: ";
  const FILE_VALUE = Object.freeze({
    SAVED: "saved",
    CHANGED: "not saved since your last change",
    NEVER: "not saved yet",
  });

  /** Everything a saved ZIP takes from the person's work, as one string. Authored fields only. */
  proto._zipSignature = function () {
    const text = this.getCurrentMMDContent?.() || this.restoredSession?.currentMMD || "";
    const pictures = this.imageRegistry
      ? this._registrySnapshotKey({ registrySnapshot: this._registrySnapshot?.({ keepStale: true }) })
      : "";
    return JSON.stringify([
      this._normaliseMMDForComparison(text),
      pictures,
      window.MathPixNotesStore?.notesForSession?.() || [],
      window.MathPixQuizStore?.quizForSession?.() || null,
      window.MathPixContextManager?.getContext?.() || null,
      this.conversionResults ? [...this.conversionResults.keys()].sort() : [],
    ]);
  };

  /** Is the text on screen the text this browser holds? */
  proto._isKeptInBrowser = function () {
    if (this.hasUnsavedChanges || this._storageFull) return false;
    const key = this.restoredSession?.storageKey;
    if (!key) return false;
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return false;
      const shown = this.restoredSession.currentMMD || "";
      return JSON.parse(raw).current === (this.getMMDForStorage?.(shown) ?? shown);
    } catch (error) {
      logWarn("The stored copy could not be read:", error);
      return false;
    }
  };

  function paintBadge(restorer) {
    const badge = document.getElementById(IDS.BADGE);
    if (!badge) return;
    let state = badge.dataset.state === "saving" ? "saving" : "saved";
    if (state === "saved" && !restorer._isKeptInBrowser()) state = "modified";
    if (badge.dataset.state !== state) badge.dataset.state = state;
    if (badge.textContent !== BADGE[state]) badge.textContent = BADGE[state];
  }

  function paintFileLine(restorer) {
    const line = document.getElementById(IDS.LINE);
    if (!line) return;
    let value = FILE_VALUE.NEVER;
    // Never in a file: set by the hand-over from Upload, whose ZIP exists only in memory.
    if (!restorer._neverInAFile) {
      const held = restorer._zipBaseline !== null && restorer._zipBaseline === restorer._zipSignature();
      value = held ? FILE_VALUE.SAVED : FILE_VALUE.CHANGED;
    }
    if (line.dataset.value !== value) {
      const strong = document.createElement("strong");
      strong.textContent = value;
      line.replaceChildren(FILE_LABEL, strong);
      line.dataset.value = value;
    }
    line.hidden = false;
  }

  /** Repaint both lines from the state as it is now. Writes only what has changed. */
  proto.refreshSaveLines = function () {
    if (!this.restoredSession) {
      clearInterval(this._saveLineTimer);
      this._saveLineTimer = null;
      const line = document.getElementById(IDS.LINE);
      if (line) line.hidden = true;
      return;
    }
    if (this._restoringSession) return;
    paintBadge(this);
    paintFileLine(this);
  };

  /** Called by restoreSession before it replaces the session. */
  proto._beginSaveLines = function () {
    this._restoringSession = true;
    this._zipBaseline = null;
    this._recoverySessions = null;
    this._neverInAFile = false;
    const line = document.getElementById(IDS.LINE);
    if (line) line.hidden = true;
  };

  /** Called by restoreSession once it has settled, or failed. */
  proto._endSaveLines = function () {
    this._restoringSession = false;
    if (!this.restoredSession) return;
    // Browser-kept edits laid over the ZIP are not in the file that was opened.
    const fromBrowser = this._recoverySessions?.length > 0;
    this._zipBaseline = fromBrowser ? null : this._zipSignature();
    clearInterval(this._saveLineTimer);
    this._saveLineTimer = setInterval(() => this.refreshSaveLines(), REFRESH_MS);
    this.refreshSaveLines();
  };

  /** Called once the ZIP's own version is back on screen. With no baseline (browser edits were laid over it) take one. */
  proto._afterLoadZipOriginal = function () {
    if (this.restoredSession && this._zipBaseline === null) this._zipBaseline = this._zipSignature();
    this.refreshSaveLines();
  };

  /**
   * A ZIP has just been saved. `held` is the signature taken as the save began, so an edit made while it ran
   * still counts as a change; without it, the work as it is now.
   * @param {string} [held]
   */
  proto.noteZipSaved = function (held) {
    this._neverInAFile = false;
    this._zipBaseline = held ?? this._zipSignature();
    this.refreshSaveLines();
  };
})();
