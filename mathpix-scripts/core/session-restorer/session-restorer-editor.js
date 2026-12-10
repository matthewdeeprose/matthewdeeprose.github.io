// ─── MathPixSessionRestorer Editor Mixin ─────────────────────────────────────
// Edit mode, fullscreen, focus mode, and textarea.
// Depends on: session-restorer-core.js
// ─────────────────────────────────────────────────────────────────────────────

(function () {
  "use strict";

  if (!window._SRShared) {
    console.error(
      "[SessionRestorer] session-restorer-core.js must load before session-restorer-editor.js",
    );
    return;
  }

  const { logError, logWarn, logInfo, logDebug, getIcon, RESTORER_CONFIG } =
    window._SRShared;
  const proto = MathPixSessionRestorer.prototype;

  // Extra pixels left under the last line of the source box
  const RESIZE_BUFFER_PX = 2;
  // EX-38: how long after the last deleting key the box shrinks to fit (the next idle)
  const FAST_RESIZE_SHRINK_DELAY_MS = 100;

  /**
   * EX-38: is the fast Resume view switch on? Read at call time, never cached.
   * @returns {boolean}
   */
  const isFastResumeViewOn = () =>
    window.MATHPIX_CONFIG?.MMD_PREVIEW?.isFastResumeViewOn?.() === true;

  // =========================================================================
  // EDITOR FUNCTIONALITY
  // =========================================================================

  /**
   * Toggle edit mode
   * @private
   */
  proto.toggleEditMode = function () {
    const isEditing =
      this.elements.mmdCodeContainer?.dataset.editing === "true";

    // Toggle to opposite state
    this.setEditMode(!isEditing);
  };

  /**
   * Set edit mode to a specific state
   * @param {boolean} enableEditing - Whether editing should be enabled
   * @private
   */
  proto.setEditMode = function (enableEditing) {
    if (this.elements.mmdCodeContainer) {
      this.elements.mmdCodeContainer.dataset.editing = enableEditing.toString();
    }

    // Update button text and aria-pressed to match actual state
    if (this.elements.mmdEditBtn) {
      this.elements.mmdEditBtn.innerHTML = enableEditing
        ? `${getIcon("check")} Stop Editing`
        : `${getIcon("pencil")} Edit MMD`;
      this.elements.mmdEditBtn.setAttribute(
        "aria-pressed",
        enableEditing.toString(),
      );
    }

    // Show/hide editor toolbar based on editing state
    if (this.elements.mmdEditorToolbar) {
      this.elements.mmdEditorToolbar.hidden = !enableEditing;
    }

    logDebug("Edit mode set:", { enableEditing });

    // Auto-resize textarea when entering edit mode
    if (enableEditing) {
      // Use requestAnimationFrame to ensure textarea is visible before measuring
      requestAnimationFrame(() => {
        this.autoResizeTextarea();
      });
    }

    // Show/hide fullscreen button based on editing state (Phase 5.4)
    if (this.elements.mmdFullscreenBtn) {
      this.elements.mmdFullscreenBtn.hidden = !enableEditing;
    }

    // FI-29h: Undo and Redo show only where editing is
    if (this.elements.mmdUndoBtn) {
      this.elements.mmdUndoBtn.hidden = !enableEditing;
    }
    if (this.elements.mmdRedoBtn) {
      this.elements.mmdRedoBtn.hidden = !enableEditing;
    }

    // Exit fullscreen when stopping edit mode
    if (!enableEditing && this.isFullscreen) {
      this.exitFullscreen();
    }

    // Phase 8.3.5: Toggle contenteditable on line-based editor
    if (this.lineBasedEditor) {
      const lineContents =
        this.lineBasedEditor.querySelectorAll(".line-content");
      lineContents.forEach((el) => {
        el.setAttribute("contenteditable", enableEditing.toString());
      });
      logDebug(`Line-based editor contenteditable set to ${enableEditing}`);
    }

    // Phase 8.3.4: Manage gutter scroll synchronisation for edit mode (legacy)
    this.manageGutterScrollSync(enableEditing);
  };

  // =========================================================================
  // TEXTAREA AUTO-RESIZE (Phase 8.3.5 Responsive Fix)
  // =========================================================================

  /**
   * Auto-resize textarea to fit its content
   * Prevents internal scrollbars by expanding textarea to full content height
   * @param {HTMLTextAreaElement} [textarea] - Textarea element (defaults to mmdEditorTextarea)
   * @private
   */
  proto.autoResizeTextarea = function (textarea = null, options = {}) {
    const target = textarea || this.elements.mmdEditorTextarea;
    if (!target) return;

    // EX-38: while typing, try the grow-only fast path first (switch on only)
    const fastResumeViewOn = isFastResumeViewOn();
    if (
      fastResumeViewOn &&
      options &&
      options.fromTyping === true &&
      this.fastResizeOnTyping(target)
    ) {
      return;
    }

    // Only resize if textarea is visible
    if (target.offsetParent === null) return;

    // Skip auto-resize in fullscreen mode - let CSS handle sizing and enable scrolling
    if (this.isFullscreen) {
      // Clear any previous inline height/flex so CSS can control sizing
      target.style.height = "";
      target.style.flex = "";
      target.style.overflowY = "auto";
      logDebug("Textarea auto-resize skipped (fullscreen mode)");
      return;
    }

    // Store scroll position of parent container
    const scrollContainer = target.closest(".mathpix-format-content");
    const scrollTop = scrollContainer?.scrollTop || 0;

    // Break flex constraint - flex-basis: 0% prevents content-based sizing
    target.style.flex = "none";

    // Reset height to auto to get accurate scrollHeight
    target.style.height = "auto";

    // Set height to scrollHeight plus a small buffer
    const newHeight = target.scrollHeight + RESIZE_BUFFER_PX;
    target.style.height = `${newHeight}px`;

    // Restore scroll position
    if (scrollContainer) {
      scrollContainer.scrollTop = scrollTop;
    }

    // EX-38: remember what this full resize left, so the typing fast path can tell when it is safe
    if (fastResumeViewOn) {
      clearTimeout(this._fastResizeTimer);
      this._fastResizeTimer = null;
      this._fastResizeState = {
        target,
        length: target.value.length,
        // The browser normalises "none" to "0 0 auto", so compare against what it reads back
        flex: target.style.flex,
        height: target.style.height,
        width: target.clientWidth,
      };
    }

    logDebug("Textarea auto-resized:", {
      newHeight,
      scrollHeight: target.scrollHeight,
    });
  };

  /**
   * EX-38: the typing fast path. A key that adds text reads clientHeight and scrollHeight (the one
   * layout the browser needs for the paint anyway) and writes a height only when the text overflows;
   * it never collapses the box to "auto", which is what forced a second whole-page layout per key.
   * A key that deletes (or leaves the length as it was) schedules ONE full resize for the next idle,
   * so the box shrinks about FAST_RESIZE_SHRINK_DELAY_MS after the last such key.
   * Returns false when a full resize must run instead: no earlier full resize to build on, the
   * height or flex was changed by someone else (fullscreen), the width moved, or the box is hidden.
   * @param {HTMLTextAreaElement} target
   * @returns {boolean} true when the fast path handled this key
   * @private
   */
  proto.fastResizeOnTyping = function (target) {
    const state = this._fastResizeState;
    if (
      this.isFullscreen ||
      !state ||
      state.target !== target ||
      target.style.flex !== state.flex ||
      target.style.height !== state.height
    ) {
      return false;
    }

    const clientHeight = target.clientHeight;
    if (clientHeight === 0 || target.clientWidth !== state.width) return false;

    // Content taller than the box: grow it to the same height the full path would choose
    if (target.scrollHeight > clientHeight) {
      target.style.height = `${target.scrollHeight + RESIZE_BUFFER_PX}px`;
      state.height = target.style.height;
    }

    const length = target.value.length;
    if (length <= state.length) {
      clearTimeout(this._fastResizeTimer);
      this._fastResizeTimer = setTimeout(() => {
        this._fastResizeTimer = null;
        this.autoResizeTextarea(target);
      }, FAST_RESIZE_SHRINK_DELAY_MS);
    }
    state.length = length;
    return true;
  };

  /**
   * Set up auto-resize behaviour for the MMD editor textarea
   * Called once during initialisation
   * @private
   */
  proto.setupTextareaAutoResize = function () {
    const textarea = this.elements.mmdEditorTextarea;
    if (!textarea) {
      logDebug("Cannot setup textarea auto-resize - element not found");
      return;
    }

    // Resize on window resize (debounced)
    let resizeTimeout;
    window.addEventListener("resize", () => {
      clearTimeout(resizeTimeout);
      resizeTimeout = setTimeout(() => {
        // Only resize if in edit mode and textarea is visible
        const isEditing =
          this.elements.mmdCodeContainer?.dataset.editing === "true";
        if (isEditing) {
          this.autoResizeTextarea(textarea);
        }
      }, 100);
    });

    logDebug("Textarea auto-resize setup complete");
  };

  /**
   * Phase 8.3.4: Manage gutter scroll synchronisation for edit mode
   * In edit mode, the textarea has internal scroll that doesn't affect
   * the parent container, so we need to manually sync the gutter position.
   * @param {boolean} enableEditing - Whether editing is being enabled
   * @private
   */
  proto.manageGutterScrollSync = function (enableEditing) {
    const textarea = this.elements.mmdEditorTextarea;
    const gutter = this.elements.confidenceGutter;

    // Only manage if both elements exist and confidence is enabled
    if (!textarea || !gutter || !this.isConfidenceEnabled) {
      return;
    }

    if (enableEditing) {
      // Create bound handler if not already created
      if (!this.boundEditModeScrollHandler) {
        this.boundEditModeScrollHandler = () => {
          // Apply negative transform to match textarea scroll
          gutter.style.transform = `translateY(-${textarea.scrollTop}px)`;
        };
      }

      // Reset gutter position and attach listener
      gutter.style.transform = "translateY(0)";
      textarea.addEventListener("scroll", this.boundEditModeScrollHandler, {
        passive: true,
      });

      logDebug("Gutter scroll sync enabled for edit mode");
    } else {
      // Remove listener and reset position
      if (this.boundEditModeScrollHandler) {
        textarea.removeEventListener("scroll", this.boundEditModeScrollHandler);
      }
      gutter.style.transform = "";

      logDebug("Gutter scroll sync disabled");
    }
  };

  // =========================================================================
  // FULLSCREEN MODE (Phase 5.4)
  // =========================================================================

  /**
   * Toggle fullscreen edit mode
   */
  proto.toggleFullscreen = function () {
    this.isFullscreen = !this.isFullscreen;

    const { mmdCodeContainer, mmdFullscreenBtn, mmdEditorTextarea } =
      this.elements;

    // Toggle fullscreen class on container
    if (mmdCodeContainer) {
      mmdCodeContainer.classList.toggle("fullscreen", this.isFullscreen);
    }

    // Toggle body and html classes to prevent scrolling
    document.body.classList.toggle(
      "resume-fullscreen-active",
      this.isFullscreen,
    );
    document.documentElement.classList.toggle(
      "resume-fullscreen-active",
      this.isFullscreen,
    );

    // Update button label and icon
    if (mmdFullscreenBtn) {
      const label = this.isFullscreen
        ? "Exit fullscreen"
        : "Toggle fullscreen edit mode";
      mmdFullscreenBtn.setAttribute("aria-label", label);
      mmdFullscreenBtn.innerHTML = this.isFullscreen
        ? getIcon("fullscreenExit")
        : getIcon("fullscreenEnter");
    }

    // Focus textarea when entering fullscreen
    if (this.isFullscreen && mmdEditorTextarea) {
      mmdEditorTextarea.focus();
    }

    // Keep keyboard focus inside the fullscreen layer (T-22a)
    if (this.isFullscreen) {
      window.MathPixFullscreenFocus?.hold(mmdCodeContainer, {
        onLost: () => this.exitFullscreen(),
      });
    } else {
      window.MathPixFullscreenFocus?.release(mmdCodeContainer);
      this.refocusAfterFullscreenExit(); // Rescue focus if leaving fullscreen lost it
    }

    // Announce to screen readers
    this.announceToScreenReader(
      this.isFullscreen
        ? "Fullscreen edit mode enabled. Press Escape to exit."
        : "Fullscreen edit mode disabled",
    );

    logDebug("Fullscreen mode:", this.isFullscreen);
  };

  /**
   * Put keyboard focus back on the fullscreen button after leaving fullscreen.
   * Moves focus only when leaving has lost it (it is on the page body, or on an element that is no longer
   * rendered, such as the exit button); focus that is still in the text box stays there.
   */
  proto.refocusAfterFullscreenExit = function () {
    const target = this.elements.mmdFullscreenBtn;
    if (!target) return;
    const active = document.activeElement;
    const lost = !active || active === document.body || !active.getClientRects().length;
    if (lost) target.focus();
  }

  /**
   * Exit fullscreen mode
   * Called when stopping edit mode or pressing Escape
   */
  proto.exitFullscreen = function () {
    if (this.isFullscreen) {
      this.isFullscreen = false;

      const { mmdCodeContainer, mmdFullscreenBtn } = this.elements;

      if (mmdCodeContainer) {
        mmdCodeContainer.classList.remove("fullscreen");
      }

      // Remove body and html classes
      document.body.classList.remove("resume-fullscreen-active");
      document.documentElement.classList.remove("resume-fullscreen-active");

      if (mmdFullscreenBtn) {
        mmdFullscreenBtn.setAttribute(
          "aria-label",
          "Toggle fullscreen edit mode",
        );
        mmdFullscreenBtn.innerHTML = getIcon("fullscreenEnter");
      }

      window.MathPixFullscreenFocus?.release(mmdCodeContainer); // T-22a
      this.refocusAfterFullscreenExit(); // Rescue focus if leaving fullscreen lost it

      logDebug("Fullscreen mode exited");
    }
  };

  // =========================================================================
  // FOCUS MODE (Phase 8.3.3)
  // =========================================================================

  /**
   * Enter Focus Mode - page-level fullscreen for immersive editing
   * Hides non-essential UI elements and maximises editing space
   * @returns {void}
   */
  proto.enterFocusMode = function () {
    if (this.isFocusMode) return;

    // Store scroll position for restoration
    this.savedScrollPosition = window.scrollY;

    // Activate focus mode
    document.body.classList.add("resume-focus-mode");
    this.isFocusMode = true;

    // Update button state
    if (this.elements.focusModeBtn) {
      this.elements.focusModeBtn.setAttribute("aria-pressed", "true");
      this.elements.focusModeBtn.innerHTML = `${getIcon(
        "fullscreenExit",
      )} Exit Focus`;
    }

    // Announce to screen readers
    this.announceToScreenReader(
      "Entered Focus Mode. Press Escape or Ctrl+Shift+F to exit.",
    );

    logInfo("Focus Mode entered");
  };

  /**
   * Exit Focus Mode - restore normal page layout
   * @returns {void}
   */
  proto.exitFocusMode = function () {
    if (!this.isFocusMode) return;

    // Deactivate focus mode
    document.body.classList.remove("resume-focus-mode");
    this.isFocusMode = false;

    // Restore scroll position
    if (this.savedScrollPosition !== undefined) {
      window.scrollTo({ top: this.savedScrollPosition, left: 0, behavior: "instant" });
      this.savedScrollPosition = undefined;
    }

    // Update button state
    if (this.elements.focusModeBtn) {
      this.elements.focusModeBtn.setAttribute("aria-pressed", "false");
      this.elements.focusModeBtn.innerHTML = `${getIcon(
        "fullscreenEnter",
      )} Focus Mode`;
    }

    // Announce to screen readers
    this.announceToScreenReader("Exited Focus Mode");

    logInfo("Focus Mode exited");
  };

  /**
   * Toggle Focus Mode on/off
   * @returns {void}
   */
  proto.toggleFocusMode = function () {
    if (this.isFocusMode) {
      this.exitFocusMode();
    } else {
      this.enterFocusMode();
    }
  };

  /**
   * Announce message to screen readers
   * @param {string} message - Message to announce
   * @private
   */
  proto.announceToScreenReader = function (message) {
    const announcer = document.getElementById("radioSRannounce");
    if (announcer) {
      // Sequence number shared with tools.html writeRadioAnnouncement (AN-1): the timer
      // blanks the region only if no later write, from either file, has moved the number.
      const seq = String(Number(announcer.dataset.clearSeq || 0) + 1);
      announcer.dataset.clearSeq = seq;
      announcer.textContent = message;
      setTimeout(() => {
        if (announcer.dataset.clearSeq === seq) announcer.textContent = "";
      }, 3000);
    }
  };

  /**
   * Handle MMD textarea input
   * Integrates with MMDEditorPersistence for auto-save and undo/redo
   * @private
   */
  proto.handleMmdInput = function () {
    this.hasUnsavedChanges = true;

    // Update session status to modified immediately
    this.updateSessionStatus("modified");

    // Phase 8.3.4: Mark confidence data as stale when content changes
    this.markConfidenceAsStale();

    // Auto-resize textarea to fit new content
    this.autoResizeTextarea(null, { fromTyping: true });

    // Get current content from textarea (may be display content with placeholders)
    const rawContent = this.elements.mmdEditorTextarea?.value || "";

    // Phase 8G: If display layer is active, expand placeholders to get working MMD
    let workingContent = rawContent;
    if (
      this.isDisplayCollapsed &&
      this.displayLayer &&
      this.displayLayer.hasActiveMappings()
    ) {
      workingContent = this.displayLayer.expand(rawContent);
    }

    // FI-29h: remember the text as it was before this burst of typing. The
    // 300 ms preview write below moves currentMMD to the typed text before the
    // 1 s auto-save runs, so the save would see no change and push no undo level.
    if (this._typingBaseMMD === undefined) {
      this._typingBaseMMD = this.restoredSession?.currentMMD;
    }

    // Always use session restorer's own auto-save in Resume Mode
    // Save the WORKING content (full URLs), not the display content
    this.scheduleAutoSave(workingContent);

    // Debounced preview update
    clearTimeout(this.previewDebounce);
    this.previewDebounce = setTimeout(() => {
      // Preview uses working content (renders real images)
      this.updatePreview(workingContent);

      // Code element shows display content (what user sees in textarea)
      if (this.elements.mmdCodeElement) {
        this.elements.mmdCodeElement.textContent = rawContent;
        if (typeof Prism !== "undefined") {
          Prism.highlightElement(this.elements.mmdCodeElement);
        }
      }

      // Update stored content — always store WORKING MMD
      if (this.restoredSession) {
        this.restoredSession.currentMMD = workingContent;
        if (this.isDisplayCollapsed) {
          this.restoredSession.workingMMD = workingContent;
        }
      }
    }, 300);
  };

  console.log("[SessionRestorer] Editor mixin loaded");
})();
