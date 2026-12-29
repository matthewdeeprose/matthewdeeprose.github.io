/**
 * @fileoverview MathPix Review Notes - one open note after another, in the "Original page" tab (LT-13c)
 * @module MathPixReviewNotes
 * @version 1.0.0
 * @since LT-13c
 *
 * "Review notes" (on the Notes list, and in the tab's introduction) opens the first open note in the view LT-13b built.
 * "Show on page" on a note opens the same view at that note. Above it: the heading "Note 2 of 5: possible slip", then
 * Previous note, Next note and Dismiss note. Accept, when the person came from a note, dismisses that one note.
 *
 * ORDER AND NUMBERS ARE THE NOTES LIST'S OWN. Nothing here keeps a copy of the list: every move and every repaint reads
 * MathPixNotesStore.list() again. The only thing held is which note the person is on.
 *
 * Every open note is a stop, of four kinds: its line has a link; its line has no link; its line is no longer in the
 * text; it has no quoted line at all. The last two show no handwriting, preview or box.
 *
 * The page check owns the tab and its heading (showLines). "Show this line on page" passes no note, so none of this
 * shows: every showLines clears first, and clearing calls detach().
 *
 * Load order: after mathpix-line-fix.js. Everything else is looked up at call time and may be absent.
 * Every public function never throws.
 *
 * @accessibility No live region and no toast here. Focus moves to the heading on every move, and that is the one event.
 *   Previous and Next are aria-disabled (never disabled) at the ends, described by a visible sentence.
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
      console.error(`[ReviewNotes] ${message}`, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[ReviewNotes] ${message}`, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[ReviewNotes] ${message}`, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[ReviewNotes] ${message}`, ...args);
  }

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  /** Every word this parcel puts on the page or has spoken. */
  const WORDS = Object.freeze({
    review: "Review notes",
    previous: "Previous note",
    next: "Next note",
    dismiss: "Dismiss note",
    backToNotes: "Back to the notes",
    back: "Back",
    heading: (position, total, kind) => `Note ${position} of ${total}: ${kind}`,
    kinds: Object.freeze({ "ai-note": "AI note", rewrite: "rewritten for you", slip: "possible slip" }),
    textChanged: ", the text has changed here",
    headingDismissed: "Note dismissed",
    headingReplaced: "This note has been replaced",
    headingNoneLeft: "No open notes left",
    headingSomeLeft: (total) => `Open notes: ${total}`,
    allDone: "You have been through every note.",
    lineGone:
      "The text has changed here since this note was made, so its line cannot be found. If the note is dealt with, dismiss it.",
    noQuote: "This note has no line with it, so there is no line to show.",
    dismissedBefore: "The note before this one was dismissed. You can put it back from the Notes list, under Dismissed.",
    dismissedAfter: "The note after this one was dismissed. You can put it back from the Notes list, under Dismissed.",
    firstNote: "This is the first note.",
    lastNote: "This is the last note.",
    accepted: "Line changed and note dismissed. To take the change back, use Undo on the Text tab.",
  });

  /** The four kinds of stop, and the state after the last note is dismissed. */
  const STOPS = Object.freeze({
    linked: "linked",
    unlinked: "unlinked",
    gone: "gone",
    noQuote: "no-quote",
    done: "done",
  });

  const PREFIX = "resume-page-check-";
  const IDS = Object.freeze({
    panel: "resume-panel-page-check",
    pageTab: "resume-tab-page-check",
    textTab: "resume-tab-mmd",
    contentArea: "resume-mmd-content-area",
    codeButton: "resume-mmd-view-code-btn",
    splitButton: "resume-mmd-view-split-btn",
    showHeading: `${PREFIX}show-heading`,
    start: `${PREFIX}review-start`,
    section: `${PREFIX}review`,
    buttons: `${PREFIX}review-buttons`,
    previous: `${PREFIX}review-previous`,
    next: `${PREFIX}review-next`,
    dismiss: `${PREFIX}review-dismiss`,
    first: `${PREFIX}review-first`,
    last: `${PREFIX}review-last`,
    said: `${PREFIX}review-said`,
    words: `${PREFIX}review-words`,
    why: `${PREFIX}review-why`,
  });

  const BUTTON_SELECTOR = "button[data-review-notes]";
  const LIST_BUTTON_SUFFIX = "-review";
  const SUMMARY_SUFFIX = "-summary";
  const VIEW_BUTTONS = Object.freeze({ code: IDS.codeButton, split: IDS.splitButton });
  const FOCUS_WAIT_MS = 1000;
  const FOCUS_POLL_MS = 50;
  const RENDER_WAIT_MS = 5000;

  // ============================================================================
  // STATE
  // ============================================================================

  /** { noteId, stop, onBack, backLabel, said } while the view is the note view, else null. Never a copy of the list. */
  let active = null;
  /** True while a move of our own is changing the store or the view, so the change event does not repaint half way. */
  let moving = false;

  // ============================================================================
  // HELPERS
  // ============================================================================

  const byId = (id) => document.getElementById(id);
  const store = () => window.MathPixNotesStore || null;
  const allNotes = () => store()?.list?.() || [];
  const openOf = (notes) => notes.filter((note) => note.state === "open");
  const isDisplayed = (el) => Boolean(el) && el.getClientRects().length > 0;

  function switchOn() {
    return window.MathPixPageCheck?.isOn?.() === true;
  }

  /** Can the "Original page" tab be used: the switch, the simple tab, and a page picture with its line data. */
  function tabUsable() {
    try {
      if (!switchOn() || byId(IDS.panel)?.dataset.pageCheckMode !== "simple") return false;
      const data = window.getMathPixSessionRestorer?.()?.restoredSession?.confidenceData;
      return Boolean(data && data.pdfBlob && Array.isArray(data.linesData?.pages));
    } catch (e) {
      logWarn("Could not tell whether the page can be shown", e);
      return false;
    }
  }

  const available = () => tabUsable() && openOf(allNotes()).length > 0;

  function setText(id, text) {
    const el = byId(id);
    if (!el) return;
    if (el.textContent !== (text || "")) el.textContent = text || "";
    el.hidden = !text;
  }

  /** Which of the four kinds of stop is this note now, and what showLines needs for it. */
  function classify(note) {
    if (note.stale) return { stop: STOPS.gone, lineIds: [] };
    if (!note.quote) return { stop: STOPS.noQuote, lineIds: [] };
    const page = window.MathPixShowOnPage;
    const tie = page?.tieForNote?.(note);
    if (tie) return { stop: STOPS.linked, lineIds: tie.lineIds };
    const line = page?.lineWithNoTie?.(note);
    if (line) return { stop: STOPS.unlinked, lineIds: [], line };
    return { stop: STOPS.gone, lineIds: [] };
  }

  /** The open notes before and after the current one, read from the list as it is now. */
  function around(notes, noteId) {
    const at = notes.findIndex((note) => note.id === noteId);
    const open = openOf(notes);
    if (at < 0) return { previous: open[open.length - 1] || null, next: open[0] || null };
    const before = openOf(notes.slice(0, at));
    return { previous: before[before.length - 1] || null, next: openOf(notes.slice(at + 1))[0] || null };
  }

  function headingOf(note, notes, stop) {
    const open = openOf(notes);
    const position = open.findIndex((n) => n.id === note.id) + 1;
    const kind = WORDS.kinds[note.kind] || WORDS.kinds["ai-note"];
    const heading = WORDS.heading(position, open.length, kind);
    return stop === STOPS.gone ? `${heading}${WORDS.textChanged}` : heading;
  }

  /** The heading a note's view will open with, or null. For "Show on page", so the heading is right before focus. */
  function headingFor(noteId) {
    try {
      const notes = allNotes();
      const note = notes.find((n) => n.id === noteId && n.state === "open");
      return note ? headingOf(note, notes, classify(note).stop) : null;
    } catch (e) {
      logWarn("Could not word the heading", e);
      return null;
    }
  }

  // ============================================================================
  // PAINTING THE VIEW
  // ============================================================================

  function wire() {
    const section = byId(IDS.section);
    if (!section || section.dataset.wired === "true") return;
    section.dataset.wired = "true";
    byId(IDS.previous).textContent = WORDS.previous;
    byId(IDS.next).textContent = WORDS.next;
    byId(IDS.dismiss).textContent = WORDS.dismiss;
    byId(IDS.previous).addEventListener("click", () => step("previous"));
    byId(IDS.next).addEventListener("click", () => step("next"));
    byId(IDS.dismiss).addEventListener("click", dismissCurrent);
  }

  function setEnd(buttonId, sentenceId, atEnd, sentence) {
    const button = byId(buttonId);
    if (!button) return;
    setText(sentenceId, atEnd ? sentence : "");
    if (atEnd) {
      button.setAttribute("aria-disabled", "true");
      button.setAttribute("aria-describedby", sentenceId);
    } else {
      button.removeAttribute("aria-disabled");
      button.removeAttribute("aria-describedby");
    }
  }

  /** Make the heading, the buttons and the plain sentences true to the list as it is now. Moves no focus. */
  function paint() {
    const section = byId(IDS.section);
    if (!active || !section) return;
    const notes = allNotes();
    const open = openOf(notes);
    const note = notes.find((n) => n.id === active.noteId) || null;
    const isOpen = note?.state === "open";
    const done = active.stop === STOPS.done;

    let heading;
    if (done) heading = open.length ? WORDS.headingSomeLeft(open.length) : WORDS.headingNoneLeft;
    else if (isOpen) heading = headingOf(note, notes, active.stop);
    else if (note) heading = WORDS.headingDismissed;
    else heading = open.length ? WORDS.headingReplaced : WORDS.headingNoneLeft;
    window.MathPixPageCheck?.setShownHeading?.(heading);

    const { previous, next } = around(notes, active.noteId);
    const stepping = open.length > 0;
    const buttons = byId(IDS.buttons);
    if (buttons) buttons.hidden = !stepping;
    const dismiss = byId(IDS.dismiss);
    if (dismiss) dismiss.hidden = !isOpen;
    setEnd(IDS.previous, IDS.first, stepping && !previous, WORDS.firstNote);
    setEnd(IDS.next, IDS.last, stepping && !next, WORDS.lastNote);
    setText(IDS.said, active.said);

    // The two stops with no line to show carry the note's own words here; the others have them in LT-13b's view.
    const bare = active.stop === STOPS.gone || active.stop === STOPS.noQuote;
    setText(IDS.words, bare && isOpen ? note.words : "");
    let why = "";
    if (!open.length) why = WORDS.allDone;
    else if (bare && isOpen) why = active.stop === STOPS.gone ? WORDS.lineGone : WORDS.noQuote;
    setText(IDS.why, why);
    section.hidden = false;
  }

  /** The view is showing for this note: hold which one, and show the three buttons. */
  function attach(noteId, options = {}) {
    try {
      wire();
      const note = allNotes().find((n) => n.id === noteId);
      if (!note) return;
      active = {
        noteId,
        stop: options.stop || classify(note).stop,
        onBack: options.onBack || null,
        backLabel: options.backLabel || "",
        said: options.said || "",
      };
      paint();
    } catch (e) {
      logWarn("The note's buttons could not be shown", e);
    }
  }

  /** The view has been cleared (Back, a line opened without a note, a new session). */
  function detach() {
    active = null;
    const section = byId(IDS.section);
    if (section) section.hidden = true;
    const buttons = byId(IDS.buttons); // LT-16b: the buttons sit in the row beside Back, outside the section
    if (buttons) buttons.hidden = true;
  }

  // ============================================================================
  // MOVING
  // ============================================================================

  /**
   * Show one note (or, with stop "done", the end) through the page check's one route.
   * @param {string} noteId
   * @param {{ onBack?: function, backLabel?: string, said?: string, stop?: string, focus?: boolean }} options
   * @returns {boolean} true when the view is showing
   */
  function show(noteId, options) {
    const pageCheck = window.MathPixPageCheck;
    const notes = allNotes();
    const note = notes.find((n) => n.id === noteId);
    if (!pageCheck?.showLines || !note) return false;

    const done = options.stop === STOPS.done;
    const found = done ? { stop: STOPS.done, lineIds: [] } : classify(note);
    const heading = done ? WORDS.headingNoneLeft : headingOf(note, notes, found.stop);
    const base = { heading, onBack: options.onBack, backLabel: options.backLabel, focus: options.focus };
    const noLine = found.stop === STOPS.gone || found.stop === STOPS.noQuote || done;

    let result;
    if (noLine) result = pageCheck.showLines([], { ...base, noLine: true });
    else {
      result = pageCheck.showLines(found.lineIds, { ...base, noteId, unlinkedLine: found.line });
      // A link whose lines are on no page: the note is still a stop, with its words and no handwriting.
      if (!result?.shown) {
        found.stop = STOPS.gone;
        result = pageCheck.showLines([], { ...base, noLine: true });
      }
    }
    if (!result?.shown) return false;
    attach(noteId, { ...options, stop: found.stop });
    return true;
  }

  function step(direction) {
    if (!active || byId(IDS[direction])?.getAttribute("aria-disabled") === "true") return;
    try {
      const target = around(allNotes(), active.noteId)[direction];
      if (!target) return;
      moving = true;
      show(target.id, { onBack: active.onBack, backLabel: active.backLabel });
    } catch (e) {
      logError("Could not move to another note", e);
    } finally {
      moving = false;
    }
  }

  /** Dismiss the note shown and go to the one that followed it; from the last, to the one before. */
  function dismissCurrent() {
    if (!active) return;
    try {
      const { noteId, onBack, backLabel } = active;
      const { previous, next } = around(allNotes(), noteId);
      moving = true;
      if (!store()?.dismiss?.(noteId)) return;
      const target = next || previous;
      if (!target) show(noteId, { onBack, backLabel, stop: STOPS.done });
      else show(target.id, { onBack, backLabel, said: next ? WORDS.dismissedBefore : WORDS.dismissedAfter });
    } catch (e) {
      logError("The note could not be dismissed", e);
    } finally {
      moving = false;
      paint();
    }
  }

  /**
   * LT-13b's Accept has written the line. When the person is on this note, dismiss it and say so.
   * @param {string|null} noteId - the note the fix view was opened for
   * @returns {string|null} the toast's words, or null when no note was dismissed (the plain toast then)
   */
  function accepted(noteId) {
    try {
      if (!active || !noteId || active.noteId !== noteId) return null;
      if (!store()?.dismiss?.(noteId)) return null;
      active.said = "";
      paint();
      return WORDS.accepted;
    } catch (e) {
      logError("The note could not be dismissed after Accept", e);
      return null;
    }
  }

  // ============================================================================
  // THE REVIEW NOTES BUTTONS
  // ============================================================================

  /** The button at the top of one Notes list, or null with the switch off or no open note. */
  function listButton(prefix, openCount) {
    try {
      if (!switchOn() || !openCount) return null;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "notes-button notes-review";
      button.id = `${prefix}${LIST_BUTTON_SUFFIX}`;
      button.dataset.reviewNotes = prefix;
      button.textContent = WORDS.review;
      button.hidden = !tabUsable();
      return button;
    } catch (e) {
      logWarn("Could not make the Review notes button", e);
      return null;
    }
  }

  /** Show or hide every Review notes button, and make an open note view true to the list. Moves no focus. */
  function sync() {
    try {
      const usable = tabUsable();
      for (const button of document.querySelectorAll(BUTTON_SELECTOR)) {
        if (button.id === IDS.start) {
          if (button.textContent !== WORDS.review) button.textContent = WORDS.review;
          button.hidden = !available();
        } else button.hidden = !usable;
      }
      if (active && !moving) refresh();
    } catch (e) {
      logWarn("Review notes could not be kept up to date", e);
    }
  }

  /** Repaint; and when the note has become another kind of stop (an edit on the Text tab), draw its view again. */
  function refresh() {
    const note = allNotes().find((n) => n.id === active.noteId && n.state === "open");
    const panel = byId(IDS.panel);
    if (note && panel && !panel.hidden && active.stop !== STOPS.done && classify(note).stop !== active.stop) {
      moving = true;
      try {
        show(note.id, { ...active, focus: false });
      } finally {
        moving = false;
      }
    }
    paint();
  }

  async function focusWhenShown(ids) {
    const started = performance.now();
    for (;;) {
      const target = ids.map(byId).find(isDisplayed);
      if (target) return target.focus();
      if (performance.now() - started >= FOCUS_WAIT_MS) {
        // Nowhere in the list to go (its view has no notes panel): the tab the person came from.
        const tab = byId(IDS.textTab);
        if (isDisplayed(tab)) tab.focus();
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, FOCUS_POLL_MS));
    }
  }

  /** Back goes to where the person pressed: that button, else its Notes list's summary. */
  function wayBack(button) {
    const prefix = button.dataset.reviewNotes;
    if (button.id === IDS.start) {
      return {
        backLabel: WORDS.back,
        onBack: () => {
          const own = byId(IDS.start);
          if (isDisplayed(own)) return own.focus();
          byId(IDS.textTab)?.click();
          focusWhenShown(Array.from(document.querySelectorAll("[data-notes-bound] > summary"), (el) => el.id));
        },
      };
    }
    const panel = button.closest('[role="tabpanel"]');
    const fromTab = byId(panel?.getAttribute("aria-labelledby") || "") || byId(IDS.textTab);
    const area = byId(IDS.contentArea);
    const fromView = area?.dataset.currentView || null;
    return {
      backLabel: WORDS.backToNotes,
      onBack: () => {
        fromTab?.click();
        const viewButton = VIEW_BUTTONS[fromView] ? byId(VIEW_BUTTONS[fromView]) : null;
        if (viewButton && area.dataset.currentView !== fromView) viewButton.click();
        focusWhenShown([`${prefix}${LIST_BUTTON_SUFFIX}`, `${prefix}${SUMMARY_SUFFIX}`]);
      },
    };
  }

  /** "Review notes": open the tab and show the first open note. */
  async function start(button) {
    try {
      if (!available()) return false;
      const back = wayBack(button);
      byId(IDS.pageTab)?.click();
      const drawn = window.MathPixPageCheck?.whenRendered?.();
      await Promise.race([Promise.resolve(drawn), new Promise((resolve) => setTimeout(resolve, RENDER_WAIT_MS))]);
      const first = openOf(allNotes())[0];
      return first ? show(first.id, back) : false;
    } catch (e) {
      logError("Review notes could not start", e);
      return false;
    }
  }

  // ============================================================================
  // LISTENING
  // ============================================================================

  document.addEventListener("click", (event) => {
    const button = event.target instanceof Element ? event.target.closest(BUTTON_SELECTOR) : null;
    if (button) start(button);
  });

  const changed = store()?.CHANGE_EVENT;
  if (changed) document.addEventListener(changed, sync);

  window.MathPixReviewNotes = Object.freeze({
    WORDS,
    IDS,
    STOPS,
    headingFor,
    attach,
    detach,
    accepted,
    listButton,
    sync,
    start,
    isOpen: () => active !== null,
  });
  logDebug("MathPixReviewNotes loaded");
})();
