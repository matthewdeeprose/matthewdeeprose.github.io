// ─── MathPixSessionRestorer Display Layer Mixin ──────────────────────────────
// Display layer, content loading, and preview.
// Depends on: session-restorer-core.js
// ─────────────────────────────────────────────────────────────────────────────

(function () {
  "use strict";

  if (!window._SRShared) {
    console.error(
      "[SessionRestorer] session-restorer-core.js must load before session-restorer-display-layer.js",
    );
    return;
  }

  const { logError, logWarn, logInfo, logDebug, getIcon, RESTORER_CONFIG } =
    window._SRShared;
  const proto = MathPixSessionRestorer.prototype;

  // =========================================================================
  // PHASE 8G: DISPLAY LAYER
  // =========================================================================

  /**
   * Initialise the display layer for image reference collapsing.
   * Checks if auto-collapse should activate based on image reference lengths.
   * Creates the display layer instance if the MathPixMMDDisplayLayer class is available.
   *
   * @param {string} mmdContent - MMD content to analyse for auto-collapse
   * @private
   */
  proto.initialiseDisplayLayer = function (mmdContent) {
    // Check if the display layer class is available
    if (typeof window.MathPixMMDDisplayLayer === "undefined") {
      logDebug("Display layer class not available — skipping initialisation");
      return;
    }

    // Create instance if not already created
    if (!this.displayLayer) {
      this.displayLayer = new window.MathPixMMDDisplayLayer();
      logInfo("Display layer instance created");
    }

    // Check if auto-collapse should activate
    const shouldCollapse = this.displayLayer.shouldAutoCollapse(mmdContent);

    if (shouldCollapse) {
      this.isDisplayCollapsed = true;
      logInfo("Auto-collapse activated: image reference(s) exceed threshold");
    }

    // Show the toggle button if the document has images (even if not auto-collapsing)
    const hasImages = this.imageRegistry && this.imageRegistry.getCount() > 0;
    if (this.elements.collapseImagesBtn) {
      this.elements.collapseImagesBtn.hidden = !hasImages;

      // Update button state
      this.updateCollapseButtonState();
    }

    // Phase 8H.1: Manage images button — always visible once a session is loaded
    // (when zero images it becomes "Add image" so users can still add)
    if (this.elements.manageImagesBtn) {
      this.elements.manageImagesBtn.hidden = false;
    }
    this.updateManageImagesButtonState();
  };

  /**
   * Toggle image reference collapse on/off.
   * When toggling on: collapses all image references (regardless of length).
   * When toggling off: expands all placeholders back to full URLs.
   *
   * @private
   */
  proto.toggleImageCollapse = function () {
    if (!this.displayLayer) {
      logWarn("Cannot toggle collapse: display layer not initialised");
      return;
    }

    const workingMMD = this.getCurrentMMDContent();
    if (!workingMMD) {
      logWarn("Cannot toggle collapse: no MMD content");
      return;
    }

    if (this.isDisplayCollapsed) {
      // Turn OFF: show raw URLs in textarea
      this.isDisplayCollapsed = false;
      this.displayLayer.isCollapsed = false;

      // Restore working MMD to textarea
      if (this.elements.mmdEditorTextarea) {
        this.elements.mmdEditorTextarea.value = workingMMD;
      }
      if (this.elements.mmdCodeElement) {
        this.elements.mmdCodeElement.textContent = workingMMD;
        if (typeof Prism !== "undefined") {
          Prism.highlightElement(this.elements.mmdCodeElement);
        }
      }

      // Clear workingMMD since textarea now holds the real content
      if (this.restoredSession) {
        this.restoredSession.workingMMD = null;
      }

      this.showNotification("Showing raw image URLs", "info");
      logInfo("Image collapse turned OFF");
    } else {
      // Turn ON: collapse all image references
      this.isDisplayCollapsed = true;

      // Store working MMD before collapsing
      if (this.restoredSession) {
        this.restoredSession.workingMMD = workingMMD;
      }

      // Collapse all (force collapse regardless of URL length)
      const { displayMMD, collapsedCount } = this.displayLayer.collapseAll(
        workingMMD,
        this.imageRegistry,
      );

      // Update textarea with collapsed content
      if (this.elements.mmdEditorTextarea) {
        this.elements.mmdEditorTextarea.value = displayMMD;
      }
      if (this.elements.mmdCodeElement) {
        this.elements.mmdCodeElement.textContent = displayMMD;
        if (typeof Prism !== "undefined") {
          Prism.highlightElement(this.elements.mmdCodeElement);
        }
      }

      // UT-9 (UT-D4): proper singular and plural; zero takes the plural.
      this.showNotification(
        `${collapsedCount} image ${collapsedCount === 1 ? "reference" : "references"} collapsed`,
        "info",
      );
      logInfo(`Image collapse turned ON: ${collapsedCount} collapsed`);
    }

    // Update button state
    this.updateCollapseButtonState();

    // Auto-resize textarea for the new content
    this.autoResizeTextarea();

    // Announce to screen readers
    this.announceToScreenReader(
      this.isDisplayCollapsed
        ? "Image references collapsed to placeholders"
        : "Image references expanded to show full URLs",
    );
  };

  /**
   * Update the collapse toggle button's visual state.
   * @private
   */
  proto.updateCollapseButtonState = function () {
    if (!this.elements.collapseImagesBtn) return;

    const isCollapsed = this.isDisplayCollapsed;

    this.elements.collapseImagesBtn.setAttribute(
      "aria-pressed",
      isCollapsed ? "true" : "false",
    );

    // Update icon via icon library
    const iconName = isCollapsed ? "code" : "eye";
    const label = isCollapsed ? "Show raw URLs" : "Show placeholders";
    const iconSpan =
      this.elements.collapseImagesBtn.querySelector("[data-icon]");

    if (iconSpan) {
      iconSpan.dataset.icon = iconName;
      // Re-populate via icon library
      if (window.IconLibrary) {
        const svg = window.IconLibrary.ICONS[iconName];
        if (svg) {
          iconSpan.innerHTML = svg.replace(
            "<svg",
            '<svg aria-hidden="true" class="icon"',
          );
        }
      }
    }

    // Update label text
    const btnLabel =
      this.elements.collapseImagesBtn.querySelector(".btn-label");
    if (btnLabel) {
      btnLabel.textContent = label;
    }

    // Update aria-label for icon-only mode
    this.elements.collapseImagesBtn.setAttribute("aria-label", label);
  };

  /**
   * Update the manage images toolbar button label based on image count.
   * When pictures exist: "Pictures". When there are none: "Add a picture".
   * The button remains visible in both cases so users can always add images.
   * @private
   */
  proto.updateManageImagesButtonState = function () {
    const btn = this.elements.manageImagesBtn;
    if (!btn) return;

    const hasImages = this.imageRegistry && this.imageRegistry.getCount() > 0;
    const label = hasImages ? "Pictures" : "Add a picture";

    const labelSpan = btn.querySelector(".btn-label");
    if (labelSpan) {
      labelSpan.textContent = label;
    }
    btn.setAttribute("aria-label", label);
  };

  /**
   * Load MMD content into editor
   * @param {string} mmdContent - Content to display/edit
   * @param {string} originalMMD - Original for restore functionality
   * @param {Object} [options]
   * @param {boolean} [options.deferPreview=false] - RR-2: skip the preview
   *   rebuild and mark it stale instead. The caller (the Image Manager, whose
   *   modal covers the preview) owes a flushStalePreview() before it finishes
   *   closing. Everything else this function does is unchanged.
   * @private
   */
  proto.loadMMDContent = function (mmdContent, originalMMD, options = {}) {
    logDebug("Loading MMD content", { length: mmdContent?.length });

    // Phase 8G: Determine what to show in textarea vs what to store as working MMD
    let contentForTextarea = mmdContent;
    let contentForPreview = mmdContent;

    if (this.isDisplayCollapsed && this.displayLayer) {
      // Store the working MMD (source of truth for all consumers)
      if (this.restoredSession) {
        this.restoredSession.workingMMD = mmdContent;
      }

      // Collapse ALL for textarea display (collapseAll ensures short blob URLs are collapsed too)
      const { displayMMD } = this.displayLayer.collapseAll(
        mmdContent,
        this.imageRegistry,
      );
      contentForTextarea = displayMMD;
      // Preview uses the full working MMD (renders images from real URLs)
      contentForPreview = mmdContent;

      logDebug("Display layer active: textarea shows collapsed content", {
        workingLength: mmdContent?.length,
        displayLength: displayMMD?.length,
      });
    }

    // Set code element content (uses display version for readability)
    if (this.elements.mmdCodeElement) {
      this.elements.mmdCodeElement.textContent = contentForTextarea || "";

      // Apply syntax highlighting if Prism is available
      if (typeof Prism !== "undefined") {
        Prism.highlightElement(this.elements.mmdCodeElement);
      }
    }

    // Set textarea content (display version with placeholders if active)
    if (this.elements.mmdEditorTextarea) {
      this.elements.mmdEditorTextarea.value = contentForTextarea || "";
    }

    // Ensure preview content is keyboard accessible (WCAG 2.1.1)
    if (this.elements.mmdPreviewContent) {
      // Make scrollable region focusable
      if (!this.elements.mmdPreviewContent.hasAttribute("tabindex")) {
        this.elements.mmdPreviewContent.setAttribute("tabindex", "0");
      }
      // Provide accessible name for screen readers
      if (!this.elements.mmdPreviewContent.hasAttribute("aria-label")) {
        this.elements.mmdPreviewContent.setAttribute(
          "aria-label",
          "Preview of the text - scrollable region",
        );
      }
    }

    // Enable editing mode and sync button state (Issue 3 fix)
    // When content is loaded, editing is enabled by default
    this.setEditMode(true);

    // Update preview (uses full working MMD so images render properly).
    // RR-2: a deferred write records the content it owes the preview and
    // leaves the rebuild to flushStalePreview; any other load rebuilds now
    // and so clears an earlier debt (the preview is current again).
    if (options.deferPreview === true) {
      this._previewStale = true;
      this._stalePreviewContent = contentForPreview;
    } else {
      this._previewStale = false;
      this._stalePreviewContent = null;
      this.updatePreview(contentForPreview);
    }

    // Re-render line-based editor if confidence highlighting is enabled
    // This ensures edit status indicators are recalculated after version switches
    if (this.isConfidenceEnabled) {
      const isEditing =
        this.elements.mmdCodeContainer?.dataset.editing === "true";
      this.renderLineBasedConfidenceEditor(isEditing);
      logDebug("Re-rendered line editor after content load");
    }
  };

  /**
   * RR-2: pay the preview rebuild a deferred write owed. Rebuilds once from
   * the content the last deferred write recorded and clears the debt; with no
   * debt it does nothing and renders zero times.
   * @returns {Promise|null} The updatePreview promise, or null when not stale.
   * @private
   */
  proto.flushStalePreview = function () {
    if (this._previewStale !== true) return null;

    const content = this._stalePreviewContent;
    this._previewStale = false;
    this._stalePreviewContent = null;

    logDebug("Flushing stale preview", { length: content?.length });
    return this.updatePreview(content);
  };

  /**
   * Update MMD preview
   * @param {string} content - MMD content
   * @private
   */
  proto.updatePreview = async function (content) {
    if (!this.elements.mmdPreviewContent) return;

    // PM-1 (PM-D1d): the renderer drops page markers already; strip first so
    // that stays true whatever the renderer does.
    content = MathPixSessionRestorer.prototype._stripPageMarkers.call(this, content);

    // Store content for potential recovery re-render
    this.pendingContent = content;

    // Check if CDN library is ready
    const cdnReady =
      typeof window.MathpixMarkdownModel !== "undefined" ||
      typeof window.markdownToHTML !== "undefined";

    // Use MathPix markdown-it renderer if available
    // First try the global getter, then fall back to controller's instance
    let mmdPreview = window.getMathPixMMDPreview?.();

    if (!mmdPreview) {
      // Try getting from controller
      const controller = window.getMathPixController?.();
      mmdPreview = controller?.getMMDPreview?.();
    }

    if (mmdPreview) {
      try {
        // Check if the library is ready before rendering
        const libraryReady = mmdPreview.isReady?.() || cdnReady;

        if (!libraryReady) {
          logWarn("CDN library not ready - triggering immediate recovery");
          this.pendingPreviewRender = true;

          // Show loading state in preview
          this.elements.mmdPreviewContent.innerHTML = `
            <div class="mmd-preview-loading" role="status">
              <p>Loading preview renderer...</p>
              <p class="mmd-preview-fallback-note">
                <small>Mathematical content will render when the library loads.</small>
              </p>
            </div>
          `;

          // Register for recovery
          if (window.mathJaxManager?.registerPendingElement) {
            window.mathJaxManager.registerPendingElement(
              this.elements.mmdPreviewContent,
              {
                source: "session-restorer",
                reason: "cdn-not-ready",
                contentLength: content.length,
              },
            );
          }

          // CRITICAL FIX: Trigger recovery immediately instead of waiting for monitors
          // The monitors may have already timed out if the user took time to upload
          logInfo(
            "Triggering immediate recovery render (monitors may have timed out)",
          );

          // Use setTimeout to allow the loading message to render first
          setTimeout(() => {
            this.handleRecoveryRerender();
          }, 100);

          return;
        }

        // render() takes content AND target element
        await mmdPreview.render(content, this.elements.mmdPreviewContent);

        // Clear pending state on success
        this.pendingPreviewRender = false;
        this.pendingContent = null;

        logDebug("MMD preview rendered successfully");
      } catch (error) {
        logWarn("Failed to render MMD preview:", error);

        // Mark for recovery
        this.pendingPreviewRender = true;

        // Fallback: try renderToString if render fails
        try {
          const html = mmdPreview.renderToString?.(content);
          if (html) {
            this.elements.mmdPreviewContent.innerHTML = html;
          } else {
            this.elements.mmdPreviewContent.textContent = content;
          }
        } catch (fallbackError) {
          this.elements.mmdPreviewContent.textContent = content;
        }

        // Register for recovery
        if (window.mathJaxManager?.registerPendingElement) {
          window.mathJaxManager.registerPendingElement(
            this.elements.mmdPreviewContent,
            {
              source: "session-restorer",
              reason: "render-failed",
              error: error.message,
            },
          );
        }
      }
    } else {
      // Fallback to plain text - mark for recovery
      this.pendingPreviewRender = true;
      this.elements.mmdPreviewContent.textContent = content;
      logDebug(
        "MMD preview module not available, using plain text - marked for recovery",
      );
    }
  };

  /**
   * Load source PDF into viewer
   * @param {Blob} pdfBlob - PDF blob
   * @private
   */
  proto.loadSourcePDF = async function (pdfBlob) {
    logDebug("Loading source PDF into viewer");

    try {
      // Create object URL
      const pdfUrl = URL.createObjectURL(pdfBlob);
      this.objectURLs.push(pdfUrl);

      // Store for comparison view
      this.restoredSession.pdfUrl = pdfUrl;

      // TODO: Integrate with PDF viewer when switching to Compare view
      logInfo("Source PDF loaded, URL stored for comparison view");
    } catch (error) {
      logError("Failed to load source PDF:", error);
    }
  };

  /**
   * Render PDF for comparison view
   * Uses PDF.js to render all pages into the PDF container
   * Reuses existing mmd-pdf-* classes for consistent styling
   * @private
   */
  proto.renderPDFForComparison = async function () {
    logDebug("Rendering PDF for comparison view");

    const pagesContainer = document.getElementById("resume-mmd-pdf-pages");
    if (!pagesContainer) {
      logWarn("PDF pages container not found");
      return;
    }

    // Check if we have a PDF to render
    if (!this.restoredSession?.source?.blob || !this.restoredSession?.isPDF) {
      pagesContainer.innerHTML = `
      <div class="mmd-pdf-error" role="alert">
<p class="mmd-error-icon">${getIcon("document")}</p>
        <p>No PDF available for comparison</p>
      </div>
    `;
      return;
    }

    // Show loading state (reuse existing loading element if present)
    const loadingEl = document.getElementById("resume-mmd-pdf-loading");
    if (loadingEl) {
      loadingEl.hidden = false;
    } else {
      pagesContainer.innerHTML = `
      <div class="mmd-pdf-loading" role="status" aria-live="polite">
        <div class="mmd-loading-spinner" aria-hidden="true"></div>
        <p>Loading PDF...</p>
      </div>
    `;
    }

    try {
      // Load PDF.js if not already loaded
      await this.ensurePDFJSLoaded();

      // Get PDF.js library
      const pdfjsLib = window.pdfjsLib;
      if (!pdfjsLib) {
        throw new Error("PDF.js library not available");
      }

      // Load the PDF document
      const arrayBuffer = await this.restoredSession.source.blob.arrayBuffer();
      const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
      const pdfDocument = await loadingTask.promise;

      logInfo("PDF loaded for comparison", { numPages: pdfDocument.numPages });

      // Hide loading, clear container
      if (loadingEl) {
        loadingEl.hidden = true;
      }
      pagesContainer.innerHTML = "";

      // Update page total indicators if present
      const totalPagesEl = document.getElementById(
        "resume-mmd-pdf-total-pages",
      );
      const totalDisplayEl = document.getElementById(
        "resume-mmd-pdf-total-display",
      );
      if (totalPagesEl) totalPagesEl.textContent = pdfDocument.numPages;
      if (totalDisplayEl) totalDisplayEl.textContent = pdfDocument.numPages;

      // Update page input max
      const pageInput = document.getElementById("resume-mmd-pdf-page-input");
      if (pageInput) pageInput.max = pdfDocument.numPages;

      // Calculate scale based on container width
      const scrollContainer = document.getElementById(
        "resume-mmd-pdf-scroll-container",
      );
      const containerWidth = scrollContainer?.clientWidth || 600;
      const devicePixelRatio = window.devicePixelRatio || 1;

      // EX-38: with the fast Resume view on, every page box is made at its final size at once and
      // the pages are drawn nearest to the view first. Off: the one-after-another loop below.
      const nearViewFirst =
        window.MATHPIX_CONFIG?.MMD_PREVIEW?.isFastResumeViewOn?.() === true;
      if (nearViewFirst) {
        const finished = await this.renderPDFPagesNearViewFirst(
          pdfDocument,
          pagesContainer,
          scrollContainer,
          containerWidth,
        );
        // A newer render took over the container: leave its state alone
        if (!finished) return;
      }

      // Render each page
      for (
        let pageNum = 1;
        !nearViewFirst && pageNum <= pdfDocument.numPages;
        pageNum++
      ) {
        const page = await pdfDocument.getPage(pageNum);

        // Calculate scale to fit container width (with some padding)
        const unscaledViewport = page.getViewport({ scale: 1 });
        const scale = (containerWidth - 40) / unscaledViewport.width;
        const viewport = page.getViewport({ scale: scale * devicePixelRatio });

        // Create page wrapper using existing class
        const pageWrapper = document.createElement("div");
        pageWrapper.className = "mmd-pdf-page";
        pageWrapper.setAttribute("data-page", pageNum);
        pageWrapper.setAttribute(
          "aria-label",
          `Page ${pageNum} of ${pdfDocument.numPages}`,
        );

        // Create canvas using existing class
        const canvas = document.createElement("canvas");
        canvas.className = "mmd-pdf-canvas";
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        canvas.style.width = `${viewport.width / devicePixelRatio}px`;
        canvas.style.height = `${viewport.height / devicePixelRatio}px`;

        pageWrapper.appendChild(canvas);
        pagesContainer.appendChild(pageWrapper);

        // Render page to canvas
        const renderContext = {
          canvasContext: canvas.getContext("2d"),
          viewport: viewport,
        };

        await page.render(renderContext).promise;
        logDebug(`Rendered page ${pageNum}/${pdfDocument.numPages}`);
      }

      // Store document reference for navigation
      this.pdfDocument = pdfDocument;
      this.pdfRenderedForComparison = true;

      logInfo("PDF comparison rendering complete", {
        totalPages: pdfDocument.numPages,
      });
    } catch (error) {
      logError("Failed to render PDF for comparison:", error);

      if (loadingEl) {
        loadingEl.hidden = true;
      }

      // Show error using existing error classes
      pagesContainer.innerHTML = `
      <div class="mmd-pdf-error" role="alert">
<p class="mmd-error-icon">${getIcon("warning")}</p>
        <p id="resume-mmd-pdf-error-message">Failed to load PDF: ${this.escapeHtml(
          error.message,
        )}</p>
      </div>
    `;
    }
  };

  // EX-38: how long a far-away page may wait for the browser to be idle before it is drawn
  const PDF_IDLE_TIMEOUT_MS = 250;
  // Placeholder text for a page box that is not drawn yet (plain text, nothing moves, nothing is spoken)
  const PDF_PLACEHOLDER_CLASS = "mmd-pdf-page-placeholder";

  const waitForIdle = () =>
    new Promise((resolve) => {
      if (typeof window.requestIdleCallback === "function") {
        window.requestIdleCallback(() => resolve(), {
          timeout: PDF_IDLE_TIMEOUT_MS,
        });
      } else {
        setTimeout(resolve, 0);
      }
    });

  /**
   * EX-38: the entry whose page box is nearest to the visible part of the scroll container.
   * In view is distance 0; ties go to the lower page. With no layout (a hidden pane) it is page order.
   * "near" means within one pane height of the view.
   * @param {Array<{wrapper: HTMLElement}>} pending - undrawn entries in page order
   * @param {HTMLElement|null} scrollContainer
   * @returns {{index: number, near: boolean}}
   * @private
   */
  const pickNearestPage = (pending, scrollContainer) => {
    const viewHeight = scrollContainer ? scrollContainer.clientHeight : 0;
    if (!viewHeight) return { index: 0, near: true };

    const containerTop = scrollContainer.getBoundingClientRect().top;
    const viewTop = scrollContainer.scrollTop;
    const viewBottom = viewTop + viewHeight;
    let bestIndex = 0;
    let bestDistance = Infinity;

    pending.forEach((entry, index) => {
      const rect = entry.wrapper.getBoundingClientRect();
      const top = rect.top - containerTop + viewTop;
      const bottom = top + rect.height;
      let distance = 0;
      if (bottom < viewTop) distance = viewTop - bottom;
      else if (top > viewBottom) distance = top - viewBottom;
      if (distance < bestDistance) {
        bestDistance = distance;
        bestIndex = index;
      }
    });

    return { index: bestIndex, near: bestDistance <= viewHeight };
  };

  /**
   * EX-38: build every page box at its final size at once, then draw the pages nearest to the view
   * first. The pane's scroll length is final from the first moment (the Compare scroll sync works by
   * the share of each pane's length), this.pdfDocument is set before any page is drawn, and each box
   * keeps its "Page N of M" label. A page not yet drawn shows plain placeholder text. Nothing is announced.
   * @param {Object} pdfDocument - loaded PDF.js document
   * @param {HTMLElement} pagesContainer - emptied container for the page boxes
   * @param {HTMLElement|null} scrollContainer - the pane that scrolls (for "near the view")
   * @param {number} containerWidth - width used to fit pages
   * @returns {Promise<boolean>} true when every page is drawn; false when a newer render took over
   * @private
   */
  proto.renderPDFPagesNearViewFirst = async function (
    pdfDocument,
    pagesContainer,
    scrollContainer,
    containerWidth,
  ) {
    const totalPages = pdfDocument.numPages;
    const devicePixelRatio = window.devicePixelRatio || 1;
    const runId = (this._pdfDrawRunId = (this._pdfDrawRunId || 0) + 1);
    const isSuperseded = () =>
      runId !== this._pdfDrawRunId || !pagesContainer.isConnected;

    // The page box and the Previous/Next page controls read this
    this.pdfDocument = pdfDocument;

    // Every box at its final size, put in together so the scroll length never grows
    const fragment = document.createDocumentFragment();
    const pending = [];
    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      const page = await pdfDocument.getPage(pageNum);
      const unscaledViewport = page.getViewport({ scale: 1 });
      const scale = (containerWidth - 40) / unscaledViewport.width;
      const viewport = page.getViewport({ scale: scale * devicePixelRatio });

      const wrapper = document.createElement("div");
      wrapper.className = "mmd-pdf-page";
      wrapper.setAttribute("data-page", pageNum);
      wrapper.setAttribute("aria-label", `Page ${pageNum} of ${totalPages}`);
      wrapper.style.position = "relative";

      const canvas = document.createElement("canvas");
      canvas.className = "mmd-pdf-canvas";
      canvas.style.width = `${viewport.width / devicePixelRatio}px`;
      canvas.style.height = `${viewport.height / devicePixelRatio}px`;

      const placeholder = document.createElement("div");
      placeholder.className = PDF_PLACEHOLDER_CLASS;
      placeholder.setAttribute("aria-hidden", "true");
      placeholder.textContent = `Page ${pageNum}, drawing…`;
      placeholder.style.cssText =
        "position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none;";

      wrapper.appendChild(canvas);
      wrapper.appendChild(placeholder);
      fragment.appendChild(wrapper);
      pending.push({ pageNum, page, viewport, wrapper, canvas, placeholder });
    }
    if (isSuperseded()) return false;
    pagesContainer.appendChild(fragment);

    // Draw the nearest page to the view first, one at a time; a far page waits for an idle moment
    while (pending.length) {
      let pick = pickNearestPage(pending, scrollContainer);
      if (!pick.near) {
        await waitForIdle();
        if (isSuperseded()) return false;
        pick = pickNearestPage(pending, scrollContainer);
      }

      const [entry] = pending.splice(pick.index, 1);
      entry.canvas.width = entry.viewport.width;
      entry.canvas.height = entry.viewport.height;
      // MS-8: a zoom cancels this page's drawing (supersedePdfDraw) and redraws every page itself
      this._pdfRenderTask = entry.page.render({
        canvasContext: entry.canvas.getContext("2d"),
        viewport: entry.viewport,
      });
      try {
        await this._pdfRenderTask.promise;
      } catch (error) {
        if (isSuperseded()) return false;
        throw error;
      }
      entry.placeholder.remove();
      entry.page = null;
      logDebug(`Rendered page ${entry.pageNum}/${totalPages}`);
      if (isSuperseded()) return false;
    }

    return true;
  };

  /**
   * Ensure PDF.js library is loaded
   * @private
   */
  proto.ensurePDFJSLoaded = async function () {
    // Check if already loaded
    if (window.pdfjsLib) {
      logDebug("PDF.js already available");
      return;
    }

    logInfo("Loading PDF.js library from CDN");

    // PDF.js CDN URLs (same versions as pdf-visualiser-config.js)
    const PDFJS_VERSION = "3.11.174";
    const LIB_URL = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${PDFJS_VERSION}/pdf.min.js`;
    const WORKER_URL = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${PDFJS_VERSION}/pdf.worker.min.js`;

    // Load the main library
    await this.loadScript(LIB_URL);

    // Verify it loaded
    if (!window.pdfjsLib) {
      throw new Error("PDF.js library not available after script load");
    }

    // Configure worker
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = WORKER_URL;

    logInfo("PDF.js loaded successfully", { version: PDFJS_VERSION });
  };

  /**
   * Load a script from URL
   * @param {string} url - Script URL
   * @returns {Promise<void>}
   * @private
   */
  proto.loadScript = function (url) {
    return new Promise((resolve, reject) => {
      // Check if already loaded
      const existing = document.querySelector(`script[src="${url}"]`);
      if (existing) {
        logDebug("Script already loaded:", url);
        resolve();
        return;
      }

      const script = document.createElement("script");
      script.src = url;
      script.async = true;

      const timeout = setTimeout(() => {
        reject(new Error(`Script load timeout: ${url}`));
      }, 15000);

      script.onload = () => {
        clearTimeout(timeout);
        logDebug("Script loaded:", url);
        resolve();
      };

      script.onerror = () => {
        clearTimeout(timeout);
        reject(new Error(`Failed to load script: ${url}`));
      };

      document.head.appendChild(script);
    });
  };

  /**
   * Load lines data into confidence visualiser
   * @param {Object} linesData - Lines data from ZIP
   * @param {Blob} pdfBlob - Source PDF blob
   * @private
   */
  proto.loadConfidenceVisualiser = async function (linesData, pdfBlob) {
    logDebug("Loading confidence visualiser data");

    try {
      // Check if visualiser class is available
      if (typeof window.PDFConfidenceVisualiser === "undefined") {
        logWarn(
          "PDFConfidenceVisualiser class not available - ensure pdf-visualiser-core.js is loaded",
        );
        return;
      }

      // Store reference for lazy loading when Confidence tab is clicked
      this.restoredSession.confidenceData = {
        linesData,
        pdfBlob,
        loaded: false,
      };
      // LT-13c: the notes are restored before the page arrives, so their Review notes buttons are shown now.
      window.MathPixReviewNotes?.sync?.();

      logInfo("Confidence data stored for lazy loading on tab activation");
    } catch (error) {
      logError("Failed to prepare confidence visualiser:", error);
    }
  };

  // =========================================================================
  // PERSISTENCE SESSION
  // =========================================================================

  /**
   * Start new persistence session for restored content
   * Stores complete session data for recovery after browser close
   * @param {string} sourceFilename - Original source filename
   * @private
   */
  proto.startPersistenceSession = function (sourceFilename) {
    logDebug("Starting persistence session");

    // Generate sanitised session key
    const sanitised = this.sanitiseFilename(sourceFilename);
    const timestamp = Date.now();
    const sessionKey = `${RESTORER_CONFIG.SESSION_KEY_PREFIX}${sanitised}-${timestamp}`;

    // Build the full localStorage key (used consistently everywhere)
    const storageKey = `mathpix-resume-session-${sessionKey}`;

    // Store complete session info in localStorage
    try {
      const sessionData = {
        // Session identification
        key: sessionKey,
        storageKey: storageKey,

        // Source file info (use consistent property name: sourceFileName with capital N)
        sourceFileName: sourceFilename,

        // Content for recovery — all stored with CDN URLs (blob URLs are ephemeral)
        // Phase 8H.3: current uses getMMDForStorage (compact placeholders for user-added images)
        // F-O: original/baseline must use getMMDForStorage too. getMMDForAPI
        // became async in F-M Phase 4; un-awaited here it serialised to {}
        // (silent corruption). getMMDForStorage is synchronous and matches the
        // encoding used by current, so all three fields are now consistent.
        original: this.getMMDForStorage(
          this.restoredSession?.baselineMMD ||
            this.restoredSession?.originalMMD ||
            "",
        ),
        baseline: this.getMMDForStorage(
          this.restoredSession?.baselineMMD ||
            this.restoredSession?.currentMMD ||
            "",
        ),
        current: this.getMMDForStorage(
          this.restoredSession?.currentMMD ||
            this.restoredSession?.originalMMD ||
            "",
        ),

        // Edit history
        undoStack: [],
        redoStack: [],

        // AI enhancement metadata (if applied)
        // Enables: AI sparkle icon in session loader, special ZIP filename
        aiEnhanced: this.restoredSession?.aiEnhanced || null,

        // Phase H.2: Page range tracking for partial PDF processing
        pageRange: this.restoredSession?.pageRange || "all",
        totalPdfPages: this.restoredSession?.totalPdfPages || null,
        pagesProcessed: this.restoredSession?.pagesProcessed || null,

        // Timestamps
        restoredAt: new Date().toISOString(),
        lastModified: timestamp,
      };

      // VS-3c: the same field, from the same helper, as saveContentToStorage
      // (session-restorer-confidence.js). After Clear Local Saves this is the
      // snapshot of the archive registry VS-2 has just rebuilt.
      const registrySnapshot =
        typeof this._registrySnapshotForStore === "function"
          ? this._registrySnapshotForStore()
          : undefined;
      if (registrySnapshot) sessionData.registrySnapshot = registrySnapshot;

      localStorage.setItem(storageKey, JSON.stringify(sessionData));
      // QF-1: the shared outcome helper (session-restorer-confidence.js)
      if (typeof this._noteSessionStoreWrite === "function") {
        this._noteSessionStoreWrite();
      }

      // Store both keys for reference
      this.restoredSession.sessionKey = sessionKey;
      this.restoredSession.storageKey = storageKey;

      logInfo("Persistence session started:", storageKey);
    } catch (error) {
      logWarn("Failed to start persistence session:", error);
      if (typeof this._noteSessionStoreWrite === "function") {
        this._noteSessionStoreWrite(error);
      }
    }
  };

  /**
   * Sanitise filename for use in session key
   * @param {string} filename - Original filename
   * @returns {string} Sanitised filename
   * @private
   */
  proto.sanitiseFilename = function (filename) {
    if (!filename) return "unknown";

    return filename
      .replace(/\.[^/.]+$/, "") // Remove extension
      .replace(/[^a-zA-Z0-9]/g, "-") // Replace non-alphanumeric with dash
      .replace(/-+/g, "-") // Collapse multiple dashes
      .replace(/^-|-$/g, "") // Remove leading/trailing dashes
      .substring(0, 50) // Limit length
      .toLowerCase();
  };

  console.log("[SessionRestorer] Display layer mixin loaded");
})();
