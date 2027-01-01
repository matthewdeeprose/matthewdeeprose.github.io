// ─── MathPixSessionRestorer PDF Mixin ────────────────────────────────────────
// PDF rendering, navigation, zoom, and view/tab switching.
// Depends on: session-restorer-core.js
// ─────────────────────────────────────────────────────────────────────────────

(function () {
  "use strict";

  if (!window._SRShared) {
    console.error(
      "[SessionRestorer] session-restorer-core.js must load before session-restorer-pdf.js",
    );
    return;
  }

  const { logError, logWarn, logInfo, logDebug, getIcon, RESTORER_CONFIG } =
    window._SRShared;
  const proto = MathPixSessionRestorer.prototype;

  // =========================================================================
  // MMD VIEW SWITCHING
  // =========================================================================

  /**
   * MS-8: two panes need this many rem of width between them. The text size is part of the measure,
   * so 1280 pixels wide at 200% text has no room, and a browser window at 100% text does from 640.
   */
  const MMD_ROOM_MIN_REM = 40;
  // MS-8: after a change of room, how long before the text box has its new size (its own resize waits 100ms)
  const MMD_CARET_SETTLE_MS = 200;
  // MS-8: how far down the pane and the window the cursor's row is put
  const MMD_CARET_DEPTH = 1 / 3;

  /**
   * MS-8: is there room for two panes side by side? Measured from the space the panes have (the
   * resume container before they are shown) and the root text size, not the window's width.
   * @returns {boolean|undefined} undefined while nothing is rendered: the last answer stands
   * @private
   */
  proto.measureMmdRoom = function () {
    const space =
      this.elements.mmdContentArea?.clientWidth ||
      document.getElementById("mathpix-resume-mode-container")?.clientWidth;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    if (space && rem) this._mmdHasRoom = space >= MMD_ROOM_MIN_REM * rem;
    return this._mmdHasRoom;
  };

  /**
   * MS-8: the space or the text size changed. Without room a person in a view with two panes moves to
   * one, the one they were in; with room again their own choice comes back. Focus never drops.
   * @private
   */
  proto.handleMmdRoomChange = function () {
    const area = this.elements.mmdContentArea;
    if (!area || !this.restoredSession) return;

    const room = this.measureMmdRoom() !== false;
    const hadRoom = area.dataset.room !== "false";
    if (room === hadRoom) return;

    const current = area.dataset.currentView;
    const active = document.activeElement;
    const focusPane = [
      [this.elements.mmdCodeContainer, "code"],
      [this.elements.mmdPreviewContainer, "preview"],
      [this.elements.mmdPdfContainer, "pdf_split"],
    ].find(([pane]) => pane?.contains(active))?.[1];

    let target = current;
    if (room) {
      target = this._mmdViewChoice || current;
    } else if (current === "split") {
      target = focusPane || this._mmdLastPane || this._mmdNarrowView || "preview";
    } else if (current === "pdf_split") {
      target =
        focusPane ||
        (this._mmdChosePage
          ? "pdf_split"
          : this._mmdLastPane || this._mmdNarrowView || "preview");
    }

    this.switchMmdView(target, { fromRoomChange: true });

    // The focused control went with the room (Side by side, Show PDF): go to the pressed view button
    const lost =
      area.closest("[role='tabpanel']")?.contains(active) &&
      active.getClientRects().length === 0;
    if (lost) {
      area
        .closest("[role='tabpanel']")
        .querySelector(".mmd-view-choices [aria-pressed='true']")
        ?.focus();
    }

    // A page drawn for a column is the wrong width for a whole pane, unless the person chose the zoom
    if (!this._pdfZoomChosen && this.elements.mmdPdfContainer?.getClientRects().length) {
      this.fitPDFToWidth();
    }

    // The text rewraps at its new width: once the box has been resized, show the cursor again
    clearTimeout(this._mmdCaretTimer);
    this._mmdCaretTimer = setTimeout(() => {
      this.autoResizeTextarea?.();
      this.revealMmdCaret();
    }, MMD_CARET_SETTLE_MS);
  };

  /**
   * MS-8: with the cursor in the text, bring its row back into the pane and the window.
   * Moves scroll positions only.
   * @private
   */
  proto.revealMmdCaret = function () {
    const textarea = this.elements.mmdEditorTextarea;
    const rowBoxIn = window.MathPixNotesStore?.rowBoxIn;
    const box = textarea?.closest(".mathpix-format-content");
    if (!box || document.activeElement !== textarea || !rowBoxIn) return;

    const row = rowBoxIn(textarea, textarea.selectionStart);
    const rowTop = () =>
      textarea.getBoundingClientRect().top +
      textarea.clientTop +
      row.top -
      textarea.scrollTop;

    const boxTop = box.getBoundingClientRect().top;
    if (rowTop() < boxTop || rowTop() + row.height > boxTop + box.clientHeight) {
      box.scrollTop += rowTop() - boxTop - box.clientHeight * MMD_CARET_DEPTH;
    }
    if (rowTop() < 0 || rowTop() + row.height > window.innerHeight) {
      window.scrollBy({
        top: rowTop() - window.innerHeight * MMD_CARET_DEPTH,
        behavior: "instant",
      });
    }
  };

  /**
   * MS-8: watch the space and the text size (the probe is 40rem wide, so it changes with the text),
   * and remember which pane the person was last in. Called once, at init.
   * @private
   */
  proto.watchMmdRoom = function () {
    const area = this.elements.mmdContentArea;
    const probe = document.getElementById("resume-mmd-room-probe");
    if (!area || !probe || typeof ResizeObserver !== "function") return;

    let frame = null;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => this.handleMmdRoomChange());
    });
    observer.observe(area);
    observer.observe(probe);

    area.addEventListener("focusin", (event) => {
      if (this.elements.mmdCodeContainer?.contains(event.target)) {
        this._mmdLastPane = "code";
      } else if (this.elements.mmdPreviewContainer?.contains(event.target)) {
        this._mmdLastPane = "preview";
      }
    });
  };

  /**
   * Switch MMD view mode
   * @param {string} view - View to switch to ('code', 'preview', 'split', 'pdf_split')
   * @param {Object} [options]
   * @param {boolean} [options.fromRoomChange] - MS-8: the room moved them, so their choice is kept
   * @private
   */
  proto.switchMmdView = function (view, options = {}) {
    logDebug("Switching MMD view to:", view);

    // MS-8: rows that drive a restorer-shaped object have no probe and are treated as having room
    if (!options.fromRoomChange) this._mmdViewChoice = view;
    const measured =
      this.elements.mmdRoomProbe && proto.measureMmdRoom.call(this);
    const room = measured !== false;
    // Side by side is not offered without room, so only code that wants the text shown asks for it
    if (!room && view === "split") view = "code";
    // MS-6: the pane last shown without room, for when the room goes again
    if (!room) this._mmdNarrowView = view;
    // MS-6: "PDF page" pressed by the person, not picked for them by a restore
    if (options.byPerson) this._mmdChosePage = view === "pdf_split";

    // Update button states
    const viewButtons = [
      { el: this.elements.mmdViewCodeBtn, view: "code" },
      { el: this.elements.mmdViewPreviewBtn, view: "preview" },
      { el: this.elements.mmdViewSplitBtn, view: "split" },
      { el: this.elements.mmdViewPdfSplitBtn, view: "pdf_split" },
    ];

    viewButtons.forEach(({ el, view: btnView }) => {
      if (el) {
        const isActive = btnView === view;
        el.classList.toggle("active", isActive);
        el.setAttribute("aria-pressed", isActive.toString());
      }
    });

    // Update containers
    if (this.elements.mmdContentArea) {
      this.elements.mmdContentArea.dataset.currentView = view;
      if (room) delete this.elements.mmdContentArea.dataset.room;
      else this.elements.mmdContentArea.dataset.room = "false";
    }
    if (this.elements.mmdViewSplitBtn) {
      this.elements.mmdViewSplitBtn.hidden = !room;
    }

    // Show/hide containers based on view
    const isCode = view === "code";
    const isPreview = view === "preview";
    const isSplit = view === "split";
    const isPdfSplit = view === "pdf_split";
    // MS-8: without room "Original page" is the page alone
    const pageAlone = isPdfSplit && !room;

    // EX-34: with the source-first flag on, Compare shows the source too. The attribute
    // gates every EX-34 CSS rule, so with the flag off the page is as before.
    const sourceFirst =
      window.MATHPIX_CONFIG?.MMD_PREVIEW?.isSourceFirstViewOn?.() === true;
    if (this.elements.mmdContentArea) {
      if (sourceFirst) {
        this.elements.mmdContentArea.dataset.sourceFirst = "true";
      } else {
        delete this.elements.mmdContentArea.dataset.sourceFirst;
      }
    }

    if (this.elements.mmdCodeContainer) {
      const showCode = isCode || isSplit || (isPdfSplit && !pageAlone);
      this.elements.mmdCodeContainer.classList.toggle("active", showCode);
      this.elements.mmdCodeContainer.hidden = !showCode;
    }

    if (this.elements.mmdPreviewContainer) {
      this.elements.mmdPreviewContainer.classList.toggle(
        "active",
        isPreview || isSplit,
      );
      this.elements.mmdPreviewContainer.hidden = !isPreview && !isSplit;
    }

    if (this.elements.mmdPdfContainer) {
      // Check if "Show PDF" is checked for split view
      const showPdfInSplit = isSplit && this.elements.splitPdfCheckbox?.checked;
      const shouldShowPdf = isPdfSplit || showPdfInSplit;

      this.elements.mmdPdfContainer.classList.toggle("active", shouldShowPdf);
      this.elements.mmdPdfContainer.hidden = !shouldShowPdf;

      // Update data attribute for CSS styling (used by split view 3-column layout)
      if (this.elements.mmdContentArea) {
        this.elements.mmdContentArea.dataset.showPdf =
          showPdfInSplit.toString();
      }

      // Render PDF when showing it (Compare view or Split with Show PDF)
      if (shouldShowPdf && !this.pdfRenderedForComparison) {
        this.renderPDFForComparison();
      }
    }

    if (this.elements.mmdViewDivider) {
      this.elements.mmdViewDivider.hidden =
        (!isSplit && !isPdfSplit) || pageAlone;
    }

    // Update status
    const statusText = {
      code: "Viewing text",
      preview: "Viewing preview",
      split: "Side by side view",
      pdf_split: "Viewing PDF page",
    };

    // MS-8: written only when the words change, so a change of room that moves nothing says nothing
    const words = statusText[view] || "Viewing";
    if (
      this.elements.mmdViewStatus &&
      this.elements.mmdViewStatus.textContent !== words
    ) {
      this.elements.mmdViewStatus.textContent = words;
    }

    // Show/hide Split PDF toggle based on view mode
    if (this.elements.splitPdfToggle) {
      // Only show in split view when PDF source is available
      const showToggle = isSplit && this.restoredSession?.isPDF;
      this.elements.splitPdfToggle.hidden = !showToggle;
    }

    // Hide the toggle in Compare mode (always shows PDF)
    if (isPdfSplit && this.elements.splitPdfToggle) {
      this.elements.splitPdfToggle.hidden = true;
    }

    // EX-37: with the source-first flag on, the three Compare panes scroll together.
    // Attached on entering Compare, removed on leaving it or with the flag off. Called
    // through the prototype, so a restorer-shaped object (the Stage 8 rows use one) works.
    proto.updateCompareScrollSync.call(
      this,
      sourceFirst && isPdfSplit && room,
    );

    // Update Resume file controls visibility (show in Code/Split views only)
    if (typeof updateResumeFileControlsVisibility === "function") {
      updateResumeFileControlsVisibility();
    }
  };

  // =========================================================================
  // COMPARE: PANES SCROLL TOGETHER (EX-37, behind the source-first flag)
  // =========================================================================

  /**
   * EX-37: how close, in pixels, a scroll position must be to the one the sync set
   * for the event to count as the sync's own echo. Browsers round a fractional
   * scrollTop, so an exact match is not safe.
   */
  const COMPARE_SYNC_ECHO_TOLERANCE_PX = 1.5;

  /**
   * EX-37: how long after a person's gesture on a pane (wheel, touch, key, pointer
   * press) its scroll events still count as theirs. Smooth wheel, key and page-jump
   * scrolling all finish inside this. A scroll with no gesture behind it is the page's
   * own: the live preview re-renders about half a second after a keystroke in the
   * source and moves itself, and that must not drag the source away from the caret.
   */
  const COMPARE_SYNC_INTENT_WINDOW_MS = 1000;

  /** EX-37: the events on a pane that mark a person as the one scrolling it. */
  const COMPARE_SYNC_GESTURE_EVENTS = Object.freeze([
    "wheel",
    "touchstart",
    "touchmove",
    "keydown",
    "pointerdown",
    "mousedown",
    // Tabbing into the source puts its caret in view, which scrolls it (to the end, after a restore).
    // That is the person's own move and the other panes should follow it.
    "focusin",
  ]);

  /** EX-37: the events on the window that end a pointer press (a scrollbar drag). */
  const COMPARE_SYNC_RELEASE_EVENTS = Object.freeze([
    "pointerup",
    "pointercancel",
    "mouseup",
  ]);

  /**
   * EX-37: the three elements that actually scroll in Compare. The source pane scrolls
   * its `.mathpix-format-content` wrapper (the textarea grows to its full height inside
   * it); the preview scrolls its content div; the PDF scrolls its scroll container.
   * `zone` is the pane's whole container, where its gestures are watched (the PDF's
   * page box and zoom buttons sit in its container, outside the scroller).
   * @returns {Array<{key: string, el: HTMLElement, zone: HTMLElement}>}
   * @private
   */
  proto.getCompareScrollPanes = function () {
    const code = this.elements.mmdCodeContainer?.querySelector(
      ".mathpix-format-content",
    );
    return [
      { key: "code", el: code, zone: this.elements.mmdCodeContainer },
      {
        key: "preview",
        el: this.elements.mmdPreviewContent,
        zone: this.elements.mmdPreviewContainer,
      },
      {
        key: "pdf",
        el: this.elements.pdfScrollContainer,
        zone: this.elements.mmdPdfContainer,
      },
    ].filter((pane) => pane.el && pane.zone);
  };

  /**
   * EX-37: attach (active) or remove (not active) the Compare scroll sync. Attached
   * once: a second "active" call while attached does nothing. Moves scroll positions
   * only, by the share of each pane's scrollable length (the page markers in the
   * source are the original document's page numbers and the preview has none, so a
   * page anchor is not available). Follows only a scroll a person made (see
   * COMPARE_SYNC_INTENT_WINDOW_MS). Never touches focus, the caret or the selection,
   * announces nothing, and scrolls instantly.
   * @param {boolean} active - true only in Compare with the flag on
   * @private
   */
  proto.updateCompareScrollSync = function (active) {
    if (!active) {
      proto.teardownCompareScrollSync.call(this);
      return;
    }
    if (this._compareScrollSync) return;

    const panes = proto.getCompareScrollPanes.call(this);
    if (panes.length < 3) {
      // Without all three scrollers the panes simply scroll on their own, as they always have.
      logDebug("Compare scroll sync not attached: fewer than three panes found");
      return;
    }

    // pending: pane element -> the scrollTop the sync itself just gave it. The scroll
    // event that move causes is the sync's own echo and must not start another round.
    const pending = new Map();

    // gesture: pane element -> { until: end of the intent window, held: a pointer is down }
    const gesture = new Map(panes.map((pane) => [pane.el, { until: 0, held: false }]));
    const isPersonScrolling = (pane) => {
      const g = gesture.get(pane.el);
      return g.held || performance.now() < g.until;
    };

    const onScroll = (source) => {
      const echoOf = pending.get(source.el);
      pending.delete(source.el);
      if (
        echoOf !== undefined &&
        Math.abs(source.el.scrollTop - echoOf) <= COMPARE_SYNC_ECHO_TOLERANCE_PX
      ) {
        return;
      }
      // A scroll nobody made (the live preview moving itself after a re-render) is left alone.
      if (!isPersonScrolling(source)) return;

      const sourceMax = source.el.scrollHeight - source.el.clientHeight;
      if (sourceMax <= 0) return;
      const share = source.el.scrollTop / sourceMax;

      for (const target of panes) {
        if (target === source) continue;
        const el = target.el;
        // A pane with no layout box (hidden) has nothing to scroll.
        if (el.getClientRects().length === 0) continue;
        const targetMax = el.scrollHeight - el.clientHeight;
        if (targetMax <= 0) continue;
        const wanted = Math.round(share * targetMax);
        const before = el.scrollTop;
        if (Math.abs(before - wanted) < 1) continue;
        el.scrollTo({ top: wanted, behavior: "instant" });
        if (el.scrollTop !== before) pending.set(el, el.scrollTop);
      }
    };

    const listeners = [];
    const listen = (target, type, handler) => {
      target.addEventListener(type, handler, { passive: true });
      listeners.push({ target, type, handler });
    };

    panes.forEach((pane) => {
      const g = gesture.get(pane.el);
      listen(pane.el, "scroll", () => onScroll(pane));
      COMPARE_SYNC_GESTURE_EVENTS.forEach((type) =>
        listen(pane.zone, type, () => {
          g.until = performance.now() + COMPARE_SYNC_INTENT_WINDOW_MS;
          if (type === "pointerdown" || type === "mousedown") g.held = true;
        }),
      );
    });
    // A pointer press ends anywhere (a scrollbar drag can leave the pane); its tail still counts.
    COMPARE_SYNC_RELEASE_EVENTS.forEach((type) =>
      listen(window, type, () => {
        gesture.forEach((g) => {
          if (!g.held) return;
          g.held = false;
          g.until = performance.now() + COMPARE_SYNC_INTENT_WINDOW_MS;
        });
      }),
    );

    this._compareScrollSync = { listeners, pending, gesture };
    logDebug(
      "Compare scroll sync attached",
      panes.map((pane) => pane.key),
    );
  };

  /**
   * EX-37: remove the Compare scroll sync. Safe to call when it is not attached.
   * @private
   */
  proto.teardownCompareScrollSync = function () {
    const sync = this._compareScrollSync;
    if (!sync) return;
    sync.listeners.forEach(({ target, type, handler }) =>
      target.removeEventListener(type, handler),
    );
    sync.pending.clear();
    sync.gesture.clear();
    this._compareScrollSync = null;
    logDebug("Compare scroll sync removed");
  };

  // =========================================================================
  // ACCESSIBILITY / KEYBOARD NAVIGATION
  // =========================================================================

  /**
   * Handle skip link for resume MMD preview
   * Dynamically determines skip target based on current view mode
   * WCAG 2.4.1: Bypass Blocks
   * @param {Event} event - Click event
   */
  proto.handlePreviewSkip = function (event) {
    event.preventDefault();

    // Determine current view mode
    const currentView =
      this.elements.mmdContentArea?.dataset.currentView || "preview";

    // Check if PDF is visible in split mode
    const pdfVisible =
      this.elements.splitPdfCheckbox?.checked && currentView === "split";

    let targetElement = null;

    // Priority order for skip targets:
    // 1. PDF container (if visible in compare or split+PDF mode)
    // 2. Download section or actions after content
    // 3. New session button
    // 4. Generic skip target

    if (currentView === "pdf_split" || pdfVisible) {
      // In compare mode or split with PDF - skip to PDF container
      targetElement = this.elements.mmdPdfContainer;

      // EX-34: with the flag on the PDF may sit before the preview. Skip to the pane
      // that FOLLOWS the preview in the DOM; none follows, so fall through to the
      // download section below.
      if (
        window.MATHPIX_CONFIG?.MMD_PREVIEW?.isSourceFirstViewOn?.() === true
      ) {
        const preview = this.elements.mmdPreviewContainer;
        const following = [
          this.elements.mmdCodeContainer,
          this.elements.mmdPdfContainer,
        ].filter(
          (pane) =>
            pane &&
            !pane.hidden &&
            preview &&
            preview.compareDocumentPosition(pane) &
              Node.DOCUMENT_POSITION_FOLLOWING,
        );
        following.sort((a, b) =>
          a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING
            ? -1
            : 1,
        );
        targetElement = following[0] || null;
      }
    }

    if (!targetElement || targetElement.hidden) {
      // Try the download section or actions after content
      targetElement =
        document.getElementById("resume-download-section") ||
        this.elements.newSessionBtn;
    }

    if (!targetElement) {
      // Fallback to generic skip target
      targetElement = document.getElementById("resume-mmd-preview-skip-target");
    }

    if (targetElement) {
      // Ensure element can receive focus
      if (!targetElement.hasAttribute("tabindex")) {
        targetElement.setAttribute("tabindex", "-1");
      }
      targetElement.focus();

      // Announce to screen readers
      this.announceToScreenReader("Skipped preview content");

      logDebug("Preview skip: focused on", targetElement.id || targetElement);
    }
  };

  // =========================================================================
  // PDF NAVIGATION AND ZOOM
  // =========================================================================

  /**
   * Navigate to a specific page in the PDF
   * @param {number} pageNum - Page number to navigate to
   * @private
   */
  proto.goToPage = function (pageNum) {
    if (!this.pdfDocument) {
      logWarn("No PDF document loaded for navigation");
      return;
    }

    const totalPages = this.pdfDocument.numPages;

    // Validate page number
    if (isNaN(pageNum) || pageNum < 1) {
      pageNum = 1;
    } else if (pageNum > totalPages) {
      pageNum = totalPages;
    }

    // Update input value
    if (this.elements.pdfPageInput) {
      this.elements.pdfPageInput.value = pageNum;
    }

    // Find and scroll to the page
    const pageElement = this.elements.pdfPagesContainer?.querySelector(
      `[data-page="${pageNum}"]`,
    );

    if (pageElement && this.elements.pdfScrollContainer) {
      pageElement.scrollIntoView({
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
        block: "start",
      });
      logDebug("Navigated to page", { pageNum });
    }
  };

  /**
   * Zoom PDF by a delta amount
   * @param {number} delta - Amount to change zoom by (e.g., 0.1 for +10%)
   * @private
   */
  proto.zoomPDF = function (delta) {
    if (!this.pdfDocument) {
      logWarn("No PDF document loaded for zoom");
      return;
    }

    // Get current scale or default to 1
    this.currentPdfScale = this.currentPdfScale || 1;

    // Calculate new scale with limits
    const newScale = Math.max(0.25, Math.min(3, this.currentPdfScale + delta));

    if (newScale === this.currentPdfScale) {
      return; // No change needed
    }

    // MS-8: before the page boxes exist there is nothing to redraw, and stopping the first draw here would leave none
    if (!this.elements.pdfPagesContainer?.querySelector("canvas")) return;

    this._pdfZoomChosen = true;
    this.currentPdfScale = newScale;
    this.rerenderPDFAtScale(newScale);

    // Update zoom level display
    if (this.elements.pdfZoomLevel) {
      this.elements.pdfZoomLevel.textContent = `${Math.round(newScale * 100)}%`;
    }

    logDebug("PDF zoomed", { scale: newScale });
  };

  /**
   * Fit PDF to container width
   * @private
   */
  proto.fitPDFToWidth = function () {
    if (!this.pdfDocument) {
      logWarn("No PDF document loaded for fit-to-width");
      return;
    }

    // Calculate scale to fit container width
    const containerWidth = this.elements.pdfScrollContainer?.clientWidth || 600;

    // Get first page to determine natural width
    this.pdfDocument
      .getPage(1)
      .then((page) => {
        const unscaledViewport = page.getViewport({ scale: 1 });
        const fitScale = (containerWidth - 40) / unscaledViewport.width;

        this.currentPdfScale = fitScale;
        this._pdfZoomChosen = false;
        this.rerenderPDFAtScale(fitScale);

        // Update zoom level display
        if (this.elements.pdfZoomLevel) {
          this.elements.pdfZoomLevel.textContent = `${Math.round(
            fitScale * 100,
          )}%`;
        }

        logDebug("PDF fit to width", { scale: fitScale });
      })
      .catch((error) => {
        logError("Failed to fit PDF to width:", error);
      });
  };

  /**
   * MS-8: one drawing per canvas. Whatever is drawing (the first draw or an earlier zoom) is told it
   * has been replaced and its page is cancelled, which frees the canvas at once.
   * @returns {number} the id of the draw that now owns the canvases
   * @private
   */
  proto.supersedePdfDraw = function () {
    this._pdfRenderTask?.cancel?.();
    this._pdfRenderTask = null;
    this._pdfDrawRunId = (this._pdfDrawRunId || 0) + 1;
    return this._pdfDrawRunId;
  };

  /**
   * Re-render PDF at a specific scale
   * @param {number} scale - Scale factor
   * @private
   */
  proto.rerenderPDFAtScale = async function (scale) {
    if (!this.pdfDocument || !this.elements.pdfPagesContainer) {
      return;
    }

    const pagesContainer = this.elements.pdfPagesContainer;
    const devicePixelRatio = window.devicePixelRatio || 1;
    const totalPages = this.pdfDocument.numPages;

    // Store current scroll position
    const scrollTop = this.elements.pdfScrollContainer?.scrollTop || 0;
    const scrollHeight = this.elements.pdfScrollContainer?.scrollHeight || 1;
    const scrollRatio = scrollTop / scrollHeight;

    // MS-8: this draw replaces any other, and draws every page itself
    const runId = proto.supersedePdfDraw.call(this);
    this.pdfRenderedForComparison = true;

    // Re-render each page
    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      const pageWrapper = pagesContainer.querySelector(
        `[data-page="${pageNum}"]`,
      );
      const canvas = pageWrapper?.querySelector("canvas");

      if (!canvas) continue;

      try {
        const page = await this.pdfDocument.getPage(pageNum);
        if (runId !== this._pdfDrawRunId) return;
        const viewport = page.getViewport({ scale: scale * devicePixelRatio });

        canvas.width = viewport.width;
        canvas.height = viewport.height;
        canvas.style.width = `${viewport.width / devicePixelRatio}px`;
        canvas.style.height = `${viewport.height / devicePixelRatio}px`;

        const renderContext = {
          canvasContext: canvas.getContext("2d"),
          viewport: viewport,
        };

        this._pdfRenderTask = page.render(renderContext);
        await this._pdfRenderTask.promise;
        if (runId !== this._pdfDrawRunId) return;
        // A first draw that was replaced may have left its "drawing…" placeholder
        pageWrapper.querySelector(".mmd-pdf-page-placeholder")?.remove();
      } catch (error) {
        if (runId !== this._pdfDrawRunId) return;
        logError(`Failed to re-render page ${pageNum}:`, error);
      }
    }

    // Restore approximate scroll position
    if (this.elements.pdfScrollContainer) {
      const newScrollHeight = this.elements.pdfScrollContainer.scrollHeight;
      this.elements.pdfScrollContainer.scrollTop =
        scrollRatio * newScrollHeight;
    }

    logDebug("PDF re-rendered at scale", { scale, totalPages });
  };

  /**
   * Toggle PDF visibility in split view (3-column mode)
   * @param {boolean} show - Whether to show PDF column
   * @since 8.2.1
   */
  proto.toggleSplitPDF = function (show) {
    logDebug("Toggling split PDF visibility:", { show });

    const { mmdContentArea } = this.elements;

    if (!mmdContentArea) {
      logWarn("Content area not found for PDF toggle");
      return;
    }

    // Update data attribute for CSS styling
    mmdContentArea.dataset.showPdf = show.toString();

    // If showing PDF and not already rendered, render it
    if (show && !this.pdfRenderedForComparison) {
      this.renderPDFForComparison();
    }

    // Show/hide PDF container
    if (this.elements.mmdPdfContainer) {
      this.elements.mmdPdfContainer.hidden = !show;
      if (show) {
        this.elements.mmdPdfContainer.classList.add("active");
      } else {
        this.elements.mmdPdfContainer.classList.remove("active");
      }
    }

    // Announce to screen readers
    const announcement = show
      ? "PDF column now visible in Side by side view"
      : "PDF column hidden from Side by side view";
    this.announceToScreenReader(announcement);

    logInfo("Split view PDF toggled", { show });
  };

  // NOTE: announceToScreenReader is defined in session-restorer-editor.js
  // (the runtime winner from the original monolith). Removed from here to
  // eliminate dead code.

  // Phase 8A-8 D-1: runtime invariant check. Flips violations into logError
  // so state drift is visible at the point of introduction. Set to false
  // to disable per-switch cost in production if needed.
  const ASSERT_TAB_INVARIANTS = true;

  /**
   * Check that the resume panel's tab state is internally consistent.
   *
   * Invariants:
   *   1. Button `.active` class matches `aria-selected === "true"`.
   *   2. Exactly one button is `.active`.
   *   3. A button with `.active` has its paired panel `.active` and visible.
   *   4. A panel with `.active` has its paired button `.active`.
   *
   * @param {HTMLElement} container - The resume container to audit.
   * @param {string} context - Label describing where this was called from
   *   (e.g. "switchTab:end") so the log can be traced.
   * @returns {Array<Object>|null} Array of violation objects, or null if all
   *   invariants hold.
   */
  function assertResumeTabStateConsistent(container, context) {
    if (!ASSERT_TAB_INVARIANTS) return null;
    if (!container) return null;
    const violations = [];
    const buttons = Array.from(
      container.querySelectorAll(".mathpix-tab-header"),
    );
    let activeCount = 0;
    for (const btn of buttons) {
      const hasActive = btn.classList.contains("active");
      const ariaSelected = btn.getAttribute("aria-selected") === "true";
      if (hasActive !== ariaSelected) {
        violations.push({
          kind: "button.class-vs-aria",
          id: btn.id,
          hasActiveClass: hasActive,
          ariaSelected,
        });
      }
      if (hasActive) activeCount += 1;
      const panelId = btn.getAttribute("aria-controls");
      const panel = panelId ? document.getElementById(panelId) : null;
      if (panel) {
        const panelActive = panel.classList.contains("active");
        const panelHidden = panel.hidden;
        if (hasActive && (!panelActive || panelHidden)) {
          violations.push({
            kind: "button-active-but-panel-hidden",
            buttonId: btn.id,
            panelId,
            panelActive,
            panelHidden,
          });
        }
        if (!hasActive && panelActive) {
          violations.push({
            kind: "panel-active-but-button-inactive",
            buttonId: btn.id,
            panelId,
          });
        }
      }
    }
    if (activeCount !== 1) {
      violations.push({ kind: "active-count", activeCount });
    }
    if (violations.length > 0) {
      logError(
        `Phase 8A-8: resume tab state invariant violated (${context})`,
        { violations, buttonCount: buttons.length },
      );
    }
    return violations.length > 0 ? violations : null;
  }

  // Phase 8A-8 D-4: expose the audit helper on window so any developer
  // (or automated test harness) can check current state in one call.
  // See CLAUDE.md → "Debug commands → MathPix".
  window.auditResumeTabState = function () {
    const container = document.getElementById("mathpix-resume-mode-container");
    if (!container) return { error: "resume container not found" };
    return (
      assertResumeTabStateConsistent(container, "manual-audit") || null
    );
  };

  /**
   * Switch between tabs in the resume panel.
   *
   * WARNING — two independent tab-switching systems exist in this codebase:
   *
   *   1. This one (session-restorer-pdf.js `switchTab`) manages resume-mode
   *      panels using `.active` on buttons AND panels, plus `aria-selected`
   *      via direct setAttribute, plus `panel.hidden`.
   *
   *   2. The canonical upload-mode system is
   *      ui/components/mathpix-result-renderer.js `showFormat`, which uses
   *      `.selected` on buttons (not `.active`) and `.active` on panels via
   *      its own cached `formatPanels` map, matching by `tab.dataset.format`.
   *
   * If you add a new resume tab or a new mode, you MUST update BOTH systems,
   * OR document in a comment why only one is affected. Cross-system state
   * leaks were the root cause of the 8A-8 regression where resume tab
   * buttons kept stale `.active` classes after upload-mode tab switching.
   * See mathpix-scripts/docs/chemistry-phase8-masterplan.md § 8A-8.
   *
   * This duplication is a candidate for consolidation in a future phase
   * (8F or 9). Do NOT introduce more duplicate conventions.
   *
   * @param {string} tab - Tab to switch to ('mmd', 'confidence', 'analysis', 'chemistry')
   * @private
   */
  proto.switchTab = function (tab) {
    logDebug("Switching tab to:", tab);

    // TB-1: stamp, cache and wire the "Original page" tab if the switch is on (see registerPageCheckTab).
    this.registerPageCheckTab?.();

    // TB-1: the "Original page" tab. When the switch is off, or the tab is not in the page,
    // go to MMD instead, with one warning. This covers _lastResumeTab (memory only, read by the
    // mode switcher) naming a tab that is gone.
    if (
      tab === "pageCheck" &&
      !(
        window.MathPixPageCheck?.isOn?.() === true &&
        document.getElementById("resume-tab-page-check") &&
        document.getElementById("resume-panel-page-check")
      )
    ) {
      logWarn("switchTab: the Original page tab is off or absent; showing MMD instead");
      return this.switchTab("mmd");
    }

    // Phase 8A-8 Stage 2b: defensive reset. Clears any stale state inherited
    // from a previous mode (e.g. upload → resume without refresh used to
    // leave `.active` on resume tab buttons with `aria-selected="false"`,
    // or panel `.active` stripped while button class was still `.active`).
    // Must happen before the per-tab loop so the function is idempotent
    // regardless of prior DOM state. Scoped to the resume container so it
    // never touches upload-mode tabs.
    const resumeContainer = document.getElementById(
      "mathpix-resume-mode-container",
    );
    if (resumeContainer) {
      for (const btn of resumeContainer.querySelectorAll(
        ".mathpix-tab-header",
      )) {
        btn.classList.remove("active");
        btn.setAttribute("aria-selected", "false");
        btn.setAttribute("tabindex", "-1");
      }
      for (const panel of resumeContainer.querySelectorAll(
        ".mathpix-tab-panel",
      )) {
        panel.classList.remove("active");
        panel.hidden = true;
      }
    }

    // Tab/panel mapping. Fall back to a live getElementById lookup when a
    // cached reference is missing — cacheElements() runs once at init and
    // newer panels (analysis, chemistry) can be absent if init raced with
    // DOM mutation, which silently broke panel visibility toggling.
    const liveEl = (cached, id) => cached || document.getElementById(id);
    const tabs = {
      mmd: {
        tab: liveEl(this.elements.tabMmd, "resume-tab-mmd"),
        panel: liveEl(this.elements.panelMmd, "resume-panel-mmd"),
      },
      confidence: {
        tab: liveEl(this.elements.tabConfidence, "resume-tab-confidence"),
        panel: liveEl(this.elements.panelConfidence, "resume-panel-confidence"),
      },
      analysis: {
        tab: liveEl(this.elements.tabAnalysis, "resume-tab-analysis"),
        panel: liveEl(this.elements.panelAnalysis, "resume-panel-analysis"),
      },
      chemistry: {
        tab: liveEl(this.elements.tabChemistry, "resume-tab-chemistry"),
        panel: liveEl(this.elements.panelChemistry, "resume-panel-chemistry"),
      },
      // Stage 7: Context tab. The container-selector reset loop above already
      // hides this panel when any sibling activates, so no other change to
      // switchTab is required.
      context: {
        tab: liveEl(this.elements.tabContext, "resume-tab-context"),
        panel: liveEl(this.elements.panelContext, "resume-panel-context"),
      },
      // QZ-7: Quiz tab. Resume-only, like Context and AI: the upload group has
      // no counterpart, and the reset loop above hides this panel when any
      // sibling activates.
      quiz: {
        tab: liveEl(this.elements.tabQuiz, "resume-tab-quiz"),
        panel: liveEl(this.elements.panelQuiz, "resume-panel-quiz"),
      },
      // S6-3a: AI tab. Resume-only, like Context: the upload group has no
      // counterpart, and the container-selector reset loop above hides this
      // panel when any sibling activates.
      ai: {
        tab: liveEl(this.elements.tabAi, "resume-tab-ai"),
        panel: liveEl(this.elements.panelAi, "resume-panel-ai"),
      },
      // TB-1: the "Original page" tab. Resume-only, only in the page while the switch is on
      // (live lookups, so a tab stamped after the cache is still found). The fall-back above
      // keeps this entry from being reached with the switch off.
      pageCheck: {
        tab: liveEl(this.elements.tabPageCheck, "resume-tab-page-check"),
        panel: liveEl(this.elements.panelPageCheck, "resume-panel-page-check"),
      },
    };

    // Update the target tab's buttons and panels. The defensive reset above
    // has already cleared all of them, so we only need to set the winner.
    const target = tabs[tab];
    if (target) {
      if (target.tab) {
        target.tab.classList.add("active");
        target.tab.setAttribute("aria-selected", "true");
        target.tab.setAttribute("tabindex", "0");
      }
      if (target.panel) {
        target.panel.classList.add("active");
        target.panel.hidden = false;
      } else {
        logWarn("switchTab: panel element missing", { tab });
      }
    } else {
      logWarn("switchTab: unknown tab key", { tab });
    }

    // Remember the last-viewed tab so Phase 8A-8 Stage 3's
    // switchToResumeMode() can restore it on mode re-entry instead of
    // silently defaulting to whatever happened to be active.
    this._lastResumeTab = tab;

    // Lazy load confidence visualiser when first shown
    if (
      tab === "confidence" &&
      this.restoredSession?.confidenceData &&
      !this.restoredSession.confidenceData.loaded
    ) {
      this.lazyLoadConfidenceVisualiser();
    }

    // Lazy load document analysis when first shown (Phase 7.5F)
    if (tab === "analysis") {
      this.lazyLoadDocumentAnalysis();
    }

    // Phase 2 Stage 1 (P4): re-evaluate the Context AI control's enabled state
    // whenever the Context tab is shown — PDF availability is dynamic and this
    // single hook catches mouse, keyboard and programmatic activation. The
    // control itself lives in mathpix-context-ai.js; this is the one-line
    // bridge from the resume code.
    if (tab === "context") {
      window.MathPixContextAI?.refreshAvailability?.();
    }

    // S6-3a: re-read the AI tab's preconditions and model lines on EVERY tab
    // switch. switchToResumeMode and restoreSession both end in switchTab, so
    // this one line covers "Resume mode shown" and "after a restore settles".
    // Writes the tab's own ticks and text only; raises nothing.
    window.MathPixAITab?.refresh?.();

    // Phase 8A-8 D-1: verify no invariant drift at the end of the switch.
    assertResumeTabStateConsistent(resumeContainer, "switchTab:end");
  };

  /**
   * Lazy load document analysis on first tab switch (Phase 7.5F)
   * Delegates to the AI Enhancer's populateDocumentAnalysisTab() method
   * @private
   */
  proto.lazyLoadDocumentAnalysis = function () {
    logDebug("Loading document analysis tab");

    const enhancer = window.getMathPixAIEnhancer?.();
    if (!enhancer) {
      logWarn("AI Enhancer not available for document analysis");
      return;
    }

    enhancer.populateDocumentAnalysisTab();
  };

  /**
   * Lazy load confidence visualiser on first tab switch
   * @private
   */
  proto.lazyLoadConfidenceVisualiser = async function () {
    logDebug("Lazy loading confidence visualiser");

    const data = this.restoredSession?.confidenceData;
    if (!data || !this.elements.confidenceContainer) {
      logWarn("Cannot load confidence visualiser - missing data or container");
      return;
    }

    try {
      // Check if PDFConfidenceVisualiser class is available
      if (typeof window.PDFConfidenceVisualiser === "undefined") {
        logWarn("PDFConfidenceVisualiser not loaded");
        this.elements.confidenceContainer.innerHTML = `
        <p class="resume-instructions" style="padding: 2rem; text-align: center;">
          ${getIcon("warning")} 
          Confidence visualiser module not available. 
          Please ensure the PDF visualiser scripts are loaded.
        </p>
      `;
        return;
      }

      // Create object URL for PDF
      const pdfUrl = URL.createObjectURL(data.pdfBlob);
      this.objectURLs.push(pdfUrl);

      // Create visualiser instance with container
      const visualiser = new window.PDFConfidenceVisualiser({
        container: this.elements.confidenceContainer,
        enableAccessibility: true,
      });

      // Initialize and load
      await visualiser.initialize();
      await visualiser.loadPDF(pdfUrl, data.linesData);

      // Store reference for cleanup
      this.restoredSession.visualiserInstance = visualiser;
      data.loaded = true;

      logInfo("Confidence visualiser loaded successfully");
    } catch (error) {
      logError("Failed to load confidence visualiser:", error);
      this.elements.confidenceContainer.innerHTML = `
      <p class="resume-instructions" style="padding: 2rem; text-align: center;">
        ${getIcon("error")} 
        Failed to load confidence visualiser: ${this.escapeHtml(error.message)}
      </p>
    `;
    }
  };

  console.log("[SessionRestorer] PDF mixin loaded");
})();
