/**
 * ═══════════════════════════════════════════════════════════════════════════
 * LATEX PDF TOOL — public facade (window.LatexPdf)
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * What tools.html's TOOL_CONFIG["LaTeX PDF"] calls: init() when the tool is
 * opened, cleanup() when it is left. Everything else is behind this file, in
 * the module pattern AGENTS.md § Architecture describes.
 *
 * INERT UNTIL init(): loading this file contacts nothing. Opening the tool
 * is what wakes the service (latex-pdf-api.js, D-30).
 *
 * Architecture: IIFE with a window global, no import/export.
 * ═══════════════════════════════════════════════════════════════════════════
 */

window.LatexPdf = (function () {
  "use strict";

  // ── Logging (British spelling) ────────────────────────────────────────────
  const LOG_LEVELS = { ERROR: 0, WARN: 1, INFO: 2, DEBUG: 3 };
  const DEFAULT_LOG_LEVEL = LOG_LEVELS.WARN;
  const ENABLE_ALL_LOGGING = false;
  const DISABLE_ALL_LOGGING = false;

  function shouldLog(level) {
    if (DISABLE_ALL_LOGGING) return false;
    if (ENABLE_ALL_LOGGING) return true;
    return level <= DEFAULT_LOG_LEVEL;
  }
  function logError(message, ...args) {
    if (shouldLog(LOG_LEVELS.ERROR)) console.error("[LatexPdf]", message, ...args);
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) console.warn("[LatexPdf]", message, ...args);
  }
  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) console.log("[LatexPdf]", message, ...args);
  }
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) console.log("[LatexPdf]", message, ...args);
  }

  const ARTICLE_ID = "latex-pdf-app";

  let initialised = false;

  /**
   * Called each time the tool is opened. Returns false on a genuine failure
   * (the markup or a script is missing) so the tool refuses to open with dead
   * controls; being signed out is not a failure.
   *
   * @returns {boolean|Promise<boolean>}
   */
  function init() {
    if (!document.getElementById(ARTICLE_ID)) {
      logError("Markup missing: #" + ARTICLE_ID);
      return false;
    }
    const missing = ["LatexPdfConfig", "LatexPdfUtils", "LatexPdfApi", "LatexPdfUI"].filter(function (name) {
      return !window[name];
    });
    if (missing.length) {
      logError("Scripts did not load: " + missing.join(", "));
      return false;
    }
    initialised = window.LatexPdfUI.init();
    logInfo("Opened");
    return initialised;
  }

  /** Called when the tool is left. */
  function cleanup() {
    if (window.LatexPdfUI) window.LatexPdfUI.cleanup();
    initialised = false;
    logDebug("Left");
  }

  function isInitialised() {
    return initialised;
  }

  return { init: init, cleanup: cleanup, isInitialised: isInitialised };
})();
