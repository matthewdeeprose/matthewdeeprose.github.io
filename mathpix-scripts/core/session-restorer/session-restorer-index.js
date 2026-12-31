// ─── MathPixSessionRestorer Index ────────────────────────────────────────────
// Creates the singleton instance, sets up global assignments, keyboard handler,
// and validates method count. MUST load after all other session-restorer-*.js files.
// ─────────────────────────────────────────────────────────────────────────────

(function () {
  "use strict";

  if (typeof MathPixSessionRestorer === "undefined") {
    console.error(
      "[SessionRestorer] session-restorer-core.js must load before session-restorer-index.js",
    );
    return;
  }

  // ── Method count validation ───────────────────────────────────────────────
  // Bumped 27 Jul 2026 from the OBSERVED console count, not by hand. It had been
  // left at 202 while the prototype grew to 248, so the guard below (which only
  // fires when actual < expected) had ~46 methods of slack — an entire mixin file
  // could have failed to load and this would still have reported success. 251 =
  // 248 + the browser-export methods. Re-observed 27 Jul after the export was
  // folded into the Convert checkboxes: 254 (the separate control's
  // mountScormExportControl and _scormExportGetContent went; _isBrowserOnlyFormat,
  // _getBrowserFormatInfo, _toBrowserFormatBlob, _runBrowserConvertFormats and
  // _runApiConvertFormats arrived).
  const EXPECTED_METHOD_COUNT = 254;
  const actualCount = Object.getOwnPropertyNames(
    MathPixSessionRestorer.prototype,
  ).filter(
    (name) => typeof MathPixSessionRestorer.prototype[name] === "function",
  ).length;
  if (actualCount < EXPECTED_METHOD_COUNT) {
    console.warn(
      `[SessionRestorer] Only ${actualCount}/${EXPECTED_METHOD_COUNT} methods loaded. Some mixin files may have failed.`,
    );
  } else {
    console.log(
      `[SessionRestorer] All ${actualCount} methods loaded successfully.`,
    );
  }

  // ============================================================================
  // SINGLETON PATTERN
  // ============================================================================

  let sessionRestorerInstance = null;

  /**
   * Get or create singleton instance of MathPixSessionRestorer
   * @returns {MathPixSessionRestorer} Singleton instance
   */
  function getMathPixSessionRestorer() {
    if (!sessionRestorerInstance) {
      const { logDebug, logError } = window._SRShared || {};
      if (logDebug)
        logDebug("Creating new MathPixSessionRestorer singleton instance");

      // Try to get controller reference from main controller
      const controller = window.getMathPixController?.();

      sessionRestorerInstance = new MathPixSessionRestorer(controller);

      // Initialise asynchronously
      sessionRestorerInstance.initialise().catch((error) => {
        if (logError) logError("Failed to initialise session restorer:", error);
        else
          console.error(
            "[SessionRestorer] Failed to initialise session restorer:",
            error,
          );
      });
    }
    return sessionRestorerInstance;
  }

  // ============================================================================
  // GLOBAL EXPOSURE
  // ============================================================================

  window.MathPixSessionRestorer = MathPixSessionRestorer;
  window.getMathPixSessionRestorer = getMathPixSessionRestorer;
  // LT-25: asks whether a session is held, without creating the restorer.
  window.hasHeldResumeSession = () => !!sessionRestorerInstance?.restoredSession;

  // LT-25: a hand-over carries the Convert document's settings. A held session
  // with the same file name would put its unsaved typing over them on restore,
  // so the stored copy's file name is forgotten just before that restore.
  // (The key is the restorer's MIRROR_SOURCE_KEY.)
  const { bridgeUploadResultToResume, extractAndRestoreContext } =
    MathPixSessionRestorer.prototype;

  MathPixSessionRestorer.prototype.bridgeUploadResultToResume = async function (...args) {
    this._handingOver = true;
    try {
      return await bridgeUploadResultToResume.apply(this, args);
    } finally {
      this._handingOver = false;
    }
  };

  MathPixSessionRestorer.prototype.extractAndRestoreContext = function (...args) {
    if (this._handingOver) {
      try {
        localStorage.removeItem("mathpix-context-current-source");
      } catch (error) {
        window._SRShared?.logWarn?.("Could not forget the stored settings' file name:", error);
      }
    }
    return extractAndRestoreContext.apply(this, args);
  };

  // ============================================================================
  // GLOBAL FUNCTIONS FOR HTML ONCLICK HANDLERS
  // ============================================================================

  /**
   * Toggle fullscreen mode for Resume MMD editor
   * Called by onclick in HTML buttons
   */
  window.toggleResumeMMDFullscreen = function () {
    const restorer = getMathPixSessionRestorer();
    if (restorer && restorer.isInitialised) {
      restorer.toggleFullscreen();
    } else {
      console.warn(
        "[SessionRestorer] Cannot toggle fullscreen - not initialised",
      );
    }
  };

  /**
   * Toggle edit mode for Resume MMD editor
   * Called by onclick in HTML button
   */
  window.toggleResumeMMDEdit = function () {
    const restorer = getMathPixSessionRestorer();
    if (restorer && restorer.isInitialised) {
      restorer.toggleEditMode();
    } else {
      console.warn("[SessionRestorer] Cannot toggle edit - not initialised");
    }
  };

  // ============================================================================
  // KEYBOARD EVENT HANDLER FOR ESCAPE KEY AND FOCUS MODE
  // ============================================================================

  /** A box that owns the keyboard: a modal <dialog>, or a shown aria-modal box. */
  const isModalBoxOpen = () =>
    !!document.querySelector("dialog:modal") ||
    Array.from(
      document.querySelectorAll('[aria-modal="true"]:not(dialog)'),
    ).some((box) => box.getClientRects().length > 0);

  // On window, not document: every document-level handler (the universal
  // modal, the maths menu) has then had its turn and marked the key handled.
  window.addEventListener("keydown", function (event) {
    // MS-2: an open box, or a key already handled, is not the editor's business.
    if (event.defaultPrevented || isModalBoxOpen()) return;

    const restorer = sessionRestorerInstance;
    if (!restorer || !restorer.isInitialised) return;

    // Only handle if Resume Mode container is visible
    const container = document.getElementById("mathpix-resume-mode-container");
    if (!container || container.style.display === "none") return;

    // Ctrl+Shift+F: Toggle Focus Mode (Phase 8.3.3)
    if (event.ctrlKey && event.shiftKey && event.key === "F") {
      event.preventDefault();
      restorer.toggleFocusMode();
      return;
    }

    // Escape key handling - peel back layers one at a time
    if (event.key === "Escape") {
      // Priority 1: Exit Edit Fullscreen first (if active)
      // This takes precedence even when in Focus Mode
      if (restorer.isFullscreen) {
        event.preventDefault();
        restorer.exitFullscreen();
        restorer.announceToScreenReader("Fullscreen edit mode disabled");
        return;
      }

      // Priority 2: Exit Focus Mode (if active)
      if (restorer.isFocusMode) {
        event.preventDefault();
        restorer.exitFocusMode();
        return;
      }

      // Priority 3: Exit edit mode (if editing but not fullscreen)
      const isEditing =
        restorer.elements.mmdCodeContainer?.dataset.editing === "true";
      if (isEditing) {
        event.preventDefault();
        restorer.setEditMode(false);
        // Return focus to edit button
        if (restorer.elements.mmdEditBtn) {
          restorer.elements.mmdEditBtn.focus();
        }
      }
    }
  });

  // ============================================================================
  // TEST COMMANDS
  // ============================================================================
  // Tests have been migrated to mathpix-session-restorer-tests.js
  // Include that file after this one to access test commands:
  //   - runAllSessionRestorerTests()
  //   - testSessionRestorer()
  //   - validatePhase82()
  //   - validateSessionRecoveryFixes()
  //   - testContentPreview()
  //   - testImageRestore()            (Phase 8F)
  //   - validateImageRestoreLive()    (Phase 8F)
  //   - showSessionRestorerTestHelp()
  // ============================================================================

  console.log(
    "[SessionRestorer] Index loaded — singleton created, globals assigned",
  );
})();
