/**
 * @fileoverview MathPix Show on Page - the note card's "Show on page" button (LT-3b, 19 December 2026)
 * @module MathPixShowOnPage
 * @version 1.0.0
 * @since LT-3b
 *
 * A note on the Resume tab points at a line of the typed text. When that line is tied to the handwriting
 * (the line ties the AI correction keeps), this module says which handwriting lines, and opens the "Check this
 * page" tab on them (MathPixPageCheck.showLines, LT-3a). "Back to the note" returns to the tab and the text view the
 * person came from and puts focus on the button they pressed.
 *
 * BEHIND THE SHOW ON PAGE SWITCH (LT-7; on by default since LT-10, and on while the page-check trial is on). With both off,
 * tieForNote answers null, so the note card draws no button, and nothing here is ever called.
 *
 * LT-7 shares two parts with "Show this line on page" (mathpix-show-line.js): tieForLine, the tie lookup, and
 * openOnLines, the route to the page. That button's toast lives there: this module still says nothing.
 *
 * NOTHING IS SPOKEN. No toast, no announcement, no live region. Focus moves twice (to the page heading, which LT-3a
 * does, and back to the button), and each is one event (AGENTS.md § Announcements).
 *
 * Every public function never throws.
 *
 * Load order: after mathpix-page-check.js. The notes store, the line-tie store and the page check are all looked up
 * at call time and every one may be absent.
 *
 * @accessibility Absent, not disabled, when a note has no tie. Focus is placed on purpose after each move.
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
      console.error(`[ShowOnPage] ${message}`, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[ShowOnPage] ${message}`, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[ShowOnPage] ${message}`, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[ShowOnPage] ${message}`, ...args);
  }

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  /** The words this module puts on the page. */
  const WORDS = Object.freeze({ button: "Show on page" });

  /** Why a press did nothing. */
  const REASONS = Object.freeze({
    noTie: "This note's line is not tied to the handwriting.",
    noTab: "The Check this page tab is not available.",
    failed: "The page could not be shown.",
  });

  /** The Resume tab and text-view controls, by id (the same ones the notes store's Show in text uses). */
  const IDS = Object.freeze({
    pageTab: "resume-tab-page-check",
    textTab: "resume-tab-mmd",
    contentArea: "resume-mmd-content-area",
    codeContainer: "resume-mmd-code-container",
    codeElement: "resume-mathpix-pdf-content-mmd",
    editor: "resume-mmd-editor-textarea",
    codeButton: "resume-mmd-view-code-btn",
    splitButton: "resume-mmd-view-split-btn",
  });

  /** The text views that carry the notes panel, and the button that puts each one back. */
  const VIEW_BUTTONS = Object.freeze({ code: IDS.codeButton, split: IDS.splitButton });

  /** The ids the notes panel gives a button: `${prefix}-page-${noteId}`, and its summary `${prefix}-summary`. */
  const PAGE_BUTTON_INFIX = "-page-";
  const SUMMARY_SUFFIX = "-summary";

  /** A note's line from the notes store is 0-based; a tie's line is 1-based. */
  const TIE_LINE_BASE = 1;

  /** The longest wait for the page check to draw, and for focus to have somewhere to land. Never an unbounded wait. */
  const RENDER_WAIT_MS = 5000;
  const FOCUS_WAIT_MS = 1000;
  const FOCUS_POLL_MS = 50;

  // ============================================================================
  // HELPERS
  // ============================================================================

  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
  const byId = (id) => document.getElementById(id);
  const isDisplayed = (el) => Boolean(el) && el.getClientRects().length > 0;

  /** Is Show on page (or the trial) on? Read at call time, never cached. */
  function switchOn() {
    try {
      const cfg = window.MATHPIX_CONFIG && window.MATHPIX_CONFIG.MMD_PREVIEW;
      return !!cfg && typeof cfg.isShowOnPageOn === "function" && cfg.isShowOnPageOn() === true;
    } catch (e) {
      return false;
    }
  }

  /** The editor's current text, read as the notes store's Show in text reads it: the textarea while editing, else the code view. */
  function editorText() {
    const container = byId(IDS.codeContainer);
    const editing = Boolean(container) && container.dataset.editing === "true";
    const source = byId(editing ? IDS.editor : IDS.codeElement);
    if (!source) return null;
    return editing ? source.value : source.textContent;
  }

  /** Wait for `promise`, but never longer than `ms`. */
  function bounded(promise, ms) {
    return Promise.race([Promise.resolve(promise), new Promise((resolve) => setTimeout(resolve, ms))]);
  }

  /** Wait for the page check to finish a draw (it can start one a tick after a tab click). */
  async function pageDrawn(pageCheck) {
    await tick();
    await bounded(pageCheck.whenRendered(), RENDER_WAIT_MS);
    await tick();
    await bounded(pageCheck.whenRendered(), RENDER_WAIT_MS);
  }

  // ============================================================================
  // PUBLIC API
  // ============================================================================

  /**
   * Which handwriting lines is this note's line tied to? Null with the switch off, no store or page check, a stale
   * note, a note with no quote, nothing held, or a line that is not inside a tied tie.
   * @param {{ id?: string, quote?: string, line?: (number|null), stale?: boolean }} note - a note from the notes store's list()
   * @returns {{ lineIds: string[], startLine: number, endLine: number }|null}
   */
  function tieForNote(note) {
    try {
      if (!switchOn()) return null;
      const notes = window.MathPixNotesStore;
      const ties = window.MathPixLineTieStore;
      const pageCheck = window.MathPixPageCheck;
      if (!notes || typeof notes.findQuoteLine !== "function") return null;
      if (!ties || typeof ties.resolveNow !== "function" || typeof ties.tiesForSession !== "function") return null;
      if (!pageCheck || typeof pageCheck.showLines !== "function") return null;
      if (!note || note.stale || typeof note.quote !== "string" || note.quote.trim() === "") return null;

      const text = editorText();
      if (typeof text !== "string") return null;
      const found = notes.findQuoteLine(text, note.quote, note.line);
      if (!found) return null;
      return tieForLine(text, found.index + TIE_LINE_BASE);
    } catch (e) {
      logWarn("Could not work out a note's tie", e);
      return null;
    }
  }

  /**
   * Which handwriting lines is this line of the text tied to? Null with the switch off, no store, nothing held, or a
   * line that is not inside a tied tie. Never a neighbouring line's tie.
   * @param {string} text - the editor's text now
   * @param {number} line - 1-based
   * @returns {{ lineIds: string[], startLine: number, endLine: number }|null}
   */
  function tieForLine(text, line) {
    try {
      if (!switchOn()) return null;
      const ties = window.MathPixLineTieStore;
      if (!ties || typeof ties.resolveNow !== "function" || typeof ties.tiesForSession !== "function") return null;
      if (typeof text !== "string" || !Number.isInteger(line)) return null;

      const held = ties.tiesForSession();
      if (!held || !Array.isArray(held.ties) || held.ties.length === 0) return null;
      const resolved = ties.resolveNow(text);
      // The two lists are made one entry per held tie, in order. If they ever disagree, fail towards no button.
      if (!Array.isArray(resolved) || resolved.length !== held.ties.length) return null;

      const at = resolved.findIndex((tie) => tie && tie.tied === true && tie.startLine <= line && line <= tie.endLine);
      if (at < 0) return null;
      const lineIds = Array.isArray(held.ties[at].lineIds) ? held.ties[at].lineIds.filter((id) => typeof id === "string" && id !== "") : [];
      if (lineIds.length === 0) return null;
      return { lineIds, startLine: resolved[at].startLine, endLine: resolved[at].endLine };
    } catch (e) {
      logWarn("Could not work out a line's tie", e);
      return null;
    }
  }

  /** Does the open session hold at least one line tie? Never throws. */
  function hasTies() {
    try {
      const held = window.MathPixLineTieStore?.tiesForSession?.();
      return !!held && Array.isArray(held.ties) && held.ties.some((t) => t && t.tied !== false);
    } catch (e) {
      logWarn("Line ties could not be counted", e);
      return false;
    }
  }

  /**
   * LT-13b: the 1-based line of an open note that is still in the text but has no link to the page, for the simple
   * "Original page" tab only; else null. The trial's own tab has nothing to fix a line with.
   */
  function lineWithNoTie(note) {
    try {
      const notes = window.MathPixNotesStore;
      if (!switchOn() || !note || note.stale || typeof note.quote !== "string" || note.quote.trim() === "") return null;
      const panel = byId(window.MathPixPageCheck?.IDS?.PANEL || "");
      if (panel?.dataset.pageCheckMode !== "simple") return null;
      const text = editorText();
      const found = typeof text === "string" ? notes.findQuoteLine(text, note.quote, note.line) : null;
      return found ? found.index + TIE_LINE_BASE : null;
    } catch (e) {
      logWarn("Could not find a note's line", e);
      return null;
    }
  }

  /** The tab the pressed button's place sits in (the Text tab for the Resume notes panel, the AI tab for its own). */
  function tabOfButton(button) {
    const panel = button && button.closest('[role="tabpanel"]');
    const labelledBy = panel && panel.getAttribute("aria-labelledby");
    return (labelledBy && byId(labelledBy)) || byId(IDS.textTab);
  }

  /**
   * Put focus back where the person pressed: the same note's button by id, else the notes panel's summary. One move.
   * Waits (bounded) for the place to be on screen again.
   */
  async function focusBack(buttonId, noteId) {
    const suffix = `${PAGE_BUTTON_INFIX}${noteId}`;
    const prefix = buttonId.endsWith(suffix) ? buttonId.slice(0, buttonId.length - suffix.length) : "";
    const started = performance.now();
    for (;;) {
      const target = byId(buttonId) || (prefix ? byId(`${prefix}${SUMMARY_SUFFIX}`) : null);
      if (isDisplayed(target)) {
        target.focus();
        return;
      }
      if (performance.now() - started >= FOCUS_WAIT_MS) {
        logWarn("Back to the note: nowhere to put focus");
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, FOCUS_POLL_MS));
    }
  }

  /**
   * Show the note's tied line on the handwritten page: remember where the person is, open the Check this page tab, and
   * outline the tie's lines there. "Back to the note" (the page check's own button) returns to the same tab and text
   * view and puts focus on `buttonId`.
   * @param {string} noteId
   * @param {string} buttonId - the id of the button pressed
   * @returns {Promise<{ shown: boolean, reason?: string }>} what showLines returns, or { shown: false, reason }
   */
  async function show(noteId, buttonId) {
    try {
      const notes = window.MathPixNotesStore;
      const pageCheck = window.MathPixPageCheck;
      const note = notes && typeof notes.list === "function" ? notes.list().find((n) => n.id === noteId) : null;
      const tie = tieForNote(note);
      // LT-13b: a button drawn before the line lost its link still opens the line, with no handwriting to show.
      const unlinkedLine = tie ? null : lineWithNoTie(note);
      if (!tie && !unlinkedLine) return { shown: false, reason: REASONS.noTie };

      const pageTab = byId(IDS.pageTab);
      if (!pageTab || typeof buttonId !== "string") return { shown: false, reason: REASONS.noTab };

      const pressed = byId(buttonId);
      const fromTab = tabOfButton(pressed);
      const area = byId(IDS.contentArea);
      const fromView = area ? area.dataset.currentView : null;

      const onBack = () => {
        try {
          if (fromTab) fromTab.click();
          const viewButton = VIEW_BUTTONS[fromView] ? byId(VIEW_BUTTONS[fromView]) : null;
          const nowView = area ? area.dataset.currentView : null;
          if (viewButton && nowView !== fromView) viewButton.click();
        } catch (e) {
          logWarn("Back to the note: could not restore the tab or view", e);
        }
        focusBack(buttonId, noteId).catch((e) => logWarn("Back to the note: focus failed", e));
      };

      // LT-13c: the note's own view, with its number and Previous, Next and Dismiss.
      const heading = window.MathPixReviewNotes?.headingFor?.(noteId) || undefined;
      const result = await openOnLines(tie ? tie.lineIds : [], { onBack, noteId, unlinkedLine, heading });
      if (result?.shown) window.MathPixReviewNotes?.attach?.(noteId, { onBack });
      return result;
    } catch (e) {
      logError("Show on page failed", e);
      return { shown: false, reason: REASONS.failed };
    }
  }

  /**
   * Open the page tab and outline these lines there: the one route, for the note card and the cursor's line.
   * @param {string[]} lineIds
   * @param {{ onBack?: function, backLabel?: string }} [options] passed to MathPixPageCheck.showLines
   * @returns {Promise<{ shown: boolean, reason?: string }>}
   */
  async function openOnLines(lineIds, options) {
    try {
      const pageCheck = window.MathPixPageCheck;
      const pageTab = byId(IDS.pageTab);
      if (!pageCheck || typeof pageCheck.showLines !== "function" || !pageTab) return { shown: false, reason: REASONS.noTab };
      pageTab.click();
      await pageDrawn(pageCheck);
      return pageCheck.showLines(lineIds, options);
    } catch (e) {
      logError("Show on page failed", e);
      return { shown: false, reason: REASONS.failed };
    }
  }

  logDebug("Show on page ready");

  window.MathPixShowOnPage = Object.freeze({
    WORDS,
    CHANGE_EVENT:
      window.MathPixLineTieStore && typeof window.MathPixLineTieStore.CHANGE_EVENT === "string"
        ? window.MathPixLineTieStore.CHANGE_EVENT
        : null,
    tieForNote,
    tieForLine,
    lineWithNoTie,
    hasTies,
    show,
    openOnLines,
  });
})();
