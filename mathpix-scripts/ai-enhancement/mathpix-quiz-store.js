/**
 * @fileoverview MathPix Quiz Store - the open session's practice quiz, and its Convert option
 * @module MathPixQuizStore
 * @version 1.0.0
 * @since QZ-3 (22 November 2026)
 *
 * Holds at most one practice quiz, in the format MathPixQuizFormat defines, for
 * the session that is open in Resume mode. It shows or hides the "Include the
 * practice quiz" tick box under the Convert formats, and tells the SCORM and
 * standalone HTML export whether to add the quiz. It calls no model and reads
 * no key. Nothing in QZ-3 writes a quiz except the console (`set`); the AI
 * writer and the check-and-edit window come later.
 *
 * THE QUIZ BELONGS TO THE OPEN SESSION. The binding is the identity of the
 * restorer's `restoredSession` object: it is built at exactly one site
 * (`session-restorer-restore.js`, `this.restoredSession = { ... }` inside
 * restoreSession) and set to null by cleanup (`session-restorer-file-registration.js`,
 * reached from New Session), by the session delete (`session-restorer-confidence.js`)
 * and at construction (`session-restorer-core.js`). A quiz set against one
 * session object is dropped the first time the store is read once that object
 * has been replaced or nulled, and the option hides. No file outside this lane
 * is edited to do it.
 *
 * QZ-31 (26 November 2026): (1) a person's change (set, which the writer and the
 * Quiz tab's save and question delete reach, and clear) marks the session unsaved
 * through the restorer's setArchiveUnsaved and showUnsavedNotice; a restore from a
 * ZIP holds through hold(), which does not, and a session change drops a quiz
 * without marking. (2) restoreSaved keeps a refused format-1 quiz for the open
 * session, and quizForSession writes it back untouched when none is held, so a
 * resave does not erase it. It is never shown, counted or exported.
 *
 * Load order: after mathpix-quiz-format.js, before session-restorer-scorm-export.js.
 *
 * @requires window.MathPixQuizFormat - checkQuizRules (mathpix-quiz-format.js)
 *
 * @accessibility No live region and no announcement: the option appearing is
 * not an event the person caused (AGENTS.md § Announcements). The option is
 * a native checkbox with a <label> and an aria-describedby description, in the
 * HTML, `hidden` until a quiz is held.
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
      console.error(`[QuizStore] ${message}`, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[QuizStore] ${message}`, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[QuizStore] ${message}`, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[QuizStore] ${message}`, ...args);
  }

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  /** Fired on document whenever the held quiz appears, changes or goes. */
  const CHANGE_EVENT = "mathpix:quiz-changed";

  /** The option's elements in tools.html (outside name="resume-convert-format" on purpose). */
  const OPTION_IDS = Object.freeze({
    wrapper: "resume-quiz-option",
    checkbox: "resume-include-quiz",
    count: "resume-include-quiz-count",
  });

  /** QZ-11: the session ZIP entry that carries the quiz, and its file format version. */
  const SAVED_PATH = "data/quiz.json";
  const SAVED_FORMAT = 1;

  const MESSAGES = Object.freeze({
    noFormat: "The quiz format checker has not loaded, so no quiz can be held",
    noSession: "Open a session first: the practice quiz belongs to the open session",
    notCopyable: "The quiz could not be copied",
  });

  // ============================================================================
  // STATE
  // ============================================================================

  /** { quiz, session, count } or null. `quiz` is a private copy. */
  let held = null;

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

  /**
   * QZ-31: a saved quiz that today's rules refused, kept so the next ZIP save
   * writes it back untouched instead of erasing it. { quiz, session } or null.
   * `quiz` is a private copy. Never shown, counted or exported.
   */
  let refused = null;

  /**
   * QZ-33c: the open session whose quiz the person deleted, or null. The
   * restorer writes it into the browser's copy of the document (`quizDeleted`)
   * so the ZIP's own quiz is not held again on reopen. Cleared by anything that
   * holds a quiz (a new quiz, a restore) and by discard().
   */
  let deletedFor = null;

  const copyOf = (quiz) => JSON.parse(JSON.stringify(quiz));
  const byId = (id) => document.getElementById(id);

  /**
   * QZ-31: a person's quiz change is unsaved work. Same two calls as the
   * storage-full path in session-restorer-confidence.js: the leave-page prompt
   * and the visible notice. Raises nothing. Guarded: no restorer, no effect.
   */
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

  /**
   * QZ-33b: the person's quiz change is saved in the browser with the open
   * document, like an edit. Raises nothing itself; a full-storage failure goes
   * through the restorer's one storage-full helper. Guarded: no restorer, no effect.
   */
  function saveInBrowser() {
    try {
      if (typeof window.getMathPixSessionRestorer !== "function") return;
      const restorer = window.getMathPixSessionRestorer();
      if (restorer && typeof restorer.saveQuizToStorage === "function") restorer.saveQuizToStorage();
    } catch (e) {
      logWarn("Could not save the practice quiz in the browser", e);
    }
  }

  /** QZ-31: keep a refused saved quiz for the open session (a private copy), or drop it if it cannot be copied. */
  function keepRefused(saved, session) {
    refused = null;
    try {
      if (!session || session !== currentSession()) return;
      if (!saved || typeof saved !== "object" || Array.isArray(saved)) return;
      if (saved.format !== SAVED_FORMAT) return; // a format we cannot write back as ours
      if (!saved.quiz || typeof saved.quiz !== "object") return;
      refused = { quiz: copyOf(saved.quiz), session };
    } catch (e) {
      logWarn("A refused saved quiz could not be kept", e);
    }
  }

  function dropRefusedIfStale() {
    if (refused && refused.session !== currentSession()) refused = null;
  }

  function emitChange() {
    document.dispatchEvent(
      new CustomEvent(CHANGE_EVENT, { detail: { count: held ? held.count : 0 } }),
    );
  }

  /** Drop a quiz whose session has gone. Returns true when one was dropped. */
  function dropIfStale() {
    if (!held || held.session === currentSession()) return false;
    logInfo("The session changed, so the practice quiz was cleared");
    held = null;
    emitChange();
    syncOption(); // whichever read noticed it, the option hides at once
    return true;
  }

  function quizNoun(n) {
    return n === 1 ? "1 question" : `${n} questions`;
  }

  // ============================================================================
  // THE OPTION
  // ============================================================================

  /**
   * Show the option with the count when a quiz is held, hide it otherwise.
   * Ticked when it appears (ruling: ticked when shown); a person's untick is
   * kept for as long as the option stays shown.
   */
  function render() {
    if (dropIfStale()) return; // dropIfStale has already hidden the option
    syncOption();
  }

  /** The DOM half of render: reflect `held` in the option, without re-reading the session. */
  function syncOption() {
    const wrapper = byId(OPTION_IDS.wrapper);
    const checkbox = byId(OPTION_IDS.checkbox);
    const countEl = byId(OPTION_IDS.count);
    if (!wrapper || !checkbox || !countEl) return;

    if (!held) {
      wrapper.hidden = true;
      return;
    }

    countEl.textContent = quizNoun(held.count);
    if (wrapper.hidden) {
      checkbox.checked = true;
      wrapper.hidden = false;
    }
  }

  // ============================================================================
  // PUBLIC API
  // ============================================================================

  /**
   * Hold a quiz for the open session. Refuses anything checkQuizRules refuses
   * and returns its errors, so the caller can say why.
   * @param {*} quiz
   * @returns {{ ok: boolean, errors: object[], warnings: object[], count: number }}
   */
  function set(quiz) {
    const result = hold(quiz);
    if (result.ok) {
      markUnsaved(); // QZ-31: the person's change; a restore uses hold() and does not
      saveInBrowser(); // QZ-33b: and it is saved with the document
    }
    return result;
  }

  /** The body of set(), without the unsaved mark: restoreSaved holds through this. */
  function hold(quiz) {
    const format = window.MathPixQuizFormat;
    if (!format || typeof format.checkQuizRules !== "function") {
      return { ok: false, errors: [{ questionId: null, field: "", message: MESSAGES.noFormat }], warnings: [], count: 0 };
    }

    const verdict = format.checkQuizRules(quiz);
    if (!verdict.ok) {
      logWarn("Quiz refused", verdict.errors);
      return { ok: false, errors: verdict.errors, warnings: verdict.warnings, count: held ? held.count : 0 };
    }

    const session = currentSession();
    if (!session) {
      return { ok: false, errors: [{ questionId: null, field: "", message: MESSAGES.noSession }], warnings: verdict.warnings, count: 0 };
    }

    let copy;
    try {
      copy = copyOf(quiz);
    } catch (e) {
      logError("Quiz copy failed", e);
      return { ok: false, errors: [{ questionId: null, field: "", message: MESSAGES.notCopyable }], warnings: verdict.warnings, count: 0 };
    }

    held = { quiz: copy, session, count: copy.questions.length };
    refused = null; // a held quiz replaces any refused one
    deletedFor = null; // QZ-33c: a held quiz ends a remembered deletion
    emitChange();
    render();
    logInfo(`Practice quiz held: ${quizNoun(held.count)}`);
    return { ok: true, errors: [], warnings: verdict.warnings, count: held.count };
  }

  /** A copy of the open session's quiz, or null. */
  function get() {
    dropIfStale();
    return held ? copyOf(held.quiz) : null;
  }

  /** Drop the quiz (if any) and hide the option. */
  function clear() {
    const had = !!held;
    held = null;
    if (had) {
      deletedFor = currentSession(); // QZ-33c: remembered in the browser's copy
      emitChange();
      markUnsaved(); // QZ-31: deleting the quiz is the person's change
      saveInBrowser(); // QZ-33b: the record loses it too (and QZ-33c marks the deletion)
    }
    render();
  }

  /**
   * QZ-33b: forget the held and the refused quiz without calling it the
   * person's change (no unsaved mark, no save). Clear Local Saves uses it before
   * it puts the ZIP's own quiz back, so it also forgets a remembered deletion.
   */
  function discard() {
    const had = !!held;
    held = null;
    refused = null;
    deletedFor = null;
    if (had) emitChange();
    render();
  }

  /**
   * QZ-33c: the browser's copy says the person deleted the quiz, so the ZIP's
   * own quiz is not held. Like discard() it is not the person's change (no
   * unsaved mark, no save), but the deletion stays remembered for the open
   * session so a later text save keeps the mark.
   */
  function discardDeleted() {
    const had = !!held;
    held = null;
    refused = null;
    deletedFor = currentSession();
    if (had) emitChange();
    render();
  }

  /** QZ-33c: true when the person deleted the open session's quiz and has not made another. */
  function wasDeleted() {
    return !!deletedFor && deletedFor === currentSession();
  }

  /** Number of questions held for the open session (0 when none). */
  function count() {
    dropIfStale();
    return held ? held.count : 0;
  }

  /**
   * The quiz the export should add, or null: only when a quiz is held for the
   * open session AND the option is shown AND ticked.
   */
  function quizForExport() {
    const quiz = get();
    if (!quiz) return null;
    const wrapper = byId(OPTION_IDS.wrapper);
    const checkbox = byId(OPTION_IDS.checkbox);
    if (!wrapper || !checkbox || wrapper.hidden || !checkbox.checked) return null;
    return quiz;
  }

  /**
   * QZ-11: the quiz the session ZIP should carry, or null. Unlike quizForExport
   * it ignores the Convert tick box: a ticked-off quiz is still the person's
   * work and is saved with the session.
   */
  function quizForSession() {
    const quiz = get();
    if (quiz) return quiz;
    // QZ-31: no held quiz, so write back a refused saved one untouched.
    dropRefusedIfStale();
    return refused ? copyOf(refused.quiz) : null;
  }

  /**
   * QZ-11: hold a quiz read from a session ZIP's `data/quiz.json`. A file from
   * disk is as untrusted as a model's reply, so it runs the FULL async check
   * (checkQuiz) and is held only when that passes. Never throws; never holds a
   * quiz on any refusal, and holds nothing if the open session changed while
   * the check ran.
   * @param {*} saved - the parsed file: { format: 1, savedAt, quiz }
   * @returns {Promise<{ ok: boolean, reason: string }>}
   */
  async function restoreSaved(saved) {
    const refuse = (reason) => {
      logWarn(`Saved quiz refused: ${reason}`);
      return { ok: false, reason };
    };
    try {
      const format = window.MathPixQuizFormat;
      if (!format || typeof format.checkQuiz !== "function") {
        keepRefused(saved, currentSession());
        return refuse(MESSAGES.noFormat);
      }
      if (!saved || typeof saved !== "object" || Array.isArray(saved)) return refuse("not an object");
      if (saved.format !== SAVED_FORMAT) return refuse(`unknown format ${String(saved.format)}`);
      if (!saved.quiz || typeof saved.quiz !== "object") return refuse("no quiz in the file");

      const session = currentSession();
      if (!session) return refuse(MESSAGES.noSession);

      const verdict = await format.checkQuiz(saved.quiz);
      if (!verdict.ok) {
        keepRefused(saved, session);
        return refuse("the quiz did not pass the check");
      }
      if (currentSession() !== session) return refuse("the open session changed during the check");

      const result = hold(saved.quiz); // not set(): a restore is not the person's unsaved work
      if (result.ok) return { ok: true, reason: "" };
      keepRefused(saved, session);
      return refuse("the quiz did not pass the rules");
    } catch (e) {
      logError("Saved quiz could not be restored", e);
      return { ok: false, reason: "unexpected error" };
    }
  }

  /** Test hook: supply the open session (a function), or null for the real one. */
  function setSessionSource(fn) {
    sessionSource = typeof fn === "function" ? fn : defaultSessionSource;
    render();
  }

  // ============================================================================
  // WIRING
  // ============================================================================

  // A replaced session is noticed on the next read; a focus move anywhere also
  // re-checks, so a stale option does not wait for the export to hide it. The
  // check is one comparison and runs only while a quiz is held.
  document.addEventListener("focusin", () => {
    if (held) render();
  });

  function init() {
    render();
    logDebug("Quiz store ready");
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }

  window.MathPixQuizStore = Object.freeze({
    CHANGE_EVENT,
    OPTION_IDS,
    set,
    get,
    clear,
    discard,
    discardDeleted,
    wasDeleted,
    count,
    quizForExport,
    quizForSession,
    restoreSaved,
    SAVED_FORMAT,
    SAVED_PATH,
    setSessionSource,
  });
})();
