/**
 * @fileoverview MathPix notes panel under the Resume editor - fills #resume-notes-panel from the notes store
 * @module MathPixNotesResumePanel
 * @version 1.0.0
 * @since NS-2 (29 November 2026)
 *
 * The one job: hand the Resume editor's notes panel (a `details` already in
 * tools.html, hidden and empty) to MathPixNotesStore.renderInto, which fills it
 * and keeps it filled whenever the notes change. This file reads and writes no
 * note and touches no text. It has its own file because no existing file owns
 * the Resume editor's surroundings (the AI tab fills its own panel).
 *
 * Load order: after mathpix-notes-store.js.
 *
 * @accessibility Nothing here is spoken. The panel is a native details element
 * with native buttons, and there is no live region (AGENTS.md § Announcements).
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
      console.error(`[NotesResumePanel] ${message}`, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[NotesResumePanel] ${message}`, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[NotesResumePanel] ${message}`, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[NotesResumePanel] ${message}`, ...args);
  }

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  const PANEL_ID = "resume-notes-panel";
  const ID_PREFIX = "resume-notes";

  // ============================================================================
  // FILL
  // ============================================================================

  function fillPanel() {
    try {
      const panel = document.getElementById(PANEL_ID);
      const store = window.MathPixNotesStore;
      if (!panel || !store || typeof store.renderInto !== "function") {
        logWarn("The Resume notes panel was not filled (panel or store missing)");
        return;
      }
      store.renderInto(panel, { idPrefix: ID_PREFIX });
      logDebug("Resume notes panel filled");
    } catch (error) {
      logError("Could not fill the Resume notes panel", error);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", fillPanel, { once: true });
  } else {
    fillPanel();
  }

  logInfo("Notes Resume panel ready");
})();
