/**
 * @fileoverview MathPix Notes Store - the open session's notes about its text, kept beside the text
 * @module MathPixNotesStore
 * @version 1.0.0
 * @since NS-1 (29 November 2026)
 *
 * One list of notes per open session. A note is something the correction said
 * ABOUT a line of the text: the AI's own `%% AI:` note (kind `ai-note`), a
 * long-division rewrite entry (`rewrite`), or, later, a possible slip (`slip`).
 * It calls no model and reads no key. Since NS-2 it also draws the notes panels
 * (renderInto: native details and buttons, textContent only, no live region).
 *
 * A NOTE IS NEVER IN THE TEXT. This module only ever READS the text (to test
 * whether a note's quote is still there). Nothing here writes to the editor,
 * the working, current or original text, a ZIP entry other than the one the
 * downloader writes from notesForSession(), or any reader-facing output.
 *
 * THE LIST BELONGS TO THE OPEN SESSION, bound as the quiz store binds its
 * quiz: by the identity of the restorer's `restoredSession` object. A list set
 * against one session object is dropped the first time the store is read once
 * that object has been replaced or nulled.
 *
 * Kept in the browser record (a named `notes` field, written by
 * session-restorer-confidence.js) and in the session ZIP (`metadata/notes.json`,
 * written by mathpix-total-downloader.js and read by session-restorer-restore.js).
 *
 * Load order: after mathpix-quiz-store.js, before the session restorer mixins
 * call it (every call is guarded, so a missing store changes nothing).
 *
 * @accessibility No live region, no announcement, no toast: nothing here is
 * shown or spoken (AGENTS.md § Announcements). NS-2 owns the panels.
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
      console.error(`[NotesStore] ${message}`, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[NotesStore] ${message}`, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[NotesStore] ${message}`, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[NotesStore] ${message}`, ...args);
  }

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  /** Fired on document whenever the held list changes. */
  const CHANGE_EVENT = "mathpix:notes-changed";

  /** The session ZIP entry that carries the notes, and its file format version. */
  const SAVED_PATH = "metadata/notes.json";
  const SAVED_FORMAT = 1;

  const KINDS = Object.freeze({
    aiNote: "ai-note",
    rewrite: "rewrite",
    slip: "slip",
  });
  const KIND_VALUES = Object.freeze(Object.values(KINDS));

  const STATES = Object.freeze({ open: "open", dismissed: "dismissed" });

  /** A note's quote is the line's own words, at most this many characters. */
  const QUOTE_MAX = 120;
  /** Limits a stored note must keep to be read back (a hostile list is cut down to these). */
  const WORDS_MAX = 4000;
  const ID_MAX = 64;
  const FIELD_MAX = 200;
  const LIST_MAX = 500;

  /** The run id given to notes read from an older record (no `notes`, an AI note list). */
  const LEGACY_RUN_ID = "legacy";

  // ============================================================================
  // STATE
  // ============================================================================

  /**
   * { notes, session } or null. `notes` is a private array of plain notes.
   * Once a session has held a list it stays held (even when empty), so the
   * record can say "the notes were all replaced" rather than "never had any".
   */
  let held = null;

  let counter = 0;

  /** The open session object, or null. Replaceable by a test (setSessionSource). */
  function defaultSessionSource() {
    if (typeof window.getMathPixSessionRestorer !== "function") return null;
    const restorer = window.getMathPixSessionRestorer();
    return (restorer && restorer.restoredSession) || null;
  }

  let sessionSource = defaultSessionSource;

  function currentSession() {
    try {
      return sessionSource() || null;
    } catch (e) {
      logWarn("Could not read the open session", e);
      return null;
    }
  }

  /** The open document's current text, or "" when it cannot be read. Read only. */
  function defaultTextSource() {
    try {
      if (typeof window.getMathPixSessionRestorer !== "function") return "";
      const restorer = window.getMathPixSessionRestorer();
      if (!restorer) return "";
      if (typeof restorer.getCurrentMMDContent === "function") {
        const text = restorer.getCurrentMMDContent();
        return typeof text === "string" ? text : "";
      }
      const fallback = restorer.restoredSession && restorer.restoredSession.currentMMD;
      return typeof fallback === "string" ? fallback : "";
    } catch (e) {
      logWarn("Could not read the current text", e);
      return "";
    }
  }

  let textSource = defaultTextSource;

  function currentText() {
    try {
      const text = textSource();
      return typeof text === "string" ? text : "";
    } catch (e) {
      logWarn("Could not read the current text", e);
      return "";
    }
  }

  const copyOf = (value) => JSON.parse(JSON.stringify(value));

  // ============================================================================
  // SMALL HELPERS
  // ============================================================================

  /** FNV-1a, 32 bit, of the whole text: the mark that says which text a note was made against. */
  function textMarkOf(text) {
    let hash = 0x811c9dc5;
    const source = String(text || "");
    for (let i = 0; i < source.length; i++) {
      hash ^= source.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash.toString(16).padStart(8, "0");
  }

  function newId() {
    counter += 1;
    return `n${Date.now().toString(36)}${counter.toString(36)}`;
  }

  /** One id per correction, so a second correction can replace its predecessors' open notes. */
  function newRunId() {
    counter += 1;
    return `r${Date.now().toString(36)}${counter.toString(36)}`;
  }

  /** The line's own words: trimmed, at most QUOTE_MAX characters. */
  function quoteOf(line) {
    if (typeof line !== "string") return "";
    return line.trim().slice(0, QUOTE_MAX);
  }

  function emitChange() {
    const openCount = held ? held.notes.filter((n) => n.state === STATES.open).length : 0;
    const dismissedCount = held ? held.notes.length - openCount : 0;
    document.dispatchEvent(
      new CustomEvent(CHANGE_EVENT, { detail: { open: openCount, dismissed: dismissedCount } }),
    );
  }

  /** A person's change is unsaved work (the same two calls the quiz store makes). Raises nothing. */
  function markUnsaved() {
    try {
      if (typeof window.getMathPixSessionRestorer !== "function") return;
      const restorer = window.getMathPixSessionRestorer();
      if (!restorer) return;
      if (typeof restorer.setArchiveUnsaved === "function") restorer.setArchiveUnsaved(true);
      if (typeof restorer.showUnsavedNotice === "function") restorer.showUnsavedNotice();
    } catch (e) {
      logWarn("Could not mark the session as unsaved", e);
    }
  }

  /** The change is saved in the browser with the open document. Guarded: no restorer, no effect. */
  function saveInBrowser() {
    try {
      if (typeof window.getMathPixSessionRestorer !== "function") return;
      const restorer = window.getMathPixSessionRestorer();
      if (restorer && typeof restorer.saveNotesToStorage === "function") restorer.saveNotesToStorage();
    } catch (e) {
      logWarn("Could not save the notes in the browser", e);
    }
  }

  /** Drop a list whose session has gone. Returns true when one was dropped. */
  function dropIfStale() {
    if (!held || held.session === currentSession()) return false;
    logInfo("The session changed, so the notes were cleared");
    held = null;
    emitChange();
    return true;
  }

  // ============================================================================
  // ONE NOTE: CHECKING AND SHAPING
  // ============================================================================

  /**
   * Check one stored note and return a clean private copy, or null when it
   * cannot be kept. A note read from a file or from browser storage is as
   * untrusted as a model's reply, so only the fields this version knows are
   * copied and each is bounded.
   */
  function cleanNote(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    if (typeof raw.words !== "string" || raw.words.trim() === "" || raw.words.length > WORDS_MAX) return null;
    if (!KIND_VALUES.includes(raw.kind)) return null;
    if (raw.state !== STATES.open && raw.state !== STATES.dismissed) return null;
    if (typeof raw.id !== "string" || raw.id === "" || raw.id.length > ID_MAX) return null;
    if (typeof raw.quote !== "string" || raw.quote.length > QUOTE_MAX) return null;

    const line = Number.isInteger(raw.line) && raw.line >= 0 ? raw.line : null;
    const bounded = (value) => (typeof value === "string" && value.length <= FIELD_MAX ? value : "");
    return {
      id: raw.id,
      kind: raw.kind,
      quote: raw.quote,
      line,
      words: raw.words,
      madeAt: bounded(raw.madeAt),
      runId: bounded(raw.runId),
      textMark: bounded(raw.textMark),
      state: raw.state,
    };
  }

  /** Is this note's quote no longer found in the current text? A note with no quote is never stale. */
  function isStaleIn(note, text) {
    if (!note || note.quote === "") return false;
    return !String(text || "").includes(note.quote);
  }

  /** A fresh note from the parts a producer supplies. Returns null when the words are empty. */
  function buildNote(parts, text, runId) {
    if (!parts || typeof parts.words !== "string" || parts.words.trim() === "") return null;
    const kind = KIND_VALUES.includes(parts.kind) ? parts.kind : KINDS.aiNote;
    return {
      id: newId(),
      kind,
      quote: quoteOf(parts.quote),
      line: Number.isInteger(parts.line) && parts.line >= 0 ? parts.line : null,
      words: parts.words.trim().slice(0, WORDS_MAX),
      madeAt: new Date().toISOString(),
      runId: typeof runId === "string" ? runId : "",
      textMark: textMarkOf(text),
      state: STATES.open,
    };
  }

  // ============================================================================
  // PUBLIC API: MAKING AND CHANGING NOTES
  // ============================================================================

  /** Hold a list for the open session. Returns false when there is no session. */
  function ensureHeld() {
    dropIfStale();
    if (held) return true;
    const session = currentSession();
    if (!session) return false;
    held = { notes: [], session };
    return true;
  }

  /**
   * NS-2: keep the NEWEST run's notes when the list would pass its maximum.
   * The oldest dismissed notes go first, then the oldest of the rest; the
   * fresh notes are cut only when they alone exceed the maximum (the plain
   * slice used to cut from the end, which dropped the newest notes).
   */
  function fitToList(kept, fresh) {
    const room = Math.max(0, LIST_MAX - fresh.length);
    const overflow = kept.length - room;
    if (overflow <= 0) return kept.concat(fresh).slice(0, LIST_MAX);

    const dropIds = new Set();
    for (const note of kept) {
      if (dropIds.size >= overflow) break;
      if (note.state === STATES.dismissed) dropIds.add(note.id);
    }
    for (const note of kept) {
      if (dropIds.size >= overflow) break;
      dropIds.add(note.id);
    }
    return kept.filter((note) => !dropIds.has(note.id)).concat(fresh).slice(0, LIST_MAX);
  }

  /**
   * Record one correction's notes. THE SECOND-CORRECTION RULE (ruled 29
   * November 2026): the open notes of earlier runs are replaced; a dismissed
   * note stays only when its quote is still in `text`; the new run adds its own.
   * An edit alone never removes a note (only a correction does).
   *
   * @param {{ runId: string, text: string, entries: Array<{kind?: string, quote?: string, line?: number, words: string}> }} run
   * @returns {{ ok: boolean, added: number, reason: string }}
   */
  function addRun(run) {
    try {
      if (!run || typeof run.runId !== "string" || run.runId === "") {
        return { ok: false, added: 0, reason: "no run id" };
      }
      if (!ensureHeld()) return { ok: false, added: 0, reason: "no open session" };

      const text = typeof run.text === "string" ? run.text : "";
      const kept = held.notes.filter((note) => {
        if (note.runId === run.runId) return true;
        if (note.state === STATES.open) return false; // an earlier run's open note is replaced
        return !isStaleIn(note, text); // a dismissed one stays while its line is in the new text
      });

      const fresh = [];
      for (const parts of Array.isArray(run.entries) ? run.entries : []) {
        const note = buildNote(parts, text, run.runId);
        if (note) fresh.push(note);
      }

      held.notes = fitToList(kept, fresh);
      emitChange();
      markUnsaved();
      saveInBrowser();
      logInfo(`Notes for run ${run.runId}: ${fresh.length} added, ${kept.length} kept`);
      return { ok: true, added: fresh.length, reason: "" };
    } catch (e) {
      logError("Could not record the correction's notes", e);
      return { ok: false, added: 0, reason: "unexpected error" };
    }
  }

  /**
   * Add one note to the open session's list.
   * @returns {object|null} a copy of the note, or null
   */
  function add(parts) {
    try {
      if (!ensureHeld()) return null;
      const text = currentText();
      const note = buildNote(parts, text, parts && typeof parts.runId === "string" ? parts.runId : "");
      if (!note) return null;
      if (held.notes.length >= LIST_MAX) return null;
      held.notes.push(note);
      emitChange();
      markUnsaved();
      saveInBrowser();
      return copyOf(note);
    } catch (e) {
      logError("Could not add the note", e);
      return null;
    }
  }

  function setState(id, state) {
    dropIfStale();
    if (!held) return false;
    const note = held.notes.find((n) => n.id === id);
    if (!note || note.state === state) return false;
    note.state = state;
    emitChange();
    markUnsaved();
    saveInBrowser();
    return true;
  }

  /** Move a note to the dismissed list. Never deletes it. */
  function dismiss(id) {
    return setState(id, STATES.dismissed);
  }

  /** Move a dismissed note back to the open list. */
  function putBack(id) {
    return setState(id, STATES.open);
  }

  // ============================================================================
  // PUBLIC API: READING
  // ============================================================================

  /**
   * A copy of the open session's notes, each with a computed `stale` flag
   * (its quote is not found in the current text) and `madeBeforeEdit` (the
   * whole text has changed since the note was made).
   * @param {{ state?: string, kind?: string }} [filter]
   */
  function list(filter) {
    dropIfStale();
    if (!held) return [];
    const text = currentText();
    const mark = textMarkOf(text);
    return held.notes
      .filter((n) => !filter || ((!filter.state || n.state === filter.state) && (!filter.kind || n.kind === filter.kind)))
      .map((n) => ({ ...copyOf(n), stale: isStaleIn(n, text), madeBeforeEdit: n.textMark !== "" && n.textMark !== mark }));
  }

  /** The stale test for one note by id. */
  function isStale(id) {
    dropIfStale();
    if (!held) return false;
    const note = held.notes.find((n) => n.id === id);
    return note ? isStaleIn(note, currentText()) : false;
  }

  /** Number of open notes (0 when none). */
  function count() {
    dropIfStale();
    return held ? held.notes.filter((n) => n.state === STATES.open).length : 0;
  }

  /**
   * The list the browser record and the session ZIP should carry, or null.
   * `null` means this session has never held a list, so a document with no
   * notes writes nothing new. An empty array means the list was held and has
   * since been replaced to nothing, which the record must say (a ZIP never
   * writes an empty one: see the downloader).
   * @returns {object[]|null}
   */
  function notesForSession() {
    dropIfStale();
    return held ? copyOf(held.notes) : null;
  }

  // ============================================================================
  // PUBLIC API: DRAWING (NS-2)
  // ============================================================================

  const KIND_LABELS = Object.freeze({
    [KINDS.aiNote]: "AI note",
    [KINDS.rewrite]: "Rewritten for you",
    [KINDS.slip]: "Possible slip",
  });
  const STALE_LABEL_WORDS = "the text has changed here";
  const SLIP_WORDS_PREFIX = "Possible slip:";

  const PANEL_WORDS = Object.freeze({
    kept: "Kept with this document and its saved session. Never in the text, the export or any download for readers.",
    empty:
      "No notes yet. After a correction, the AI's own notes and any possible slips are listed here. They are never part of your document or of anything a student receives.",
    noneOpen: "No open notes.",
    stale: "This line is no longer in the text, so the note may be out of date.",
    dismiss: "Dismiss",
    putBack: "Put back",
    show: "Show in text",
  });

  // NS-4a: showing a note's line in the editor
  const IDS_SHOW = Object.freeze({
    contentArea: "resume-mmd-content-area",
    codeContainer: "resume-mmd-code-container",
    codeElement: "resume-mathpix-pdf-content-mmd",
    mmdPanel: "resume-panel-mmd",
    mmdTab: "resume-tab-mmd",
    splitButton: "resume-mmd-view-split-btn",
  });
  const VIEWS_WITH_CODE = Object.freeze(["code", "split"]);
  /** The row is kept this fraction of the box down from its top, so a little text above it shows too. */
  const SHOW_ROW_DEPTH = 0.3;

  const ACTIONS = Object.freeze({ dismiss: "dismiss", putBack: "putback" });

  /** Every place drawn with renderInto: container -> { prefix }. Static elements, so never released. */
  const places = new Map();

  /** Where focus goes once the acting place has been redrawn: { container, target }. Set only while an action runs. */
  let pendingFocus = null;

  let listeningForChanges = false;

  /** The Resume editor's textarea, whose edits can make a note's quote vanish; the redraw waits this long after the last one. */
  const EDITOR_ID = "resume-mmd-editor-textarea";
  const EDIT_REPAINT_MS = 300;
  let editRepaintTimer = null;

  /**
   * The label a note carries, once: "AI note:", "Rewritten for you:", "Possible
   * slip:". A slip whose own words already begin "Possible slip:" carries no
   * label (it would be shown twice). A stale note gains "(the text has changed here)".
   * @returns {string} the label with its colon, or "" when none is needed
   */
  function labelFor(note) {
    if (!note) return "";
    if (note.kind === KINDS.slip && String(note.words || "").startsWith(SLIP_WORDS_PREFIX)) return "";
    const base = KIND_LABELS[note.kind] || KIND_LABELS[KINDS.aiNote];
    return note.stale ? `${base} (${STALE_LABEL_WORDS}):` : `${base}:`;
  }

  /** The kind label for a note that is not in the store yet (the dialog's read-only list). */
  function kindLabel(kind, words) {
    return labelFor({ kind, words, stale: false });
  }

  const summaryWords = (openCount, dismissedCount) =>
    dismissedCount === 0 ? `Notes (${openCount})` : `Notes (${openCount} open, ${dismissedCount} dismissed)`;

  function makeEl(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (typeof text === "string") el.textContent = text;
    return el;
  }

  /**
   * BN-1: names a note button in one piece, "Dismiss note 2 of 3". The visible word comes first (SC 2.5.3). It is an
   * aria-label, not a hidden tail: Chrome's own name for the hidden-tail form was already right, but the tree holds the
   * two pieces "Dismiss" and "note 2 of 3" with the space trimmed from both, and NVDA spoke them run together.
   */
  function nameWithPlace(button, word, position, total) {
    button.setAttribute("aria-label", `${word} note ${position} of ${total}`);
  }

  /**
   * LT-3b: the "Show on page" button for a note whose line is tied to the handwriting, or null. A module that is absent,
   * or one that throws, adds nothing and breaks nothing.
   */
  function pageButtonFor(note, prefix, position, total) {
    try {
      const provider = window.MathPixShowOnPage;
      if (!provider || !provider.tieForNote(note)) return null;
      const page = makeEl("button", "notes-button");
      page.type = "button";
      page.dataset.noteId = note.id;
      page.dataset.notePage = "true";
      page.id = `${prefix}-page-${note.id}`;
      page.append(document.createTextNode(provider.WORDS.button));
      nameWithPlace(page, provider.WORDS.button, position, total);
      return page;
    } catch (e) {
      logWarn("Could not add Show on page to a note", e);
      return null;
    }
  }

  /** One note as a list item. Every word of it goes in through textContent: a quote can hold anything. */
  function buildItem(note, prefix, position, total, action) {
    const item = makeEl("li", note.stale ? "notes-item notes-item-stale" : "notes-item");
    item.dataset.noteId = note.id;

    const label = labelFor(note);
    const head = makeEl("span", "notes-head");
    if (label) head.append(makeEl("span", "notes-kind", label));
    if (note.quote) head.append(makeEl("span", "notes-quote", `“${note.quote}”`));
    if (head.childNodes.length > 0) item.append(head);

    item.append(makeEl("span", "notes-words", note.words));
    if (note.stale) item.append(makeEl("span", "notes-stale", PANEL_WORDS.stale));

    const button = makeEl("button", "notes-button");
    button.type = "button";
    button.dataset.noteId = note.id;
    button.dataset.noteAction = action;
    button.id = `${prefix}-${action}-${note.id}`;
    const buttonWord = action === ACTIONS.dismiss ? PANEL_WORDS.dismiss : PANEL_WORDS.putBack;
    button.append(document.createTextNode(buttonWord));
    nameWithPlace(button, buttonWord, position, total);

    // NS-4a: an open note that still has its quote in the text can be shown in place. Dismiss stays first.
    if (action !== ACTIONS.dismiss || note.stale || !note.quote) {
      item.append(button);
      return item;
    }
    const actions = makeEl("div", "notes-actions");
    const show = makeEl("button", "notes-button");
    show.type = "button";
    show.dataset.noteId = note.id;
    show.dataset.noteShow = "true";
    show.id = `${prefix}-show-${note.id}`;
    show.append(document.createTextNode(PANEL_WORDS.show));
    nameWithPlace(show, PANEL_WORDS.show, position, total);
    actions.append(button, show);
    const onPage = pageButtonFor(note, prefix, position, total);
    if (onPage) actions.append(onPage);
    item.append(actions);
    return item;
  }

  function buildList(notes, prefix, action, id) {
    const ol = makeEl("ol", "notes-list");
    ol.id = id;
    notes.forEach((note, index) => ol.append(buildItem(note, prefix, index + 1, notes.length, action)));
    return ol;
  }

  /** Where focus goes after an action on `id`: the next button of that list, else the previous one, else the summary. */
  function focusTargetAfter(notes, id, action) {
    const index = notes.findIndex((note) => note.id === id);
    const neighbour = notes[index + 1] || notes[index - 1];
    return neighbour ? { id: neighbour.id, action } : { summary: true };
  }

  function applyPendingFocus(container, prefix) {
    if (!pendingFocus || pendingFocus.container !== container) return;
    const { target } = pendingFocus;
    let el = null;
    if (!target.summary) {
      el = container.querySelector(`[data-note-id="${CSS.escape(target.id)}"][data-note-action="${target.action}"]`);
    }
    if (!el) el = document.getElementById(`${prefix}-summary`);
    if (el) el.focus();
  }

  /** Draw one place from the list. Keeps its folded/open state; hides it while the session has never held notes. */
  function paint(container, prefix) {
    if (notesForSession() === null) {
      container.hidden = true;
      container.replaceChildren();
      return;
    }

    const all = list();
    const open = all.filter((note) => note.state === STATES.open);
    const dismissed = all.filter((note) => note.state === STATES.dismissed);
    const previousDismissed = document.getElementById(`${prefix}-dismissed`);
    const dismissedWasOpen = Boolean(previousDismissed && previousDismissed.open);

    const summary = makeEl("summary", "", summaryWords(open.length, dismissed.length));
    summary.id = `${prefix}-summary`;
    const nodes = [summary];
    const review = window.MathPixReviewNotes?.listButton?.(prefix, open.length); // LT-13c
    if (review) nodes.push(review);

    if (all.length === 0) {
      nodes.push(makeEl("p", "notes-intro", PANEL_WORDS.empty));
    } else {
      nodes.push(makeEl("p", "notes-intro", PANEL_WORDS.kept));
      if (open.length === 0) nodes.push(makeEl("p", "notes-none", PANEL_WORDS.noneOpen));
      else nodes.push(buildList(open, prefix, ACTIONS.dismiss, `${prefix}-open-list`));
    }

    if (dismissed.length > 0) {
      const details = makeEl("details", "notes-dismissed");
      details.id = `${prefix}-dismissed`;
      details.open = dismissedWasOpen;
      details.append(
        makeEl("summary", "", `Dismissed (${dismissed.length})`),
        buildList(dismissed, `${prefix}`, ACTIONS.putBack, `${prefix}-dismissed-list`),
      );
      nodes.push(details);
    }

    container.replaceChildren(...nodes);
    container.hidden = false;
    applyPendingFocus(container, prefix);
  }

  function repaintAll() {
    places.forEach((place, container) => {
      try {
        paint(container, place.prefix);
      } catch (e) {
        logError("Could not draw a notes panel", e);
      }
    });
  }

  // ============================================================================
  // NS-4a: SHOW A NOTE IN THE TEXT
  // ============================================================================

  /**
   * Which line of `text` does a note's quote point at? The lines that are the quote exactly, else the lines that
   * contain it; of those, the one nearest `nearLine` (the first when `nearLine` is not a number). Pure.
   * @returns {{ index: number, start: number, end: number, hits: number }|null} the 0-based line and its character
   *   range (without the line break), or null when no line holds the quote
   */
  function findQuoteLine(text, quote, nearLine) {
    const wanted = String(quote || "").trim();
    if (!wanted) return null;

    const rows = [];
    let offset = 0;
    String(text || "")
      .split("\n")
      .forEach((raw, index) => {
        const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
        rows.push({ index, start: offset, end: offset + line.length, trimmed: line.trim() });
        offset += raw.length + 1;
      });

    let hits = rows.filter((row) => row.trimmed === wanted);
    if (hits.length === 0) hits = rows.filter((row) => row.trimmed.includes(wanted));
    if (hits.length === 0) return null;

    const near = Number.isInteger(nearLine) ? nearLine : 0;
    const best = hits.reduce((a, b) => (Math.abs(b.index - near) < Math.abs(a.index - near) ? b : a));
    return { index: best.index, start: best.start, end: best.end, hits: hits.length };
  }

  const MIRROR_STYLES = Object.freeze([
    "fontFamily", "fontSize", "fontWeight", "fontStyle", "fontVariant", "letterSpacing", "wordSpacing",
    "textTransform", "textIndent", "tabSize", "lineHeight", "paddingTop", "paddingRight", "paddingBottom",
    "paddingLeft", "wordBreak", "overflowWrap",
  ]);
  const VISIBLE_TOLERANCE_PX = 1;

  /** The top and height of the row holding `offset`, in the textarea's own scrolling space, wrapped lines counted. */
  function rowBoxIn(textarea, offset) {
    const style = getComputedStyle(textarea);
    const mirror = document.createElement("div");
    mirror.setAttribute("aria-hidden", "true");
    MIRROR_STYLES.forEach((name) => {
      mirror.style[name] = style[name];
    });
    Object.assign(mirror.style, {
      position: "absolute",
      visibility: "hidden",
      top: "0",
      left: "-9999px",
      boxSizing: "border-box",
      border: "0",
      whiteSpace: "pre-wrap",
      width: `${textarea.clientWidth}px`,
    });
    const marker = document.createElement("span");
    marker.textContent = "​";
    mirror.append(document.createTextNode(textarea.value.slice(0, offset)), marker);
    document.body.append(mirror);
    try {
      const lineHeight = parseFloat(style.lineHeight);
      return { top: marker.offsetTop, height: Math.max(marker.offsetHeight, Number.isFinite(lineHeight) ? lineHeight : 0) };
    } finally {
      mirror.remove();
    }
  }

  /** The boxes (viewport space) that can clip or scroll `el`: ancestors that scroll or clip, then the window. */
  function clippingBoxesAbove(el, scrollableOnly) {
    const boxes = [];
    for (let n = el.parentElement; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
      const overflow = getComputedStyle(n).overflowY;
      const scrolls = (overflow === "auto" || overflow === "scroll") && n.scrollHeight > n.clientHeight + VISIBLE_TOLERANCE_PX;
      if (!scrolls && (scrollableOnly || overflow === "visible")) continue;
      const rect = n.getBoundingClientRect();
      boxes.push({ node: n, top: rect.top + n.clientTop, bottom: rect.top + n.clientTop + n.clientHeight, scrolls });
    }
    boxes.push({ node: document.scrollingElement, top: 0, bottom: window.innerHeight, scrolls: true });
    return boxes;
  }

  /** Scroll at once. A page that sets `scroll-behavior: smooth` would otherwise animate, and the measure would read the old place. */
  function scrollNowTo(node, top) {
    node.scrollTo({ top: Math.max(0, top), behavior: "instant" });
  }

  /** Scroll each scroller above `el` just far enough that a row at viewport `top` is inside it. Returns the row's top afterwards. */
  function scrollRowIntoScrollers(el, rowTop, rowHeight) {
    let top = rowTop;
    clippingBoxesAbove(el, true).forEach((box) => {
      if (top >= box.top && top + rowHeight <= box.bottom) return;
      const before = box.node.scrollTop;
      scrollNowTo(box.node, before + (top - (box.top + (box.bottom - box.top) * SHOW_ROW_DEPTH)));
      top -= box.node.scrollTop - before;
    });
    return top;
  }

  const insideEveryBox = (el, top, height) =>
    clippingBoxesAbove(el, false).every(
      (box) => top >= box.top - VISIBLE_TOLERANCE_PX && top + height <= box.bottom + VISIBLE_TOLERANCE_PX,
    );

  /** Select `found` in the visible, editable textarea, then prove the row is inside every box that could hide it. */
  function selectInTextarea(textarea, found) {
    textarea.focus({ preventScroll: true });
    textarea.setSelectionRange(found.start, found.end);

    const row = rowBoxIn(textarea, found.start);
    // A box the editor has just grown to fit its text can still overflow by a few pixels; that is not a box that scrolls.
    const ownScroll = textarea.scrollHeight - textarea.clientHeight > row.height;
    if (ownScroll && (row.top < textarea.scrollTop || row.top + row.height > textarea.scrollTop + textarea.clientHeight)) {
      scrollNowTo(textarea, row.top - textarea.clientHeight * SHOW_ROW_DEPTH);
    }
    const viewportTop = () => textarea.getBoundingClientRect().top + textarea.clientTop + row.top - textarea.scrollTop;
    scrollRowIntoScrollers(textarea, viewportTop(), row.height);

    const insideOwnBox =
      !ownScroll ||
      (row.top >= textarea.scrollTop - VISIBLE_TOLERANCE_PX &&
        row.top + row.height <= textarea.scrollTop + textarea.clientHeight + VISIBLE_TOLERANCE_PX);
    return {
      inView: insideOwnBox && insideEveryBox(textarea, viewportTop(), row.height),
      ownScroll,
      scrollTop: textarea.scrollTop,
      clientHeight: textarea.clientHeight,
      lineTop: row.top,
      lineHeight: row.height,
    };
  }

  /** Read-only code view: select `found` with a Range and prove the row is inside every box. */
  function selectInCode(code, found) {
    const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
    let position = 0;
    let startNode = null;
    let endNode = null;
    let startOffset = 0;
    let endOffset = 0;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const length = node.nodeValue.length;
      if (!startNode && found.start < position + length) {
        startNode = node;
        startOffset = found.start - position;
      }
      if (!endNode && found.end <= position + length) {
        endNode = node;
        endOffset = found.end - position;
      }
      position += length;
    }
    if (!startNode || !endNode) return null;

    const holder = code.closest("pre") || code;
    holder.focus({ preventScroll: true });
    const range = document.createRange();
    range.setStart(startNode, startOffset);
    range.setEnd(endNode, endOffset);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);

    const firstRect = () => range.getClientRects()[0] || range.getBoundingClientRect();
    scrollRowIntoScrollers(code, firstRect().top, firstRect().height);
    const rect = firstRect();
    return {
      inView: insideEveryBox(code, rect.top, rect.height),
      ownScroll: false,
      scrollTop: 0,
      clientHeight: 0,
      lineTop: rect.top,
      lineHeight: rect.height,
    };
  }

  const isDisplayed = (el) => Boolean(el) && el.getClientRects().length > 0;

  /**
   * Show an open note's line in the editor: put the MMD tab and a Code or Split view in front through the product's own
   * controls, select the line the quote points at, and scroll it into view. Never switches editing on; with editing off
   * the line is selected in the read-only code view. Announces nothing: focus moving is the one event.
   * @returns {{ ok: boolean, reason?: string, editing?: boolean, lineIndex?: number, hits?: number, inView?: boolean }}
   */
  function showInText(id) {
    const refuse = (reason) => {
      logWarn(`Show in text: ${reason}`);
      return { ok: false, reason };
    };
    const note = list().find((n) => n.id === id);
    if (!note || note.state !== STATES.open) return refuse("no open note with that id");
    if (note.stale || !note.quote) return refuse("the note has no quote still in the text");

    const panel = document.getElementById(IDS_SHOW.mmdPanel);
    const tab = document.getElementById(IDS_SHOW.mmdTab);
    if (panel && tab && !panel.classList.contains("active")) tab.click();

    const area = document.getElementById(IDS_SHOW.contentArea);
    const splitButton = document.getElementById(IDS_SHOW.splitButton);
    if (area && splitButton && !VIEWS_WITH_CODE.includes(area.dataset.currentView)) splitButton.click();

    const container = document.getElementById(IDS_SHOW.codeContainer);
    const textarea = document.getElementById(EDITOR_ID);
    const code = document.getElementById(IDS_SHOW.codeElement);
    const editing = Boolean(container) && container.dataset.editing === "true";
    const target = editing ? textarea : code;
    if (!isDisplayed(target)) return refuse(editing ? "the editor is not showing" : "the code view is not showing");

    const found = findQuoteLine(editing ? textarea.value : code.textContent, note.quote, note.line);
    if (!found) return refuse("the quote is not in the editor's text");

    const measured = editing ? selectInTextarea(textarea, found) : selectInCode(code, found);
    if (!measured) return refuse("the line could not be selected in the code view");
    return { ok: true, editing, lineIndex: found.index, hits: found.hits, ...measured };
  }

  /** One click on Dismiss or Put back: work out where focus goes, change the note, let the redraw place focus. */
  function handleAction(container, action, id) {
    const state = action === ACTIONS.dismiss ? STATES.open : STATES.dismissed;
    const target = focusTargetAfter(list({ state }), id, action);
    pendingFocus = { container, target };
    try {
      if (action === ACTIONS.dismiss) dismiss(id);
      else putBack(id);
    } finally {
      pendingFocus = null;
    }
  }

  /**
   * Fill `container` (a `details` element) from the list and keep it filled
   * whenever the notes change. Several places can be drawn from the one store;
   * each has its own id prefix. Never moves an element between containers.
   * @param {HTMLElement} container
   * @param {{ idPrefix?: string }} [options]
   * @returns {boolean} false when there is no container
   */
  function renderInto(container, options) {
    if (!container || typeof container.replaceChildren !== "function") return false;
    const requested = options && typeof options.idPrefix === "string" ? options.idPrefix : "";
    const prefix = requested || container.id || "notes";
    places.set(container, { prefix });

    if (container.dataset.notesBound !== "true") {
      container.dataset.notesBound = "true";
      container.addEventListener("click", (event) => {
        const showButton = event.target instanceof Element ? event.target.closest("button[data-note-show]") : null;
        if (showButton && container.contains(showButton)) {
          showInText(showButton.dataset.noteId);
          return;
        }
        const pageButton = event.target instanceof Element ? event.target.closest("button[data-note-page]") : null;
        if (pageButton && container.contains(pageButton)) {
          Promise.resolve(window.MathPixShowOnPage && window.MathPixShowOnPage.show(pageButton.dataset.noteId, pageButton.id)).catch((e) =>
            logWarn("Show on page failed", e),
          );
          return;
        }
        const button = event.target instanceof Element ? event.target.closest("button[data-note-action]") : null;
        if (!button || !container.contains(button)) return;
        handleAction(container, button.dataset.noteAction, button.dataset.noteId);
      });
    }
    if (!listeningForChanges) {
      listeningForChanges = true;
      document.addEventListener(CHANGE_EVENT, repaintAll);
      // LT-3b: held line ties arriving or going change which notes can show on the page. The name comes from the provider, so this file never names the tie store.
      const tiesChanged = window.MathPixShowOnPage && window.MathPixShowOnPage.CHANGE_EVENT;
      if (tiesChanged) document.addEventListener(tiesChanged, repaintAll);
      // An edit alone changes which quotes are still in the text, so the panels are redrawn (after a short pause) when the editor changes.
      document.addEventListener("input", (event) => {
        const target = event.target;
        if (!(target instanceof Element) || target.id !== EDITOR_ID) return;
        clearTimeout(editRepaintTimer);
        editRepaintTimer = setTimeout(repaintAll, EDIT_REPAINT_MS);
      });
    }
    paint(container, prefix);
    return true;
  }

  // ============================================================================
  // PUBLIC API: RESTORING
  // ============================================================================

  /**
   * Hold a list read from a session ZIP's `metadata/notes.json` or from the
   * browser's copy of the document: { format, savedAt, notes }. A hostile or
   * broken list is dropped note by note and logged; the document still loads.
   * A `format` higher than this version is read for the fields it knows.
   * Never throws; holds nothing on a refusal, and nothing if no session is open.
   * @returns {{ ok: boolean, reason: string, kept: number, dropped: number }}
   */
  function restoreSaved(saved) {
    const refuse = (reason) => {
      logWarn(`Saved notes refused: ${reason}`);
      return { ok: false, reason, kept: 0, dropped: 0 };
    };
    try {
      if (!saved || typeof saved !== "object" || Array.isArray(saved)) return refuse("not an object");
      if (!Number.isInteger(saved.format) || saved.format < 1) {
        return refuse(`unknown format ${String(saved.format)}`);
      }
      if (!Array.isArray(saved.notes)) return refuse("no notes list in the file");

      const session = currentSession();
      if (!session) return refuse("no open session");

      const ids = new Set();
      const notes = [];
      let dropped = 0;
      for (const raw of saved.notes.slice(0, LIST_MAX)) {
        const note = cleanNote(raw);
        if (!note || ids.has(note.id)) {
          dropped += 1;
          logWarn("A saved note was dropped (not a valid note)");
          continue;
        }
        ids.add(note.id);
        notes.push(note);
      }
      dropped += Math.max(0, saved.notes.length - LIST_MAX);

      held = { notes, session };
      emitChange();
      logInfo(`Saved notes held: ${notes.length} kept, ${dropped} dropped`);
      return { ok: true, reason: "", kept: notes.length, dropped };
    } catch (e) {
      logError("Saved notes could not be restored", e);
      return { ok: false, reason: "unexpected error", kept: 0, dropped: 0 };
    }
  }

  /**
   * An older record has no `notes` but may carry `aiEnhanced.uncertaintyAnnotations`.
   * Read those once as `ai-note` entries (or `rewrite` for the two long-division
   * sentences, told apart by the caller through `kindOf`). Only when this
   * session holds no list yet, so it never overwrites a ZIP's notes.
   * @param {Array<{lineNumber?: number, comment: string, contextLine?: string}>} annotations
   * @param {(comment: string) => string} [kindOf]
   * @param {string} [text] the text the record held, for the mark
   * @returns {{ ok: boolean, added: number }}
   */
  function readLegacy(annotations, kindOf, text) {
    try {
      if (!Array.isArray(annotations) || annotations.length === 0) return { ok: false, added: 0 };
      dropIfStale();
      if (held) return { ok: false, added: 0 };
      if (!ensureHeld()) return { ok: false, added: 0 };

      const entries = [];
      for (const a of annotations) {
        if (!a || typeof a.comment !== "string") continue;
        entries.push({
          kind: typeof kindOf === "function" ? kindOf(a.comment) : KINDS.aiNote,
          quote: quoteOf(a.contextLine),
          line: a.lineNumber,
          words: a.comment,
        });
      }
      const notes = entries
        .map((parts) => buildNote(parts, text, LEGACY_RUN_ID))
        .filter(Boolean);
      held.notes = notes.slice(0, LIST_MAX);
      emitChange();
      logInfo(`Older record: ${held.notes.length} AI note(s) read as notes`);
      return { ok: true, added: held.notes.length };
    } catch (e) {
      logError("Older notes could not be read", e);
      return { ok: false, added: 0 };
    }
  }

  /**
   * Forget the held list without calling it the person's change (no unsaved
   * mark, no save). Clear Local Saves uses it before it puts the ZIP's own
   * notes back.
   */
  function discard() {
    const had = !!held;
    held = null;
    if (had) emitChange();
  }

  /** Test hook: supply the open session (a function), or null for the real one. */
  function setSessionSource(fn) {
    sessionSource = typeof fn === "function" ? fn : defaultSessionSource;
  }

  /** Test hook: supply the current text (a function), or null for the real one. */
  function setTextSource(fn) {
    textSource = typeof fn === "function" ? fn : defaultTextSource;
  }

  logDebug("Notes store ready");

  window.MathPixNotesStore = Object.freeze({
    CHANGE_EVENT,
    KINDS,
    STATES,
    SAVED_FORMAT,
    SAVED_PATH,
    newRunId,
    textMarkOf,
    addRun,
    add,
    dismiss,
    putBack,
    list,
    isStale,
    count,
    notesForSession,
    renderInto,
    findQuoteLine,
    rowBoxIn, // LT-7: where a textarea's row is, for "Back to your text" (mathpix-show-line.js)
    showInText,
    kindLabel,
    restoreSaved,
    readLegacy,
    discard,
    setSessionSource,
    setTextSource,
  });
})();
