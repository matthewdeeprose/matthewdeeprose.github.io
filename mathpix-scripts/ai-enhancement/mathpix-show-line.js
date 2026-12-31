/**
 * @fileoverview MathPix Show Line - "Show this line on page" in the Resume text editor (LT-7, 23 December 2026)
 * @module MathPixShowLine
 * @version 1.0.0
 * @since LT-7
 *
 * A toolbar button for the line the cursor is on. When that line is tied to the page (the line ties the AI
 * correction keeps), it opens the page tab on the matching lines; "Back to your text" returns to the same tab, text
 * view, cursor and scroll place, with focus in the editor. A line with no tie gets one toast and nothing else: the
 * person stays where they are and no nearby line is ever guessed.
 *
 * LT-14 (23 December 2026): at most one copy of that toast is on screen, every press on a line with no tie is answered
 * by one announcement, and the toast goes once a line is shown (it is no longer true).
 *
 * The button is in the document only while ALL of these hold: the Show on page switch itself is on
 * (isShowOnPageSwitchOn; the trial alone does not add it), the text is being edited (the textarea is showing) and
 * the session holds at least one tie. Otherwise it is taken out, not disabled. It follows the line-tie store's
 * change event and the code container's own data-editing and hidden attributes, never a timer.
 *
 * The tie lookup and the route to the page are MathPixShowOnPage's (tieForLine, openOnLines).
 *
 * Load order: after mathpix-show-on-page.js. Everything else is looked up at call time and may be absent.
 * Every public function never throws.
 *
 * @accessibility One announcement for each press on a line with no tie: the toast's own when it is put up, the shared
 *   announcer's when the toast is already on screen (no toast fires then). No live region here. Showing and returning
 *   move focus once each.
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
      console.error(`[ShowLine] ${message}`, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[ShowLine] ${message}`, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[ShowLine] ${message}`, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[ShowLine] ${message}`, ...args);
  }

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  const WORDS = Object.freeze({
    button: "Show this line on page",
    back: "Back to your text",
    noTie:
      "This line has no link to the page. This can happen when a line was added or changed after the correction, or when its place on the page is not certain.",
  });

  const IDS = Object.freeze({
    button: "resume-mmd-show-line-btn",
    template: "resume-show-line-template",
    after: "resume-mmd-redo-btn",
    textTab: "resume-tab-mmd",
    contentArea: "resume-mmd-content-area",
    codeContainer: "resume-mmd-code-container",
    editor: "resume-mmd-editor-textarea",
  });

  /** The text views that show the editor, and the button that puts each one back. */
  const VIEW_BUTTONS = Object.freeze({
    code: "resume-mmd-view-code-btn",
    split: "resume-mmd-view-split-btn",
    pdf_split: "resume-mmd-view-pdf-split-btn",
  });

  /**
   * Both the notification system (2 seconds) and the shared announcer (5 seconds) drop a text identical to their last
   * one, which would leave a second press unanswered. A trailing space makes the text differ and changes no word.
   */
  const REPEAT_MARK = " ";

  /** How far down the window a brought-into-view cursor row sits. */
  const CURSOR_DEPTH = 0.3;

  const byId = (id) => document.getElementById(id);

  // ============================================================================
  // PRESENCE
  // ============================================================================

  /** Should the button be in the page now? Read at call time. */
  function wanted() {
    try {
      const cfg = window.MATHPIX_CONFIG && window.MATHPIX_CONFIG.MMD_PREVIEW;
      if (!cfg || typeof cfg.isShowOnPageSwitchOn !== "function" || cfg.isShowOnPageSwitchOn() !== true) return false;
      const container = byId(IDS.codeContainer);
      if (!container || container.dataset.editing !== "true" || container.hidden) return false;
      return window.MathPixShowOnPage?.hasTies?.() === true;
    } catch (e) {
      logWarn("Could not work out whether the button is wanted", e);
      return false;
    }
  }

  /** Put the button in or take it out, to match. Never two. */
  function refresh() {
    try {
      const button = byId(IDS.button);
      if (!wanted()) {
        button?.remove();
        return;
      }
      if (button) return;
      const after = byId(IDS.after);
      const template = byId(IDS.template);
      if (!after || !template) return;
      const fragment = template.content.cloneNode(true);
      const fresh = fragment.querySelector("button");
      fresh?.addEventListener("click", onPress);
      // A held-down Enter is one press, not one for every key repeat.
      fresh?.addEventListener("keydown", (e) => {
        if (e.repeat && e.key === "Enter") e.preventDefault();
      });
      after.after(fragment);
      window.refreshIcons?.(byId(IDS.button));
    } catch (e) {
      logWarn("The button could not be refreshed", e);
    }
  }

  // ============================================================================
  // SHOW AND BACK
  // ============================================================================

  /** The cursor's line, 1-based, read from the textarea now. */
  function cursorLine(textarea) {
    return textarea.value.slice(0, textarea.selectionStart).split("\n").length;
  }

  /**
   * The editor must not take focus with the cursor out of sight (the person may have scrolled, or tabbed, a long way
   * from it to reach the button). Only when the cursor's row is outside the window, bring it in.
   */
  function keepCursorInView(textarea) {
    const rowBoxIn = window.MathPixNotesStore?.rowBoxIn;
    if (typeof rowBoxIn !== "function") return;
    const row = rowBoxIn(textarea, textarea.selectionStart);
    if (row.top < textarea.scrollTop || row.top + row.height > textarea.scrollTop + textarea.clientHeight) {
      textarea.scrollTop = Math.max(0, row.top - textarea.clientHeight * CURSOR_DEPTH);
    }
    const top = textarea.getBoundingClientRect().top + textarea.clientTop + row.top - textarea.scrollTop;
    if (top >= 0 && top + row.height <= window.innerHeight) return;
    window.scrollBy({ top: top - window.innerHeight * CURSOR_DEPTH, behavior: "instant" });
  }

  /** Remember the person's place in the editor, and give back the way to it. */
  function rememberPlace(textarea) {
    const area = byId(IDS.contentArea);
    const scroller = textarea.closest(".mathpix-format-content");
    const place = {
      view: area ? area.dataset.currentView : null,
      start: textarea.selectionStart,
      end: textarea.selectionEnd,
      direction: textarea.selectionDirection,
      textScroll: textarea.scrollTop,
      boxScroll: scroller ? scroller.scrollTop : 0,
      pageX: window.scrollX,
      pageY: window.scrollY,
    };
    return () => {
      try {
        byId(IDS.textTab)?.click();
        const viewButton = VIEW_BUTTONS[place.view] ? byId(VIEW_BUTTONS[place.view]) : null;
        if (viewButton && area && area.dataset.currentView !== place.view) viewButton.click();
        textarea.setSelectionRange(place.start, place.end, place.direction);
        textarea.focus({ preventScroll: true });
        textarea.scrollTop = place.textScroll;
        if (scroller) scroller.scrollTop = place.boxScroll;
        window.scrollTo({ left: place.pageX, top: place.pageY, behavior: "instant" });
        keepCursorInView(textarea);
      } catch (e) {
        logWarn("Back to your text: could not restore the place", e);
      }
    };
  }

  // ============================================================================
  // THE MESSAGE FOR A LINE WITH NO TIE
  // ============================================================================

  let noTieToastId = null; // the message this module last put up
  let lastSaid = null;

  /** Is the message still up? One on its way out is taken away now, so two are never on screen together. */
  function noTieToastIsUp() {
    const toast = noTieToastId ? byId(noTieToastId) : null;
    if (!toast) return false;
    const leaving = toast.getAttribute("data-dismissing") === "true" || toast.style.opacity === "0";
    if (!leaving) return true;
    toast.remove();
    return false;
  }

  /** Answer a press on a line with no tie: put the message up, or say it again when it is already there. */
  function sayNoTie() {
    const text = lastSaid === WORDS.noTie ? WORDS.noTie + REPEAT_MARK : WORDS.noTie;
    lastSaid = text;
    if (noTieToastIsUp()) {
      window.accessibilityHelpers?.announce?.(text);
      return;
    }
    noTieToastId = window.notifyInfo?.(text, { duration: 0 }) || null;
  }

  /** A line is now shown, so "This line has no link" is no longer true. */
  function dropNoTieToast() {
    if (noTieToastIsUp()) window.UniversalNotifications?.dismiss?.(noTieToastId);
    noTieToastId = null;
  }

  /**
   * Show the cursor's line on the page, or say it has no link.
   * @returns {Promise<{ shown: boolean, reason?: string }>}
   */
  async function onPress() {
    try {
      const textarea = byId(IDS.editor);
      const provider = window.MathPixShowOnPage;
      if (!textarea || !provider || typeof provider.tieForLine !== "function") return { shown: false };

      const tie = provider.tieForLine(textarea.value, cursorLine(textarea));
      if (!tie) {
        sayNoTie();
        return { shown: false, reason: WORDS.noTie };
      }

      const onBack = rememberPlace(textarea);
      // A switch turned on in this page may not have stamped the tab yet.
      window.getMathPixSessionRestorer?.()?.registerPageCheckTab?.();
      const result = await provider.openOnLines(tie.lineIds, { onBack, backLabel: WORDS.back });
      if (result?.shown) dropNoTieToast();
      return result;
    } catch (e) {
      logError("Show this line on page failed", e);
      return { shown: false };
    }
  }

  // ============================================================================
  // WIRING
  // ============================================================================

  const container = byId(IDS.codeContainer);
  if (container) {
    new MutationObserver(refresh).observe(container, { attributes: true, attributeFilter: ["data-editing", "hidden"] });
  }
  if (window.MathPixShowOnPage?.CHANGE_EVENT) {
    document.addEventListener(window.MathPixShowOnPage.CHANGE_EVENT, refresh);
  }
  refresh();
  logDebug("Show line ready");

  window.MathPixShowLine = Object.freeze({ WORDS, refresh });
})();
