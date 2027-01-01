/**
 * @fileoverview MathPix Convert Mode Controller
 * @module MathPixConvertMode
 * @version 1.0.0
 * @since 6.3.0
 *
 * @description
 * Standalone Convert Mode for direct MMD-to-format conversion without
 * requiring PDF processing first. Provides paste and file upload inputs,
 * preview functionality, and integrates with Phase 6.2 Convert UI.
 *
 * This is a GLUE module - it wires together existing components:
 * - Reuses Phase 6.2 Convert UI (mathpix-convert-ui.js)
 * - Reuses Phase 6.1 Convert API Client (mathpix-convert-api-client.js)
 * - Integrates with existing notification system
 *
 * @accessibility
 * - Full keyboard navigation
 * - Screen reader compatible
 * - WCAG 2.2 AA compliant
 */

import { attachConvertSpeak } from "./mathpix-convert-tts.js";

// ============================================================================
// Logging Configuration
// ============================================================================

const LOG_LEVELS = { ERROR: 0, WARN: 1, INFO: 2, DEBUG: 3 };
const DEFAULT_LOG_LEVEL = LOG_LEVELS.WARN;
const ENABLE_ALL_LOGGING = false;
const DISABLE_ALL_LOGGING = false;

// How long the ZIP's object URL outlives its click; matches
// triggerDownload in mathpix-total-downloader.js.
const ZIP_URL_REVOKE_DELAY_MS = 1000;

function shouldLog(level) {
  if (DISABLE_ALL_LOGGING) return false;
  if (ENABLE_ALL_LOGGING) return true;
  return level <= DEFAULT_LOG_LEVEL;
}

function logError(message, ...args) {
  if (shouldLog(LOG_LEVELS.ERROR))
    console.error(`[ConvertMode] ${message}`, ...args);
}

function logWarn(message, ...args) {
  if (shouldLog(LOG_LEVELS.WARN))
    console.warn(`[ConvertMode] ${message}`, ...args);
}

function logInfo(message, ...args) {
  if (shouldLog(LOG_LEVELS.INFO))
    console.log(`[ConvertMode] ${message}`, ...args);
}

function logDebug(message, ...args) {
  if (shouldLog(LOG_LEVELS.DEBUG))
    console.log(`[ConvertMode] ${message}`, ...args);
}

// ============================================================================
// SVG Icons (from the shared icon library, icon-library.js)
// ============================================================================

let libraryMissingWarned = false;

/**
 * Get an SVG icon by name with accessibility attributes
 * @param {string} name - Icon name from ICONS registry
 * @param {Object} [options] - Options
 * @param {string} [options.className] - Additional CSS class(es)
 * @returns {string} SVG HTML string with aria-hidden="true"
 */
function getIcon(name, options = {}) {
  // icon-library.js can load after this file, so look it up per call, never at load.
  const library = window.IconLibrary;
  if (!library || typeof library.getIcon !== "function") {
    if (!libraryMissingWarned) {
      logWarn("Icon library (window.IconLibrary) is not loaded; icons render empty");
      libraryMissingWarned = true;
    }
    return "";
  }

  return library.getIcon(name, options);
}

// ============================================================================
// Accessible tagged PDF option (AP-B3)
// ============================================================================

/** AP-B3: the tick box's value. Not a Convert API format: it is built from the API's tex.zip. */
const ACCESSIBLE_PDF_FORMAT = "accessible.pdf";

/** MS-4: the order formats are sent in. The tick boxes are laid out differently; the request is not. */
const SEND_ORDER = Object.freeze(["docx", "xlsx", "pdf", "tex.zip", "latex.pdf", "html", "md", "pptx", "mmd.zip", "md.zip", "html.zip"]);
const sendRank = (format) => SEND_ORDER.indexOf(format) + 1 || SEND_ORDER.length + 1;

/** AP-B3: the wrapper that the switch and the sign-in show and hide. */
const ACCESSIBLE_PDF_WRAPPER_ID = "convert-mode-accessible-pdf-option";

/** AP-B3: a Markdown picture. Groups: 1 alt, 2 address. The alt may hold a lone square bracket, so it runs lazily. */
const MARKDOWN_PICTURE_PATTERN = /!\[([^\n]*?)\]\(\s*([^)\s]+)(?:\s+"[^"]*")?\s*\)/g;

/** AP-B3: a LaTeX picture. Groups: 1 the option list (or undefined), 2 address. */
const LATEX_PICTURE_PATTERN = /\\includegraphics(?:\[([^\n]*?)\])?\{([^}\s]+)\}/g;

/** AP-B3: the alt inside a LaTeX picture's option list. Group 1 is the alt. */
const LATEX_ALT_OPTION_PATTERN = /alt=\{([^}\n]*)\}/;

/** AP-B3: a picture stored in the text itself. Anything else (a web address, a path) is not embedded. */
const EMBEDDED_ADDRESS_PATTERN = /^data:/i;

/**
 * AP-B3: is this tick box the Accessible tagged PDF one, sitting in a hidden wrapper? A hidden box
 * must never count: not as a selection, not as a "ticked" Select All member, not as a sender.
 * @param {HTMLInputElement} checkbox
 * @returns {boolean}
 */
function isHiddenAccessiblePdfBox(checkbox) {
  if (!checkbox || checkbox.value !== ACCESSIBLE_PDF_FORMAT) return false;
  // The wrapper only, never an ancestor: the whole export section is hidden before any text is loaded.
  const wrapper = checkbox.closest(`#${ACCESSIBLE_PDF_WRAPPER_ID}`);
  return !wrapper || wrapper.hidden || checkbox.disabled;
}

// ============================================================================
// Main Class
// ============================================================================

/**
 * MathPix Convert Mode Controller
 * @class MathPixConvertMode
 */
class MathPixConvertMode {
  constructor() {
    /** @type {string} Current MMD content */
    this.currentMMDContent = "";

    /** @type {string} Base filename for downloads */
    this.filename = "converted-document";

    /** @type {string} The file's own name, unsanitised, for the Word title (WX-1) */
    this.documentName = "";

    /** @type {File|null} Currently selected file */
    this.selectedFile = null;

    /** @type {boolean} Initialisation state */
    this.initialised = false;

    /** @type {Object} Cached DOM elements */
    this.elements = {};

    /** @type {boolean} Conversion in progress */
    this.isConverting = false;

    /** @type {Map} Completed downloads */
    this.completedDownloads = new Map();

    /** @type {Map} Blob URLs for download links - must be revoked to prevent memory leaks */
    this.downloadBlobUrls = new Map();

    // ========================================================================
    // Phase 6.4: Editor State
    // ========================================================================

    /** @type {boolean} Edit mode active */
    this.isEditMode = false;

    /** @type {Array<string>} Undo stack (max 10 levels) */
    this.undoStack = [];

    /** @type {Array<string>} Redo stack */
    this.redoStack = [];

    /** @type {number} Maximum undo levels */
    this.maxUndoLevels = 10;

    /** @type {number|null} Debounce timer for preview updates */
    this.previewDebounceTimer = null;

    /** @type {number} Debounce delay in ms */
    this.previewDebounceDelay = 300;

    /** @type {boolean} Fullscreen edit mode active */
    this.isFullscreen = false;

    // ========================================================================
    // MathJax Recovery State
    // ========================================================================

    /** @type {Function|null} Unsubscribe function for MathJax recovery events */
    this.mathJaxRecoveryUnsubscribe = null;

    /** @type {boolean} True while a render is waiting on MathJax/CDN to become ready */
    this.pendingPreviewRender = false;

    /** @type {string|null} MMD content awaiting a successful render */
    this.pendingPreviewContent = null;

    /** @type {number|null} Handle for the CDN-library monitor interval */
    this._cdnMonitorInterval = null;

    /** @type {number|null} Handle for the MathJax-initial-ready monitor interval */
    this._mathJaxMonitorInterval = null;
  }
  /**
   * Initialise the convert mode controller
   * @returns {boolean} True if initialisation successful
   */
  init() {
    if (this.initialised) {
      logDebug("Already initialised");
      return true;
    }

    try {
      this.cacheElements();
      this.attachEventListeners();
      this.attachTextareaListeners();
      this.subscribeToMathJaxRecovery();

      // Y.4-early: attach Speak (Read Aloud) wiring. The returned handle's
      // detach() is intentionally NOT called on mode-exit — speech continues
      // on switch-away by design, and attach runs once per lifetime so a
      // teardown here could not be re-attached. See attachConvertSpeak().
      this._convertSpeakHandle = attachConvertSpeak(this, {
        speakBtn: this.elements.speakBtn,
        saveAudioGroup: this.elements.saveAudioGroup,
        saveAudioBtn: this.elements.saveAudioBtn,
        saveAudioLabel: this.elements.saveAudioLabel,
        saveAudioFormatBtn: this.elements.saveAudioFormatBtn,
        saveAudioFormatLabel: this.elements.saveAudioFormatLabel,
        statusEl: this.elements.editorStatusText,
        panelEl: document.getElementById("convert-preview-rendered-content"),
        flushPendingRender: () => {
          if (this.previewDebounceTimer) {
            clearTimeout(this.previewDebounceTimer);
            this.previewDebounceTimer = null;
            return this.renderPreview(this.currentMMDContent);
          }
          return Promise.resolve();
        },
      });

      this.initialised = true;

      // Always-on edit mode - no toggle needed
      this.isEditMode = true;

      logInfo("MathPixConvertMode initialised successfully");
      return true;
    } catch (error) {
      logError("Initialisation failed:", error);
      return false;
    }
  }

  // ============================================================================
  // MathJax Recovery Handling
  // ============================================================================

  /**
   * Subscribe to MathJax recovery events
   * When MathJax recovers from startup errors, re-render the preview
   * @private
   */
  subscribeToMathJaxRecovery() {
    // Check if MathJax Manager is available
    if (
      !window.mathJaxManager ||
      typeof window.mathJaxManager.onRecovery !== "function"
    ) {
      logDebug(
        "MathJax Manager not available for recovery subscription - will retry",
      );
      // Retry subscription after a delay - mirrors session-restorer pattern
      setTimeout(() => {
        if (
          window.mathJaxManager?.onRecovery &&
          !this.mathJaxRecoveryUnsubscribe
        ) {
          this.subscribeToMathJaxRecovery();
        }
      }, 2000);
      return;
    }

    // Unsubscribe if already subscribed
    if (this.mathJaxRecoveryUnsubscribe) {
      this.mathJaxRecoveryUnsubscribe();
    }

    // Subscribe to recovery events
    this.mathJaxRecoveryUnsubscribe = window.mathJaxManager.onRecovery(
      async (eventData) => {
        logInfo(
          "MathJax recovery notification received in Convert Mode",
          eventData,
        );

        // Only proceed if MathJax is now healthy
        if (eventData.healthy) {
          await this.handleMathJaxRecovery();
        }
      },
    );

    logDebug("Convert Mode subscribed to MathJax recovery events");

    // Also poll for first-time readiness — the recovery callback only fires on
    // state CHANGE, so it won't fire if MathJax or the CDN are still in their
    // initial load when renderPreview() is called.
    this.monitorMathJaxInitialReady();
    this.monitorCDNLibraryReady();
  }

  /**
   * Poll for MathJax Manager to become healthy for the first time.
   * The onRecovery callback only fires on state change, so a renderPreview()
   * call made before MathJax has ever been healthy would otherwise never get
   * a recovery notification. Mirrors session-restorer-init.js:133-199.
   * @private
   */
  monitorMathJaxInitialReady() {
    // Don't double-start
    if (this._mathJaxMonitorInterval) {
      return;
    }

    // Already healthy with pending content? Trigger immediately.
    if (
      window.mathJaxManager?.isHealthy &&
      (this.pendingPreviewRender || this.pendingPreviewContent)
    ) {
      logInfo(
        "MathJax already healthy with pending content - triggering recovery",
      );
      setTimeout(() => this.handleMathJaxRecovery(), 500);
      return;
    }

    let checkCount = 0;
    const maxChecks = 60; // 30 seconds at 500ms

    this._mathJaxMonitorInterval = setInterval(() => {
      checkCount++;

      const mathJaxHealthy = !!window.mathJaxManager?.isHealthy;
      const hasPending =
        this.pendingPreviewRender || !!this.pendingPreviewContent;

      if (mathJaxHealthy && hasPending) {
        clearInterval(this._mathJaxMonitorInterval);
        this._mathJaxMonitorInterval = null;

        logInfo(
          "MathJax healthy AND pending content detected - triggering recovery",
          { checkCount, pendingPreviewRender: this.pendingPreviewRender },
        );

        setTimeout(() => this.handleMathJaxRecovery(), 500);
      } else if (checkCount >= maxChecks) {
        clearInterval(this._mathJaxMonitorInterval);
        this._mathJaxMonitorInterval = null;

        if (!mathJaxHealthy) {
          logWarn(
            "MathJax initial ready monitor timed out - MathJax never became healthy",
          );
        } else {
          logDebug(
            "MathJax initial ready monitor complete - no pending content needed",
          );
        }
      }
    }, 500);

    logDebug("Started monitoring for MathJax initial ready state");
  }

  /**
   * Poll for the mathpix-markdown-it CDN library to become available.
   * Mirrors session-restorer-init.js:205-240.
   * @private
   */
  monitorCDNLibraryReady() {
    if (this._cdnMonitorInterval) {
      return;
    }

    // Already loaded? Nothing to monitor.
    if (
      typeof window.MathpixMarkdownModel !== "undefined" ||
      typeof window.markdownToHTML !== "undefined"
    ) {
      logDebug("CDN library already available - no monitor needed");
      return;
    }

    logDebug("Monitoring for CDN library availability...");

    let checkCount = 0;
    const maxChecks = 30; // 30 seconds at 1000ms

    this._cdnMonitorInterval = setInterval(() => {
      checkCount++;

      const cdnReady =
        typeof window.MathpixMarkdownModel !== "undefined" ||
        typeof window.markdownToHTML !== "undefined";

      if (cdnReady) {
        clearInterval(this._cdnMonitorInterval);
        this._cdnMonitorInterval = null;
        logInfo("CDN library became available - checking for pending render");

        if (this.pendingPreviewRender && this.pendingPreviewContent) {
          this.handleMathJaxRecovery();
        }
      } else if (checkCount >= maxChecks) {
        clearInterval(this._cdnMonitorInterval);
        this._cdnMonitorInterval = null;
        logWarn("CDN library monitor timed out - library may not be loading");
      }
    }, 1000);
  }

  /**
   * Handle MathJax recovery by checking for errors and re-rendering if needed
   * @private
   */
  async handleMathJaxRecovery() {
    // Pick the source content — prefer the pending render (set by renderPreview
    // when deps weren't ready), fall back to the editor's current source.
    const contentToRender =
      this.pendingPreviewContent ||
      (this.currentMMDContent && this.currentMMDContent.trim()
        ? this.currentMMDContent
        : null);

    if (!contentToRender) {
      logDebug("No content to re-render after MathJax recovery");
      return;
    }

    // Check the preview container
    const previewContainer = this.elements.previewRenderedContent;
    if (!previewContainer) {
      logDebug("Preview container not found for MathJax recovery");
      return;
    }

    // Recover when ANY of these are true:
    //   1. MathJax produced error nodes (original trigger)
    //   2. The "Loading preview renderer..." placeholder is still on screen
    //   3. A pending render is flagged (deps weren't ready last time)
    const hasMathErrors = previewContainer.querySelector("mjx-merror") !== null;
    const hasLoadingPlaceholder =
      previewContainer.querySelector(".mmd-preview-loading") !== null;
    const needsRerender =
      hasMathErrors || hasLoadingPlaceholder || this.pendingPreviewRender;

    if (!needsRerender) {
      logDebug(
        "No recovery needed (no errors, no loading placeholder, no pending render)",
      );
      return;
    }

    logInfo("Convert preview recovery triggered", {
      hasMathErrors,
      hasLoadingPlaceholder,
      pendingPreviewRender: this.pendingPreviewRender,
    });

    // Get the MMD Preview system to ensure CDN library is loaded
    const mmdPreview = window.getMathPixMMDPreview?.();
    if (mmdPreview) {
      // Check if CDN library needs loading
      if (!mmdPreview.isReady()) {
        logInfo("CDN library not loaded - retrying after MathJax recovery...");

        // Reset load state to allow retry
        mmdPreview.loadState = mmdPreview.config.LOAD_STATES.IDLE;
        mmdPreview.loadAttempts = 0;
        mmdPreview.loadError = null;

        try {
          await mmdPreview.loadLibrary();
          logInfo("CDN library loaded successfully after MathJax recovery");
        } catch (cdnError) {
          logWarn(
            "CDN library retry failed, will use fallback rendering:",
            cdnError.message,
          );
          // Continue anyway - _doRender will use the fallback path
        }
      }
    }

    // Call _doRender directly (NOT renderPreview) to bypass the readiness
    // gate. If we routed through renderPreview and the gate failed again,
    // it would re-arm pendingPreviewRender and we'd loop.
    try {
      await this._doRender(contentToRender, previewContainer, mmdPreview);
      logInfo("Convert preview re-rendered after MathJax recovery");

      // Announce to screen readers
      this.announceToScreenReader("Mathematical content has been rendered");
    } catch (error) {
      logError(
        "Failed to re-render Convert preview after MathJax recovery:",
        error,
      );
    }
  }

  /**
   * Cache DOM element references
   * @private
   */
  cacheElements() {
    this.elements = {
      // Container
      container: document.getElementById("mathpix-convert-mode-container"),

      // Input method radios
      pasteRadio: document.getElementById("convert-input-paste"),
      uploadRadio: document.getElementById("convert-input-upload"),

      // Input areas
      pasteArea: document.getElementById("convert-paste-area"),
      uploadArea: document.getElementById("convert-upload-area"),
      textarea: document.getElementById("convert-mmd-textarea"),

      // File upload
      dropzone: document.getElementById("convert-file-dropzone"),
      fileInput: document.getElementById("convert-file-input"),
      fileInfo: document.getElementById("convert-file-info"),
      fileName: document.getElementById("convert-file-name"),
      fileSize: document.getElementById("convert-file-size"),

      // Actions
      loadButton: document.getElementById("convert-load-content-btn"),

      // Preview
      previewSection: document.getElementById("convert-mode-preview-section"),
      previewCodeBtn: document.getElementById("convert-preview-code-btn"),
      previewRenderedBtn: document.getElementById(
        "convert-preview-rendered-btn",
      ),
      previewCodePane: document.getElementById("convert-preview-code"),
      previewRenderedPane: document.getElementById("convert-preview-rendered"),
      previewCodeContent: document.getElementById(
        "convert-preview-code-content",
      ),
      previewRenderedContent: document.getElementById(
        "convert-preview-rendered-content",
      ),

      // Phase 6.4: Editor toolbar elements
      editorToolbar: document.getElementById("convert-editor-toolbar"),
      undoBtn: document.getElementById("convert-undo-btn"),
      redoBtn: document.getElementById("convert-redo-btn"),
      downloadMmdBtn: document.getElementById("convert-download-mmd-btn"),
      uploadMmdInput: document.getElementById("convert-upload-mmd-input"),
      editorStatus: document.getElementById("convert-editor-status"),
      editorStatusText: document.getElementById("convert-editor-status-text"),

      // Y.4-early: Speak (Read Aloud) button
      speakBtn: document.getElementById("convert-speak-btn"),

      // Save as MP3/WAV split button, beside Read Aloud
      saveAudioGroup: document.getElementById("convert-save-audio-group"),
      saveAudioBtn: document.getElementById("convert-save-audio"),
      saveAudioLabel: document.getElementById("convert-save-audio-label"),
      saveAudioFormatBtn: document.getElementById("convert-save-audio-format"),
      saveAudioFormatLabel: document.getElementById(
        "convert-save-audio-format-label",
      ),

      // Phase 6.4: Edit overlay elements
      editTextarea: document.getElementById("convert-edit-textarea"),
      fullscreenBtn: document.getElementById("convert-fullscreen-btn"),
    };

    logDebug("Elements cached", Object.keys(this.elements).length);
  }

  /**
   * Attach event listeners
   * @private
   */
  attachEventListeners() {
    // Input method toggle
    this.elements.pasteRadio?.addEventListener("change", () =>
      this.switchInputMethod("paste"),
    );
    this.elements.uploadRadio?.addEventListener("change", () =>
      this.switchInputMethod("upload"),
    );

    // Textarea input monitoring
    this.elements.textarea?.addEventListener("input", () =>
      this.updateLoadButtonState(),
    );

    // File dropzone events
    const dropzone = this.elements.dropzone;
    if (dropzone) {
      dropzone.addEventListener("click", () =>
        this.elements.fileInput?.click(),
      );
      dropzone.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          this.elements.fileInput?.click();
        }
      });
      dropzone.addEventListener("dragover", (e) => this.handleDragOver(e));
      dropzone.addEventListener("dragleave", (e) => this.handleDragLeave(e));
      dropzone.addEventListener("drop", (e) => this.handleDrop(e));
    }

    // File input change
    this.elements.fileInput?.addEventListener("change", (e) =>
      this.handleFileSelect(e),
    );

    logDebug("Event listeners attached");
  }

  /**
   * Attach listeners for always-on textarea editing
   * @private
   */
  attachTextareaListeners() {
    const textarea = this.elements.editTextarea;
    if (!textarea) {
      logWarn("Edit textarea not found for listener attachment");
      return;
    }

    // Live preview on input (debounced)
    // One undo step per typing burst (the pre-burst text is pushed on the first input after a pause)
    textarea.addEventListener("input", () => {
      const UNDO_BURST_PAUSE_MS = this.previewDebounceDelay * 2;
      const now = Date.now();
      if (!this._lastInputAt || now - this._lastInputAt > UNDO_BURST_PAUSE_MS) {
        this.pushUndoState();
      }
      this._lastInputAt = now;
      this.handleTextareaInput();
    });

    // Drag and drop file support
    textarea.addEventListener("dragover", (e) => {
      e.preventDefault();
      e.stopPropagation();
      textarea.classList.add("drag-over");
    });

    textarea.addEventListener("dragleave", (e) => {
      e.preventDefault();
      e.stopPropagation();
      textarea.classList.remove("drag-over");
    });

    textarea.addEventListener("drop", (e) => {
      e.preventDefault();
      e.stopPropagation();
      textarea.classList.remove("drag-over");
      this.handleTextareaDrop(e);
    });

    // Push undo state on blur (when user leaves textarea)
    textarea.addEventListener("blur", () => {
      if (this.currentMMDContent !== textarea.value) {
        this.pushUndoState();
        this.currentMMDContent = textarea.value;
      }
    });

    // Escape leaves fullscreen from the text box or the fullscreen button
    const escapeFullscreen = (e) => {
      if (e.key !== "Escape" || !this.isFullscreen) return;
      this.toggleFullscreen();
      this.elements.fullscreenBtn?.focus();
    };
    textarea.addEventListener("keydown", escapeFullscreen);
    this.elements.fullscreenBtn?.addEventListener("keydown", escapeFullscreen);

    logDebug("Textarea listeners attached");
  }

  /**
   * Handle textarea input with debounced preview update
   * @private
   */
  handleTextareaInput() {
    const textarea = this.elements.editTextarea;
    if (!textarea) return;

    const content = textarea.value;
    this.currentMMDContent = content;

    // Debounce preview updates
    if (this.previewDebounceTimer) {
      clearTimeout(this.previewDebounceTimer);
    }

    this.previewDebounceTimer = setTimeout(() => {
      this.renderPreview(content);
      this.updateExportSectionVisibility();
      this.updateToolbarState();
    }, this.previewDebounceDelay);
  }

  /**
   * Handle file drop on textarea
   * @param {DragEvent} e
   * @private
   */
  async handleTextareaDrop(e) {
    const files = e.dataTransfer?.files;
    if (!files || files.length === 0) return;

    const file = files[0];

    // Validate file type
    const validExtensions = [".mmd", ".md", ".txt"];
    const fileName = file.name.toLowerCase();
    const isValid = validExtensions.some((ext) => fileName.endsWith(ext));

    if (!isValid) {
      this.showNotification("Please drop a .mmd, .md, or .txt file", "error");
      return;
    }

    try {
      const content = await this.readFileContent(file);
      this.filename = this.sanitiseFilename(file.name);
      this.documentName = file.name;

      // Push current state to undo before loading file
      if (this.currentMMDContent) {
        this.pushUndoState();
      }

      // Load content into textarea
      const textarea = this.elements.editTextarea;
      if (textarea) {
        textarea.value = content;
        this.currentMMDContent = content;

        // Parcel 10e: a new file's content must not sit beside the previous
        // document's downloads.
        this.clearConversionResults();

        this.renderPreview(content);
        this.updateExportSectionVisibility();
        this.updateToolbarState();
      }

      this.showNotification(`Loaded: ${file.name}`, "success");
      logInfo("File dropped and loaded:", file.name);
    } catch (error) {
      logError("Failed to load dropped file:", error);
      this.showNotification("Failed to load file", "error");
    }
  }

  /**
   * Update export section visibility based on content
   * @private
   */
  updateExportSectionVisibility() {
    const exportSection = document.getElementById(
      "convert-mode-export-section",
    );
    const hasContent =
      this.currentMMDContent && this.currentMMDContent.trim().length > 0;

    if (exportSection) {
      exportSection.hidden = !hasContent;
    }

    // AP-B3: the Accessible tagged PDF box follows the switch and the sign-in. Silent.
    this._syncAccessiblePdfOption();

    // Also update convert button state
    this.updateConvertButtonState();
  }

  /**
   * Update toolbar button states (download, undo, redo)
   * @private
   */
  updateToolbarState() {
    const hasContent =
      this.currentMMDContent && this.currentMMDContent.trim().length > 0;

    // Download button
    if (this.elements.downloadMmdBtn) {
      this.elements.downloadMmdBtn.disabled = !hasContent;
    }

    // Undo/redo buttons
    this.updateUndoRedoButtons();
  }

  /**
   * Switch between paste and upload input methods
   * @param {string} method - 'paste' or 'upload'
   */
  switchInputMethod(method) {
    const isPaste = method === "paste";

    if (this.elements.pasteArea) {
      this.elements.pasteArea.hidden = !isPaste;
    }
    if (this.elements.uploadArea) {
      this.elements.uploadArea.hidden = isPaste;
    }

    this.updateLoadButtonState();
    logDebug("Input method switched to:", method);
  }

  /**
   * Handle dragover event
   * @param {DragEvent} e
   * @private
   */
  handleDragOver(e) {
    e.preventDefault();
    e.stopPropagation();
    this.elements.dropzone?.classList.add("drag-over");
  }

  /**
   * Handle dragleave event
   * @param {DragEvent} e
   * @private
   */
  handleDragLeave(e) {
    e.preventDefault();
    e.stopPropagation();
    this.elements.dropzone?.classList.remove("drag-over");
  }

  /**
   * Handle file drop
   * @param {DragEvent} e
   * @private
   */
  handleDrop(e) {
    e.preventDefault();
    e.stopPropagation();
    this.elements.dropzone?.classList.remove("drag-over");

    const files = e.dataTransfer?.files;
    if (files && files.length > 0) {
      this.processFile(files[0]);
    }
  }

  /**
   * Handle file input selection
   * @param {Event} e
   * @private
   */
  handleFileSelect(e) {
    const files = e.target?.files;
    if (files && files.length > 0) {
      this.processFile(files[0]);
    }
  }

  /**
   * Process selected file
   * @param {File} file
   * @private
   */
  processFile(file) {
    // Validate file type
    const validExtensions = [".mmd", ".md", ".txt"];
    const fileName = file.name.toLowerCase();
    const isValid = validExtensions.some((ext) => fileName.endsWith(ext));

    if (!isValid) {
      this.showNotification("Please select a .mmd, .md, or .txt file", "error");
      return;
    }

    this.selectedFile = file;
    this.filename = this.sanitiseFilename(file.name);
    this.documentName = file.name;

    // Show file info
    if (this.elements.fileInfo) {
      this.elements.fileInfo.hidden = false;
    }
    if (this.elements.fileName) {
      this.elements.fileName.textContent = file.name;
    }
    if (this.elements.fileSize) {
      this.elements.fileSize.textContent = this.formatFileSize(file.size);
    }

    this.updateLoadButtonState();
    logInfo("File selected:", file.name);
  }

  /**
   * Clear selected file
   */
  clearFile() {
    this.selectedFile = null;

    if (this.elements.fileInput) {
      this.elements.fileInput.value = "";
    }
    if (this.elements.fileInfo) {
      this.elements.fileInfo.hidden = true;
    }

    this.updateLoadButtonState();
    logDebug("File cleared");
  }

  /**
   * Update load button enabled state
   * @private
   */
  updateLoadButtonState() {
    const isPasteMode = this.elements.pasteRadio?.checked;
    let hasContent = false;

    if (isPasteMode) {
      hasContent = (this.elements.textarea?.value?.trim().length || 0) > 0;
    } else {
      hasContent = this.selectedFile !== null;
    }

    if (this.elements.loadButton) {
      this.elements.loadButton.disabled = !hasContent;
    }
  }

  /**
   * Load content from current input and show preview
   * @returns {Promise<boolean>} True if content loaded successfully
   */
  async loadContent() {
    try {
      const isPasteMode = this.elements.pasteRadio?.checked;

      if (isPasteMode) {
        this.currentMMDContent = this.elements.textarea?.value?.trim() || "";
        this.filename = "pasted-content";
        this.documentName = "";
      } else if (this.selectedFile) {
        this.currentMMDContent = await this.readFileContent(this.selectedFile);
        this.filename = this.sanitiseFilename(this.selectedFile.name);
        this.documentName = this.selectedFile.name;
      } else {
        this.showNotification("No content to load", "error");
        return false;
      }

      if (!this.currentMMDContent) {
        this.showNotification("Content is empty", "error");
        return false;
      }

      // Show preview (async - loads library if needed)
      await this.showPreview(this.currentMMDContent);

      // Activate convert section
      this.activateConvertSection();

      this.showNotification("Content loaded successfully", "success");
      logInfo("Content loaded:", this.currentMMDContent.length, "characters");
      return true;
    } catch (error) {
      logError("Failed to load content:", error);
      this.showNotification(
        `Failed to load content: ${error.message}`,
        "error",
      );
      return false;
    }
  }

  /**
   * Read file content as text
   * @param {File} file
   * @returns {Promise<string>}
   * @private
   */
  readFileContent(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => resolve(e.target?.result || "");
      reader.onerror = () => reject(new Error("Failed to read file"));
      reader.readAsText(file, "UTF-8");
    });
  }

  /**
   * Show preview of MMD content (split view - both panes visible)
   * @param {string} content
   * @private
   */
  async showPreview(content) {
    // Show preview section
    if (this.elements.previewSection) {
      this.elements.previewSection.hidden = false;
    }

    // Update code preview (source pane) with syntax highlighting
    const codeElement = this.elements.previewCodeContent?.querySelector("code");
    if (codeElement) {
      codeElement.textContent = content;

      // Apply Prism syntax highlighting if available
      if (window.Prism && typeof Prism.highlightElement === "function") {
        try {
          Prism.highlightElement(codeElement);
          logDebug("Prism syntax highlighting applied");
        } catch (error) {
          logWarn("Prism highlighting failed:", error);
        }
      }
    }

    // Update rendered preview (preview pane - uses MathJax if available)
    await this.renderPreview(content);

    // Announce to screen readers
    this.announceToScreenReader(
      "Preview updated with source and rendered views",
    );
  }

  /**
   * Render MMD content with MathJax
   * @param {string} content
   * @private
   */
  async renderPreview(content) {
    // Re-query the container in case it wasn't cached properly
    const container =
      this.elements.previewRenderedContent ||
      document.getElementById("convert-preview-rendered-content");

    if (!container || !container.isConnected) {
      logWarn("Preview container not found / not connected");
      return;
    }

    // Always retain the latest content so recovery can re-render it later
    this.pendingPreviewContent = content;

    // Readiness gate — both the CDN library and MathJax must be available
    // before we attempt a real render. Otherwise we'd silently produce broken
    // output and never auto-recover when the libraries eventually finish loading.
    const cdnReady =
      typeof window.MathpixMarkdownModel !== "undefined" ||
      typeof window.markdownToHTML !== "undefined";
    const mathJaxReady =
      !!window.MathJaxEnhancementReady &&
      !!window.mathJaxManager?.isHealthy &&
      typeof window.MathJax?.typesetPromise === "function";

    const mmdPreview =
      window.getMathPixMMDPreview?.() ||
      window.getMathPixController?.()?.getMMDPreview?.();
    const libraryReady =
      !!mmdPreview && mmdPreview.isReady?.() && cdnReady && mathJaxReady;

    if (!libraryReady) {
      // Verbatim Resume loading markup (CSS class .mmd-preview-loading already styled)
      container.innerHTML = `
        <div class="mmd-preview-loading">
          <p>Loading preview renderer...</p>
          <p class="mmd-preview-fallback-note">
            <small>Mathematical content will render when the library loads.</small>
          </p>
        </div>
      `;
      this.pendingPreviewRender = true;

      // Y.4-early: tell readiness consumers (e.g. Speak button) the preview
      // is not currently usable.
      container.dispatchEvent(
        new CustomEvent("convert-preview-loading", { bubbles: false }),
      );

      if (window.mathJaxManager?.registerPendingElement) {
        window.mathJaxManager.registerPendingElement(container, {
          source: "convert-mode",
          reason: !cdnReady
            ? "cdn-not-ready"
            : !mathJaxReady
              ? "mathjax-not-ready"
              : "mmd-preview-missing",
          contentLength: content.length,
        });
      }

      logInfo("Convert preview deferred - showing loading state", {
        cdnReady,
        mathJaxReady,
        hasMmdPreview: !!mmdPreview,
      });

      // Ensure monitors are running so we recover as soon as deps arrive.
      // If they've already timed out or never started, this restarts them.
      this.monitorMathJaxInitialReady();
      this.monitorCDNLibraryReady();
      return;
    }

    // Happy path: delegate to the leaf renderer
    await this._doRender(content, container, mmdPreview);
  }

  /**
   * Leaf rendering method. Assumes the caller has already verified that
   * mmdPreview, the CDN library, and MathJax are all ready. Both renderPreview
   * (after its readiness gate) and handleMathJaxRecovery (after explicit
   * loadLibrary) call this directly. Keeps recursion out of the recovery path.
   * @param {string} content
   * @param {HTMLElement} container
   * @param {Object} mmdPreview
   * @private
   */
  async _doRender(content, container, mmdPreview) {
    // Clear any previous MathJax processing
    if (window.MathJax?.typesetClear) {
      try {
        window.MathJax.typesetClear([container]);
      } catch (e) {
        // Ignore clear errors
      }
    }

    if (mmdPreview) {
      try {
        // Now render the content
        const html = mmdPreview.renderToString(content);
        container.innerHTML = html;

        // Stage Y.2a: apply chemistry aria-labels post-render. The
        // mathpix-markdown-it library renders <smiles> as .smiles-inline
        // SVG but does not set role="img" + aria-label — so the Stage X
        // TTS rewriter (which keys on .smiles-inline[role="img"][aria-label])
        // would find nothing and the SVG geometry would bleed into TTS as
        // gibberish. We re-extract SMILES notations from the source MMD
        // (which still contains the <smiles> tags) and delegate to the
        // shared MathPixChemistryUtils helper that the API-result-path
        // (addChemistryAltText) also calls. See tts/docs/mmd-tts-audit.md.
        const chemUtils = window.MathPixChemistryUtils;
        if (
          chemUtils &&
          typeof chemUtils.extractChemistryFromResponse === "function" &&
          typeof chemUtils.applyAriaLabelsToSmilesInline === "function"
        ) {
          try {
            const items = chemUtils.extractChemistryFromResponse({
              text: content,
            });
            if (items.length > 0) {
              chemUtils.applyAriaLabelsToSmilesInline(container, items);
              logDebug("Chemistry aria-labels applied to Convert preview", {
                count: items.length,
              });
            }
          } catch (err) {
            // Non-fatal: TTS will still work for non-chemistry content; the
            // chemistry SVGs just won't have a label. Same posture as the
            // SRE-loader failure path in tts-rewriters.js.
            logWarn("Chemistry aria-label step failed (non-fatal):", err);
          }
        }

        // Trigger MathJax typesetting if available
        if (window.MathJax?.typesetPromise) {
          try {
            await window.MathJax.typesetPromise([container]);
          } catch (mathError) {
            logWarn("MathJax typesetting failed:", mathError);
          }
        }
        logDebug("Preview rendered using MMD preview system");

        // Successful render — clear pending-recovery state
        this.pendingPreviewRender = false;
        this.pendingPreviewContent = null;

        // Y.4-early: announce readiness for downstream consumers (Speak button).
        container.dispatchEvent(
          new CustomEvent("convert-preview-rendered", { bubbles: false }),
        );
        return;
      } catch (error) {
        logWarn("MMD preview system failed, using fallback:", error);
      }
    }

    // Fallback: Basic HTML conversion using placeholder pattern
    let html = content
      // Escape HTML first
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");

    // Preserve display math ($$...$$) - replace with placeholder, then restore
    const displayMathBlocks = [];
    html = html.replace(/\$\$([\s\S]*?)\$\$/g, (match, p1) => {
      const index = displayMathBlocks.length;
      displayMathBlocks.push(p1);
      return `%%DISPLAY_MATH_${index}%%`;
    });

    // Preserve inline math ($...$) - replace with placeholder, then restore
    const inlineMathBlocks = [];
    html = html.replace(/\$([^\$\n]+?)\$/g, (match, p1) => {
      const index = inlineMathBlocks.length;
      inlineMathBlocks.push(p1);
      return `%%INLINE_MATH_${index}%%`;
    });

    // Convert line breaks
    html = html.replace(/\n\n+/g, "</p><p>").replace(/\n/g, "<br>");

    // Restore math blocks with proper delimiters
    displayMathBlocks.forEach((mathContent, index) => {
      html = html.replace(
        `%%DISPLAY_MATH_${index}%%`,
        `<div class="math-display">$$${mathContent}$$</div>`,
      );
    });

    inlineMathBlocks.forEach((mathContent, index) => {
      html = html.replace(
        `%%INLINE_MATH_${index}%%`,
        `<span class="math-inline">$${mathContent}$</span>`,
      );
    });

    html = `<p>${html}</p>`;
    container.innerHTML = html;

    // Trigger MathJax typesetting if available
    if (window.MathJax?.typesetPromise && container.isConnected) {
      try {
        // Clear previous math before re-typesetting
        if (window.MathJax.typesetClear) {
          window.MathJax.typesetClear([container]);
        }
        await window.MathJax.typesetPromise([container]);
        logDebug("MathJax typesetting complete (fallback)");
      } catch (error) {
        logWarn("MathJax typesetting failed:", error);
      }
    }

    // Fallback rendered something — clear pending-recovery state
    this.pendingPreviewRender = false;
    this.pendingPreviewContent = null;

    // Y.4-early: announce readiness for downstream consumers (Speak button).
    // Fallback path is still a valid TTS target; rewriters cope with whatever
    // MathJax was able to typeset.
    container.dispatchEvent(
      new CustomEvent("convert-preview-rendered", { bubbles: false }),
    );
  }

  /**
   * Switch preview mode (legacy - kept for backwards compatibility)
   * In split view mode, both panes are always visible
   * @param {string} mode - 'code' or 'rendered' (ignored in split view)
   * @deprecated Split view shows both panes simultaneously
   */
  switchPreviewMode(mode) {
    // In split view, both panes are always visible
    // This method is kept for backwards compatibility only
    logDebug("switchPreviewMode called (no-op in split view):", mode);
  }

  /**
   * Copy source MMD content to clipboard
   * @returns {Promise<boolean>} True if copy succeeded
   */
  async copySourceToClipboard() {
    if (!this.currentMMDContent) {
      this.showNotification("No content to copy", "warning");
      return false;
    }

    try {
      await navigator.clipboard.writeText(this.currentMMDContent);
      this.showNotification("Source code copied to clipboard.", "success");
      logDebug("Source content copied to clipboard");
      return true;
    } catch (error) {
      logError("Failed to copy to clipboard:", error);
      this.showNotification("Failed to copy to clipboard", "error");
      return false;
    }
  }

  /**
   * Announce message to screen readers
   * @param {string} message
   * @private
   */
  announceToScreenReader(message) {
    const statusEl = document.getElementById("convert-mode-status");
    if (statusEl) {
      statusEl.textContent = message;
      // Clear after announcement
      setTimeout(() => {
        if (statusEl.textContent === message) {
          statusEl.textContent = "";
        }
      }, 1000);
    }
  }

  /**
   * Update a progress item's status
   * @param {string} format - The format identifier (e.g., 'html', 'mmd.zip')
   * @param {string} status - Status: 'pending', 'processing', 'downloading', 'completed', 'error'
   * @param {string} statusText - Text to display in status element
   * @private
   */
  updateProgressItem(format, status, statusText) {
    const itemId = `convert-progress-${format.replace(/\./g, "-")}`;
    const progressItem = document.getElementById(itemId);

    if (!progressItem) {
      logWarn(`Progress item not found: ${itemId}`);
      return;
    }

    // Update data-status attribute (used by CSS for animations)
    progressItem.setAttribute("data-status", status);

    // Update the icon based on status
    const iconEl = progressItem.querySelector(".mathpix-progress-icon");
    if (iconEl) {
      const iconMap = {
        pending: "hourglass",
        processing: "refresh",
        downloading: "download",
        completed: "checkCircle",
        error: "error",
      };
      const iconName = iconMap[status] || "hourglass";
      iconEl.setAttribute("data-icon", iconName);

      // Populate the SVG icon
      if (typeof IconLibrary !== "undefined") {
        IconLibrary.populateIcons();
      }
    }

    // Update status text
    const statusEl = progressItem.querySelector(".mathpix-progress-status");
    if (statusEl) {
      statusEl.textContent = statusText;
    }

    // Add/remove complete class for styling
    if (status === "completed") {
      progressItem.classList.add("complete");
    } else if (status === "error") {
      progressItem.classList.add("error");
      progressItem.classList.remove("complete");
    } else {
      progressItem.classList.remove("complete", "error");
    }

    logDebug(`Progress item ${format} updated: ${status} - ${statusText}`);
  }

  /**
   * Activate the standalone Convert UI section with our content
   * @private
   */
  activateConvertSection() {
    logDebug("Activating standalone convert section...");

    // Show the standalone export section (inside convert mode container)
    const exportSection = document.getElementById(
      "convert-mode-export-section",
    );
    if (exportSection) {
      exportSection.hidden = false;
      logDebug("Standalone export section shown");
    } else {
      logWarn("Standalone export section not found");
    }

    // AP-B3: the export section is now shown, so the Accessible tagged PDF box is set from the switch and sign-in.
    this._syncAccessiblePdfOption();

    // Phase 6.4: Show editor toolbar
    this.showEditorToolbar();

    // Update convert button state
    this.updateConvertButtonState();

    logInfo(
      "Standalone convert section activated with filename:",
      this.filename,
    );
  }

  /**
   * Show the convert mode container
   */
  show() {
    if (!this.initialised) {
      this.init();
    }

    if (this.elements.container) {
      this.elements.container.style.display = "block";
    }

    // Parcel 10h: focus stays on the mode radio the person chose, as in the
    // other modes, so the arrow keys keep moving through the group. Tab
    // reaches the editor.

    // Update visibility based on any existing content
    this.updateExportSectionVisibility();
    this.updateToolbarState();

    logDebug("Convert mode shown");
  }

  /**
   * Hide the convert mode container
   */
  hide() {
    if (this.elements.container) {
      this.elements.container.style.display = "none";
    }

    // Hide the standalone export section
    const exportSection = document.getElementById(
      "convert-mode-export-section",
    );
    if (exportSection) {
      exportSection.hidden = true;
    }

    // Parcel 10g: the links are not revoked here, so they still work on
    // return. reset(), clearConversionResults() and showDownloads() revoke
    // them whenever they are replaced.

    logDebug("Convert mode hidden");
  }

  /**
   * Reset the convert mode to initial state
   * @param {boolean} showNotification - Whether to show a notification (default: true)
   */
  reset(showNotification = true) {
    // Unsubscribe from MathJax recovery events
    if (this.mathJaxRecoveryUnsubscribe) {
      this.mathJaxRecoveryUnsubscribe();
      this.mathJaxRecoveryUnsubscribe = null;
    }

    // Clean up blob URLs first to prevent memory leaks
    this.revokeDownloadUrls();

    // Parcel O-04: a run still going belongs to the document being cleared.
    if (this._abandonRun())
      logInfo("Conversion abandoned: its document was cleared or replaced");

    // Reset state
    this.currentMMDContent = "";
    this.filename = "converted-document";
    this.documentName = "";
    this.selectedFile = null;
    this.isConverting = false;
    this.completedDownloads = new Map();

    // Clear edit textarea
    if (this.elements.editTextarea) {
      this.elements.editTextarea.value = "";
    }

    // Clear rendered preview
    if (this.elements.previewRenderedContent) {
      this.elements.previewRenderedContent.innerHTML = "";
    }

    // Clear undo/redo stacks
    this.undoStack = [];
    this.redoStack = [];
    this.updateUndoRedoButtons();

    // Hide export section (standalone convert mode)
    const exportSection = document.getElementById(
      "convert-mode-export-section",
    );
    if (exportSection) {
      exportSection.hidden = true;
    }

    // Reset format checkboxes
    const formatCheckboxes = document.querySelectorAll(
      'input[name="convert-mode-format"]',
    );
    formatCheckboxes.forEach((cb) => {
      cb.checked = false;
    });

    // Reset select all checkbox
    const selectAll = document.getElementById("convert-mode-select-all");
    if (selectAll) {
      selectAll.checked = false;
      selectAll.indeterminate = false;
    }

    // Hide progress, downloads, and errors sections
    const progressSection = document.getElementById("convert-mode-progress");
    const downloadsSection = document.getElementById("convert-mode-downloads");
    const errorsSection = document.getElementById("convert-mode-errors");

    if (progressSection) progressSection.hidden = true;
    if (downloadsSection) downloadsSection.hidden = true;
    if (errorsSection) errorsSection.hidden = true;

    // Clear progress and downloads lists
    const progressList = document.getElementById("convert-mode-progress-list");
    const downloadsList = document.getElementById(
      "convert-mode-downloads-list",
    );
    const errorsList = document.getElementById("convert-mode-errors-list");

    if (progressList) progressList.innerHTML = "";
    if (downloadsList) downloadsList.innerHTML = "";
    if (errorsList) errorsList.innerHTML = "";
    window.MathPixExportGroups?.refresh(); // MS-4: the boxes were unticked above

    // Reset buttons
    const convertBtn = document.getElementById("convert-mode-convert-btn");
    const cancelBtn = document.getElementById("convert-mode-cancel-btn");

    if (convertBtn) convertBtn.disabled = true;
    if (cancelBtn) cancelBtn.hidden = true;

    // Reset to paste mode
    if (this.elements.pasteRadio) {
      this.elements.pasteRadio.checked = true;
      this.switchInputMethod("paste");
    }

    this.updateLoadButtonState();

    if (showNotification) {
      this.showNotification(
        "Convert mode cleared and ready for new content",
        "info",
      );
    }

    logInfo("Convert mode reset to initial state");
  }

  /**
   * Clear the previous document's converted files, progress rows and errors
   * when new content is loaded from a file (parcel 10e). Unlike reset(), this
   * keeps the editor, the undo history, the filename and the ticked formats,
   * and it leaves a conversion in flight alone.
   * @private
   */
  clearConversionResults() {
    // Parcel O-04: new content replaces the document a running conversion
    // belongs to, so that run is abandoned rather than left to deliver here.
    if (this._abandonRun())
      logInfo("Conversion abandoned: its document was cleared or replaced");

    this.revokeDownloadUrls();
    this.completedDownloads = new Map();

    ["convert-mode-progress", "convert-mode-downloads", "convert-mode-errors"]
      .map((id) => document.getElementById(id))
      .forEach((section) => {
        if (section) section.hidden = true;
      });

    [
      "convert-mode-progress-list",
      "convert-mode-downloads-list",
      "convert-mode-errors-list",
    ]
      .map((id) => document.getElementById(id))
      .forEach((list) => {
        if (list) list.innerHTML = "";
      });

    logInfo("Convert mode results cleared for new content");
  }

  /**
   * Sanitise filename for safe use
   * @param {string} filename
   * @returns {string}
   * @private
   */
  sanitiseFilename(filename) {
    if (!filename || typeof filename !== "string") return "converted-document";

    let baseName = filename.replace(/\.[^/.]+$/, "");
    baseName = baseName
      .replace(/[<>:"/\\|?*]/g, "-")
      .replace(/\s+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-+|-+$/g, "");

    return baseName || "converted-document";
  }

  /**
   * Format file size for display
   * @param {number} bytes
   * @returns {string}
   * @private
   */
  formatFileSize(bytes) {
    if (bytes === 0) return "0 Bytes";
    const k = 1024;
    const sizes = ["Bytes", "KB", "MB", "GB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
  }

  /**
   * Show notification using existing system
   * @param {string} message
   * @param {string} type - 'success', 'error', 'info', 'warning'
   * @private
   */
  showNotification(message, type) {
    // Try universal notification system first
    if (type === "success" && window.notifySuccess) {
      window.notifySuccess(message);
    } else if (type === "error" && window.notifyError) {
      window.notifyError(message);
    } else if (type === "warning" && window.notifyWarning) {
      window.notifyWarning(message);
    } else if (type === "info" && window.notifyInfo) {
      window.notifyInfo(message);
    } else {
      // Fallback to console
      console.log(`[ConvertMode ${type}]`, message);

      // SAFETY NET. With the universal notification module absent, nothing above
      // spoke, so announce here — this restores the announcement net for EVERY
      // caller of showNotification, not only the sites whose own announcer call
      // was removed on 18 August 2026. It cannot double: the branches above are
      // else-if arms of one chain, so this branch runs only when none of them did.
      this.announceToScreenReader(message);
    }
  }

  /**
   * Get current state for debugging
   * @returns {Object}
   */
  getState() {
    return {
      initialised: this.initialised,
      hasContent: this.currentMMDContent.length > 0,
      contentLength: this.currentMMDContent.length,
      filename: this.filename,
      hasSelectedFile: this.selectedFile !== null,
      inputMethod: this.elements.pasteRadio?.checked ? "paste" : "upload",
      isConverting: this.isConverting,
      selectedFormats: this.getSelectedFormats(),
    };
  }

  // ============================================================================
  // Standalone Conversion Methods
  // ============================================================================

  /**
   * Get selected formats from checkboxes
   * @returns {string[]}
   */
  getSelectedFormats() {
    const checkboxes = document.querySelectorAll(
      'input[name="convert-mode-format"]:checked',
    );
    // AP-B3: a hidden Accessible tagged PDF box is never a selection.
    return Array.from(checkboxes)
      .filter((cb) => !isHiddenAccessiblePdfBox(cb))
      .map((cb) => cb.value);
  }

  /**
   * Update convert button enabled state based on format selection
   */
  updateConvertButtonState() {
    window.MathPixExportGroups?.refresh();
    // Parcel 10j: a tick during a conversion must not re-enable (or
    // natively disable) the held button; the end of the run decides.
    if (this.isConverting) return;

    const convertBtn = document.getElementById("convert-mode-convert-btn");
    const selectedFormats = this.getSelectedFormats();

    if (convertBtn) {
      convertBtn.disabled =
        selectedFormats.length === 0 || !this.currentMMDContent;
    }
  }

  /**
   * Toggle select all checkbox
   * @param {HTMLInputElement} selectAllCheckbox
   */
  toggleSelectAll(selectAllCheckbox) {
    const checkboxes = document.querySelectorAll(
      'input[name="convert-mode-format"]',
    );
    checkboxes.forEach((cb) => {
      // AP-B3: a hidden Accessible tagged PDF box is not a member of "all".
      if (isHiddenAccessiblePdfBox(cb)) return;
      cb.checked = selectAllCheckbox.checked;
    });
    this.updateConvertButtonState();
  }

  /**
   * Update select all checkbox state based on individual selections
   */
  updateSelectAllState() {
    const selectAll = document.getElementById("convert-mode-select-all");
    // AP-B3: a hidden Accessible tagged PDF box is not a member of "all".
    const checkboxes = Array.from(
      document.querySelectorAll('input[name="convert-mode-format"]'),
    ).filter((cb) => !isHiddenAccessiblePdfBox(cb));
    const allChecked = Array.from(checkboxes).every((cb) => cb.checked);
    const someChecked = Array.from(checkboxes).some((cb) => cb.checked);

    if (selectAll) {
      selectAll.checked = allChecked;
      selectAll.indeterminate = someChecked && !allChecked;
    }
    this.updateConvertButtonState();
  }

  // ============================================================================
  // Accessible tagged PDF (AP-B3)
  // ============================================================================

  /**
   * AP-B3: the box is shown only when the switch is on AND the person is signed in. Whenever it is hidden,
   * or has just been shown again, it is unticked, so a hidden box (or a Select All that reached it) can
   * never send. Silent: nothing here writes to a live region. Never calls EntraAuth.init(). With the switch
   * off this does nothing but keep the wrapper hidden.
   * @returns {boolean} true when the visibility changed
   * @private
   */
  _syncAccessiblePdfOption() {
    const box = document.getElementById("convert-mode-format-accessiblepdf");
    const wrapper = box?.closest(`#${ACCESSIBLE_PDF_WRAPPER_ID}`);
    if (!box || !wrapper) return false;

    const switchOn =
      window.MATHPIX_CONFIG?.MMD_PREVIEW?.isAccessiblePdfOn?.() === true;
    const module = window.MathPixAccessiblePdf;
    const signedIn = switchOn && module?.isAvailable?.() === true;

    // One listener for the page's life, added only once the switch is on. The remover is kept.
    if (switchOn && !this._accessiblePdfUnsubscribe && module?.onAvailabilityChange) {
      this._accessiblePdfUnsubscribe = module.onAvailabilityChange(() => {
        this._syncAccessiblePdfOption();
      });
    }

    const changed = window.MathPixExportGroups.setTaggedState(wrapper, box, { switchOn, signedIn });
    window.MathPixExportGroups.refresh();
    if (!changed) return false;

    this.updateSelectAllState();
    return true;
  }

  /**
   * AP-B3: every picture in some MMD (Markdown and \includegraphics) with its alt and address.
   * @param {string} mmd
   * @returns {Array<{alt:string, address:string}>}
   * @private
   */
  _listAccessiblePdfPictures(mmd) {
    const text = String(mmd ?? "");
    const found = [];
    for (const match of text.matchAll(MARKDOWN_PICTURE_PATTERN)) {
      found.push({ alt: match[1], address: match[2] });
    }
    for (const match of text.matchAll(LATEX_PICTURE_PATTERN)) {
      const alt = LATEX_ALT_OPTION_PATTERN.exec(match[1] || "");
      found.push({ alt: alt ? alt[1] : "", address: match[2] });
    }
    return found;
  }

  /**
   * AP-B3: how many pictures, and how many bytes of main text, a converter's tex.zip holds. The PDF service
   * takes at most so many files and so large a .tex (LatexPdfConfig LIMITS), and is asked before anything is sent.
   * @param {Blob} zipBlob
   * @returns {Promise<{pictureCount:number, texBytes:number}>}
   * @private
   */
  async _inspectAccessiblePdfZip(zipBlob) {
    const zip = await window.JSZip.loadAsync(zipBlob);
    const extensions = window.LatexPdfConfig?.CONFIG?.IMAGE_EXTENSIONS || [];
    let pictureCount = 0;
    let texBytes = 0;
    for (const name of Object.keys(zip.files)) {
      if (zip.files[name].dir) continue;
      const extension = (/\.([^./\\]+)$/.exec(name) || [])[1]?.toLowerCase() || "";
      if (extensions.includes(extension)) pictureCount += 1;
      if (extension !== "tex") continue;
      const bytes = await zip.files[name].async("uint8array");
      texBytes = Math.max(texBytes, bytes.length);
    }
    return { pictureCount, texBytes };
  }

  /**
   * AP-B3: the closing line of a run. A warning that a person has to read stays until dismissed
   * ({ duration: 0 }, AGENTS.md § Notifications); it replaces showNotification for this one line, never
   * adds to it. Used only for the accessible PDF's warning, so every other line goes the way it always did.
   * @param {string} message
   * @param {"success"|"error"|"warning"|"info"} type
   * @private
   */
  _showRunLine(message, type) {
    if (type === "warning" && typeof window.notifyWarning === "function") {
      window.notifyWarning(message, { duration: 0 });
      return;
    }
    this.showNotification(message, type);
  }

  /**
   * AP-B3: the Accessible tagged PDF, the second group of a run, after the API part. Its own converter request
   * for tex.zip (the returned zip is never a download of its own), a check of the PDF service's limits, then the
   * LaTeX PDF tool's build. Pictures must already be stored in the text. Records its outcome for the run's one
   * closing line; never throws; never speaks (the tail does).
   * @param {Object} apiClient - the Convert API client
   * @param {function(string):boolean} isCurrentRun
   * @returns {Promise<string>} the sentence for a refusal or failure, or "" when the PDF is a result
   * @private
   */
  async _runAccessiblePdfFormat(apiClient, isCurrentRun) {
    const module = window.MathPixAccessiblePdf;
    const words = module?.WORDS;

    // A refusal or a failure: the row says so, and the sentence joins the failure lines like an API failure.
    const stop = (sentence, details = []) => {
      if (!isCurrentRun()) return "";
      this.updateProgressItem(ACCESSIBLE_PDF_FORMAT, "error", sentence);
      this._accessiblePdfDetails = details.slice();
      return sentence;
    };

    if (!module || !words || !window.LatexPdfTexZip || !window.JSZip) {
      return stop(words?.unknownReason || "The PDF could not be built.");
    }

    try {
      // 1. Pictures must be embedded. A document with no pictures is not refused.
      const pictures = this._listAccessiblePdfPictures(this.currentMMDContent);
      if (pictures.some((p) => !EMBEDDED_ADDRESS_PATTERN.test(p.address))) {
        return stop(words.notEmbedded);
      }

      this.updateProgressItem(ACCESSIBLE_PDF_FORMAT, "processing", "Converting...");

      // 2. Its own payload: the bracket-safe alts, on this copy only. The API formats got the text unchanged.
      const sentMMD = module.safeAlt(this.currentMMDContent);
      const undescribedCount = this._listAccessiblePdfPictures(sentMMD).filter(
        (p) => p.alt.trim() === "",
      ).length;
      const validation = apiClient.validateMMD(sentMMD);
      if (!validation.valid) return stop(validation.error);

      // 3. Its own converter request for tex.zip, through the same client.
      let ownError = "";
      const results = await apiClient.convertAndDownload(sentMMD, ["tex.zip"], {
        onStart: (conversionId) => {
          if (!isCurrentRun()) {
            apiClient.cancelConversion(conversionId);
            return;
          }
          this.activeConversionId = conversionId;
        },
        onComplete: (completion) => {
          ownError = completion?.errors?.["tex.zip"] || "";
        },
      });
      if (!isCurrentRun()) return "";
      const zip = results instanceof Map ? results.get("tex.zip") : null;
      if (!zip) {
        const failed = module.describeOutcome({ ok: false, reason: "bad-zip" });
        return stop(failed.clause, ownError ? [ownError] : []);
      }

      // 4. The PDF service's limits, asked before anything is sent to it.
      const refusal = module.preflight(await this._inspectAccessiblePdfZip(zip));
      if (!isCurrentRun()) return "";
      if (refusal) return stop(refusal.message);

      // 5. The build. From here a request is on its way to the PDF service, so Cancel must stop it.
      this._accessiblePdfBuildSent = true;
      this.updateProgressItem(ACCESSIBLE_PDF_FORMAT, "processing", "Building...");
      const result = await window.LatexPdfTexZip.buildFromTexZip(zip, {
        title: module.titleFor({ filename: this.filename, mmd: this.currentMMDContent }),
        descriptions: {},
        hooks: {
          shouldStop: () => !isCurrentRun(),
          onBusy: ({ attempt, seconds, maxAttempts }) =>
            this.updateProgressItem(
              ACCESSIBLE_PDF_FORMAT,
              "processing",
              `The PDF service is busy. Trying again in ${seconds} ${seconds === 1 ? "second" : "seconds"} (try ${attempt} of ${maxAttempts}).`,
            ),
        },
      });
      if (!isCurrentRun()) return "";

      // 6. Passed or warned: the PDF is a result. Anything else stops here with its sentence.
      const outcome = module.describeOutcome(result, { undescribedCount });
      const pdf = result && result.ok ? result.pdf : null;
      if (outcome.level === "error" || !pdf?.base64) {
        const failed =
          outcome.level === "error"
            ? outcome
            : module.describeOutcome({ ok: false, reason: "build-failed" });
        return stop(failed.clause, failed.details);
      }
      this.completedDownloads.set(ACCESSIBLE_PDF_FORMAT, {
        blob: window.LatexPdfUtils.base64ToBlob(pdf.base64, pdf.mediaType || "application/pdf"),
        filename: `${this.filename}${this.getFileExtension(ACCESSIBLE_PDF_FORMAT)}`,
        format: ACCESSIBLE_PDF_FORMAT,
      });
      this.updateProgressItem(ACCESSIBLE_PDF_FORMAT, "completed", "Complete");
      this._accessiblePdfOutcome = outcome;
      // AP-B5: a failed check still gives the PDF, so its failed-rule details sit in the results list, never spoken.
      if (result.validation && result.validation.status === "FAILED") {
        this._accessiblePdfDetails = (outcome.details || []).slice();
      }
      return "";
    } catch (error) {
      logError("Accessible tagged PDF failed", error);
      return stop(words.unknownReason);
    }
  }

  /**
   * OF-1: hands the converter's PowerPoint file to the same step Resume Session uses. There is no
   * picture registry here, so descriptions come from the text's own markup.
   * @param {string} sentMMD - the text posted to the converter
   * @param {Function} isCurrentRun - an abandoned run stores nothing
   * @returns {Promise<string>} the clause for the run line, or ""
   */
  async _mendConvertedDeck(sentMMD, isCurrentRun) {
    const titlesClause = " PowerPoint slide titles could not be set.";
    if (!window.MathPixPptxMend) {
      logWarn("PowerPoint step not loaded, file delivered as received");
      return titlesClause;
    }
    const deck = this.completedDownloads.get("pptx");
    const result = await window.MathPixPptxMend.mend(deck.blob, {
      bodyMmd: sentMMD,
      sourceMmd: sentMMD,
      documentName: this.documentName,
    });
    if (!isCurrentRun()) return "";
    this.completedDownloads.set("pptx", { ...deck, blob: result.blob });
    if (result.failed) return " PowerPoint alt text could not be set.";
    if (result.partial) return " Some PowerPoint alt text could not be set.";
    return result.report.problems.length ? titlesClause : "";
  }

  /**
   * Start conversion process
   */
  async startConversion() {
    // Parcel 10j: one conversion at a time.
    if (this.isConverting) {
      logDebug("Conversion already running; second start refused");
      return;
    }

    const selectedFormats = this.getSelectedFormats();

    if (selectedFormats.length === 0) {
      this.showNotification("Please select at least one format", "error");
      return;
    }

    if (!this.currentMMDContent) {
      this.showNotification("No content to convert", "error");
      return;
    }

    // Get the Convert API Client
    const apiClient = window.getMathPixConvertClient?.();
    if (!apiClient) {
      this.showNotification("Convert API not available", "error");
      logError("Convert API Client not available");
      return;
    }

    this.isConverting = true;
    this.completedDownloads = new Map();
    // Parcel 10l: Cancel needs the id, and may come before it exists.
    this.activeConversionId = null;
    // Parcel O-04: this run's token; an abandoned run finds it out of date.
    this._runToken = (this._runToken || 0) + 1;
    const runToken = this._runToken;
    const isCurrentRun = () => this._runToken === runToken;

    // AP-B3: accessible.pdf is not a Convert API format. The API part carries every other selected format
    // exactly as before; the accessible group runs after it, from its own tex.zip request.
    const accessibleSelected = selectedFormats.includes(ACCESSIBLE_PDF_FORMAT);
    const apiFormats = selectedFormats
      .filter((format) => format !== ACCESSIBLE_PDF_FORMAT)
      .sort((a, b) => sendRank(a) - sendRank(b));
    this._accessiblePdfOutcome = null;
    this._accessiblePdfDetails = [];
    this._accessiblePdfBuildSent = false;

    // Update UI
    const convertBtn = document.getElementById("convert-mode-convert-btn");
    const cancelBtn = document.getElementById("convert-mode-cancel-btn");
    const progressSection = document.getElementById("convert-mode-progress");
    const progressList = document.getElementById("convert-mode-progress-list");
    const downloadsSection = document.getElementById("convert-mode-downloads");
    const errorsSection = document.getElementById("convert-mode-errors");

    // Parcel 10j: hold Convert Selected busy rather than disabling it.
    // Native disabled blurs the focused button and drops focus to <body>.
    let convertHold = null;
    const busy = window.BusyControl;
    if (convertBtn && busy && typeof busy.hold === "function") {
      convertHold = busy.hold(convertBtn);
    } else if (convertBtn) {
      logWarn(
        "BusyControl is not loaded — disabling Convert Selected natively, which drops focus",
      );
      convertBtn.disabled = true;
    }
    this._runHold = convertHold; // Parcel O-04: abandonRun releases it
    if (cancelBtn) cancelBtn.hidden = false;
    if (progressSection) progressSection.hidden = false;
    if (downloadsSection) downloadsSection.hidden = true;
    if (errorsSection) errorsSection.hidden = true;

    // Create progress items using mathpix classes
    if (progressList) {
      progressList.innerHTML = selectedFormats
        .map(
          (format) => `
    <div class="mathpix-progress-item" id="convert-progress-${format.replace(
      /\./g,
      "-",
    )}" data-format="${format}" data-status="pending">
      <span class="mathpix-progress-icon" aria-hidden="true" data-icon="hourglass"></span>
      <span class="mathpix-progress-label">${this.getFormatDisplayName(
        format,
      )}</span>
      <span class="mathpix-progress-status">Waiting...</span>
    </div>
  `,
        )
        .join("");

      // Populate the SVG icons
      if (typeof IconLibrary !== "undefined") {
        IconLibrary.populateIcons();
      }
    }
    logInfo("Starting conversion for formats:", selectedFormats);

    // AP-B3: one info line at the start, only when the Accessible tagged PDF is ticked.
    if (accessibleSelected) {
      this.showNotification(
        window.MathPixAccessiblePdf?.WORDS?.runStart ||
          "Building the Accessible tagged PDF.",
        "info",
      );
    }

    // Parcel O-02: MathPix's reason for each failed format, filled by onComplete
    let formatErrors = {};
    // WD-4 (WD-D3): the client's Word headings outcome, filled by onComplete
    let docxHeadingsFailed = false;
    let docxDetailsFailed = false; // OF-1
    // OF-1: the text this run sends, kept for the PowerPoint step whatever is typed meanwhile.
    const sentMMD = this.currentMMDContent;
    let needsAccount = false; // MS-4
    window.MathPixExportGroups?.setAccountHelp("convert-mode-errors", false);

    try {
      // Convert all formats in one API call (more efficient)
      // AP-B3: with only the accessible box ticked there are no API formats, so no API call is made.
      const results = apiFormats.length === 0 ? new Map() : await apiClient.convertAndDownload(
        sentMMD,
        apiFormats, // Pass array of formats
        {
          documentName: this.documentName, // WX-1: as the page shows it
          onStart: (conversionId) => {
            logDebug("Conversion started:", conversionId);
            // Parcel O-04: abandoned before its id existed; stop it now.
            if (!isCurrentRun()) {
              apiClient.cancelConversion(conversionId);
              return;
            }
            // Parcel 10l: remember the id so Cancel can stop the polling.
            this.activeConversionId = conversionId;
            // Mark all as processing
            apiFormats.forEach((format) => {
              this.updateProgressItem(format, "processing", "Processing...");
            });
          },
          onProgress: (status) => {
            logDebug("Conversion progress:", status);
            if (!isCurrentRun()) return; // Parcel O-04
            // Update progress for completed formats
            if (status.completed) {
              status.completed.forEach((format) => {
                this.updateProgressItem(
                  format,
                  "downloading",
                  "Downloading...",
                );
              });
            }
          },
          onFormatComplete: (format, blob) => {
            logDebug("Format complete:", format);
            if (!isCurrentRun()) return; // Parcel O-04
            this.updateProgressItem(format, "completed", "Complete");

            // Store result
            const downloadFilename = `${this.filename}${this.getFileExtension(
              format,
            )}`;
            this.completedDownloads.set(format, {
              blob: blob,
              filename: downloadFilename,
              format: format,
            });
          },
          // Parcel O-02: say which format failed and why, in its own row
          onComplete: (completionResult) => {
            if (!isCurrentRun()) return; // Parcel O-04
            formatErrors = completionResult.errors || {};
            docxHeadingsFailed = Boolean(
              completionResult.docx && completionResult.docx.failed,
            );
            docxDetailsFailed = Boolean(completionResult.docx?.detailsFailed); // OF-1
            (completionResult.failed || []).forEach((format) => {
              this.updateProgressItem(
                format,
                "error",
                `Failed: ${formatErrors[format] || "Unknown error"}`,
              );
            });
          },
          onError: (error) => {
            logError("Conversion error:", error);
            if (!isCurrentRun()) return; // Parcel O-04
            // If error contains format info, update that specific item
            if (error.format) {
              this.updateProgressItem(
                error.format,
                "error",
                `Error: ${error.message || "Failed"}`,
              );
            }
          },
        },
      );

      logInfo("Conversion complete, results:", results.size);

      // Parcel O-04: an abandoned run stores, shows and says nothing.
      if (!isCurrentRun()) return;

      // Handle any formats that completed but weren't caught by onFormatComplete
      results.forEach((blob, format) => {
        if (!this.completedDownloads.has(format)) {
          const downloadFilename = `${this.filename}${this.getFileExtension(
            format,
          )}`;
          this.completedDownloads.set(format, {
            blob: blob,
            filename: downloadFilename,
            format: format,
          });
        }
      });
    } catch (error) {
      logError("Conversion failed:", error);
      if (!isCurrentRun()) return; // Parcel O-04

      // MS-4: no working account details: say what to do, with a way there.
      needsAccount = Boolean(window.MathPixExportGroups?.isAccountError(error));
      const reason = needsAccount ? window.MathPixExportGroups.ACCOUNT_SENTENCE : error.message;
      if (needsAccount) {
        apiFormats.forEach((format) => {
          if (!this.completedDownloads.has(format)) formatErrors[format] = reason;
        });
      }

      // Mark all incomplete formats as failed (a Cancel returned above: Parcel T-64)
      apiFormats.forEach((format) => {
        if (!this.completedDownloads.has(format)) {
          const progressItem = document.getElementById(
            `convert-progress-${format.replace(/\./g, "-")}`,
          );
          const statusEl = progressItem?.querySelector(".mathpix-progress-status");
          if (statusEl) statusEl.textContent = `Failed: ${reason}`;
          if (progressItem) progressItem.classList.add("error");
        }
      });
    }

    // OF-1: the converter's PowerPoint file gets its titles and the descriptions the text holds.
    let pptxClause = "";
    if (this.completedDownloads.has("pptx") && isCurrentRun()) {
      pptxClause = await this._mendConvertedDeck(sentMMD, isCurrentRun);
      if (!isCurrentRun()) return; // Parcel O-04
    }

    // AP-B3: the accessible group, after the API part and only if the run is still current (O-04).
    if (accessibleSelected && isCurrentRun()) {
      const refusal = await this._runAccessiblePdfFormat(apiClient, isCurrentRun);
      if (!isCurrentRun()) return;
      if (refusal) formatErrors = { ...formatErrors, [ACCESSIBLE_PDF_FORMAT]: refusal };
    }

    this.isConverting = false;

    // Update UI after completion
    // Parcel 10l: if Cancel has focus when it hides, hand focus back.
    const cancelHadFocus = cancelBtn && document.activeElement === cancelBtn;
    if (convertHold) convertHold.release();
    this.updateConvertButtonState();
    // Parcel T-69b: hand focus over BEFORE hiding the focused Cancel, so it
    // never rests on <body> while the browser blurs it to nothing.
    if (cancelHadFocus && convertBtn) convertBtn.focus();
    if (cancelBtn) cancelBtn.hidden = true;

    // Determine errors (formats that were selected but not completed)
    const errors = selectedFormats
      .filter((format) => !this.completedDownloads.has(format))
      .map((format) => ({
        format,
        error: formatErrors[format] || "Conversion failed", // Parcel O-02
      }));

    // Show downloads if any succeeded
    if (this.completedDownloads.size > 0) {
      this.showDownloads();
    }

    // Show errors if any
    // AP-B5: details of a failed check beside a delivered PDF show here too.
    if (errors.length > 0 || (this._accessiblePdfDetails || []).length > 0) {
      this.showErrors(errors);
    }
    window.MathPixExportGroups?.setAccountHelp("convert-mode-errors", needsAccount);
    // MS-4: the account message goes once an export succeeds.
    if (this.completedDownloads.size > 0 && !needsAccount && this._accountToastId) {
      window.dismissNotification?.(this._accountToastId);
      this._accountToastId = null;
    }

    // Parcel O-03: each failed format's name and reason go into the one line
    // this mode already speaks, in the names the progress rows use.
    // Parcel T-01: the closing stop is added only when the reason has none.
    const stopped = (reason) => (/[.!?]$/.test(reason) ? reason : `${reason}.`);
    const failures = errors
      .map(
        (e) =>
          `${this.getFormatDisplayName(e.format)} failed: ${stopped(e.error)}`,
      )
      .join(" ");

    // WD-4 (WD-D3): the one line carries one clause when the docx heading map
    // did not align (rule C10, never a second line). The full stop after the
    // success lead is added only when the clause is present, so every other
    // line stays byte-identical.
    const headingsClause = docxHeadingsFailed
      ? " Word headings could not be set."
      : "";
    // OF-1: the Word and PowerPoint clauses follow it, on the same line.
    const detailsClause = docxDetailsFailed
      ? " Word file details could not be set."
      : "";
    const officeClauses = `${headingsClause}${detailsClause}${pptxClause}`;
    const officeLost = Boolean(officeClauses);

    // WD-5 (WD-D4): ONE line per code path (rule C10). The download sentence
    // leads every success and warning line; showDownloads no longer raises its
    // own copy into #convert-mode-status, which spoke a second line.
    const fileWord = this.completedDownloads.size === 1 ? "file" : "files";
    const downloadLead = `${this.completedDownloads.size} ${fileWord} ready for download.`;

    // AP-B3: the accessible PDF adds its clause after the Word clause, on this same line (one spoken line
    // per run). A passed or warned build only: a refusal or a failed check is in the failure lines.
    const accessibleOutcome = this._accessiblePdfOutcome;
    const accessibleClause = accessibleOutcome?.clause
      ? ` ${accessibleOutcome.clause}`
      : "";
    const accessibleWarning = accessibleOutcome?.level === "warning";

    // Notify user
    // WCX (6 November 2026): a Word file without heading styles cannot be
    // navigated by heading, so that line is an error, which stays until dismissed.
    if (this.completedDownloads.size > 0 && errors.length === 0) {
      // AP-B3: a warning a person has to read stays on screen; it replaces showNotification, never adds to it.
      let readyType = "success";
      if (officeLost) readyType = "error";
      else if (accessibleWarning) readyType = "warning";
      this._showRunLine(
        `${downloadLead}${officeClauses}${accessibleClause}`,
        readyType,
      );
    } else if (this.completedDownloads.size > 0) {
      // AP-B3: with the accessible PDF in the run, some ready and some failed is an error that stays.
      this.showNotification(
        `${downloadLead}${officeClauses}${accessibleClause} ${failures}`,
        officeLost || accessibleSelected ? "error" : "warning",
      );
    } else {
      if (needsAccount && errors.every((e) => e.error === window.MathPixExportGroups.ACCOUNT_SENTENCE)) {
        this._accountToastId = window.notifyError?.(window.MathPixExportGroups.ACCOUNT_SENTENCE) || null;
      } else {
        this.showNotification(`All conversions failed. ${failures}`, "error");
      }
    }
  }

  /**
   * Parcel O-04: abandon a conversion still running because its document has
   * been cleared or replaced. Stops the client polling (as Cancel does), puts
   * the controls back to idle and writes no status or toast; the gesture that
   * caused it already speaks. A late return finds its token out of date.
   * Parcel T-69b: `handFocusTo` is the element that takes focus if Cancel has
   * it. The hand-over happens before Cancel is hidden; a replaced document
   * passes nothing and focus is left alone.
   * Parcel T-69c: returns true if a run was abandoned, so a replaced-document
   * caller logs it; a user Cancel does not.
   * @param {{handFocusTo?: HTMLElement|null}} [options]
   * @returns {boolean}
   * @private
   */
  _abandonRun({ handFocusTo = null } = {}) {
    if (!this.isConverting) return false;
    this._runToken = (this._runToken || 0) + 1;

    const apiClient = window.getMathPixConvertClient?.();
    if (apiClient && this.activeConversionId) {
      apiClient.cancelConversion(this.activeConversionId);
    }
    this.activeConversionId = null;
    // AP-B3: a build already sent to the PDF service is stopped here too. Once.
    if (this._accessiblePdfBuildSent) window.LatexPdfApi?.cancelAll?.();
    this.isConverting = false;

    const cancelBtn = document.getElementById("convert-mode-cancel-btn");
    const cancelHadFocus = cancelBtn && document.activeElement === cancelBtn;
    if (this._runHold) {
      this._runHold.release();
      this._runHold = null;
    }
    this.updateConvertButtonState();
    if (cancelHadFocus && handFocusTo) handFocusTo.focus();
    if (cancelBtn) cancelBtn.hidden = true;
    const progressSection = document.getElementById("convert-mode-progress");
    if (progressSection) progressSection.hidden = true;
    return true;
  }

  /**
   * Cancel ongoing conversion
   */
  cancelConversion() {
    // Parcel 10l: stop the client polling. It cannot stop the request
    // MathPix already received, so this saves no charge.
    // Parcel T-64: reset at once instead of waiting for the poll loop to wake.
    // The token bump makes every late callback and the run's tail do nothing,
    // and an id that arrives later is cancelled in onStart.
    if (!this.isConverting) return;
    const convertBtn = document.getElementById("convert-mode-convert-btn");
    // AP-B3: read before the abandon, which stops the build. One line, one extra clause, only when the
    // build had been sent: the PDF service may still finish it.
    const buildSent = Boolean(this._accessiblePdfBuildSent);
    // Parcel T-69b: the hand-over to Convert Selected happens inside
    // _abandonRun, before it hides the focused Cancel.
    this._abandonRun({ handFocusTo: convertBtn });
    this.completedDownloads = new Map();
    const cancelClause = window.MathPixAccessiblePdf?.WORDS?.cancelClause;
    this.showNotification(
      buildSent && cancelClause
        ? `Conversion cancelled. ${cancelClause}`
        : "Conversion cancelled",
      "info",
    );
    logInfo("Conversion cancelled by user");
  }

  /**
   * Get file name suffix for format, separator included (Parcel O-01:
   * the two PDF formats get distinct suffixes, so a "-" can replace the ".")
   * @param {string} format
   * @returns {string} e.g. ".docx" or "-html.pdf"
   * @private
   */
  getFileExtension(format) {
    const extensions = {
      docx: ".docx",
      pdf: "-html.pdf",
      "tex.zip": ".tex.zip",
      "latex.pdf": "-latex.pdf",
      "accessible.pdf": "-accessible.pdf",
      html: ".html",
      md: ".md",
      pptx: ".pptx",
      "mmd.zip": ".mmd.zip",
      "md.zip": ".md.zip",
      "html.zip": ".html.zip",
    };
    return extensions[format] || `.${format}`;
  }

  /**
   * Get human-readable display name for format
   * @param {string} format
   * @returns {string}
   * @private
   */
  getFormatDisplayName(format) {
    // AP-B3: the module's own label, read at call time (the module may load after this file).
    if (format === ACCESSIBLE_PDF_FORMAT) {
      return window.MathPixAccessiblePdf?.WORDS?.label || "Accessible tagged PDF";
    }
    // MS-4: every other name comes from the one table.
    return window.MATHPIX_CONFIG?.CONVERT?.FORMATS?.[format]?.label || format.toUpperCase();
  }

  /**
   * Show download links for completed conversions
   * Uses anchor elements instead of buttons to ensure downloads work.
   * Browser security blocks programmatic a.click() calls when not a direct
   * user gesture, so we use real anchors with blob URLs in href attribute.
   */
  showDownloads() {
    const downloadsSection = document.getElementById("convert-mode-downloads");
    const downloadsList = document.getElementById(
      "convert-mode-downloads-list",
    );
    const downloadAllBtn = document.getElementById(
      "convert-mode-download-all-btn",
    );

    if (!downloadsSection || !downloadsList) return;

    // Clean up any existing blob URLs before creating new ones
    this.revokeDownloadUrls();
    downloadsList.innerHTML = "";

    this.completedDownloads.forEach((data, format) => {
      // Create blob URL for direct download
      const url = URL.createObjectURL(data.blob);
      this.downloadBlobUrls.set(format, url);

      // Create anchor element (not button) for direct download
      // Clicking an anchor with href and download attributes is a direct
      // user gesture that browsers allow, unlike programmatic a.click()
      const link = document.createElement("a");
      link.href = url;
      link.download = data.filename;
      link.className = "mathpix-btn mathpix-btn-secondary mathpix-download-btn";
      link.innerHTML = `
        <svg aria-hidden="true" height="16" viewBox="0 0 20 20" width="16" xmlns="http://www.w3.org/2000/svg">
          <path d="M10 3v10m0 0l-4-4m4 4l4-4M3 17h14" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"></path>
        </svg>
        <span>${this.getFormatDisplayName(format)}</span>
      `;
      link.setAttribute(
        "aria-label",
        `Download ${this.getFormatDisplayName(format)} file`,
      );

      // Track download for logging (does not affect download behaviour)
      link.addEventListener("click", () => {
        logInfo(`Downloaded: ${data.filename}`);
      });

      downloadsList.appendChild(link);
    });

    downloadsSection.hidden = false;

    // Only show "Download All as ZIP" when there are multiple files
    if (downloadAllBtn) {
      downloadAllBtn.hidden = this.completedDownloads.size <= 1;
    }

    // WD-5 (WD-D4): no raise here. The download sentence is spoken once, by
    // the notification the startConversion tail composes (rule C10).

    logDebug("Download links shown:", this.completedDownloads.size);
  }
  /**
   * Revoke blob URLs to free memory
   * Called by reset, by the new-content clear, and before creating new download links
   * @private
   */
  revokeDownloadUrls() {
    if (this.downloadBlobUrls && this.downloadBlobUrls.size > 0) {
      this.downloadBlobUrls.forEach((url) => {
        URL.revokeObjectURL(url);
      });
      this.downloadBlobUrls.clear();
      logDebug("Blob URLs revoked for memory cleanup");
    }
  }

  /**
   * Download a single file
   * @param {string} format
   */
  downloadFile(format) {
    const data = this.completedDownloads.get(format);
    if (!data) {
      this.showNotification(`Download not available for ${format}`, "error");
      return;
    }

    const url = URL.createObjectURL(data.blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = data.filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    logInfo(`Downloaded: ${data.filename}`);
  }

  /**
   * Download all completed files as ZIP
   * Keeps the button and its focus (parcel 10i)
   */
  async downloadAllAsZip() {
    if (this.completedDownloads.size === 0) {
      this.showNotification("No files to download", "error");
      return;
    }

    // Check for JSZip
    if (typeof JSZip === "undefined") {
      this.showNotification("ZIP library not available", "error");
      logError("JSZip not loaded");
      return;
    }

    // Show progress
    this.showNotification("Creating ZIP archive...", "info");

    try {
      const zip = new JSZip();

      this.completedDownloads.forEach((data, format) => {
        zip.file(data.filename, data.blob);
      });

      const zipBlob = await zip.generateAsync({ type: "blob" });
      const zipFilename = `${this.filename}-converted.zip`;
      const url = URL.createObjectURL(zipBlob);

      // Parcel 10i: download once and keep the button. The old fallback
      // swapped the focused button for a "Click to Save ZIP" link after
      // every press, which lost keyboard focus and offered a second copy.
      const a = document.createElement("a");
      a.href = url;
      a.download = zipFilename;
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), ZIP_URL_REVOKE_DELAY_MS);

      this.showNotification("ZIP archive saved", "success");

      logInfo(`ZIP archive created with ${this.completedDownloads.size} files`);
    } catch (error) {
      logError("Failed to create ZIP:", error);
      this.showNotification("Failed to create ZIP archive", "error");
    }
  }
  /**
   * Show conversion errors
   * @param {Array} errors
   */
  showErrors(errors) {
    const errorsSection = document.getElementById("convert-mode-errors");
    const errorsList = document.getElementById("convert-mode-errors-list");

    if (!errorsSection || !errorsList) return;

    // Parcel O-02: DOM methods, so MathPix's own reason text is never parsed as markup
    errorsList.replaceChildren(
      ...errors.map((e) => {
        const li = document.createElement("li");
        const strong = document.createElement("strong");
        strong.textContent = `${this.getFormatDisplayName(e.format)}:`; // Parcel O-03
        li.append(strong, ` ${e.error}`);
        return li;
      }),
      // AP-B3: the accessible PDF's details sit in the results list and are never spoken.
      ...(this._accessiblePdfDetails || []).map((detail) => {
        const li = document.createElement("li");
        li.textContent = detail;
        return li;
      }),
    );

    errorsSection.hidden = false;
    logDebug("Errors shown:", errors.length);
  }

  // ==========================================================================
  // Phase 6.4: Editor Methods
  // ==========================================================================

  /**
   * Show the editor toolbar
   * @private
   */
  showEditorToolbar() {
    if (this.elements.editorToolbar) {
      this.elements.editorToolbar.hidden = false;
      logDebug("Editor toolbar shown");
    }
  }

  /**
   * Hide the editor toolbar
   * @private
   */
  hideEditorToolbar() {
    if (this.elements.editorToolbar) {
      this.elements.editorToolbar.hidden = true;
      logDebug("Editor toolbar hidden");
    }
  }

  /**
   * Toggle fullscreen edit mode
   */
  toggleFullscreen() {
    this.isFullscreen = !this.isFullscreen;

    // Get the source pane element
    const sourcePane = document.querySelector(".convert-source-pane");

    if (sourcePane) {
      sourcePane.classList.toggle("fullscreen", this.isFullscreen);
    }

    // Update button label and icon
    if (this.elements.fullscreenBtn) {
      const label = this.isFullscreen
        ? "Exit fullscreen"
        : "Toggle fullscreen edit mode";
      this.elements.fullscreenBtn.setAttribute("aria-label", label);
      // Use different icons for enter/exit fullscreen
      // Use different icons for enter/exit fullscreen
      this.elements.fullscreenBtn.innerHTML = this.isFullscreen
        ? getIcon("fullscreenExit")
        : getIcon("fullscreenEnter");
    }

    // Focus textarea when entering fullscreen
    if (this.isFullscreen && this.elements.editTextarea) {
      this.elements.editTextarea.focus();
    }

    // Keep keyboard focus inside the fullscreen layer (T-22a)
    if (this.isFullscreen) {
      window.MathPixFullscreenFocus?.hold(sourcePane, {
        onLost: () => this.exitFullscreen(),
      });
    } else {
      window.MathPixFullscreenFocus?.release(sourcePane);
    }

    this.announceToScreenReader(
      this.isFullscreen
        ? "Fullscreen edit mode enabled. Press Escape to exit."
        : "Fullscreen edit mode disabled",
    );

    logDebug("Fullscreen mode:", this.isFullscreen);
  }

  /**
   * Exit fullscreen mode
   * @private
   */
  exitFullscreen() {
    if (this.isFullscreen) {
      this.isFullscreen = false;

      // Remove fullscreen from source pane
      const sourcePane = document.querySelector(".convert-source-pane");
      if (sourcePane) {
        sourcePane.classList.remove("fullscreen");
      }
      window.MathPixFullscreenFocus?.release(sourcePane); // T-22a

      // Update button state
      if (this.elements.fullscreenBtn) {
        this.elements.fullscreenBtn.setAttribute(
          "aria-label",
          "Toggle fullscreen edit mode",
        );
        this.elements.fullscreenBtn.innerHTML = getIcon("fullscreenEnter");
      }
    }
  }
  /**
   * Push current state to undo stack
   * @private
   */
  pushUndoState() {
    if (!this.currentMMDContent) return;

    // Don't push if same as last undo state
    if (
      this.undoStack.length > 0 &&
      this.undoStack[this.undoStack.length - 1] === this.currentMMDContent
    ) {
      return;
    }

    this.undoStack.push(this.currentMMDContent);

    // Limit stack size
    if (this.undoStack.length > this.maxUndoLevels) {
      this.undoStack.shift();
    }

    // Clear redo stack when new change is made
    this.redoStack = [];

    this.updateUndoRedoButtons();
    logDebug("Undo state pushed, stack size:", this.undoStack.length);
  }

  /**
   * Undo last change
   */
  undo() {
    if (this.undoStack.length === 0) {
      this.showNotification("Nothing to undo", "info");
      return;
    }

    // Push current state to redo stack
    this.redoStack.push(this.currentMMDContent);

    // Pop from undo stack
    this.currentMMDContent = this.undoStack.pop();

    // Update display
    this.showPreview(this.currentMMDContent);

    // If in edit mode, update textarea
    if (this.isEditMode && this.elements.editTextarea) {
      this.elements.editTextarea.value = this.currentMMDContent;
    }

    this.updateUndoRedoButtons();
    this.updateEditorStatus("Undone");
    this.announceToScreenReader("Change undone");

    logInfo("Undo performed, stack size:", this.undoStack.length);
  }

  /**
   * Redo last undone change
   */
  redo() {
    if (this.redoStack.length === 0) {
      this.showNotification("Nothing to redo", "info");
      return;
    }

    // Push current state to undo stack
    this.undoStack.push(this.currentMMDContent);

    // Pop from redo stack
    this.currentMMDContent = this.redoStack.pop();

    // Update display
    this.showPreview(this.currentMMDContent);

    // If in edit mode, update textarea
    if (this.isEditMode && this.elements.editTextarea) {
      this.elements.editTextarea.value = this.currentMMDContent;
    }

    this.updateUndoRedoButtons();
    this.updateEditorStatus("Redone");
    this.announceToScreenReader("Change redone");

    logInfo("Redo performed, stack size:", this.redoStack.length);
  }

  /**
   * Update undo/redo button disabled states
   * @private
   */
  updateUndoRedoButtons() {
    const { undoBtn, redoBtn } = this.elements;

    if (undoBtn) {
      undoBtn.disabled = this.undoStack.length === 0;
    }

    if (redoBtn) {
      redoBtn.disabled = this.redoStack.length === 0;
    }

    logDebug("Undo/redo buttons updated", {
      undoAvailable: this.undoStack.length,
      redoAvailable: this.redoStack.length,
    });
  }

  /**
   * Update editor status text
   * @param {string} message
   * @private
   */
  updateEditorStatus(message) {
    if (this.elements.editorStatusText) {
      this.elements.editorStatusText.textContent = message;

      // Clear status after delay (except while editing)
      if (message && !this.isEditMode) {
        setTimeout(() => {
          if (
            this.elements.editorStatusText &&
            this.elements.editorStatusText.textContent === message
          ) {
            this.elements.editorStatusText.textContent = "";
          }
        }, 3000);
      }
    }
  }

  /**
   * Download current MMD content as file
   */
  downloadMMD() {
    if (!this.currentMMDContent) {
      this.showNotification("No content to download", "error");
      return;
    }

    // Generate filename with timestamp
    const timestamp = new Date()
      .toISOString()
      .slice(0, 16)
      .replace(/[T:]/g, "-");
    const downloadFilename = `${this.filename}-${timestamp}.mmd`;

    // Create blob and download
    const blob = new Blob([this.currentMMDContent], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);

    const link = document.createElement("a");
    link.href = url;
    link.download = downloadFilename;
    link.style.display = "none";

    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    // Clean up
    URL.revokeObjectURL(url);

    this.showNotification(`File downloaded as ${downloadFilename}`, "success");

    logInfo("MMD downloaded:", downloadFilename);
  }

  /**
   * Handle MMD file upload
   * @param {FileList} files
   */
  async handleMMDUpload(files) {
    if (!files || files.length === 0) {
      return;
    }

    const file = files[0];

    // Validate file type
    const validExtensions = [".mmd", ".md", ".txt"];
    const fileName = file.name.toLowerCase();
    const isValid = validExtensions.some((ext) => fileName.endsWith(ext));

    if (!isValid) {
      this.showNotification("Please select a .mmd, .md, or .txt file", "error");
      this.resetUploadInput();
      return;
    }

    // Warn about unsaved changes
    if (this.currentMMDContent && this.undoStack.length > 0) {
      const confirmed = await this.confirmAction(
        "Loading a new file will replace the current content. Your current content will be added to undo history. Continue?",
      );
      if (!confirmed) {
        this.resetUploadInput();
        return;
      }
    }

    try {
      // Push current state to undo before loading new content
      if (this.currentMMDContent) {
        this.pushUndoState();
      }

      // Read file content
      const content = await this.readFileContent(file);

      if (!content || !content.trim()) {
        this.showNotification("File is empty", "error");
        this.resetUploadInput();
        return;
      }

      // Update state
      this.currentMMDContent = content;
      this.filename = this.sanitiseFilename(file.name);
      this.documentName = file.name;

      // Parcel 10e: a new file's content must not sit beside the previous
      // document's downloads.
      this.clearConversionResults();

      // Update the always-on textarea
      if (this.elements.editTextarea) {
        this.elements.editTextarea.value = content;
      }

      // Update preview
      await this.renderPreview(this.currentMMDContent);

      // Update export section visibility and toolbar state
      this.updateExportSectionVisibility();
      this.updateToolbarState();

      // Clear redo stack (new timeline)
      this.redoStack = [];
      this.updateUndoRedoButtons();

      this.showNotification(`File ${file.name} loaded`, "success");

      logInfo("MMD file uploaded:", file.name);
    } catch (error) {
      logError("Failed to load file:", error);
      this.showNotification("Failed to load file", "error");
    }

    this.resetUploadInput();
  }

  /**
   * Reset the upload input
   * @private
   */
  resetUploadInput() {
    if (this.elements.uploadMmdInput) {
      this.elements.uploadMmdInput.value = "";
    }
  }

  /**
   * Confirm action with user
   * @param {string} message
   * @returns {Promise<boolean>}
   * @private
   */
  async confirmAction(message) {
    // Use safeConfirm if available (from universal-modal.js)
    if (typeof window.safeConfirm === "function") {
      return await window.safeConfirm(message, "Confirm Action");
    }
    // Fallback to native confirm
    return window.confirm(message);
  }
}

// ============================================================================
// Singleton Instance
// ============================================================================
let convertModeInstance = null;

/**
 * Get or create the singleton instance
 * @returns {MathPixConvertMode}
 */
function getMathPixConvertMode() {
  if (!convertModeInstance) {
    convertModeInstance = new MathPixConvertMode();
  }
  return convertModeInstance;
}
// ============================================================================
// Global Functions for onclick Handlers
// ============================================================================

// ----------------------------------------------------------------------------
// Phase 6.4: Editor Functions
// ----------------------------------------------------------------------------

/**
 * Undo last edit in convert mode
 * Called by Undo button onclick
 */
function undoConvertModeEdit() {
  const mode = getMathPixConvertMode();
  mode.undo();
}

/**
 * Redo last undone edit in convert mode
 * Called by Redo button onclick
 */
function redoConvertModeEdit() {
  const mode = getMathPixConvertMode();
  mode.redo();
}

/**
 * Download current MMD content
 * Called by Download MMD button onclick
 */
function downloadConvertModeMMD() {
  const mode = getMathPixConvertMode();
  mode.downloadMMD();
}

/**
 * Handle MMD file upload in convert mode
 * Called by Upload MMD input onchange
 * @param {FileList} files
 */
function handleConvertModeMMDUpload(files) {
  const mode = getMathPixConvertMode();
  mode.handleMMDUpload(files);
}

/**
 * Toggle fullscreen edit mode
 */
function toggleConvertModeFullscreen() {
  const mode = getMathPixConvertMode();
  mode.toggleFullscreen();
}

/**
 * Y.4-early: Handle Speak button click in convert mode
 * Called by Speak button onclick — delegates to the wiring attached
 * in init() via attachConvertSpeak.
 */
function handleConvertModeSpeak() {
  const mode = getMathPixConvertMode();
  if (mode && typeof mode._convertSpeakClick === "function") {
    mode._convertSpeakClick();
  }
}

// ----------------------------------------------------------------------------
// Phase 6.3: Original Functions
// ----------------------------------------------------------------------------

/**
 * Load content from convert mode input
 * Called by Load Content button onclick
 */
function loadConvertModeContent() {
  const mode = getMathPixConvertMode();
  mode.loadContent();
}

/**
 * Clear selected file in convert mode
 * Called by Remove button onclick
 */
function clearConvertModeFile() {
  const mode = getMathPixConvertMode();
  mode.clearFile();
}

/**
 * Switch preview mode
 * Called by preview toggle buttons onclick
 * @param {string} previewMode - 'code' or 'rendered'
 */
function switchConvertPreviewMode(previewMode) {
  const mode = getMathPixConvertMode();
  mode.switchPreviewMode(previewMode);
}

/**
 * Toggle select all formats
 * @param {HTMLInputElement} checkbox
 */
function toggleConvertModeSelectAll(checkbox) {
  const mode = getMathPixConvertMode();
  mode.toggleSelectAll(checkbox);
}

/**
 * Update select all state based on individual checkboxes
 */
function updateConvertModeSelectAll() {
  const mode = getMathPixConvertMode();
  mode.updateSelectAllState();
}

/**
 * Start conversion
 */
function startConvertModeConversion() {
  const mode = getMathPixConvertMode();
  mode.startConversion();
}

/**
 * Cancel conversion
 */
function cancelConvertModeConversion() {
  const mode = getMathPixConvertMode();
  mode.cancelConversion();
}

/**
 * Download all converted files as ZIP
 */
function downloadAllConvertModeFiles() {
  const mode = getMathPixConvertMode();
  mode.downloadAllAsZip();
}

/**
 * Reset convert mode to initial state
 * Called by Clear & Start Over button onclick
 */
function resetConvertMode() {
  const mode = getMathPixConvertMode();
  mode.reset();
}

/**
 * Copy source MMD content to clipboard
 * Called by Copy button onclick in split view
 */
function copyConvertModeSource() {
  const mode = getMathPixConvertMode();
  mode.copySourceToClipboard();
}

// ============================================================================
// Quick Validation Functions
// ============================================================================

/**
 * Quick validation for Phase 6.3
 * @returns {Object} Validation results
 */
function validatePhase63() {
  console.log("=".repeat(60));
  console.log("Phase 6.3: Standalone Convert Mode Validation");
  console.log("=".repeat(60));

  const results = {
    passed: 0,
    failed: 0,
    tests: [],
  };

  function test(name, condition) {
    const status = condition ? "✓" : "✗";
    console.log(`${status} ${name}`);
    results.tests.push({ name, passed: condition });
    if (condition) {
      results.passed++;
    } else {
      results.failed++;
    }
  }

  // Test class availability
  test(
    "MathPixConvertMode class exists",
    typeof MathPixConvertMode === "function",
  );
  test(
    "getMathPixConvertMode function exists",
    typeof getMathPixConvertMode === "function",
  );

  // Test singleton
  const mode = getMathPixConvertMode();
  test("Singleton instance created", mode instanceof MathPixConvertMode);

  // Test initialisation
  const initResult = mode.init();
  test("Initialisation successful", initResult === true);

  // Test DOM elements
  test("Container element found", !!mode.elements.container);
  test("Textarea element found", !!mode.elements.textarea);
  test("Load button found", !!mode.elements.loadButton);
  test("Preview section found", !!mode.elements.previewSection);

  // Test global functions
  test(
    "loadConvertModeContent exists",
    typeof loadConvertModeContent === "function",
  );
  test(
    "clearConvertModeFile exists",
    typeof clearConvertModeFile === "function",
  );
  test(
    "switchConvertPreviewMode exists",
    typeof switchConvertPreviewMode === "function",
  );

  // Test integration points
  test(
    "getMathPixConvertUI available",
    typeof window.getMathPixConvertUI === "function",
  );

  // Summary
  console.log("-".repeat(60));
  console.log(
    `Results: ${results.passed}/${results.passed + results.failed} tests passed`,
  );
  console.log("=".repeat(60));

  return results;
}

/**
 * Quick validation for Phase 6.4 Editor Integration
 * @returns {Object} Validation results
 */
function validatePhase64() {
  console.log("=".repeat(60));
  console.log("Phase 6.4: Editor Integration Validation");
  console.log("=".repeat(60));

  const results = {
    passed: 0,
    failed: 0,
    tests: [],
  };

  function test(name, condition) {
    const status = condition ? "✓" : "✗";
    console.log(`${status} ${name}`);
    results.tests.push({ name, passed: condition });
    if (condition) {
      results.passed++;
    } else {
      results.failed++;
    }
  }

  const mode = getMathPixConvertMode();
  mode.init();

  // Test Phase 6.4 state properties
  console.log("\n--- State Properties ---");
  test("isEditMode property exists", typeof mode.isEditMode === "boolean");
  test("undoStack property exists", Array.isArray(mode.undoStack));
  test("redoStack property exists", Array.isArray(mode.redoStack));
  test("maxUndoLevels property exists", typeof mode.maxUndoLevels === "number");
  test(
    "previewDebounceDelay property exists",
    typeof mode.previewDebounceDelay === "number",
  );

  // Test Phase 6.4 DOM elements
  console.log("\n--- DOM Elements ---");
  test("Editor toolbar element cached", !!mode.elements.editorToolbar);
  test("Undo button element cached", !!mode.elements.undoBtn);
  test("Redo button element cached", !!mode.elements.redoBtn);
  test("Download MMD button cached", !!mode.elements.downloadMmdBtn);
  test("Upload MMD input cached", !!mode.elements.uploadMmdInput);
  test("Edit textarea element cached", !!mode.elements.editTextarea);

  // Test Phase 6.4 methods
  console.log("\n--- Class Methods ---");
  test("undo method exists", typeof mode.undo === "function");
  test("redo method exists", typeof mode.redo === "function");
  test("pushUndoState method exists", typeof mode.pushUndoState === "function");
  test(
    "updateUndoRedoButtons method exists",
    typeof mode.updateUndoRedoButtons === "function",
  );
  test("downloadMMD method exists", typeof mode.downloadMMD === "function");
  test(
    "handleMMDUpload method exists",
    typeof mode.handleMMDUpload === "function",
  );
  test(
    "showEditorToolbar method exists",
    typeof mode.showEditorToolbar === "function",
  );
  test(
    "hideEditorToolbar method exists",
    typeof mode.hideEditorToolbar === "function",
  );

  // Test Phase 6.4 global functions
  console.log("\n--- Global Functions ---");
  test("undoConvertModeEdit exists", typeof undoConvertModeEdit === "function");
  test("redoConvertModeEdit exists", typeof redoConvertModeEdit === "function");
  test(
    "downloadConvertModeMMD exists",
    typeof downloadConvertModeMMD === "function",
  );
  test(
    "handleConvertModeMMDUpload exists",
    typeof handleConvertModeMMDUpload === "function",
  );

  // Summary
  console.log("\n" + "-".repeat(60));
  console.log(
    `Results: ${results.passed}/${results.passed + results.failed} tests passed`,
  );
  console.log("=".repeat(60));

  return results;
}

// ============================================================================
// Global Exposure for Console Testing
// ============================================================================

window.MathPixConvertMode = MathPixConvertMode;
window.getMathPixConvertMode = getMathPixConvertMode;
window.loadConvertModeContent = loadConvertModeContent;
window.clearConvertModeFile = clearConvertModeFile;
window.switchConvertPreviewMode = switchConvertPreviewMode;
window.toggleConvertModeSelectAll = toggleConvertModeSelectAll;
window.updateConvertModeSelectAll = updateConvertModeSelectAll;
window.startConvertModeConversion = startConvertModeConversion;
window.cancelConvertModeConversion = cancelConvertModeConversion;
window.downloadAllConvertModeFiles = downloadAllConvertModeFiles;
window.resetConvertMode = resetConvertMode;
window.copyConvertModeSource = copyConvertModeSource;
window.validatePhase63 = validatePhase63;

// Phase 6.4: Editor toolbar global functions
window.undoConvertModeEdit = undoConvertModeEdit;
window.redoConvertModeEdit = redoConvertModeEdit;
window.downloadConvertModeMMD = downloadConvertModeMMD;
window.handleConvertModeMMDUpload = handleConvertModeMMDUpload;
window.validatePhase64 = validatePhase64;
window.toggleConvertModeFullscreen = toggleConvertModeFullscreen;

// Y.4-early: Speak (Read Aloud) global handler
window.handleConvertModeSpeak = handleConvertModeSpeak;

// ============================================================================
// Export (ES6 Module Support)
// ============================================================================

export { MathPixConvertMode, getMathPixConvertMode };
export default MathPixConvertMode;
