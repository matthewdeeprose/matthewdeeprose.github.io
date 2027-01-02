// /mathpix-scripts/ui/components/mathpix-result-renderer.js
// Logging configuration (module level)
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
  if (shouldLog(LOG_LEVELS.ERROR)) console.error(message, ...args);
}

function logWarn(message, ...args) {
  if (shouldLog(LOG_LEVELS.WARN)) console.warn(message, ...args);
}

function logInfo(message, ...args) {
  if (shouldLog(LOG_LEVELS.INFO)) console.log(message, ...args);
}

function logDebug(message, ...args) {
  if (shouldLog(LOG_LEVELS.DEBUG)) console.log(message, ...args);
}

// Toggle for the "Speak aloud" button on the Approximate Processed Output panel.
// Set to false to fully disable the feature (button stays hidden, no listeners
// wired, no DOM queries run). Useful when demoing other features.
const ENABLE_RENDERED_OUTPUT_TTS = true;

// Save as MP3/WAV beside that button. The format key is this button's own:
// sharing Convert's would leave Convert's label out of date after a change here.
const RENDERED_SAVE_AUDIO_ID = "mathpix-rendered-output-save-audio";
const AUDIO_FORMAT_KEY = "mathpix-rendered-output-tts-export-format";
const AUDIO_FORMATS = Object.freeze({ mp3: "mp3", wav: "wav" });
const AUDIO_SAVED_MESSAGE = "Audio file saved.";
const AUDIO_SAVE_FAILED_PREFIX = "Audio export failed: ";

// SRE (Speech Rule Engine) is loaded via the shared `tts/tts-sre-loader.js`
// module — see `window.TTSSreLoader.loadSRE()`. The call site lives in
// `_prepareRenderedOutputForTts`.

import MathPixBaseModule from "../../core/mathpix-base-module.js";
import MATHPIX_CONFIG from "../../core/mathpix-config.js";
import { LaTeXTransformer } from "../../core/mathpix-latex-transformer.js";
// Heading renormalisation is shared with the MMD preview panes; the comparison
// panel below renders its own HTML and never goes through MMDPreview.render().
import MathPixMMDPreview from "./mathpix-mmd-preview.js";

// =============================================================================
// SVG ICONS (from the shared icon library, icon-library.js)
// =============================================================================

let libraryMissingWarned = false;

/**
 * Get an SVG icon by name
 * @param {string} name - Icon library name (bullet, check, warning)
 * @returns {string} SVG HTML string with aria-hidden attribute
 */
function getIcon(name) {
  // icon-library.js can load after this file, so look it up per call, never at load.
  const library = window.IconLibrary;
  if (!library || typeof library.getIcon !== "function") {
    if (!libraryMissingWarned) {
      logWarn("Icon library (window.IconLibrary) is not loaded; icons render empty");
      libraryMissingWarned = true;
    }
    return "";
  }

  // Keep the per-icon class (icon-bullet and so on): the stylesheets target it.
  return library.getIcon(name, { className: `icon-${name}` });
}

// =============================================================================
// CODE-BLOCK COPY BUTTON STATUS (MRC-49)
// =============================================================================

// The cloned copy buttons keep the hidden label span MarkdownCodeCopy builds,
// and only that span is swapped, so the Copy/Copied change is not spoken. The
// button's constant aria-label is its name and the shared announcer says the
// result once.
const COPY_LABEL_CLASS = "code-copy-button-label";
const COPY_TEXT = "Copy";
const COPIED_TEXT = "Copied";
const COPY_FAILED_TEXT = "Failed to copy";
const COPY_RESET_MS = 2000;
const COPY_ANNOUNCE_SUCCESS = "Code snippet copied to clipboard";
const COPY_ANNOUNCE_FAILURE = "Failed to copy code snippet";

/**
 * Show a status word on a cloned copy button, then restore the configured text.
 * A button without the label span keeps the old whole-content swap.
 * @param {HTMLElement} button - Copy button element
 * @param {string} statusText - Visible status word
 */
function showCopyButtonStatus(button, statusText) {
  const label = button.querySelector(`.${COPY_LABEL_CLASS}`);

  if (label) {
    label.textContent = statusText;

    // Restore the configured text, not what was read, so a second press
    // inside the delay cannot leave the status behind.
    clearTimeout(label._resetTimer);
    label._resetTimer = setTimeout(() => {
      label.textContent = COPY_TEXT;
    }, COPY_RESET_MS);
    return;
  }

  const originalContent = button.innerHTML;
  const icon = button.querySelector("svg");
  button.innerHTML = `${icon ? icon.outerHTML : ""} ${statusText}`;
  setTimeout(() => {
    button.innerHTML = originalContent;
  }, COPY_RESET_MS);
}

/**
 * Announce a copy result once through the shared announcer, resolved at call time.
 * @param {boolean} succeeded - Whether the copy worked
 */
function announceCopyResult(succeeded) {
  window.accessibilityHelpers?.announce(
    succeeded ? COPY_ANNOUNCE_SUCCESS : COPY_ANNOUNCE_FAILURE,
    "polite",
  );
}

// =============================================================================
// CHEMISTRY DESCRIPTION COPY BUTTON STATUS (MRC-66)
// =============================================================================

// The button's text sits in an aria-hidden span (built on the first press from
// the markup's own text), and only that span and the icon are swapped. The
// constant aria-label is the button's name, and _announceChemistry says the
// result once, so the "Copied!" swap is not spoken a second time.
const CHEM_COPIED_TEXT = "Copied!";
const CHEM_COPY_RESET_MS = 2000;

/**
 * Wrap the button's visible text in an aria-hidden span, once.
 * @param {HTMLElement} button - Copy button element
 * @returns {HTMLElement|null} The label span, or null when the button has no text
 */
function ensureCopyLabel(button) {
  const existing = button.querySelector(`.${COPY_LABEL_CLASS}`);
  if (existing) return existing;

  const textNodes = Array.from(button.childNodes).filter(
    (node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim(),
  );
  const textNode = textNodes[textNodes.length - 1];
  if (!textNode) return null;

  const label = document.createElement("span");
  label.className = COPY_LABEL_CLASS;
  label.setAttribute("aria-hidden", "true");
  label.dataset.copyText = textNode.textContent.trim().replace(/\s+/g, " ");
  label.textContent = label.dataset.copyText;
  textNode.replaceWith(" ", label);
  return label;
}

/**
 * Show "Copied!" and the check icon on a chemistry copy button, then restore both.
 * @param {HTMLElement} button - Copy button element
 */
function showChemistryCopied(button) {
  const label = ensureCopyLabel(button);
  if (!label) return;

  const iconEl = button.querySelector("[data-icon]");
  if (iconEl && iconEl._copyOriginalHtml === undefined) {
    iconEl._copyOriginalHtml = iconEl.innerHTML;
  }

  label.textContent = CHEM_COPIED_TEXT;
  if (iconEl && typeof window.getIcon === "function") {
    iconEl.innerHTML = window.getIcon("check");
  }

  // Restore the configured text, not what was read, so a second press
  // inside the delay cannot leave "Copied!" behind.
  clearTimeout(label._resetTimer);
  label._resetTimer = setTimeout(() => {
    label.textContent = label.dataset.copyText;
    if (iconEl) iconEl.innerHTML = iconEl._copyOriginalHtml;
  }, CHEM_COPY_RESET_MS);
}

/**
 * MathPix Result Renderer Module
 * Handles all result display, format switching, and MathJax integration
 */
class MathPixResultRenderer extends MathPixBaseModule {
  constructor(controller) {
    super(controller);

    this.supportedFormats = [
      "latex",
      "mathml",
      "asciimath",
      "html",
      "markdown",
      "json",
      "table-html",
      "table-markdown",
      "table-tsv",
      "smiles",
    ];
    this.currentFormat = "latex"; // Default format

    // MathJax recovery integration
    this.pendingMathJaxRender = false;
    this.mathJaxRecoveryUnsubscribe = null;
    this.lastRenderedElement = null; // Track element for re-render

    this.isInitialised = true;

    // Subscribe to MathJax recovery events
    this.subscribeToMathJaxRecovery();

    logInfo("MathPix Result Renderer initialised", {
      supportedFormats: this.supportedFormats,
      defaultFormat: this.currentFormat,
      mathJaxRecoverySubscribed: !!this.mathJaxRecoveryUnsubscribe,
    });

    // Wire the Speak-aloud button on the Approximate Processed Output panel.
    // Lazy-retried by _refreshRenderedOutputTts if the static markup is not
    // yet in the DOM at construct time.
    this._initRenderedOutputTts();
  }

  // =============================================================================
  // MATHJAX RECOVERY INTEGRATION
  // =============================================================================

  /**
   * Subscribe to MathJax recovery events from MathJax Manager
   * When MathJax recovers from failures, this will trigger re-rendering
   * of any pending mathematical content
   * @private
   */
  subscribeToMathJaxRecovery() {
    // Check if MathJax Manager is available
    if (!window.mathJaxManager?.onRecovery) {
      logDebug(
        "MathJax Manager not available for recovery subscription - will retry later",
      );

      // Retry subscription after a delay (MathJax Manager may load later)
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

    // Subscribe to recovery events
    this.mathJaxRecoveryUnsubscribe = window.mathJaxManager.onRecovery(
      (eventData) => {
        logInfo("MathJax recovery notification received in Result Renderer", {
          healthy: eventData.healthy,
          pendingMathJaxRender: this.pendingMathJaxRender,
          hasCurrentResult: !!this.currentResult,
        });

        // Re-render if we have pending math content
        if (this.pendingMathJaxRender && eventData.healthy) {
          this.handleMathJaxRecovery();
        }
      },
    );

    logInfo("Result Renderer subscribed to MathJax recovery events");
  }

  /**
   * Handle MathJax recovery by re-rendering the processed output panel
   * @private
   */
  async handleMathJaxRecovery() {
    logInfo("Handling MathJax recovery in Result Renderer");

    // Check if we have content to re-render
    if (!this.currentResult) {
      logDebug("No current result to re-render after MathJax recovery");
      this.pendingMathJaxRender = false;
      return;
    }

    const renderedOutput = document.getElementById("mathpix-rendered-output");
    if (!renderedOutput) {
      logWarn("Rendered output element not found for MathJax recovery");
      this.pendingMathJaxRender = false;
      return;
    }

    // Check if the element still has the fallback class (meaning it needs re-rendering)
    if (!renderedOutput.classList.contains("mathjax-fallback")) {
      logDebug("Rendered output already has MathJax - no recovery needed");
      this.pendingMathJaxRender = false;
      return;
    }

    try {
      logInfo("Re-rendering processed output after MathJax recovery");

      // Re-populate the processed output panel
      this.populateProcessedOutputPanel(this.currentResult);

      // Clear the pending flag
      this.pendingMathJaxRender = false;

      // Announce to screen readers
      this.announceToScreenReader("Mathematical content has been rendered");

      logInfo("✅ MathJax recovery re-render completed successfully");
    } catch (error) {
      logError("Failed to re-render after MathJax recovery", error);
      // Keep pendingMathJaxRender true so we can try again
    }
  }

  /**
   * Announce message to screen readers using ARIA live region
   * @param {string} message - Message to announce
   * @private
   */
  announceToScreenReader(message) {
    // Look for existing live region or create one
    let liveRegion = document.getElementById("mathpix-sr-announcements");

    if (!liveRegion) {
      liveRegion = document.createElement("div");
      liveRegion.id = "mathpix-sr-announcements";
      liveRegion.setAttribute("aria-live", "polite");
      liveRegion.setAttribute("aria-atomic", "true");
      liveRegion.className = "sr-only";
      liveRegion.style.cssText =
        "position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0;";
      document.body.appendChild(liveRegion);
    }

    // Clear and set message (clearing first ensures re-announcement)
    liveRegion.textContent = "";
    setTimeout(() => {
      liveRegion.textContent = message;
    }, 100);
  }

  /**
   * Display multi-format processing result
   * @param {Object} result - Processing result from MathPix API
   * @param {File} [originalFile] - Original/transformed file for comparison view (Phase 1F.2)
   */
  displayResult(result, originalFile) {
    // Phase 8A-10: restore canonical chemistry ownership before any image-mode
    // render. Prior PDF processing in the same mode may have moved canonical
    // children into #panel-chemistry via _moveChemistryToPDFTabs(). _onModeExit()
    // only fires on mode switches — this call catches the same-mode PDF → image
    // sequence. Idempotent: no-op when canonical ownership is already clean.
    // Will be removed in Phase 8F when the move pattern is eliminated.
    try {
      const pdfRenderer = this.controller?.pdfResultRenderer;
      if (
        pdfRenderer &&
        typeof pdfRenderer._restoreChemistryToCanonical === "function"
      ) {
        pdfRenderer._restoreChemistryToCanonical();
      }
    } catch (error) {
      logWarn("displayResult: chemistry restore failed", error);
    }

    logInfo("=== displayResult CALLED ===", {
      resultExists: !!result,
      resultKeys: result ? Object.keys(result) : [],
      hasLineData: !!result?.line_data,
      lineDataLength: result?.line_data?.length || 0,
    });

    logInfo("Displaying multi-format result", {
      hasLatex: !!result.latex,
      hasHtml: !!result.html,
      hasAsciimath: !!result.asciimath,
      hasMathml: !!result.mathml,
      containsTable: !!result.containsTable,
      hasLineData: !!result.line_data, // CHANGE 1: Add to initial logging
      confidence: result.confidence,
    });

    // Clean up any pending CDN retry from a previous result
    if (this._cdnRetryTimer) {
      clearInterval(this._cdnRetryTimer);
      this._cdnRetryTimer = null;
    }

    // Store current result for later access
    this.currentResult = result;
    logInfo("Result stored in currentResult", {
      stored: !!this.currentResult,
      hasLineData: !!this.currentResult?.line_data,
    });

    // MS-14: nothing of the last result may stay in a box this one does not fill
    this._clearResultContent();

    // Reset all format options to available state first
    this.resetFormatOptions();

    // Populate all format content areas
    this.populateFormatContent("latex", result.latex);
    this.populateFormatContent("mathml", result.mathml);
    this.populateFormatContent("asciimath", result.asciimath);
    this.populateFormatContent("html", result.html);
    this.populateFormatContent("markdown", result.markdown);
    this.populateFormatContent("json", result.rawJson);

    // Phase 4: Populate chemistry format if available
    if (result.containsChemistry && result.smiles) {
      this.populateChemistryFormat(result.smiles);
      this.showChemistryTab(true);

      logInfo("Chemistry content detected and displayed", {
        structureCount: result.smiles.length,
        notations: result.smiles.map((s) => s.notation),
      });
    } else {
      this.showChemistryTab(false);
    }

    // Populate table formats if available
    if (result.containsTable) {
      // Show and populate table tabs
      if (result.tableHtml) {
        this.populateFormatContent("table-html", result.tableHtml);
        // Show Table (HTML) tab
        const tableHtmlTab = document.getElementById("mathpix-tab-table-html");
        if (tableHtmlTab) {
          tableHtmlTab.style.display = "";
          tableHtmlTab.removeAttribute("aria-disabled");
        }
      }
      if (result.tableMarkdown) {
        this.populateFormatContent("table-markdown", result.tableMarkdown);
        // Show Table (Markdown) tab
        const tableMarkdownTab = document.getElementById(
          "mathpix-tab-table-markdown",
        );
        if (tableMarkdownTab) {
          tableMarkdownTab.style.display = "";
          tableMarkdownTab.removeAttribute("aria-disabled");
        }
      }
      if (result.tsv) {
        this.populateFormatContent("table-tsv", result.tsv);
        // Show Table (TSV) tab
        const tableTsvTab = document.getElementById("mathpix-tab-table-tsv");
        if (tableTsvTab) {
          tableTsvTab.style.display = "";
          tableTsvTab.removeAttribute("aria-disabled");
        }
      }

      logInfo("Table formats populated and tabs shown", {
        hasTableHtml: !!result.tableHtml,
        hasTableMarkdown: !!result.tableMarkdown,
        hasTsv: !!result.tsv,
      });

      // Smart hide: Only hide markdown if it contains ONLY table LaTeX
      const markdownPanel = this.controller.elements.formatPanels["markdown"];
      const markdownRadio = document.getElementById("mathpix-format-markdown");

      // Check if markdown is ONLY table LaTeX (no other content)
      const isOnlyTable =
        result.markdown &&
        result.markdown.includes("\\begin{table}") &&
        result.markdown.trim().startsWith("\\begin{table}") &&
        result.markdown.trim().endsWith("\\end{table}");

      if (isOnlyTable) {
        // Pure table - hide markdown format
        if (markdownPanel) {
          markdownPanel.style.display = "none";
          logDebug("Hidden markdown panel (contains only table LaTeX)");
        }

        // Hide markdown tab button
        const markdownTab = document.getElementById("mathpix-tab-markdown");
        if (markdownTab) {
          markdownTab.style.display = "none";
          logDebug("Hidden markdown tab (contains only table LaTeX)");
        }

        // Legacy: Hide radio button if still exists
        if (markdownRadio) {
          const markdownLabel = markdownRadio.closest("label");
          if (markdownLabel) {
            markdownLabel.style.display = "none";
            logDebug("Hidden markdown radio (contains only table LaTeX)");
          }
        }
      } else if (result.markdown?.includes("\\begin{table}")) {
        // Mixed content - add warning but keep visible
        const markdownLabel = markdownRadio?.closest("label");
        const formatDesc = markdownLabel?.querySelector(".format-description");
        if (formatDesc) {
          formatDesc.textContent =
            "Contains table LaTeX (use Table formats for table data)";
          logDebug("Added warning to markdown (mixed content with tables)");
        }
      }
    }

    // Auto-select first available format
    this.selectFirstAvailableFormat();

    // Update metadata
    this.updateMetadata(result);

    // Show HTML preview if HTML content is available
    if (result.html && this.elements.htmlPreview) {
      // Show MathML for proper browser-native mathematics rendering
      // Hide asciimath and latex (plain text representations)
      const parser = new DOMParser();
      const previewDoc = parser.parseFromString(result.html, "text/html");

      // Show mathml tags - browsers render MathML natively
      const mathmlTags = previewDoc.querySelectorAll("mathml");
      mathmlTags.forEach((tag) => {
        tag.setAttribute("style", "display: inline;");
      });

      // Hide asciimath tags - plain text, not rendered
      const asciimathTags = previewDoc.querySelectorAll("asciimath");
      asciimathTags.forEach((tag) => {
        tag.setAttribute("style", "display: none;");
      });

      // Hide latex tags - plain text, not rendered
      const latexTags = previewDoc.querySelectorAll("latex");
      latexTags.forEach((tag) => {
        tag.setAttribute("style", "display: none;");
      });

      this.elements.htmlPreview.innerHTML = previewDoc.body.innerHTML;

      logDebug("HTML preview populated with MathML rendering", {
        originalLength: result.html.length,
        mathmlShown: mathmlTags.length,
        asciimathHidden: asciimathTags.length,
        latexHidden: latexTags.length,
      });
    }

    // Phase 1F.2: Display responsive visual comparison with transformed file
    // Use passed originalFile parameter (which may be transformed) for comparison
    if (originalFile) {
      logInfo("Creating responsive visual comparison", {
        originalFile:
          originalFile instanceof File
            ? originalFile.name
            : typeof originalFile,
        hasLatex: !!result.latex,
        confidence: result.confidence,
        resultFormats: Object.keys(result).filter((key) => result[key]),
      });
      this.displayResponsiveComparison(originalFile, result);
    } else if (
      this.controller.fileHandler &&
      this.controller.fileHandler.currentUploadedFile
    ) {
      // Fallback: Use current uploaded file directly (synchronous access)
      logWarn("No originalFile provided, using currentUploadedFile directly");
      this.displayResponsiveComparison(
        this.controller.fileHandler.currentUploadedFile,
        result,
      );
    }

    // CHANGE 2: Phase 3.2 - Display line data if available
    if (
      result.line_data &&
      Array.isArray(result.line_data) &&
      result.line_data.length > 0
    ) {
      logInfo(
        "Line data available in API response, displaying processing details",
        {
          lineCount: result.line_data.length,
          types: [...new Set(result.line_data.map((line) => line.type))],
        },
      );
      this.displayLineData(result.line_data);
    } else {
      logDebug("No line data in API response or empty array");
    }

    // Phase 4: Post-processing UI cleanup
    if (MATHPIX_CONFIG.USER_EXPERIENCE?.CLEANUP_AFTER_PROCESSING !== false) {
      this.performPostProcessingCleanup();
    }

    // Show output container and default to LaTeX format
    const outputContainer = this.elements["output-container"];
    if (outputContainer) {
      outputContainer.style.display = "block";
    }
    // A reply with no LaTeX has no LaTeX tab, so leave the first tab chosen
    if (result.latex) this.showFormat("latex");

    logInfo("Multi-format result displayed successfully", {
      postProcessingCleanup:
        MATHPIX_CONFIG.USER_EXPERIENCE?.CLEANUP_AFTER_PROCESSING !== false,
      lineDataDisplayed: !!(result.line_data && result.line_data.length > 0), // CHANGE 3: Add to final logging
    });
  }

  /**
   * MS-14: before the next send, take the last result off the screen, so a
   * failed send never shows another picture's maths.
   */
  clearShownResult() {
    this._clearResultContent();
    this.currentResult = null;
    this.hideResponsiveComparison();
    this._refreshRenderedOutputTts();
    const outputContainer = this.elements["output-container"];
    if (outputContainer) outputContainer.style.display = "none";
  }

  /**
   * Empty every box a result can fill, including what its Copy buttons hold.
   * The chemistry panel fills itself and is hidden when there is no chemistry.
   * @private
   */
  _clearResultContent() {
    Object.entries(this.elements.formatContents || {}).forEach(
      ([format, code]) => {
        if (!code || format === "smiles") return;
        code.textContent = "";
        const pre = code.parentElement;
        if (pre?.tagName !== "PRE") return;
        delete pre.dataset.originalCode;
        pre.parentElement
          .querySelectorAll('[data-latex-addition="true"], [data-table-addition="true"]')
          .forEach((added) => added.remove());
      },
    );

    // A table-only result hides the Markdown panel by style
    const markdownPanel = this.elements.formatPanels?.markdown;
    if (markdownPanel) markdownPanel.style.display = "";
    this.controller.originalTableHtml = null;

    if (this.elements.htmlPreview) this.elements.htmlPreview.innerHTML = "";

    const lineData = document.getElementById("mathpix-line-data-section");
    if (lineData) lineData.hidden = true;
    const lineDataContent = document.getElementById("mathpix-line-data-content");
    if (lineDataContent) lineDataContent.innerHTML = "";

    const captured = document.getElementById("mathpix-captured-text-content");
    if (captured) captured.textContent = "";

    // Shown again by the picture path; a drawing has no original file
    const openButton = document.getElementById("mathpix-comparison-open-btn");
    if (openButton) openButton.style.display = "none";
  }

  /**
   * Populate content for specific format
   * @param {string} format - Format name
   * @param {string} content - Content to populate
   */
  populateFormatContent(format, content) {
    const contentElement = this.elements.formatContents?.[format];
    const formatOption = document
      .querySelector(`.mathpix-format-option input[value="${format}"]`)
      ?.closest(".mathpix-format-option");

    if (!contentElement) {
      logWarn(`Content element not found for format: ${format}`);
      return;
    }

    if (!content || content.trim() === "") {
      // Handle empty content
      contentElement.textContent = `No ${format.toUpperCase()} content available for this image.`;
      contentElement.classList.add("empty-content");

      // Hide tab button for unavailable format
      const tabButton = document.getElementById(`mathpix-tab-${format}`);
      if (tabButton) {
        tabButton.style.display = "none";
        tabButton.setAttribute("aria-disabled", "true");
        logDebug(`Tab button hidden for unavailable format: ${format}`);
      }

      // Legacy: Mark format option as unavailable (if radio buttons still exist)
      if (formatOption) {
        formatOption.classList.add("unavailable");
        const radioInput = formatOption.querySelector('input[type="radio"]');
        if (radioInput) {
          radioInput.disabled = true;
        }
      }

      logDebug(`Format ${format} marked as unavailable (no content)`);
      return;
    }

    // Show tab button for available format
    const tabButton = document.getElementById(`mathpix-tab-${format}`);
    if (tabButton) {
      tabButton.style.display = "";
      tabButton.removeAttribute("aria-disabled");
      logDebug(`Tab button shown for available format: ${format}`);
    }

    // Legacy: Mark format option as available (if radio buttons still exist)
    if (formatOption) {
      formatOption.classList.remove("unavailable");
      const radioInput = formatOption.querySelector('input[type="radio"]');
      if (radioInput) {
        radioInput.disabled = false;
      }
    }

    // Special handling for LaTeX format - provide multiple delimiter formats
    if (format === "latex") {
      this.populateLatexWithMultipleFormats(contentElement, content);
      return;
    }

    // Special handling for table formats
    if (
      format === "table-html" ||
      format === "table-markdown" ||
      format === "table-tsv"
    ) {
      this.populateTableFormat(format, content, contentElement);
      return;
    }

    // Special handling for HTML format - enhance any embedded tables
    if (format === "html") {
      this.populateHtmlFormatWithTableEnhancements(content, contentElement);
      return;
    }

    // Standard format handling for non-LaTeX formats
    // Apply enhanced syntax highlighting using Prism bridge
    const highlightingSuccess =
      this.controller.prismBridge?.applySyntaxHighlighting(
        contentElement,
        format,
        content,
      );

    // Prepare for existing MarkdownCodeCopy system
    const preElement = contentElement.parentElement;
    if (preElement && preElement.tagName === "PRE") {
      // Store original content for the existing copy system
      preElement.dataset.originalCode = content;

      // Add necessary classes for styling
      preElement.classList.add("code-block-container");

      // Trigger the existing copy button system
      if (
        window.MarkdownCodeCopy &&
        typeof window.MarkdownCodeCopy.init === "function"
      ) {
        // Re-initialize copy buttons for this specific container
        window.MarkdownCodeCopy.init(preElement.parentElement);
        logDebug(`Integrated with existing copy button system for ${format}`);
      }
    }

    logDebug(`Format ${format} populated successfully`, {
      length: content.length,
      syntaxHighlighting: highlightingSuccess,
      integratedWithCopySystem: !!preElement?.dataset.originalCode,
    });
  }

  /**
   * Populate LaTeX format with multiple delimiter options
   * Simply shows original, then $ version, then $$ version below it
   * @param {HTMLElement} contentElement - The LaTeX content element (the <code> tag)
   * @param {string} latexContent - The original LaTeX content
   */
  populateLatexWithMultipleFormats(contentElement, latexContent) {
    try {
      // Get wrapper and clean up any previous multi-format additions
      const preElement = contentElement.parentElement;
      const wrapper = preElement?.parentElement;

      if (wrapper) {
        // Remove any elements we added previously (marked with data attribute)
        const previousAdditions = wrapper.querySelectorAll(
          '[data-latex-addition="true"]',
        );
        previousAdditions.forEach((element) => element.remove());
        logDebug(
          `Cleaned up ${previousAdditions.length} previous LaTeX format additions`,
        );
      }

      // Transform LaTeX into multiple formats
      const transformed =
        LaTeXTransformer.transformWithFormatPreservation(latexContent);

      // Apply syntax highlighting to original in the existing code element
      this.controller.prismBridge?.applySyntaxHighlighting(
        contentElement,
        "latex",
        transformed.original,
      );

      // Set up copy for original
      if (preElement && preElement.tagName === "PRE") {
        preElement.dataset.originalCode = transformed.original;
      }

      if (!wrapper) return;

      // Add label for original
      const originalLabel = document.createElement("p");
      originalLabel.textContent = "LaTeX (From MathPix)";
      originalLabel.setAttribute("data-latex-addition", "true");
      originalLabel.style.marginTop = "0";
      originalLabel.style.marginBottom = "0.5rem";
      originalLabel.style.fontWeight = "600";
      wrapper.insertBefore(originalLabel, preElement);

      // Phase 2: Check user's delimiter preference
      // Only show MS Word conversion section if LaTeX delimiters are selected
      // (If Markdown delimiters selected, API already returns $ format, no conversion needed)
      let userDelimiterFormat = "latex"; // Default assumption

      if (window.getMathPixController) {
        try {
          const controller = window.getMathPixController();
          if (
            controller &&
            controller.uiManager &&
            controller.uiManager.getCurrentPreferences
          ) {
            const prefs = controller.uiManager.getCurrentPreferences();
            userDelimiterFormat = prefs.delimiterFormat || "latex";
            logDebug(
              "[Result Renderer] User delimiter preference:",
              userDelimiterFormat,
            );
          }
        } catch (e) {
          logWarn(
            "[Result Renderer] Could not retrieve delimiter preference, assuming LaTeX",
            e,
          );
        }
      }

      // Only show MS Word conversion section for LaTeX delimiter format
      // When Markdown delimiters selected, the original IS already in $ format
      if (userDelimiterFormat === "latex") {
        // Add section header for MS Word versions
        const wordHeader = document.createElement("p");
        wordHeader.textContent =
          "Versions for MS Word Equation Editor (automatically converted, may be inaccurate)";
        wordHeader.setAttribute("data-latex-addition", "true");
        wordHeader.style.marginTop = "1.5rem";
        wordHeader.style.marginBottom = "0.75rem";
        wordHeader.style.fontWeight = "600";
        wrapper.appendChild(wordHeader);

        // Add inline expression label
        const inlineLabel = document.createElement("p");
        inlineLabel.textContent = "Inline expression";
        inlineLabel.setAttribute("data-latex-addition", "true");
        inlineLabel.style.marginTop = "0";
        inlineLabel.style.marginBottom = "0.25rem";
        inlineLabel.style.fontSize = "0.9em";
        wrapper.appendChild(inlineLabel);

        // Add dollar format with its own wrapper
        const dollarWrapper = document.createElement("div");
        dollarWrapper.className = "code-block-wrapper";
        dollarWrapper.style.marginBottom = "1rem";
        dollarWrapper.setAttribute("data-latex-addition", "true");

        const dollarPre = document.createElement("pre");
        dollarPre.className = "code-block-container language-latex";
        dollarPre.tabIndex = 0;
        dollarPre.dataset.originalCode = transformed.dollarFormat;

        const dollarCode = document.createElement("code");
        dollarCode.className = "language-latex";
        this.controller.prismBridge?.applySyntaxHighlighting(
          dollarCode,
          "latex",
          transformed.dollarFormat,
        );

        dollarPre.appendChild(dollarCode);
        dollarWrapper.appendChild(dollarPre);

        // Clone and attach copy button to WRAPPER (not pre) so it doesn't scroll with content
        const originalCopyBtnDollar =
          preElement.querySelector(".code-copy-button");
        if (originalCopyBtnDollar) {
          const dollarCopyBtn = originalCopyBtnDollar.cloneNode(true);

          // Attach click handler to copy the dollar format
          dollarCopyBtn.addEventListener("click", async () => {
            try {
              await navigator.clipboard.writeText(transformed.dollarFormat);
              // Match MarkdownCodeCopy behavior
              showCopyButtonStatus(dollarCopyBtn, COPIED_TEXT);
              announceCopyResult(true);
              logDebug("Dollar format copied to clipboard");
            } catch (error) {
              showCopyButtonStatus(dollarCopyBtn, COPY_FAILED_TEXT);
              announceCopyResult(false);
              logError("Failed to copy dollar format", error);
            }
          });

          dollarWrapper.appendChild(dollarCopyBtn);
          logDebug("Copy button cloned and attached for dollar format");
        }
        wrapper.appendChild(dollarWrapper);

        // Add single line expression label
        const displayLabel = document.createElement("p");
        displayLabel.textContent = "Single line expression";
        displayLabel.setAttribute("data-latex-addition", "true");
        displayLabel.style.marginTop = "0";
        displayLabel.style.marginBottom = "0.25rem";
        displayLabel.style.fontSize = "0.9em";
        wrapper.appendChild(displayLabel);

        // Add double dollar format with its own wrapper
        const doubleWrapper = document.createElement("div");
        doubleWrapper.className = "code-block-wrapper";
        doubleWrapper.setAttribute("data-latex-addition", "true");

        const doublePre = document.createElement("pre");
        doublePre.className = "code-block-container language-latex";
        doublePre.tabIndex = 0;
        doublePre.dataset.originalCode = transformed.doubleDollarFormat;

        const doubleCode = document.createElement("code");
        doubleCode.className = "language-latex";
        this.controller.prismBridge?.applySyntaxHighlighting(
          doubleCode,
          "latex",
          transformed.doubleDollarFormat,
        );

        doublePre.appendChild(doubleCode);
        doubleWrapper.appendChild(doublePre);

        // Clone and attach copy button to WRAPPER (not pre) so it doesn't scroll with content
        const originalCopyBtnDouble =
          preElement.querySelector(".code-copy-button");
        if (originalCopyBtnDouble) {
          const doubleCopyBtn = originalCopyBtnDouble.cloneNode(true);

          // Attach click handler to copy the double dollar format
          doubleCopyBtn.addEventListener("click", async () => {
            try {
              await navigator.clipboard.writeText(
                transformed.doubleDollarFormat,
              );
              // Match MarkdownCodeCopy behavior
              showCopyButtonStatus(doubleCopyBtn, COPIED_TEXT);
              announceCopyResult(true);
              logDebug("Double dollar format copied to clipboard");
            } catch (error) {
              showCopyButtonStatus(doubleCopyBtn, COPY_FAILED_TEXT);
              announceCopyResult(false);
              logError("Failed to copy double dollar format", error);
            }
          });

          doubleWrapper.appendChild(doubleCopyBtn);
          logDebug("Copy button cloned and attached for double format");
        }
        wrapper.appendChild(doubleWrapper);

        logInfo(
          "Added dollar and double-dollar LaTeX formats with labels and copy buttons (LaTeX delimiters selected)",
        );
      } else {
        logInfo(
          "Skipped MS Word conversion section - Markdown delimiters already selected by user",
        );
      }
    } catch (error) {
      logError("Failed to add alternative LaTeX formats", error);
      // Fallback - just show original
      this.applySingleLatexFormat(contentElement, latexContent);
    }
  }

  /**
   * Apply single LaTeX format (fallback when transformation fails)
   * @param {HTMLElement} contentElement - The content element
   * @param {string} latexContent - The LaTeX content
   */
  applySingleLatexFormat(contentElement, latexContent) {
    logDebug("Applying single LaTeX format (fallback mode)");

    // Apply syntax highlighting using Prism bridge
    const highlightingSuccess =
      this.controller.prismBridge?.applySyntaxHighlighting(
        contentElement,
        "latex",
        latexContent,
      );

    // Set up copy button
    const preElement = contentElement.parentElement;
    if (preElement && preElement.tagName === "PRE") {
      preElement.dataset.originalCode = latexContent;
      preElement.classList.add("code-block-container");

      if (
        window.MarkdownCodeCopy &&
        typeof window.MarkdownCodeCopy.init === "function"
      ) {
        window.MarkdownCodeCopy.init(preElement.parentElement);
      }
    }

    logDebug("Single LaTeX format applied (fallback)", {
      syntaxHighlighting: highlightingSuccess,
    });
  }

  /**
   * Populate table format content with proper rendering and export options
   * @param {string} format - Format type (table-html, table-markdown, table-tsv)
   * @param {string} content - Table content
   * @param {HTMLElement} contentElement - Target element
   */
  populateTableFormat(format, content, contentElement) {
    // Store original table HTML for styling toggle functionality
    if (format === "table-html") {
      this.controller.originalTableHtml = content;
      logDebug("Original table HTML stored for styling toggle");
    }
    logDebug(`Populating table format: ${format}`, {
      contentLength: content.length,
    });

    const preElement = contentElement.parentElement;
    const wrapper = preElement?.parentElement;

    if (!wrapper) {
      logWarn("No wrapper element found for table format");
      return;
    }

    try {
      // Clean up previous content
      const previousAdditions = wrapper.querySelectorAll(
        '[data-table-addition="true"]',
      );
      previousAdditions.forEach((el) => el.remove());

      // Determine display approach based on format
      switch (format) {
        case "table-html":
          this.renderTableHtml(content, contentElement, wrapper);
          break;
        case "table-markdown":
          this.renderTableMarkdown(content, contentElement, wrapper);
          break;
        case "table-tsv":
          this.renderTableTsv(content, contentElement, wrapper);
          break;
      }

      // Add table-specific export options
      this.addTableExportOptions(format, content, wrapper);

      logInfo(`Table format ${format} populated successfully`);
    } catch (error) {
      logError(`Failed to populate table format ${format}`, error);
      contentElement.textContent = `Error displaying ${format}: ${error.message}`;
    }
  }

  /**
   * Populate HTML format with automatic table accessibility enhancements
   * @param {string} content - HTML content that may contain tables
   * @param {HTMLElement} contentElement - Target element for content
   */
  populateHtmlFormatWithTableEnhancements(content, contentElement) {
    // Check if content contains tables
    const hasTable = /<table[^>]*>/i.test(content);

    if (hasTable) {
      logDebug("HTML format contains tables - applying ARIA enhancements");

      // Parse HTML to enhance tables
      const parser = new DOMParser();
      const doc = parser.parseFromString(content, "text/html");
      const tables = doc.querySelectorAll("table");

      // Enhance each table with ARIA
      tables.forEach((table, index) => {
        this.enhanceTableAccessibility(table);
        logDebug(`Enhanced table ${index + 1} in HTML format`);
      });

      // Get the enhanced HTML
      content = doc.body.innerHTML;
    }

    // Apply standard syntax highlighting
    const highlightingSuccess =
      this.controller.prismBridge?.applySyntaxHighlighting(
        contentElement,
        "html",
        content,
      );

    // Prepare for existing MarkdownCodeCopy system
    const preElement = contentElement.parentElement;
    if (preElement && preElement.tagName === "PRE") {
      preElement.dataset.originalCode = content;
      preElement.classList.add("code-block-container");

      if (
        window.MarkdownCodeCopy &&
        typeof window.MarkdownCodeCopy.init === "function"
      ) {
        window.MarkdownCodeCopy.init(preElement.parentElement);
        logDebug(`Integrated HTML format with copy button system`);
      }
    }

    logDebug(`HTML format populated successfully`, {
      length: content.length,
      syntaxHighlighting: highlightingSuccess,
      tablesEnhanced: hasTable,
    });
  }

  /**
   * Render HTML table with preview
   */
  renderTableHtml(content, contentElement, wrapper) {
    // Count table rows for performance optimisation
    const rowCount = (content.match(/<tr>/g) || []).length;
    const isLargeTable = rowCount > 50;

    if (isLargeTable) {
      this.showNotification(
        `Large table detected (${rowCount} rows). Preview may take a moment to render.`,
        "info",
      );
    }

    // Add preview section
    const previewLabel = document.createElement("p");
    previewLabel.textContent = "Table Preview:";
    previewLabel.setAttribute("data-table-addition", "true");
    previewLabel.style.fontWeight = "600";
    previewLabel.style.marginBottom = "0.5rem";
    wrapper.insertBefore(previewLabel, contentElement.parentElement);

    // Create preview container with processed HTML (applies user styling preference)
    const previewContainer = document.createElement("div");
    previewContainer.className = "table-preview-container";
    previewContainer.setAttribute("data-table-addition", "true");

    // Apply styling preference to preview
    let processedHtml = this.getProcessedTableHtml(content);

    // Always unhide asciimath in PREVIEW for visual display
    // (code block keeps original formatting based on checkbox)
    const parser = new DOMParser();
    const previewDoc = parser.parseFromString(processedHtml, "text/html");

    // Unhide asciimath tags for currency display
    const asciimathTags = previewDoc.querySelectorAll("asciimath");
    asciimathTags.forEach((tag) => {
      tag.setAttribute("style", "display: inline;");
    });

    // Ensure mathml and latex stay hidden
    const mathmlTags = previewDoc.querySelectorAll("mathml");
    mathmlTags.forEach((tag) => {
      tag.setAttribute("style", "display: none;");
    });

    const latexTags = previewDoc.querySelectorAll("latex");
    latexTags.forEach((tag) => {
      tag.setAttribute("style", "display: none;");
    });

    previewContainer.innerHTML = previewDoc.body.innerHTML;

    logDebug("Table preview prepared with currency visibility", {
      asciimathUnhidden: asciimathTags.length,
      mathmlHidden: mathmlTags.length,
      latexHidden: latexTags.length,
    });

    previewContainer.style.marginBottom = "1rem";
    previewContainer.style.overflow = "auto";

    // Enhance table accessibility with ARIA attributes
    const table = previewContainer.querySelector("table");
    if (table) {
      const enhanceSuccess = this.enhanceTableAccessibility(table);
      if (enhanceSuccess) {
        logInfo("Table accessibility enhancements applied to preview");
      }
    }

    wrapper.insertBefore(previewContainer, contentElement.parentElement);

    // Process any mathematics within table cells (fire-and-forget)
    if (window.mathJaxManager) {
      window.mathJaxManager
        .queueTypeset(previewContainer)
        .then(() => logDebug("MathJax processed table format preview"))
        .catch((error) =>
          logWarn("Failed to process math in table format preview", error),
        );
    } else if (window.MathJax && window.MathJax.typesetPromise) {
      window.MathJax.typesetPromise([previewContainer]).catch((error) =>
        logWarn("Failed to process math in table format preview", error),
      );
    }

    // Add source code section
    const sourceLabel = document.createElement("p");
    sourceLabel.textContent = "HTML Source:";
    sourceLabel.setAttribute("data-table-addition", "true");
    sourceLabel.style.fontWeight = "600";
    sourceLabel.style.marginBottom = "0.5rem";
    wrapper.insertBefore(sourceLabel, contentElement.parentElement);

    // Apply syntax highlighting to HTML source (with styling preference)
    const sourceHtml = this.getProcessedTableHtml(content);
    this.controller.prismBridge?.applySyntaxHighlighting(
      contentElement,
      "html",
      sourceHtml,
    );

    // Set up copy functionality (uses processed HTML)
    const preElement = contentElement.parentElement;
    if (preElement) {
      preElement.dataset.originalCode = sourceHtml;
    }
  }

  /**
   * Render Markdown table
   */
  renderTableMarkdown(content, contentElement, wrapper) {
    const label = document.createElement("p");
    label.textContent = "Markdown Table Format:";
    label.setAttribute("data-table-addition", "true");
    label.style.fontWeight = "600";
    label.style.marginBottom = "0.5rem";
    wrapper.insertBefore(label, contentElement.parentElement);

    // Apply syntax highlighting
    this.controller.prismBridge?.applySyntaxHighlighting(
      contentElement,
      "markdown",
      content,
    );

    const preElement = contentElement.parentElement;
    if (preElement) {
      preElement.dataset.originalCode = content;
    }
  }

  /**
   * Render TSV (Tab-Separated Values)
   */
  renderTableTsv(content, contentElement, wrapper) {
    const label = document.createElement("p");
    label.textContent = "Tab-Separated Values (TSV):";
    label.setAttribute("data-table-addition", "true");
    label.style.fontWeight = "600";
    label.style.marginBottom = "0.5rem";
    wrapper.insertBefore(label, contentElement.parentElement);

    // Show TSV with basic formatting
    contentElement.textContent = content;
    contentElement.style.fontFamily = "monospace";
    contentElement.style.whiteSpace = "pre";

    const preElement = contentElement.parentElement;
    if (preElement) {
      preElement.dataset.originalCode = content;
    }
  }

  /**
   * Enhance table accessibility with ARIA attributes
   * Safe improvements that work for all table structures
   * @param {HTMLElement} table - Table element to enhance
   * @returns {boolean} True if enhancement successful
   */
  enhanceTableAccessibility(table) {
    if (!table) {
      logWarn("No table provided for accessibility enhancement");
      return false;
    }

    try {
      // Add table role if not present
      if (!table.hasAttribute("role")) {
        table.setAttribute("role", "table");
      }

      // Add caption for screen readers if missing
      if (!table.querySelector("caption")) {
        // Add developer note as HTML comment
        const note = document.createComment(`
  ACCESSIBILITY NOTE: This table has basic ARIA enhancements applied automatically.
  
  REQUIRED: Customise the caption below to describe this specific table's content.
  
  RECOMMENDED: Further semantic improvements:
  - Convert first row to <thead> with <th> elements if it contains headers
  - Add scope="col" or scope="row" to <th> elements
  - Consider adding a summary for complex tables
  - Verify ARIA roles match your table structure
  
  The caption below is visually hidden (sr-only) but announced by screen readers.
`);
        table.insertBefore(note, table.firstChild);

        const caption = document.createElement("caption");
        caption.textContent = "Table extracted from image via MathPix OCR";
        caption.className = "sr-only"; // Screen reader only
        caption.style.position = "absolute";
        caption.style.width = "1px";
        caption.style.height = "1px";
        caption.style.padding = "0";
        caption.style.margin = "-1px";
        caption.style.overflow = "hidden";
        caption.style.clip = "rect(0, 0, 0, 0)";
        caption.style.whiteSpace = "nowrap";
        caption.style.border = "0";
        table.insertBefore(caption, table.firstChild.nextSibling);
        logDebug("Added screen reader caption to table with developer note");
      }
      // Add row roles
      const rows = table.querySelectorAll("tr");
      rows.forEach((row) => {
        if (!row.hasAttribute("role")) {
          row.setAttribute("role", "row");
        }
      });

      // Add cell roles to all td elements
      const cells = table.querySelectorAll("td");
      cells.forEach((cell) => {
        if (!cell.hasAttribute("role")) {
          cell.setAttribute("role", "cell");
        }
      });

      // Add cell roles to any th elements (unlikely but possible)
      const headers = table.querySelectorAll("th");
      headers.forEach((header) => {
        if (!header.hasAttribute("role")) {
          const scope = header.getAttribute("scope");
          if (scope === "row") {
            header.setAttribute("role", "rowheader");
          } else {
            header.setAttribute("role", "columnheader");
          }
        }
      });

      // Add keyboard navigation hint
      table.setAttribute(
        "aria-label",
        "Use arrow keys to navigate table cells",
      );

      logDebug("Table accessibility enhanced", {
        rows: rows.length,
        cells: cells.length,
        headers: headers.length,
        hasCaption: !!table.querySelector("caption"),
      });

      return true;
    } catch (error) {
      logError("Failed to enhance table accessibility", error);
      return false;
    }
  }

  /**
   * Remove inline styles from table HTML
   * Allows users to apply custom CSS styling
   * @param {string} tableHtml - Original table HTML with inline styles
   * @returns {string} Clean table HTML without inline styles
   */
  stripInlineTableStyles(tableHtml) {
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(tableHtml, "text/html");
      const table = doc.querySelector("table");

      if (!table) {
        logWarn("No table found in HTML for style stripping");
        return tableHtml;
      }

      // Remove inline styles from table and all descendants
      const elementsWithStyles = table.querySelectorAll("[style]");
      let removedCount = 0;

      elementsWithStyles.forEach((element) => {
        element.removeAttribute("style");
        removedCount++;
      });

      // Re-hide mathml and latex tags to prevent triple display of currency
      // Only asciimath should be visible when styles are stripped
      const mathmlElements = table.querySelectorAll("mathml");
      mathmlElements.forEach((element) => {
        element.setAttribute("style", "display: none;");
      });

      const latexElements = table.querySelectorAll("latex");
      latexElements.forEach((element) => {
        element.setAttribute("style", "display: none;");
      });

      logDebug("Re-hidden mathml and latex tags after style stripping", {
        mathmlCount: mathmlElements.length,
        latexCount: latexElements.length,
      });

      // Also remove style classes that might contain inline-like styling
      const elementsWithClasses = table.querySelectorAll("[class]");
      elementsWithClasses.forEach((element) => {
        // Keep structural classes, remove styling classes
        const classes = element.className.split(" ");
        const keepClasses = classes.filter((cls) => {
          // Keep: structural, semantic, utility classes
          // Remove: presentation-specific classes
          return !cls.match(
            /(border|padding|margin|color|background|text-align|width|height)/i,
          );
        });

        if (keepClasses.length > 0) {
          element.className = keepClasses.join(" ");
        } else {
          element.removeAttribute("class");
        }
      });

      const cleanHtml = table.outerHTML;

      logInfo("Table inline styles stripped", {
        originalLength: tableHtml.length,
        cleanedLength: cleanHtml.length,
        stylesRemoved: removedCount,
        reductionPercent: Math.round(
          (1 - cleanHtml.length / tableHtml.length) * 100,
        ),
      });

      return cleanHtml;
    } catch (error) {
      logError("Failed to strip inline table styles", error);
      return tableHtml; // Return original on error
    }
  }

  /**
   * Get current table HTML with optional style stripping and ARIA enhancement
   * Processes table for copyable source code with accessibility improvements
   * @param {string} originalHtml - Original table HTML from MathPix
   * @returns {string} Processed table HTML (with ARIA, styled or clean based on preference)
   */
  getProcessedTableHtml(originalHtml) {
    const preserveStylesCheckbox = document.getElementById(
      "mathpix-preserve-table-styles",
    );
    const shouldPreserveStyles = preserveStylesCheckbox
      ? preserveStylesCheckbox.checked
      : true;

    // Step 1: Handle styling preference
    let processedHtml = shouldPreserveStyles
      ? originalHtml
      : this.stripInlineTableStyles(originalHtml);

    // Step 2: Add ARIA enhancements to source code for accessibility
    processedHtml = this.addAriaToTableHtml(processedHtml);

    logDebug("Table HTML processed for source code", {
      preservedStyles: shouldPreserveStyles,
      ariaEnhanced: true,
    });

    return processedHtml;
  }

  /**
   * Add ARIA attributes to table HTML string (for source code)
   * Creates accessible HTML that users can copy and use
   * @param {string} tableHtml - Table HTML to enhance
   * @returns {string} Table HTML with ARIA attributes
   */
  addAriaToTableHtml(tableHtml) {
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(tableHtml, "text/html");
      const table = doc.querySelector("table");

      if (!table) {
        logWarn("No table found in HTML for ARIA enhancement");
        return tableHtml;
      }

      // Apply same enhancements as preview
      this.enhanceTableAccessibility(table);

      // Return enhanced HTML
      const enhancedHtml = table.outerHTML;

      logDebug("ARIA attributes added to source code", {
        originalLength: tableHtml.length,
        enhancedLength: enhancedHtml.length,
      });

      return enhancedHtml;
    } catch (error) {
      logError("Failed to add ARIA to table HTML", error);
      return tableHtml; // Return original on error
    }
  }

  /**
   * Add table-specific export options
   */
  addTableExportOptions(format, content, wrapper) {
    const exportContainer = document.createElement("div");
    exportContainer.className = "table-export-options";
    exportContainer.setAttribute("data-table-addition", "true");
    exportContainer.style.marginTop = "1rem";
    exportContainer.style.display = "flex";
    exportContainer.style.gap = "0.5rem";

    // Icons from the shared library, kept at the old literals' 21px size and
    // baseline position by mathpix-inline-icon (rules in mathpix-main.css).
    const tableIcon = (name) =>
      typeof window.getIcon === "function"
        ? window.getIcon(name, { className: "mathpix-inline-icon" })
        : `<span aria-hidden="true" data-icon="${name}"></span>`;

    // Download button
    const downloadBtn = document.createElement("button");
    downloadBtn.className = "action-button";
    downloadBtn.innerHTML = tableIcon("disk") + " Download";
    downloadBtn.onclick = () => this.downloadTableFormat(format, content);

    // Copy button
    const copyBtn = document.createElement("button");
    copyBtn.className = "action-button";
    copyBtn.innerHTML = tableIcon("clipboard") + " Copy";
    copyBtn.onclick = () => this.copyTableToClipboard(content, format);

    exportContainer.appendChild(downloadBtn);
    exportContainer.appendChild(copyBtn);

    wrapper.appendChild(exportContainer);
  }

  /**
   * Download table in specified format
   */
  downloadTableFormat(format, content) {
    const extension =
      format === "table-html"
        ? "html"
        : format === "table-markdown"
          ? "md"
          : "tsv";

    const blob = new Blob([content], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `table.${extension}`;
    a.click();
    URL.revokeObjectURL(url);

    this.showNotification(
      `Table downloaded as ${extension.toUpperCase()}`,
      "success",
    );
  }

  /**
   * Copy table content to clipboard
   */
  async copyTableToClipboard(content, format) {
    try {
      await navigator.clipboard.writeText(content);
      this.showNotification("Table copied to clipboard!", "success");
    } catch (error) {
      this.showNotification("Failed to copy table", "error");
      logError("Table copy failed", error);
    }
  }

  /**
   * Show specific format panel.
   *
   * WARNING — two independent tab-switching systems exist in this codebase:
   *
   *   1. This one (mathpix-result-renderer.js `showFormat`) manages the
   *      canonical upload-mode panels. It uses `.selected` on tab buttons
   *      (not `.active`) and `.active` on panels via the cached
   *      `formatPanels` map, matching by `tab.dataset.format`.
   *
   *   2. The resume-mode system is
   *      core/session-restorer/session-restorer-pdf.js `switchTab`, which
   *      uses `.active` on buttons AND panels, plus `aria-selected` via
   *      direct setAttribute, plus `panel.hidden`.
   *
   * If you add a new format or a new mode, you MUST update BOTH systems,
   * OR document in a comment why only one is affected. Cross-system state
   * leaks were the root cause of the 8A-8 regression where resume tab
   * buttons kept stale `.active` classes after upload-mode tab switching.
   * See mathpix-scripts/docs/chemistry-phase8-masterplan.md § 8A-8.
   *
   * This duplication is a candidate for consolidation in a future phase
   * (8F or 9). Do NOT introduce more duplicate conventions.
   *
   * @param {string} format - Format to show
   */
  showFormat(format) {
    // Phase 8A-9: guard against falsy format (e.g. from unscoped query
    // matching a resume tab with no data-format attribute)
    if (!format) {
      logWarn("showFormat called with falsy format — aborting", { format });
      return;
    }

    logInfo(`Switching to format: ${format}`);

    // Phase 8A-9: scope tab query to upload output container to avoid
    // accidentally mutating resume/PDF tabs that share the same CSS class.
    // Fallback to document for safety if the container isn't cached yet.
    const tabScope = this.elements["output-container"] || document;
    const allTabs = tabScope.querySelectorAll(
      '.mathpix-tab-header[role="tab"]',
    );
    allTabs.forEach((tab) => {
      const isSelected = tab.dataset.format === format;
      tab.setAttribute("aria-selected", isSelected.toString());
      // WCAG: Only selected tab should be in tab order
      tab.setAttribute("tabindex", isSelected ? "0" : "-1");
      if (isSelected) {
        tab.classList.add("selected");
      } else {
        tab.classList.remove("selected");
      }
    });

    // Update all panels - show/hide and set aria-hidden
    Object.entries(this.elements.formatPanels || {}).forEach(([fmt, panel]) => {
      if (panel) {
        const isVisible = fmt === format;

        // Toggle active class for CSS styling
        if (isVisible) {
          panel.classList.add("active");
        } else {
          panel.classList.remove("active");
        }

        // Set aria-hidden for screen readers
        panel.setAttribute("aria-hidden", (!isVisible).toString());

        // Remove tabindex from hidden panels, add to visible panel
        if (isVisible) {
          panel.setAttribute("tabindex", "0");
        } else {
          panel.removeAttribute("tabindex");
        }
      }
    });

    // Update current format
    this.currentFormat = format;

    logDebug(`Format switched to: ${format}`, {
      panelVisible:
        this.elements.formatPanels?.[format]?.classList.contains("active"),
      tabSelected:
        document
          .getElementById(`mathpix-tab-${format}`)
          ?.getAttribute("aria-selected") === "true",
    });
  }

  // Skip link method removed - arrow key navigation provides direct access to content

  /**
   * Reset all format options to available state
   */
  resetFormatOptions() {
    // Phase 8A-9: scope to upload output container to avoid resetting
    // resume/PDF tabs that share the same CSS class
    const tabScope = this.elements["output-container"] || document;
    tabScope
      .querySelectorAll('.mathpix-tab-header[role="tab"]')
      .forEach((tab) => {
        tab.classList.remove("unavailable");
        tab.removeAttribute("aria-disabled");
        tab.style.display = ""; // Show all tabs initially
      });

    // Hide table tabs by default (shown only when tables detected)
    const tableTabs = [
      "mathpix-tab-table-html",
      "mathpix-tab-table-markdown",
      "mathpix-tab-table-tsv",
    ];
    tableTabs.forEach((tabId) => {
      const tab = document.getElementById(tabId);
      if (tab) {
        tab.style.display = "none";
        tab.setAttribute("aria-disabled", "true");
      }
    });

    // Clear empty content styling
    Object.values(this.elements.formatContents || {}).forEach((element) => {
      if (element) {
        element.classList.remove("empty-content");
      }
    });

    logDebug("Format options reset, table tabs hidden by default");
  }

  /**
   * Select first available format and display it
   */
  selectFirstAvailableFormat() {
    // Phase 8A-9: scope to upload output container to avoid matching
    // resume tabs (which lack data-format, producing showFormat(undefined))
    const tabScope = this.elements["output-container"] || document;
    const availableTab = tabScope.querySelector(
      '.mathpix-tab-header[role="tab"]:not([aria-disabled="true"]):not([style*="display: none"])',
    );
    if (availableTab) {
      const format = availableTab.dataset.format;
      this.showFormat(format);
      logDebug(`Auto-selected first available format: ${format}`);
    } else {
      // Fallback to JSON which should always be available
      this.showFormat("json");
    }
  }

  /**
   * Update metadata display
   * @param {Object} result - Processing result
   */
  updateMetadata(result) {
    // Update confidence
    if (this.elements.confidence) {
      const confidencePercent = Math.round((result.confidence || 0) * 100);
      this.elements.confidence.textContent = `${confidencePercent}%`;
    }

    // Update type
    if (this.elements.type) {
      const types = [];
      if (result.isHandwritten) types.push("Handwritten");
      if (result.isPrinted) types.push("Printed");
      if (result.containsTable) types.push("Contains Table");
      this.elements.type.textContent = types.join(", ") || "Unknown";
    }

    // Update available formats
    if (this.elements.formats) {
      const availableFormats = [];
      if (result.latex) availableFormats.push("LaTeX");
      if (result.mathml) availableFormats.push("MathML");
      if (result.asciimath) availableFormats.push("AsciiMath");
      if (result.html) availableFormats.push("HTML");
      if (result.markdown) availableFormats.push("Markdown");

      // Add table formats if available
      if (result.tableHtml) availableFormats.push("Table (HTML)");
      if (result.tableMarkdown) availableFormats.push("Table (Markdown)");
      if (result.tsv) availableFormats.push("Table (TSV)");

      availableFormats.push("JSON"); // Always available

      this.elements.formats.textContent = availableFormats.join(", ");
    }
  }

  // =============================================================================
  // PHASE 3.2: LINE DATA DISPLAY METHODS
  // =============================================================================

  /**
   * Display line-level processing data
   * @param {Array} lineData - Line data array from MathPix API response
   */
  displayLineData(lineData) {
    logInfo("Displaying line data", {
      lineCount: lineData?.length || 0,
      hasData: !!lineData && lineData.length > 0,
    });

    // Get line data section element
    const lineDataSection = document.getElementById(
      "mathpix-line-data-section",
    );
    const lineDataContent = document.getElementById(
      "mathpix-line-data-content",
    );

    if (!lineDataSection || !lineDataContent) {
      logWarn("Line data section elements not found in DOM");
      return;
    }

    // Check if line data is available
    if (!lineData || !Array.isArray(lineData) || lineData.length === 0) {
      logInfo("No line data available to display");
      lineDataSection.hidden = true;
      return;
    }

    try {
      // Clear previous content
      lineDataContent.innerHTML = "";

      // Create summary section
      const summaryHtml = this.createLineDataSummary(lineData);
      lineDataContent.appendChild(summaryHtml);

      // Create details section
      const detailsHtml = this.createLineDataDetails(lineData);
      lineDataContent.appendChild(detailsHtml);

      // Show the section
      lineDataSection.hidden = false;

      logInfo("Line data displayed successfully", {
        totalLines: lineData.length,
        includedLines: lineData.filter((line) => line.conversion_output).length,
        excludedLines: lineData.filter((line) => !line.conversion_output)
          .length,
      });
    } catch (error) {
      logError("Failed to display line data", error);
      this.showNotification("Failed to display processing details", "error");
      lineDataSection.hidden = true;
    }
  }

  /**
   * Create line data summary with statistics
   * @param {Array} lineData - Line data array
   * @returns {HTMLElement} Summary container element
   */
  createLineDataSummary(lineData) {
    const summaryContainer = document.createElement("div");
    summaryContainer.className = "line-data-summary";

    // Calculate statistics
    const totalLines = lineData.length;
    const includedLines = lineData.filter(
      (line) => line.conversion_output,
    ).length;
    const excludedLines = totalLines - includedLines;

    // Count by type
    const typeCounts = {};
    const excludedTypes = {};

    lineData.forEach((line) => {
      const type = line.type || "unknown";

      if (!typeCounts[type]) {
        typeCounts[type] = 0;
        excludedTypes[type] = 0;
      }

      typeCounts[type]++;

      if (!line.conversion_output) {
        excludedTypes[type]++;
      }
    });

    // Create summary heading
    const heading = document.createElement("h4");
    heading.textContent = "Processing Summary:";
    heading.style.marginTop = "0";
    heading.style.marginBottom = "0.75rem";
    summaryContainer.appendChild(heading);

    // Create summary list
    const summaryList = document.createElement("ul");
    summaryList.className = "line-data-summary-list";
    summaryList.style.listStyle = "none";
    summaryList.style.padding = "0";
    summaryList.style.margin = "0";

    // Add type summaries
    Object.keys(typeCounts).forEach((type) => {
      const count = typeCounts[type];
      const excluded = excludedTypes[type];
      const included = count - excluded;

      const item = document.createElement("li");
      item.style.marginBottom = "0.5rem";

      const typeLabel = this.getTypeLabel(type);

      if (excluded > 0) {
        item.innerHTML = `${getIcon("bullet")} ${count} ${typeLabel}${
          count > 1 ? "s" : ""
        } (${included} included, ${excluded} excluded)`;
      } else {
        item.innerHTML = `${getIcon("bullet")} ${count} ${typeLabel}${
          count > 1 ? "s" : ""
        } (all included)`;
      }

      summaryList.appendChild(item);
    });

    summaryContainer.appendChild(summaryList);

    logDebug("Line data summary created", {
      totalLines,
      includedLines,
      excludedLines,
      typeCount: Object.keys(typeCounts).length,
    });

    return summaryContainer;
  }

  /**
   * Create detailed line data breakdown
   * @param {Array} lineData - Line data array
   * @returns {HTMLElement} Details container element
   */
  createLineDataDetails(lineData) {
    const detailsContainer = document.createElement("div");
    detailsContainer.className = "line-data-details";
    detailsContainer.style.marginTop = "1.5rem";

    // Create details heading
    const heading = document.createElement("h4");
    heading.textContent = "Element Details:";
    heading.style.marginTop = "0";
    heading.style.marginBottom = "0.75rem";
    detailsContainer.appendChild(heading);

    // Create details list
    const detailsList = document.createElement("ul");
    detailsList.className = "line-data-details-list";
    detailsList.style.listStyle = "none";
    detailsList.style.padding = "0";
    detailsList.style.margin = "0";

    // Add each line
    lineData.forEach((line, index) => {
      const item = document.createElement("li");
      item.className = "line-data-item";
      item.style.marginBottom = "1rem";
      item.style.paddingBottom = "1rem";
      item.style.borderBottom = "1px solid var(--border-color, #e0e0e0)";

      // Status indicator and type
      const statusIcon = line.conversion_output
        ? getIcon("check")
        : getIcon("warning");
      const statusText = line.conversion_output ? "Included" : "Excluded";
      const typeLabel = this.getTypeLabel(line.type, line.subtype);

      const header = document.createElement("div");
      header.style.fontWeight = "600";
      header.style.marginBottom = "0.25rem";
      header.innerHTML = `${statusIcon} Line ${index + 1}: ${typeLabel}`;

      // Add screen reader text for status
      const srStatus = document.createElement("span");
      srStatus.className = "sr-only";
      srStatus.textContent = ` (${statusText})`;
      header.appendChild(srStatus);

      item.appendChild(header);

      // Add confidence if included
      if (line.conversion_output && line.confidence !== undefined) {
        const confidenceText = document.createElement("div");
        confidenceText.style.fontSize = "0.9em";
        confidenceText.style.marginBottom = "0.25rem";

        const confidenceLevel = this.getConfidenceLevel(line.confidence);
        const confidencePercent = Math.round(line.confidence * 100);

        confidenceText.textContent = `Confidence: ${confidencePercent}% (${confidenceLevel})`;
        item.appendChild(confidenceText);
      }

      // Add exclusion reason if excluded
      if (!line.conversion_output && line.error_id) {
        const reasonText = document.createElement("div");
        reasonText.style.fontSize = "0.9em";
        reasonText.style.color = "var(--warning-color, #856404)";
        reasonText.style.marginTop = "0.25rem";

        const reasonLabel = this.getErrorReason(line.error_id);
        reasonText.textContent = `Excluded: ${reasonLabel}`;
        item.appendChild(reasonText);
      }

      detailsList.appendChild(item);
    });

    detailsContainer.appendChild(detailsList);

    logDebug("Line data details created", {
      itemCount: lineData.length,
    });

    return detailsContainer;
  }

  /**
   * Get confidence level classification
   * @param {number} confidence - Confidence value (0-1)
   * @returns {string} Confidence level description
   */
  getConfidenceLevel(confidence) {
    if (confidence >= 0.95) return "Very High";
    if (confidence >= 0.85) return "High";
    if (confidence >= 0.7) return "Medium";
    return "Low";
  }

  // ===========================================================================
  // CHEMISTRY PANEL: DELEGATES (Phase 17, parcel V4b, 28 November 2026)
  //
  // The chemistry panel's code lives in mathpix-scripts/core/mathpix-chemistry-panel.js
  // (window.MathPixChemistryPanel). The 25 methods below keep their names and signatures and
  // hand every call to one panel made with no options (root the document, no id prefix, no
  // announce function), so MathPix behaves as it did. _chemistryData and _currentStructureIndex
  // are proxies onto the panel's own fields, so code that reads or writes them from outside
  // (the PDF mode, the restorer, the downloader, the tests) reaches the one copy.
  // showChemistryTab and announceToScreenReader stay here.
  // ===========================================================================

  /**
   * The shared chemistry panel, made on first use. If the shared file is not loaded this logs an
   * error and returns null, and every delegate then returns what it returned for no chemistry.
   * @returns {Object|null} The panel, or null
   * @private
   */
  _getChemistryPanel() {
    if (this._chemistryPanelInstance) return this._chemistryPanelInstance;
    const factory = window.MathPixChemistryPanel;
    if (!factory || typeof factory.create !== "function") {
      logError("window.MathPixChemistryPanel is not loaded; the chemistry panel cannot run");
      return null;
    }
    this._chemistryPanelInstance = factory.create();
    return this._chemistryPanelInstance;
  }

  /**
   * Call one panel method.
   * @param {string} name - Panel method name
   * @param {Array} args - Arguments to pass
   * @param {*} [missingResult] - Returned when the panel is not loaded
   * @returns {*} What the panel method returned
   * @private
   */
  _callChemistryPanel(name, args, missingResult) {
    const panel = this._getChemistryPanel();
    if (!panel) return missingResult;
    return panel[name](...args);
  }

  get _chemistryData() {
    return this._getChemistryPanel()?._chemistryData;
  }

  set _chemistryData(value) {
    const panel = this._getChemistryPanel();
    if (panel) panel._chemistryData = value;
  }

  get _currentStructureIndex() {
    return this._getChemistryPanel()?._currentStructureIndex;
  }

  set _currentStructureIndex(value) {
    const panel = this._getChemistryPanel();
    if (panel) panel._currentStructureIndex = value;
  }

  populateChemistryFormat(smilesArray) {
    return this._callChemistryPanel("populateChemistryFormat", [smilesArray]);
  }

  async _prefetchAllChemistryData() {
    return await this._callChemistryPanel("_prefetchAllChemistryData", []);
  }

  async _prefetchPubChemForItem(item, index) {
    return await this._callChemistryPanel("_prefetchPubChemForItem", [item, index]);
  }

  _backPopulateFromPubChem(item, result) {
    return this._callChemistryPanel("_backPopulateFromPubChem", [item, result]);
  }

  _dispatchChemistrySettingsChanged(detail) {
    return this._callChemistryPanel("_dispatchChemistrySettingsChanged", [detail]);
  }

  restoreChemistryFromManifest(manifest) {
    return this._callChemistryPanel("restoreChemistryFromManifest", [manifest]);
  }

  _displayChemistryStructure(index) {
    return this._callChemistryPanel("_displayChemistryStructure", [index]);
  }

  _setupChemistryNavigation() {
    return this._callChemistryPanel("_setupChemistryNavigation", []);
  }

  _setupChemistryPresetSelector() {
    return this._callChemistryPanel("_setupChemistryPresetSelector", []);
  }

  _collectAdvancedControlValues() {
    return this._callChemistryPanel("_collectAdvancedControlValues", [], { bondThickness: 2, fontSizeLarge: 18, fontSizeSmall: 13, explicitHydrogens: false, colourScheme: "element", useCoordGen: true });
  }

  _setupChemistryAdvancedControls() {
    return this._callChemistryPanel("_setupChemistryAdvancedControls", []);
  }

  _updatePerImageBadge(index) {
    return this._callChemistryPanel("_updatePerImageBadge", [index]);
  }

  _syncPerImageStateForIndex(index) {
    return this._callChemistryPanel("_syncPerImageStateForIndex", [index]);
  }

  _populateAdvancedControlsFromOptions(optionsObj) {
    return this._callChemistryPanel("_populateAdvancedControlsFromOptions", [optionsObj]);
  }

  _populateAdvancedControlsFromPreset(presetName) {
    return this._callChemistryPanel("_populateAdvancedControlsFromPreset", [presetName]);
  }

  _setupChemistryActions() {
    return this._callChemistryPanel("_setupChemistryActions", []);
  }

  _updateChemistryHeading() {
    return this._callChemistryPanel("_updateChemistryHeading", []);
  }

  async _lookupAndPopulateName(item, expectedIndex) {
    return await this._callChemistryPanel("_lookupAndPopulateName", [item, expectedIndex]);
  }

  async _lookupAndPopulateBySmiles(item, expectedIndex) {
    return await this._callChemistryPanel("_lookupAndPopulateBySmiles", [item, expectedIndex]);
  }

  _addPubChemLink(url, cid) {
    return this._callChemistryPanel("_addPubChemLink", [url, cid]);
  }

  _announceNavigatedStructure() {
    return this._callChemistryPanel("_announceNavigatedStructure", []);
  }

  _upgradeToStructuralDescription(item, expectedIndex) {
    return this._callChemistryPanel("_upgradeToStructuralDescription", [item, expectedIndex]);
  }

  _showStructuralDescription(desc, item) {
    return this._callChemistryPanel("_showStructuralDescription", [desc, item]);
  }

  _applyChemistryPreviewMode(container) {
    return this._callChemistryPanel("_applyChemistryPreviewMode", [container]);
  }

  _announceChemistry(message) {
    return this._callChemistryPanel("_announceChemistry", [message]);
  }

  /**
   * Show or hide chemistry tab based on content detection
   * @param {boolean} visible - Whether to show the chemistry tab
   */
  showChemistryTab(visible) {
    // Update tab button
    const tabButton = document.getElementById("mathpix-tab-smiles");
    if (tabButton) {
      tabButton.style.display = visible ? "" : "none";
      if (visible) {
        tabButton.removeAttribute("aria-disabled");
      } else {
        tabButton.setAttribute("aria-disabled", "true");
      }
      logDebug(`Chemistry tab button ${visible ? "shown" : "hidden"}`);
    } else {
      logWarn("SMILES tab button not found in DOM");
    }

    // Legacy: Update radio button if it still exists
    const formatOption = document.getElementById("mathpix-format-smiles");
    if (formatOption) {
      const parentLabel = formatOption.closest(".mathpix-format-option");
      if (parentLabel) {
        parentLabel.style.display = visible ? "flex" : "none";
        formatOption.disabled = !visible;
        logDebug(`Chemistry radio ${visible ? "shown" : "hidden"} (legacy)`);
      }
    }

    logDebug(`Chemistry tab ${visible ? "shown" : "hidden"}`, {
      tabButtonFound: !!tabButton,
      visible: visible,
    });
  }

  /**
   * Get human-readable type label
   * @param {string} type - Line type from API
   * @param {string} [subtype] - Optional subtype
   * @returns {string} Human-readable label
   */
  getTypeLabel(type, subtype = null) {
    const typeLabels = {
      text: "Text",
      math: "Mathematical equation",
      diagram: "Diagram",
      table: "Table",
      chart: "Chart",
      equation_number: "Equation number",
      page_info: "Page information",
      chemistry: "Chemistry structure", // Phase 4: Chemistry type
      // SuperNet-200: types emitted once enable_document_layout is on
      section_header: "Section heading",
      list_item: "List item",
      unknown: "Unknown content",
    };

    const baseLabel = typeLabels[type] || typeLabels.unknown;

    // Add subtype if available and meaningful
    if (subtype) {
      const subtypeLabels = {
        chemistry: "Chemistry diagram",
        chemistry_reaction: "Chemistry reaction",
        triangle: "Triangle diagram",
        algorithm: "Algorithm",
        pseudocode: "Pseudocode",
        column: "Column chart",
        bar: "Bar chart",
        line: "Line chart",
        pie: "Pie chart",
        scatter: "Scatter chart",
        area: "Area chart",
        vertical: "Vertical text",
        big_capital_letter: "Large capital letter",
        qr_code: "QR code",
      };

      return subtypeLabels[subtype] || `${baseLabel} (${subtype})`;
    }

    return baseLabel;
  }

  /**
   * Get human-readable error reason
   * @param {string} errorId - Error ID from API
   * @returns {string} Human-readable error description
   */
  getErrorReason(errorId) {
    const errorReasons = {
      image_not_supported: "Not supported by OCR engine",
      image_max_size: "Element exceeds maximum size",
      math_confidence: "Low confidence recognition",
      image_no_content: "Invalid image dimensions",
    };

    return errorReasons[errorId] || "Unknown reason";
  }

  /**
   * Display responsive visual comparison with MathJax integration
   * @param {File} originalFile - The original uploaded file
   * @param {Object} result - The processing result
   */
  displayResponsiveComparison(originalFile, result) {
    logInfo("Creating responsive visual comparison", {
      originalFile: originalFile.name,
      hasLatex: !!result.latex,
      confidence: result.confidence,
      resultFormats: Object.keys(result).filter(
        (key) =>
          result[key] && typeof result[key] === "string" && result[key].trim(),
      ),
    });

    try {
      // Get or create comparison container
      const comparisonContainer = this.getOrCreateComparisonContainer();
      if (!comparisonContainer) {
        logError("Failed to create comparison container");
        return false;
      }

      // Populate original image panel
      this.populateOriginalImagePanel(originalFile);

      // Populate processed output panel with MathJax integration
      this.populateProcessedOutputPanel(result);

      // Update confidence indicator
      this.updateConfidenceIndicator(result.confidence || 0);

      // Show comparison container with responsive layout
      comparisonContainer.style.display = "grid";
      this.controller.elements.comparisonContainer = comparisonContainer;

      logInfo("Responsive visual comparison displayed successfully", {
        originalFile: originalFile.name,
        confidence: Math.round((result.confidence || 0) * 100),
        outputRendered: true,
      });

      return true;
    } catch (error) {
      logError("Failed to display responsive comparison", error);
      this.showNotification("Failed to create visual comparison", "error");
      return false;
    }
  }

  /**
   * Get or create the comparison container element
   * @returns {HTMLElement|null} The comparison container element
   */
  getOrCreateComparisonContainer() {
    let container = document.getElementById("mathpix-comparison-container");

    if (!container) {
      logWarn(
        "Comparison container not found in DOM - this should be present in boilerplate.html",
      );
      return null;
    }

    logDebug("Comparison container found and ready", {
      hasContainer: !!container,
      currentDisplay: container.style.display,
    });

    return container;
  }

  /**
   * Populate the original image panel with uploaded file
   * @param {File} originalFile - The original uploaded file
   */
  populateOriginalImagePanel(originalFile) {
    const originalImage = document.getElementById("mathpix-original-image");
    const originalInfo = document.getElementById("mathpix-original-info");

    if (!originalImage || !originalInfo) {
      logWarn("Original image panel elements not found");
      return false;
    }

    try {
      // Clean up any existing blob URL
      if (originalImage.src && originalImage.src.startsWith("blob:")) {
        URL.revokeObjectURL(originalImage.src);
      }

      // Create new blob URL for original image
      const imageUrl = URL.createObjectURL(originalFile);

      // Set up original image
      originalImage.src = imageUrl;
      originalImage.alt = `Original mathematics: ${originalFile.name}`;
      originalImage.style.display = "block";

      // Populate file information with screen reader context
      if (this.controller.fileHandler) {
        originalInfo.innerHTML = `
    <strong>
      <span class="sr-only">Filename: </span>${originalFile.name}
    </strong><br>
    <span class="sr-only">File size: </span>${this.controller.fileHandler.formatFileSize(
      originalFile.size,
    )} | <span class="sr-only">File type: </span>${this.controller.fileHandler.getFileTypeDescription(
      originalFile.type,
    )}
  `;
      } else {
        originalInfo.innerHTML = `<strong><span class="sr-only">Filename: </span>${originalFile.name}</strong>`;
      }

      // Store blob URL for cleanup
      originalImage.dataset.blobUrl = imageUrl;

      logDebug("Original image panel populated", {
        fileName: originalFile.name,
        blobUrl: imageUrl,
      });

      return true;
    } catch (error) {
      logError("Failed to populate original image panel", error);
      return false;
    }
  }

  /**
   * Protect currency dollar signs from MathJax by wrapping them in ignore spans
   * This allows MathJax to still process real math equations while preserving currency
   * @param {string} html - The HTML string to process
   * @returns {string} - HTML with currency values protected
   */
  protectCurrencyFromMathJax(html) {
    if (!html || typeof html !== "string") return html;

    // Wrap currency patterns in spans that MathJax will ignore
    // Pattern matches: $ followed by optional spaces and digits (with optional decimal)
    // Examples: $300, $20, $1200, $99.99, $ 50
    // Won't match LaTeX expressions like $x$ or $\frac{1}{2}$ or $x^2$
    const protectedHtml = html.replace(
      /\$(\s*\d+(?:\.\d{2})?)/g,
      '<span class="tex2jax_ignore">$$$1</span>',
    );

    logDebug("Protected currency dollar signs from MathJax", {
      originalLength: html.length,
      protectedLength: protectedHtml.length,
      changesMade: html !== protectedHtml,
    });

    return protectedHtml;
  }

  populateProcessedOutputPanel(result) {
    const renderedOutput = document.getElementById("mathpix-rendered-output");

    if (!renderedOutput) {
      logWarn("Rendered output element not found");
      return false;
    }

    try {
      // Phase 7B: Reset human-readable section
      const capturedTextContainer = document.getElementById("mathpix-captured-text-description");
      if (capturedTextContainer) capturedTextContainer.hidden = true;

      // Clear existing content
      renderedOutput.innerHTML = "";

      // Hide the Speak button while rendering (re-shown by each success path).
      // Also stops any in-progress speech triggered from the previous render.
      this._refreshRenderedOutputTts();

      // CRITICAL: Check for tables FIRST before MathJax rendering
      if (result.containsTable && result.tableHtml) {
        logDebug("Displaying table preview in comparison view");

        // Protect currency values from MathJax while allowing real math to be processed
        let processedTableHtml = this.protectCurrencyFromMathJax(
          result.tableHtml,
        );

        // Remove display:none from mathml tags only so MathJax renders are visible
        // MathPix API hides format tags by default, but MathJax inserts rendered SVG inside <mathml>
        // Keep <latex> and <asciimath> hidden since they contain raw text strings
        processedTableHtml = processedTableHtml.replace(
          /<mathml\s+style="display:\s*none;"/gi,
          '<mathml style="display: inline;"',
        );

        renderedOutput.innerHTML = processedTableHtml;
        renderedOutput.style.overflow = "auto";
        renderedOutput.style.maxHeight = "400px";
        renderedOutput.classList.add("mathjax-rendered");

        // Process mathematics within table cells - currency values are now protected
        // MathJax will skip <span class="tex2jax_ignore"> elements
        if (window.mathJaxManager) {
          window.mathJaxManager
            .queueTypeset(renderedOutput)
            .then(() => logDebug("MathJax processed equations in table cells"))
            .catch((error) =>
              logWarn("Failed to process math in table cells", error),
            );
        } else if (window.MathJax && window.MathJax.typesetPromise) {
          window.MathJax.typesetPromise([renderedOutput])
            .then(() => logDebug("MathJax processed table cells (direct)"))
            .catch((error) =>
              logWarn("Failed to process math in table cells", error),
            );
        }

        this._refreshRenderedOutputTts();
        return true;
      }

      // Determine best content to render
      // Phase 6J: Prefer result.latex (which is apiResponse.text — MMD format)
      // for the CDN path, as it handles <smiles>, LaTeX, and mixed content natively.
      let contentToRender = "";
      let renderType = "text";

      if (result.latex && result.latex.trim()) {
        contentToRender = result.latex;
        renderType = "latex";
        logDebug("Using LaTeX/MMD content for rendering");
      } else if (result.mathml && result.mathml.trim()) {
        contentToRender = result.mathml;
        renderType = "mathml";
        logDebug("Using MathML content for rendering");
      } else if (result.asciimath && result.asciimath.trim()) {
        contentToRender = result.asciimath;
        renderType = "asciimath";
        logDebug("Using AsciiMath content for rendering");
      } else if (result.html && result.html.trim()) {
        contentToRender = result.html;
        renderType = "html";
        logDebug("Using HTML content for rendering");
      } else {
        contentToRender =
          "No mathematical content could be extracted from this image.";
        renderType = "text";
        logWarn("No suitable content found for rendering");
      }

      // Phase 6J: Try CDN rendering first (handles chemistry + maths natively)
      // Show a loading message while the CDN loads, then render.
      // Falls back to MathJax if CDN is unavailable.
      if (renderType === "latex" || renderType === "text") {
        // Check if CDN is already loaded — render immediately if so
        if (typeof window.markdownToHTML === "function") {
          const cdnSuccess = this.renderWithCDNLibrary(
            contentToRender,
            renderedOutput,
          );
          if (cdnSuccess) {
            logInfo("Phase 6J: Comparison panel rendered via CDN (immediate)");
            // Phase 7B: Add chemistry alt text to CDN-rendered structures
            this.addChemistryAltText(renderedOutput);
            // Phase 7B: Populate human-readable text
            this.populateCapturedTextDescription(result);
            this._refreshRenderedOutputTts();
            return true;
          }
          // CDN render failed — fall through to MathJax
        } else {
          // CDN not loaded yet — show loading indicator and load async
          renderedOutput.innerHTML =
            '<div class="phase6j-loading" role="status">' +
            '<span aria-hidden="true" data-icon="hourglass"></span> ' +
            "Loading preview renderer\u2026" +
            "</div>";

          // Kick off async CDN load + render, fall back to MathJax on failure
          this.ensureCDNLibraryLoaded().then((loaded) => {
            if (loaded) {
              const cdnSuccess = this.renderWithCDNLibrary(
                contentToRender,
                renderedOutput,
              );
              if (cdnSuccess) {
                logInfo(
                  "Phase 6J: Comparison panel rendered via CDN (after load)",
                );
                // Phase 7B: Add chemistry alt text to CDN-rendered structures
                this.addChemistryAltText(renderedOutput);
                // Phase 7B: Populate human-readable text
                this.populateCapturedTextDescription(result);
                this._refreshRenderedOutputTts();
                return;
              }
            }

            // CDN unavailable or failed — fall back to MathJax. Chain refresh
            // so the Speak button is unhidden once MathJax has populated the
            // output (renderContentWithMathJax is async — synchronous refresh
            // would run before any content lands in the panel).
            logInfo("Phase 6J: Falling back to MathJax for comparison panel");
            this.renderContentWithMathJax(
              contentToRender,
              renderType,
              renderedOutput,
            ).finally(() => this._refreshRenderedOutputTts());
          });

          return true;
        }
      }

      // MathJax fallback path (also used for mathml, asciimath, html types).
      // Refresh is chained on the promise so the button reflects the rendered
      // panel state, not the empty pre-render state.
      this.renderContentWithMathJax(
        contentToRender,
        renderType,
        renderedOutput,
      ).finally(() => this._refreshRenderedOutputTts());

      return true;
    } catch (error) {
      logError("Failed to populate processed output panel", error);
      renderedOutput.innerHTML = `<div class="error-message">Failed to render mathematical content</div>`;
      return false;
    }
  }

  /**
   * Update confidence indicator with color coding
   * @param {number} confidence - Confidence value (0-1)
   */
  updateConfidenceIndicator(confidence) {
    const confidenceBadge = document.getElementById("mathpix-confidence-badge");

    if (!confidenceBadge) {
      logWarn("Confidence badge element not found");
      return false;
    }

    try {
      const confidencePercent = Math.round(confidence * 100);
      confidenceBadge.textContent = `${confidencePercent}%`;

      // Remove existing confidence classes
      confidenceBadge.classList.remove(
        "mathpix-confidence-high",
        "mathpix-confidence-medium",
        "mathpix-confidence-low",
      );

      // Apply appropriate confidence class based on percentage
      let confidenceClass = "mathpix-confidence-low";
      let confidenceLabel = "Low";

      if (confidencePercent >= 80) {
        confidenceClass = "mathpix-confidence-high";
        confidenceLabel = "High";
      } else if (confidencePercent >= 60) {
        confidenceClass = "mathpix-confidence-medium";
        confidenceLabel = "Medium";
      }

      confidenceBadge.classList.add(confidenceClass);
      confidenceBadge.setAttribute(
        "aria-label",
        `Confidence: ${confidencePercent}% (${confidenceLabel})`,
      );

      logDebug("Confidence indicator updated", {
        confidence: confidence,
        percent: confidencePercent,
        class: confidenceClass,
        label: confidenceLabel,
      });

      return true;
    } catch (error) {
      logError("Failed to update confidence indicator", error);
      return false;
    }
  }

  /**
   * Hide responsive comparison and clean up resources
   */
  hideResponsiveComparison() {
    const comparisonContainer = document.getElementById(
      "mathpix-comparison-container",
    );

    if (comparisonContainer) {
      comparisonContainer.style.display = "none";
    }

    // Clean up blob URLs
    const originalImage = document.getElementById("mathpix-original-image");
    if (originalImage && originalImage.dataset.blobUrl) {
      URL.revokeObjectURL(originalImage.dataset.blobUrl);
      delete originalImage.dataset.blobUrl;
      originalImage.src = "";
      originalImage.style.display = "none";
    }

    // Clear rendered output
    const renderedOutput = document.getElementById("mathpix-rendered-output");
    if (renderedOutput) {
      renderedOutput.innerHTML = "";
      renderedOutput.classList.remove(
        "mathjax-rendered",
        "mathjax-fallback",
        "no-mathjax",
      );
    }

    // Reset confidence indicator
    const confidenceBadge = document.getElementById("mathpix-confidence-badge");
    if (confidenceBadge) {
      confidenceBadge.textContent = "";
      confidenceBadge.classList.remove(
        "mathpix-confidence-high",
        "mathpix-confidence-medium",
        "mathpix-confidence-low",
      );
    }

    this.controller.elements.comparisonContainer = null;

    logDebug("Responsive comparison hidden and resources cleaned up");
  }

  /**
   * Perform post-processing UI cleanup
   */
  performPostProcessingCleanup() {
    logDebug("Performing post-processing UI cleanup");

    // Hide the image preview container since we now have comparison panel
    const previewContainer = document.getElementById(
      "mathpix-image-preview-container",
    );
    if (previewContainer) {
      previewContainer.style.display = "none";
      logDebug("Image preview container hidden after processing");
    }

    // Phase 4: Move open original button to comparison panel if configured
    if (MATHPIX_CONFIG.USER_EXPERIENCE?.MOVE_BUTTON_TO_COMPARISON !== false) {
      this.relocateOpenOriginalButton();
    }

    logDebug("Post-processing UI cleanup completed", {
      previewContainerHidden: !!previewContainer,
      buttonRelocated:
        MATHPIX_CONFIG.USER_EXPERIENCE?.MOVE_BUTTON_TO_COMPARISON !== false,
    });
  }

  /**
   * Relocate open original button to comparison panel
   */
  relocateOpenOriginalButton() {
    const originalBtn = document.getElementById("mathpix-open-original-btn");
    const originalImagePanel = document.querySelector(
      ".mathpix-comparison-panel:first-child",
    );

    if (
      originalBtn &&
      originalImagePanel &&
      this.controller.fileHandler?.getCurrentFile()
    ) {
      // Check if button already exists in comparison panel
      let comparisonBtn = document.getElementById(
        "mathpix-comparison-open-btn",
      );

      if (comparisonBtn) {
        // Button already exists - just update its onclick handler and ensure visibility
        // Use currentUploadedFile directly (synchronous) - getCurrentFile() is async
        comparisonBtn.onclick = () =>
          this.controller.fileHandler.openOriginalInNewWindow(
            this.controller.fileHandler.currentUploadedFile,
          );
        comparisonBtn.style.display = "inline-flex";

        // Ensure accessibility compliance - button should not have aria-hidden
        comparisonBtn.removeAttribute("aria-hidden");

        logDebug("Updated existing open original button in comparison panel");
      } else {
        // Button doesn't exist - create it
        const newBtn = originalBtn.cloneNode(true);
        newBtn.id = "mathpix-comparison-open-btn"; // Unique ID for comparison panel
        newBtn.style.display = "inline-flex";
        // Use currentUploadedFile directly (synchronous) - getCurrentFile() is async
        newBtn.onclick = () =>
          this.controller.fileHandler.openOriginalInNewWindow(
            this.controller.fileHandler.currentUploadedFile,
          );

        // CRITICAL: Remove aria-hidden from button (WCAG 2.2 AA compliance)
        // Interactive elements must not be hidden from assistive technology
        // Only decorative icons within the button should have aria-hidden
        newBtn.removeAttribute("aria-hidden");

        // Find the file info div in the comparison panel
        const originalInfo = originalImagePanel.querySelector(
          "#mathpix-original-info",
        );

        if (originalInfo) {
          // Insert button after the file info div
          originalInfo.insertAdjacentElement("afterend", newBtn);
          logDebug(
            "Open original button relocated to comparison panel after file info",
          );
        } else {
          // Fallback - try to find the title and add after it
          const comparisonTitle = originalImagePanel.querySelector(
            ".mathpix-comparison-title",
          );
          if (comparisonTitle) {
            comparisonTitle.insertAdjacentElement("afterend", newBtn);
            logDebug(
              "Open original button relocated to comparison panel after title (fallback)",
            );
          } else {
            // Final fallback - add to beginning of panel
            originalImagePanel.insertBefore(
              newBtn,
              originalImagePanel.firstChild,
            );
            logDebug(
              "Open original button added to comparison panel (final fallback)",
            );
          }
        }
      }

      // Hide original button in preview container
      originalBtn.style.display = "none";
    }
  }
  // =========================================================================
  // Phase 6J: CDN Library Rendering for Comparison Panel
  // =========================================================================

  /**
   * Ensure the mathpix-markdown-it CDN library is loaded and ready.
   * Lazy-loads via the controller's MMD Preview instance if not already available.
   * @returns {Promise<boolean>} True if library is ready, false if loading failed
   * @since Phase 6J
   */
  async ensureCDNLibraryLoaded() {
    // Already available — nothing to do
    if (typeof window.markdownToHTML === "function") {
      logDebug("Phase 6J: CDN library already available");
      return true;
    }

    // Try to load via the controller's MMD Preview system
    try {
      let mmdPreview = this.controller.mmdPreview;
      if (!mmdPreview) {
        mmdPreview = this.controller.initMMDPreview();
      }

      if (!mmdPreview) {
        logWarn("Phase 6J: Could not initialise MMD Preview for CDN loading");
        return false;
      }

      logInfo("Phase 6J: Loading CDN library for comparison panel...");
      await mmdPreview.loadLibrary();

      if (typeof window.markdownToHTML === "function") {
        logInfo("Phase 6J: CDN library loaded successfully");
        return true;
      }

      logWarn("Phase 6J: CDN library loaded but markdownToHTML not available");
      return false;
    } catch (error) {
      logWarn("Phase 6J: CDN library loading failed, will fall back to MathJax", error);
      return false;
    }
  }

  /**
   * Render content using the mathpix-markdown-it CDN library.
   * Handles LaTeX, chemistry (<smiles> tags), and mixed content natively.
   * @param {string} content - MMD/LaTeX content from the API response
   * @param {HTMLElement} targetElement - Target element for rendered output
   * @returns {boolean} True if rendering succeeded
   * @since Phase 6J
   */
  renderWithCDNLibrary(content, targetElement) {
    if (typeof window.markdownToHTML !== "function") {
      logWarn("Phase 6J: markdownToHTML not available for CDN rendering");
      return false;
    }

    try {
      // Use the same render options as the MMD Preview system
      const renderOptions = MATHPIX_CONFIG?.MMD_PREVIEW?.RENDER_OPTIONS || {};
      if (Object.keys(renderOptions).length === 0) {
        logWarn(
          "Phase-6J CDN render path: RENDER_OPTIONS unavailable; " +
            "using library defaults",
        );
      }

      // PV-1, PV-2: the preview's own two repairs, so this panel draws the text as the preview does
      const linePrepared = MathPixMMDPreview.mendPartWidthLines(
        MathPixMMDPreview.repairFiguresInLists(content),
      );
      const html = MathPixMMDPreview.restoreSIUnitTex(
        window.markdownToHTML(linePrepared.text, renderOptions),
        linePrepared,
      );

      if (!html || !html.trim()) {
        logWarn("Phase 6J: CDN produced empty output");
        return false;
      }

      targetElement.innerHTML = html;
      targetElement.classList.add("mathjax-rendered", "phase6j-cdn-rendered");

      // Same outline fix the preview panes get - this panel bypasses render()
      MathPixMMDPreview.renormaliseHeadingLevels(targetElement);

      // Prevent MathJax from re-processing CDN-rendered content.
      // The CDN already produces MathML for screen readers; MathJax
      // re-processing would cause duplicate or broken output.
      targetElement.classList.add("tex2jax_ignore");

      // Clean up any duplicate MathJax containers that page MathJax
      // may have created before tex2jax_ignore took effect
      if (typeof window.sanitiseMathPixPreviewMath === "function") {
        window.sanitiseMathPixPreviewMath();
      }

      logInfo("Phase 6J: CDN rendering successful", {
        inputLength: content.length,
        outputLength: html.length,
        hasSmiles: content.includes("<smiles"),
        hasMath: /\$|\\\(|\\\[/.test(content),
      });

      return true;
    } catch (error) {
      logError("Phase 6J: CDN rendering failed", error);
      return false;
    }
  }

  /**
   * Render content with MathJax integration using existing MathJax system
   * @param {string} content - Content to render
   * @param {string} type - Type of content (latex, mathml, asciimath, html, text)
   * @param {HTMLElement} targetElement - Target element for rendering
   */
  async renderContentWithMathJax(content, type, targetElement) {
    logDebug("Rendering content with MathJax integration", {
      contentLength: content.length,
      type: type,
      mathJaxAvailable: typeof window.MathJax !== "undefined",
      mathJaxReady: !!(window.MathJax && window.MathJax.typesetPromise),
      originalContent: content.substring(0, 100) + "...",
    });

    try {
      // Clean and prepare content for MathJax rendering based on type
      let displayContent = "";

      switch (type) {
        case "latex":
          // Clean LaTeX content and ensure proper delimiters
          displayContent = this.cleanLatexForMathJax(content);
          break;

        case "mathml":
          displayContent = content; // MathML can be rendered directly
          break;

        case "asciimath":
          // Convert AsciiMath to LaTeX display format
          displayContent = `\\[${content}\\]`;
          break;

        case "html":
          displayContent = content; // HTML can be inserted directly
          break;

        default:
          displayContent = `<pre class="math-text-fallback">${content}</pre>`;
          break;
      }

      // Insert content into target element
      targetElement.innerHTML = displayContent;

      logDebug("Content prepared for MathJax", {
        originalContent: content.substring(0, 50) + "...",
        preparedContent: displayContent.substring(0, 50) + "...",
        type: type,
      });

      // Use MathJax Manager for safe, queued rendering
      logDebug("Initiating MathJax Manager rendering...");

      // Clear any existing MathJax classes
      targetElement.classList.remove(
        "mathjax-rendered",
        "mathjax-fallback",
        "no-mathjax",
      );

      // Ensure the element is visible and in the DOM before rendering
      const ensureMathJaxProcessing = async () => {
        // Validate element state
        const isVisible = targetElement.offsetParent !== null;
        const isInDOM = document.contains(targetElement);
        const hasContent = targetElement.innerHTML.trim().length > 0;

        logDebug("Pre-MathJax element state", {
          isVisible: isVisible,
          isInDOM: isInDOM,
          hasContent: hasContent,
          elementDisplay: getComputedStyle(targetElement).display,
          elementVisibility: getComputedStyle(targetElement).visibility,
          innerHTML: targetElement.innerHTML.substring(0, 100) + "...",
        });

        if (!isVisible || !isInDOM || !hasContent) {
          logWarn("Element not ready for MathJax processing", {
            isVisible: isVisible,
            isInDOM: isInDOM,
            hasContent: hasContent,
          });

          // Retry after a short delay
          setTimeout(() => {
            if (document.contains(targetElement)) {
              ensureMathJaxProcessing();
            }
          }, 100);
          return;
        }

        // Render using MathJax Manager queue system
        try {
          const renderSuccess =
            await this.renderWithMathJaxManager(targetElement);

          if (renderSuccess) {
            logInfo("✅ MathJax rendering completed successfully", {
              type: type,
              contentPreview: content.substring(0, 50) + "...",
              finalHTML: targetElement.innerHTML.substring(0, 100) + "...",
            });

            // Add success indicator
            targetElement.classList.add("mathjax-rendered");

            // Apply MathPix-specific MathJax enhancements
            this.applyMathPixMathJaxEnhancements(targetElement);

            // Verify MathJax actually processed the content
            const hasMathJaxElements = targetElement.querySelector(
              ".MathJax, mjx-container, .MathJax_Display, mjx-math",
            );

            if (hasMathJaxElements) {
              logInfo("✅ MathJax elements detected - rendering successful", {
                mathJaxElementType: hasMathJaxElements.tagName,
                mathJaxClasses: hasMathJaxElements.className,
              });
            } else {
              logWarn(
                "⚠️ MathJax completed but no MathJax elements found - trying alternatives",
              );

              // Try alternative rendering approach
              await this.tryAlternativeMathJaxRendering(
                content,
                type,
                targetElement,
              );
            }
          } else {
            throw new Error("MathJax Manager rendering returned false");
          }
        } catch (error) {
          logWarn("MathJax rendering failed, showing plain content", error);

          // Fallback to plain content display with readable formatting
          if (type === "latex") {
            // Make LaTeX more readable without MathJax
            const readableLatex = content
              .replace(/\\\\/g, "\\")
              .replace(/\\\{/g, "{")
              .replace(/\\\}/g, "}");
            targetElement.innerHTML = `<pre class="latex-fallback">${readableLatex}</pre>`;
          } else {
            targetElement.innerHTML = `<pre class="math-fallback">${content}</pre>`;
          }
          targetElement.classList.add("mathjax-fallback");

          // Register for MathJax recovery
          this.pendingMathJaxRender = true;
          this.lastRenderedElement = targetElement;

          // Register element with MathJax Manager for recovery notification
          if (window.mathJaxManager?.registerPendingElement) {
            window.mathJaxManager.registerPendingElement(targetElement, {
              source: "mathpix-result-renderer",
              reason: "mathjax-rendering-failed",
              error: error.message,
              contentType: type,
            });
            logInfo("Registered rendered output for MathJax recovery");
          }
        }
      };

      // Start the MathJax processing with proper timing
      requestAnimationFrame(() => {
        ensureMathJaxProcessing();
      });

      logDebug("Content rendering initiated", {
        type: type,
        mathJaxAvailable: typeof window.MathJax !== "undefined",
        managerAvailable: !!window.mathJaxManager,
      });
    } catch (error) {
      logError("Content rendering failed", error);
      targetElement.innerHTML = `<div class="render-error">Rendering failed: ${error.message}</div>`;
    }
  }

  /**
   * Wait for MathJax to be fully initialised and ready
   * @param {number} timeout - Maximum time to wait in milliseconds
   * @returns {Promise<boolean>} True if MathJax is ready, false if timeout
   */
  waitForMathJax(timeout = 5000) {
    return new Promise((resolve) => {
      // Check if MathJax is already ready
      if (
        typeof window.MathJax !== "undefined" &&
        window.MathJax.typesetPromise &&
        typeof window.MathJax.typesetPromise === "function"
      ) {
        logDebug("MathJax already ready");
        resolve(true);
        return;
      }

      logDebug("MathJax not ready, waiting for initialisation...", {
        mathJaxExists: typeof window.MathJax !== "undefined",
        hasTypesetPromise: !!(window.MathJax && window.MathJax.typesetPromise),
        timeout: timeout,
      });

      let elapsed = 0;
      const checkInterval = 100; // Check every 100ms

      const checkMathJax = setInterval(() => {
        elapsed += checkInterval;

        if (
          typeof window.MathJax !== "undefined" &&
          window.MathJax.typesetPromise &&
          typeof window.MathJax.typesetPromise === "function"
        ) {
          logInfo("✅ MathJax became ready", {
            elapsedTime: elapsed + "ms",
          });
          clearInterval(checkMathJax);
          resolve(true);
        } else if (elapsed >= timeout) {
          logWarn("⚠️ MathJax wait timeout reached", {
            timeout: timeout + "ms",
            mathJaxExists: typeof window.MathJax !== "undefined",
          });
          clearInterval(checkMathJax);
          resolve(false);
        } else {
          logDebug("Still waiting for MathJax...", {
            elapsed: elapsed + "ms",
            mathJaxExists: typeof window.MathJax !== "undefined",
            hasTypesetPromise: !!(
              window.MathJax && window.MathJax.typesetPromise
            ),
          });
        }
      }, checkInterval);
    });
  }

  /**
   * Render element using MathJax Manager queue system
   * @param {HTMLElement} element - Element to typeset
   * @returns {Promise<boolean>} True if successful
   */
  async renderWithMathJaxManager(element) {
    try {
      // Check if MathJax Manager is available
      if (!window.mathJaxManager) {
        logWarn("MathJax Manager not available, using direct rendering");
        return await this.renderWithMathJaxDirect(element);
      }

      // Check manager health
      const status = window.mathJaxManager.getStatus();
      if (!status.isHealthy) {
        logWarn("MathJax Manager unhealthy, attempting direct rendering");
        return await this.renderWithMathJaxDirect(element);
      }

      // Use queue system for safe rendering
      logDebug("Using MathJax Manager queue for rendering");
      await window.mathJaxManager.queueTypeset(element);

      logDebug("✅ MathJax Manager queue rendering successful");
      return true;
    } catch (error) {
      logError("MathJax Manager queue rendering failed:", error);

      // Attempt direct fallback
      try {
        logWarn("Attempting direct MathJax fallback...");
        return await this.renderWithMathJaxDirect(element);
      } catch (fallbackError) {
        logError("Direct MathJax fallback also failed:", fallbackError);
        return false;
      }
    }
  }

  /**
   * Direct MathJax rendering (fallback only)
   * @param {HTMLElement} element - Element to typeset
   * @returns {Promise<boolean>} True if successful
   */
  async renderWithMathJaxDirect(element) {
    logDebug("Using direct MathJax rendering (fallback mode)");

    // Ensure MathJax is ready
    const mathJaxReady = await this.waitForMathJax(5000);
    if (!mathJaxReady) {
      throw new Error("MathJax not ready for direct rendering");
    }

    // Validate element is in DOM
    if (!document.body.contains(element)) {
      throw new Error("Element not in DOM");
    }

    // Clear previous MathJax state if available
    if (window.MathJax.typesetClear) {
      window.MathJax.typesetClear([element]);
    }

    // Render with timeout protection
    await Promise.race([
      window.MathJax.typesetPromise([element]),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("Direct rendering timeout")), 10000),
      ),
    ]);

    logDebug("✅ Direct MathJax rendering successful");
    return true;
  }

  /**
   * Clean LaTeX content for proper MathJax rendering
   * @param {string} latex - Raw LaTeX content from MathPix
   * @returns {string} Cleaned LaTeX suitable for MathJax
   */
  cleanLatexForMathJax(latex) {
    if (!latex || typeof latex !== "string") {
      return "";
    }

    let cleaned = latex.trim();

    logDebug("Cleaning LaTeX for MathJax", {
      originalLength: cleaned.length,
      originalContent: cleaned.substring(0, 50) + "...",
    });

    // Remove mixed delimiters - if we have both \[ and \( style delimiters, clean them up
    // This is common with MathPix output
    if (cleaned.includes("\\[") && cleaned.includes("\\(")) {
      // Remove outer display delimiters and inner inline delimiters
      cleaned = cleaned
        .replace(/^\\\[\s*/, "") // Remove opening \[
        .replace(/\s*\\\]$/, "") // Remove closing \]
        .replace(/^\\\(\s*/, "") // Remove opening \(
        .replace(/\s*\\\)$/, ""); // Remove closing \)
    } else if (cleaned.includes("\\[")) {
      // Already has display delimiters, remove them so we can add clean ones
      cleaned = cleaned
        .replace(/^\\\[\s*/, "") // Remove opening \[
        .replace(/\s*\\\]$/, ""); // Remove closing \]
    } else if (cleaned.includes("\\(")) {
      // Has inline delimiters, remove them
      cleaned = cleaned
        .replace(/^\\\(\s*/, "") // Remove opening \(
        .replace(/\s*\\\)$/, ""); // Remove closing \)
    } else if (cleaned.includes("$$")) {
      // Has display delimiters, remove them
      cleaned = cleaned
        .replace(/^\$\$\s*/, "") // Remove opening $$
        .replace(/\s*\$\$$/, ""); // Remove closing $$
    } else if (cleaned.includes("$")) {
      // Has inline delimiters, remove them
      cleaned = cleaned
        .replace(/^\$\s*/, "") // Remove opening $
        .replace(/\s*\$$/, ""); // Remove closing $
    }

    // Ensure we have clean content without extra whitespace

    cleaned = cleaned.trim();

    // Add proper display math delimiters for MathJax
    const finalLatex = `\\[${cleaned}\\]`;

    logDebug("LaTeX cleaning completed", {
      originalLength: latex.length,
      cleanedLength: cleaned.length,
      finalLength: finalLatex.length,
      finalContent: finalLatex.substring(0, 50) + "...",
    });

    return finalLatex;
  }

  /**
   * Try alternative MathJax rendering approaches when standard method fails
   * @param {string} content - Original content
   * @param {string} type - Content type
   * @param {HTMLElement} targetElement - Target element
   */
  async tryAlternativeMathJaxRendering(content, type, targetElement) {
    logDebug("Attempting alternative MathJax rendering approach");

    try {
      // Method 1: Try with different delimiter patterns sequentially
      if (type === "latex") {
        // Get the raw LaTeX without any delimiters first
        const rawLatex = content
          .replace(/^\\\[/, "")
          .replace(/\\\]$/, "")
          .replace(/^\\\(/, "")
          .replace(/\\\)$/, "")
          .replace(/^\$\$/, "")
          .replace(/\$\$$/, "")
          .replace(/^\$/, "")
          .replace(/\$$/, "")
          .trim();

        const alternativeDelimiters = [
          `\\[${rawLatex}\\]`, // Display style (should work)
          `$$${rawLatex}$$`, // Double dollar (fallback)
          `\\(${rawLatex}\\)`, // Inline parentheses (fallback)
          `$${rawLatex}$`, // Single dollar (last resort)
        ];

        logDebug("Trying alternative MathJax rendering with raw LaTeX", {
          originalContent: content,
          rawLatex: rawLatex,
          alternativeCount: alternativeDelimiters.length,
        });

        // Try each delimiter pattern
        for (let i = 0; i < alternativeDelimiters.length; i++) {
          const altContent = alternativeDelimiters[i];

          try {
            logDebug(
              `Attempting delimiter ${i + 1}/${alternativeDelimiters.length}`,
              {
                delimiter: altContent.substring(0, 10) + "...",
                fullContent: altContent,
              },
            );

            // Set content and clear previous state
            targetElement.innerHTML = altContent;
            targetElement.classList.remove(
              "mathjax-rendered",
              "mathjax-fallback",
              "mathjax-alternative",
              "delimiter-failed",
            );

            // Clear MathJax state
            if (window.MathJax.typesetClear) {
              window.MathJax.typesetClear([targetElement]);
            }

            // Process with MathJax using queue system
            const renderSuccess =
              await this.renderWithMathJaxManager(targetElement);

            if (!renderSuccess) {
              throw new Error("Alternative rendering failed");
            }

            // Check if rendering was successful
            const hasMathJaxElements = targetElement.querySelector(
              ".MathJax, mjx-container, .MathJax_Display, mjx-math",
            );

            if (hasMathJaxElements) {
              logInfo("✓ Alternative MathJax rendering successful", {
                usedDelimiter: altContent.substring(0, 20) + "...",
                delimiterpPattern:
                  i === 0
                    ? "Display \\[...\\]"
                    : i === 1
                      ? "Double dollar $$...$$"
                      : i === 2
                        ? "Inline \\(...\\)"
                        : "Single dollar $...$",
                mathJaxElementType: hasMathJaxElements.tagName,
              });

              targetElement.classList.add(
                "mathjax-rendered",
                "mathjax-alternative",
              );
              return true; // Success!
            } else {
              logDebug(`Delimiter ${i + 1} failed - no MathJax elements found`);
            }
          } catch (error) {
            logDebug(`Delimiter ${i + 1} failed with error:`, {
              delimiter: altContent.substring(0, 10) + "...",
              error: error.message,
            });
          }
        }
      }

      // Method 2: If LaTeX approaches fail, try direct MathML if available
      if (
        type === "mathml" ||
        (type === "latex" && content.includes("<math"))
      ) {
        logDebug("Trying direct MathML rendering");

        // Extract MathML if embedded in LaTeX response
        let mathmlContent = content;
        if (type === "latex" && content.includes("<math")) {
          const mathmlMatch = content.match(/<math[^>]*>.*?<\/math>/s);
          if (mathmlMatch) {
            mathmlContent = mathmlMatch[0];
          }
        }

        targetElement.innerHTML = mathmlContent;
        targetElement.classList.remove("delimiter-failed");
        targetElement.classList.add("mathml-direct");

        try {
          await window.MathJax.typesetPromise([targetElement]);
          const hasMathJaxElements = targetElement.querySelector(
            ".MathJax, mjx-container, .MathJax_Display, mjx-math",
          );

          if (hasMathJaxElements) {
            logInfo("✓ Direct MathML rendering successful");
            targetElement.classList.add("mathjax-rendered", "mathjax-mathml");
            return true;
          }
        } catch (error) {
          logDebug("Direct MathML rendering failed", error);
        }
      }

      // Method 3: Last resort - show formatted LaTeX source
      logDebug(
        "All MathJax rendering attempts failed, showing formatted source",
      );

      const formattedContent = content
        .replace(/\\\[/g, "")
        .replace(/\\\]/g, "")
        .replace(/\\\(/g, "")
        .replace(/\\\)/g, "")
        .replace(/\$\$/g, "")
        .replace(/\$/g, "")
        .trim();

      targetElement.innerHTML = `
        <div class="math-source-display">
          <div class="math-source-label">LaTeX Source:</div>
          <div class="math-source-content"><code>${formattedContent}</code></div>
          <div class="math-source-note">MathJax rendering failed - showing LaTeX source</div>
        </div>
      `;

      targetElement.classList.add("mathjax-fallback", "source-display");

      // Register for MathJax recovery so re-render is attempted if MathJax
      // later transitions to healthy (matches pattern at line ~3586)
      this.pendingMathJaxRender = true;
      if (window.mathJaxManager?.registerPendingElement) {
        window.mathJaxManager.registerPendingElement(targetElement, {
          source: "mathpix-result-renderer",
          reason: "all-mathjax-attempts-failed",
          contentType: type,
        });
      }

      // Phase 6J fix: <smiles> tags can ONLY be rendered by the CDN library.
      // MathJax will never handle them. Schedule a retry that waits for the
      // CDN to become available, then re-renders automatically.
      if (content.includes("<smiles")) {
        logInfo(
          "Phase 6J: SMILES content detected in MathJax fallback — scheduling CDN retry",
        );
        targetElement.classList.add("pending-cdn-render");
        this.scheduleCDNRetryForSmiles(content, targetElement);
      }

      return false;
    } catch (error) {
      logError("Alternative MathJax rendering completely failed", error);

      targetElement.innerHTML = `
        <div class="math-error-display">
          <div class="math-error-content">Failed to render mathematical content</div>
          <details class="math-error-details">
            <summary>Technical Details</summary>
            <pre>${error.message}</pre>
          </details>
        </div>
      `;
      targetElement.classList.add("mathjax-error");
      return false;
    }
  }

  /**
   * Schedule a CDN retry for SMILES content that MathJax cannot render.
   *
   * The CDN bundle (mathpix-markdown-it) calls MathJax.loader.preLoad on
   * load. If page MathJax has not fully initialised yet, this throws and
   * the CDN's markdownToHTML function is never defined. Simply polling for
   * the function is therefore not enough — we must wait for MathJax to be
   * ready and then trigger a fresh CDN reload via ensureCDNLibraryLoaded().
   *
   * @param {string} content - Original MMD content containing <smiles> tags
   * @param {HTMLElement} targetElement - Element currently showing the fallback
   * @private
   * @since Phase 6J fix
   */
  scheduleCDNRetryForSmiles(content, targetElement) {
    // Clear any previous retry timer
    if (this._cdnRetryTimer) {
      clearInterval(this._cdnRetryTimer);
      this._cdnRetryTimer = null;
    }

    const maxWaitMs = 45000; // 45 seconds total (MathJax can take ~15s)
    const checkIntervalMs = 1000; // Check every second
    let elapsed = 0;
    let cdnReloadAttempted = false;

    this._cdnRetryTimer = setInterval(async () => {
      elapsed += checkIntervalMs;

      // CDN has loaded — render immediately
      if (typeof window.markdownToHTML === "function") {
        clearInterval(this._cdnRetryTimer);
        this._cdnRetryTimer = null;

        // Only re-render if the target still shows the fallback
        if (
          document.body.contains(targetElement) &&
          targetElement.classList.contains("pending-cdn-render")
        ) {
          logInfo("Phase 6J: CDN now available — re-rendering SMILES content");
          const success = this.renderWithCDNLibrary(content, targetElement);
          if (success) {
            targetElement.classList.remove(
              "mathjax-fallback",
              "source-display",
              "pending-cdn-render",
            );
            this.pendingMathJaxRender = false;
            this.announceToScreenReader(
              "Chemistry content has been rendered",
            );
            logInfo("Phase 6J: SMILES CDN retry rendering succeeded");
          }
        }
        return;
      }

      // Once MathJax is fully ready, attempt a CDN reload (once only).
      // The initial CDN load failed because MathJax.loader.preLoad did
      // not exist yet; now that MathJax is ready the reload should succeed.
      if (
        !cdnReloadAttempted &&
        window.MathJax?.typesetPromise &&
        window.MathJaxEnhancementReady
      ) {
        cdnReloadAttempted = true;
        logInfo(
          "Phase 6J: MathJax now ready — triggering CDN reload for SMILES",
        );

        try {
          // Reset the MMD Preview load state so it will attempt a fresh load
          const mmdPreview = this.controller?.mmdPreview;
          if (mmdPreview) {
            mmdPreview.loadState =
              mmdPreview.config?.LOAD_STATES?.IDLE || "idle";
            mmdPreview.loadAttempts = 0;
            mmdPreview.loadError = null;
          }

          const loaded = await this.ensureCDNLibraryLoaded();
          if (loaded) {
            logInfo("Phase 6J: CDN reload succeeded after MathJax ready");
            // Next interval tick will pick up markdownToHTML and render
          } else {
            logWarn("Phase 6J: CDN reload returned false");
          }
        } catch (reloadError) {
          logWarn(
            "Phase 6J: CDN reload failed:",
            reloadError.message,
          );
        }
      }

      // Timeout — stop checking
      if (elapsed >= maxWaitMs) {
        clearInterval(this._cdnRetryTimer);
        this._cdnRetryTimer = null;
        logWarn(
          "Phase 6J: CDN retry timed out for SMILES content after " +
            maxWaitMs +
            "ms",
        );
      }
    }, checkIntervalMs);
  }

  /**
   * Apply MathPix-specific MathJax enhancements
   * @param {HTMLElement} targetElement - Element containing rendered mathematics
   */
  applyMathPixMathJaxEnhancements(targetElement) {
    try {
      // Find all MathJax elements in the target
      const mathJaxElements = targetElement.querySelectorAll(
        ".MathJax, mjx-container, .MathJax_Display, mjx-math",
      );

      mathJaxElements.forEach((mathElement, index) => {
        // Add MathPix-specific attributes for enhanced accessibility
        mathElement.setAttribute("data-mathpix-enhanced", "true");
        mathElement.setAttribute("data-math-index", index);

        // M4-4a: where the equation's MathML is readable, write no label or role
        // on it, its parts or the panel.
        const hiddenMathml = (
          mathElement.closest("mjx-container") || mathElement
        ).querySelector(":scope > mjx-assistive-mml");
        if (hiddenMathml && hiddenMathml.getAttribute("aria-hidden") !== "true") {
          mathElement.style.cursor = "pointer";
          return;
        }

        // Handle accessibility properly for MathJax elements
        if (mathElement.hasAttribute("aria-hidden")) {
          // If MathJax set aria-hidden, don't add tabindex to avoid focus conflicts
          // Instead, make the parent container focusable
          const parentContainer = mathElement.closest(
            ".mathpix-rendered-output",
          );
          if (parentContainer && !parentContainer.hasAttribute("tabindex")) {
            parentContainer.setAttribute("tabindex", "0");
            parentContainer.setAttribute("role", "math");
            parentContainer.setAttribute(
              "aria-label",
              `Mathematical expression ${
                index + 1
              }. Click to zoom or right-click for options.`,
            );
          }
        } else {
          // Safe to add tabindex if no aria-hidden conflict
          if (!mathElement.hasAttribute("tabindex")) {
            mathElement.setAttribute("tabindex", "0");
          }

          // Add aria-label for better screen reader support
          const mathContent =
            mathElement.getAttribute("aria-label") ||
            mathElement.textContent.trim() ||
            `Mathematical expression ${index + 1}`;
          mathElement.setAttribute(
            "aria-label",
            `${mathContent}. Click to zoom or right-click for options.`,
          );
        }

        // Add visual indicator that the math is interactive
        mathElement.style.cursor = "pointer";

        logDebug(`Enhanced MathJax element ${index + 1}`, {
          hasAriaLabel: !!mathElement.getAttribute("aria-label"),
          hasTabIndex: !!mathElement.getAttribute("tabindex"),
          isAccessible: true,
        });
      });

      // Add keyboard event handlers for enhanced navigation
      targetElement.addEventListener(
        "keydown",
        this.handleMathJaxKeyboard.bind(this),
      );

      logInfo("🎯 MathPix MathJax enhancements applied", {
        enhancedElements: mathJaxElements.length,
        keyboardNavigation: true,
        accessibilityEnhanced: true,
      });
    } catch (error) {
      logWarn("Failed to apply MathPix MathJax enhancements", error);
    }
  }

  /**
   * Handle keyboard navigation for MathJax elements
   * @param {KeyboardEvent} event - The keyboard event
   */
  handleMathJaxKeyboard(event) {
    const mathElement = event.target.closest(
      ".MathJax, mjx-container, mjx-math",
    );

    if (!mathElement) return;

    switch (event.key) {
      case "Enter":
      case " ":
        // Trigger zoom on Enter or Space
        event.preventDefault();
        mathElement.click();
        break;
      case "Escape":
        // Clear focus and close any open menus
        mathElement.blur();
        break;
    }
  }

  /**
   * Get current display format
   * @returns {string} Current format name
   */
  getCurrentFormat() {
    return this.currentFormat;
  }

  /**
   * Get rendering capabilities for debugging
   * @returns {Object} Capabilities information
   */
  getRenderingCapabilities() {
    return {
      mathJax: typeof window.MathJax !== "undefined",
      syntaxHighlighting: !!this.controller.prismBridge,
      copySystem: typeof window.MarkdownCodeCopy !== "undefined",
      formats: this.supportedFormats,
      currentFormat: this.currentFormat,
      elements: {
        formatContents: Object.keys(this.elements.formatContents || {}),
        formatPanels: Object.keys(this.elements.formatPanels || {}),
        outputContainer: !!this.elements["output-container"],
      },
    };
  }

  /**
   * Clean up result renderer resources
   */
  cleanup() {
    // Unsubscribe from MathJax recovery events
    if (this.mathJaxRecoveryUnsubscribe) {
      this.mathJaxRecoveryUnsubscribe();
      this.mathJaxRecoveryUnsubscribe = null;
      logDebug("Unsubscribed from MathJax recovery events");
    }

    // Reset recovery state
    this.pendingMathJaxRender = false;
    this.lastRenderedElement = null;

    // Hide comparison panel
    this.hideResponsiveComparison();

    // Hide output container
    const outputContainer = this.elements["output-container"];
    if (outputContainer) {
      outputContainer.style.display = "none";
    }

    // Reset format state
    this.currentFormat = "latex";
    this.resetFormatOptions();

    super.cleanup();
    logDebug("Result renderer cleanup completed");
  }

  /**
   * Hides the comparison and the output on a mode switch without clearing
   * them, so a return to the mode that showed them can show them again
   * (parcel 10d). cleanup() still clears everything for a full reset.
   */
  hideForModeSwitch() {
    const comparisonContainer = document.getElementById(
      "mathpix-comparison-container",
    );
    if (comparisonContainer) comparisonContainer.style.display = "none";

    const outputContainer = this.elements["output-container"];
    if (outputContainer) outputContainer.style.display = "none";
  }

  // ──────────────────────────────────────────────────────────────────
  // Phase 7B: Human-readable text & chemistry alt text
  // ──────────────────────────────────────────────────────────────────

  /**
   * Phase 7B: Convert <smiles> tags in content to human-readable chemistry text.
   * Uses structural descriptions (7A) with basic fallback.
   *
   * @param {string} content - Raw content containing <smiles> tags
   * @returns {string} Content with <smiles> tags replaced by descriptions
   * @private
   */
  _convertSmilesToReadable(content) {
    if (!content || typeof content !== "string") return content || "";

    const utils = window.MathPixChemistryUtils;
    if (!utils) return content;

    const chemData = this._chemistryData || [];
    let smilesIndex = 0;

    return content.replace(/<smiles[^>]*>(.*?)<\/smiles>/g, (match, notation) => {
      const chemItem = chemData[smilesIndex] || { notation };
      smilesIndex++;

      // Try structural description (7A) first
      const structural = utils.generateStructuralDescription?.(
        chemItem.notation || notation,
        utils._buildPubchemDataFromItem(chemItem),
      );
      if (structural) return structural;

      // Fallback to basic accessible description
      const parsed = chemItem.inchi ? utils.parseInChIFormula(chemItem.inchi) : null;
      const descData = {
        notation: chemItem.notation || notation,
        formula: parsed,
        // Phase 17-F84 (KD-84): the table's name or none, never PubChem's.
        iupacName: utils.tableNameFor?.(chemItem.notation || notation) || null,
      };
      const basic = utils.generateBasicAccessibleDescription?.(descData);
      if (basic) return basic;

      // Last resort
      return "chemical structure: " + (chemItem.notation || notation);
    });
  }

  /**
   * Phase 7B: Convert LaTeX maths in content to human-readable speech text.
   * Uses window.latexToSpeech() if available, falls back to basic conversion.
   *
   * @param {string} content - Content containing LaTeX delimiters
   * @returns {string} Content with LaTeX replaced by speech text
   * @private
   */
  _latexToReadable(content) {
    if (!content || typeof content !== "string") return content || "";

    const convert = window.latexToSpeech || this._basicLatexToText.bind(this);

    // Display maths: $$...$$ and \[...\]
    content = content.replace(/\$\$([\s\S]*?)\$\$/g, (match, latex) => {
      return convert(latex.trim()) || match;
    });
    content = content.replace(/\\\[([\s\S]*?)\\\]/g, (match, latex) => {
      return convert(latex.trim()) || match;
    });

    // Inline maths: $...$ and \(...\)
    content = content.replace(/\$([^\$\n]+?)\$/g, (match, latex) => {
      return convert(latex.trim()) || match;
    });
    content = content.replace(/\\\((.*?)\\\)/g, (match, latex) => {
      return convert(latex.trim()) || match;
    });

    return content;
  }

  /**
   * Phase 7B: Basic LaTeX to text fallback for common patterns.
   * Used when window.latexToSpeech is not available.
   *
   * @param {string} latex - Raw LaTeX string (without delimiters)
   * @returns {string} Approximate text representation
   * @private
   */
  _basicLatexToText(latex) {
    if (!latex) return "";

    let text = latex;

    // Fractions: \frac{a}{b} → a over b
    text = text.replace(/\\frac\{([^}]+)\}\{([^}]+)\}/g, "$1 over $2");

    // Superscripts: x^{2} or x^2 → x to the power of 2
    text = text.replace(/\^{([^}]+)}/g, " to the power of $1");
    text = text.replace(/\^(\w)/g, " to the power of $1");

    // Subscripts: x_{n} or x_n → x sub n
    text = text.replace(/_{([^}]+)}/g, " sub $1");
    text = text.replace(/_(\w)/g, " sub $1");

    // Square roots: \sqrt{x} → square root of x
    text = text.replace(/\\sqrt\{([^}]+)\}/g, "square root of $1");

    // Greek letters
    const greek = {
      alpha: "alpha", beta: "beta", gamma: "gamma", delta: "delta",
      epsilon: "epsilon", theta: "theta", lambda: "lambda", mu: "mu",
      pi: "pi", sigma: "sigma", omega: "omega",
      Alpha: "Alpha", Beta: "Beta", Gamma: "Gamma", Delta: "Delta",
      Theta: "Theta", Lambda: "Lambda", Pi: "Pi", Sigma: "Sigma", Omega: "Omega",
    };
    for (const [cmd, name] of Object.entries(greek)) {
      text = text.replace(new RegExp(`\\\\${cmd}\\b`, "g"), name);
    }

    // Comparison operators
    text = text.replace(/\\leq?\b/g, " less than or equal to ");
    text = text.replace(/\\geq?\b/g, " greater than or equal to ");
    text = text.replace(/\\neq?\b/g, " not equal to ");
    text = text.replace(/\\approx\b/g, " approximately ");
    text = text.replace(/\\times\b/g, " times ");
    text = text.replace(/\\cdot\b/g, " times ");
    text = text.replace(/\\pm\b/g, " plus or minus ");
    text = text.replace(/\\infty\b/g, "infinity");

    // Clean up remaining commands
    text = text.replace(/\\(?:text|mathrm|mathbf|mathit)\{([^}]+)\}/g, "$1");
    text = text.replace(/\\(?:left|right|Big|big)/g, "");
    text = text.replace(/\\\\/g, " ");
    text = text.replace(/[{}]/g, "");

    // Clean up whitespace
    text = text.replace(/\s+/g, " ").trim();

    return text;
  }

  /**
   * Phase 7B: Convert raw API response content to human-readable plain text.
   * Processes SMILES tags first (before LaTeX, since SMILES contain LaTeX-like characters),
   * then converts LaTeX maths to speech text.
   *
   * @param {string} content - Raw content from API response
   * @returns {string} Human-readable plain text
   */
  contentToHumanReadable(content) {
    if (!content || typeof content !== "string") return "";

    let readable = content;

    // 1. Convert SMILES tags first (before LaTeX — SMILES contain special characters)
    readable = this._convertSmilesToReadable(readable);

    // 2. Convert LaTeX maths to speech text
    readable = this._latexToReadable(readable);

    // 3. Clean up remaining markup
    readable = readable.replace(/\\begin\{[^}]+\}[\s\S]*?\\end\{[^}]+\}/g, "[mathematical expression]");
    readable = readable.replace(/\n{3,}/g, "\n\n");
    readable = readable.trim();

    return readable;
  }

  /**
   * Phase 7B: Add accessible alt text to CDN-rendered chemistry structures.
   * Finds .smiles-inline elements and adds role="img" and aria-label.
   *
   * Stage Y.2a (2026-05-22): the per-element cascade (SHORT → STRUCTURAL →
   * BASIC) moved to MathPixChemistryUtils.applyAriaLabelsToSmilesInline so
   * non-API consumers (Convert mode, future PDF/Resume modes, etc.) can
   * reuse it with their own notation source. This method stays as the
   * API-result-path entry point — it sources notations from this._chemistryData
   * (populated upstream by populateChemistryFormat) and delegates to the
   * shared utility.
   *
   * @param {HTMLElement} container - Container with CDN-rendered content
   */
  addChemistryAltText(container) {
    if (!container) return;

    const utils = window.MathPixChemistryUtils;
    if (!utils || typeof utils.applyAriaLabelsToSmilesInline !== "function") {
      logWarn(
        "MathPixChemistryUtils.applyAriaLabelsToSmilesInline unavailable — chemistry aria-labels skipped",
      );
      return;
    }

    const count = utils.applyAriaLabelsToSmilesInline(
      container,
      this._chemistryData || [],
    );
    if (count > 0) {
      logInfo("Chemistry alt text applied", { count });
    }
  }

  /**
   * Phase 7B: Populate the human-readable text description section.
   * Converts raw API content to plain text and shows it below the comparison panel.
   *
   * @param {Object} result - API response result object
   */
  populateCapturedTextDescription(result) {
    const contentEl = document.getElementById("mathpix-captured-text-content");
    const container = document.getElementById("mathpix-captured-text-description");
    if (!contentEl || !container) return;

    // Get raw text content from the result
    const rawContent = result?.text || "";
    if (!rawContent.trim()) {
      container.hidden = true;
      return;
    }

    // Check if content is plain text (no LaTeX, no SMILES) — hide to avoid redundancy
    const hasLatex = /\$.*?\$|\\[(\[]/.test(rawContent);
    const hasSmiles = /<smiles/.test(rawContent);
    if (!hasLatex && !hasSmiles) {
      container.hidden = true;
      return;
    }

    const readable = this.contentToHumanReadable(rawContent);
    if (!readable.trim()) {
      container.hidden = true;
      return;
    }

    contentEl.textContent = readable;
    container.hidden = false;

    // Wire copy button
    const copyBtn = document.getElementById("copy-captured-text");
    if (copyBtn && !copyBtn.dataset.wired) {
      copyBtn.addEventListener("click", () => {
        // Read at click time: the button is wired once, for every result
        navigator.clipboard.writeText(contentEl.textContent).then(
          () => {
            this._announceChemistry("Human-readable text copied to clipboard");
          },
          () => {
            this._announceChemistry("Failed to copy text");
          },
        );
      });
      copyBtn.dataset.wired = "true";
    }
  }

  // =========================================================================
  // RENDERED-OUTPUT TTS (Speak Aloud)
  // =========================================================================
  // Behind ENABLE_RENDERED_OUTPUT_TTS feature flag (top of module). Reads the
  // rendered MMD preview via TTSSemantic.linearise (which already handles
  // MathJax aria-labels and tables) and routes to the global TTSController.

  _initRenderedOutputTts() {
    if (!ENABLE_RENDERED_OUTPUT_TTS) return;
    if (this._renderedOutputTtsWired) return;

    const button = document.getElementById("mathpix-rendered-output-speak");
    const labelEl = document.getElementById(
      "mathpix-rendered-output-speak-label",
    );
    const status = document.getElementById(
      "mathpix-rendered-output-speak-status",
    );
    if (!button || !labelEl) {
      logDebug(
        "Rendered-output Speak button not in DOM yet — TTS init deferred",
      );
      return;
    }

    this._renderedOutputTtsEls = { button, labelEl, status };
    this._renderedOutputTtsState = "idle";
    this._renderedOutputTtsActive = false;

    // Idempotent listener attachment at the button level. Without this,
    // multiple renderer instances (or repeated init calls) would each attach
    // their own listener to the same static button, causing a single click to
    // fire N speak() calls and produce overlapping/garbled audio.
    if (button.dataset.ttsListenerAttached === "true") {
      logWarn(
        "Speak button already has a TTS listener — skipping duplicate attachment",
      );
    } else {
      button.addEventListener("click", () =>
        this._handleRenderedOutputTtsClick(),
      );
      button.dataset.ttsListenerAttached = "true";
    }

    // Subscribe to TTS events. Only react when WE triggered the playback so
    // other tools (Image Describer, Local Chat) do not flicker our state.
    const emitter = window.EmbedEventEmitter;
    if (emitter && typeof emitter.on === "function") {
      emitter.on("tts:start", () => {
        if (this._renderedOutputTtsActive) {
          this._setRenderedOutputTtsState("speaking");
        }
      });
      emitter.on("tts:end", () => {
        if (this._renderedOutputTtsActive) {
          this._renderedOutputTtsActive = false;
          this._setRenderedOutputTtsState("idle");
        }
      });
      emitter.on("tts:error", (data) => {
        if (this._renderedOutputTtsActive) {
          logWarn("TTS error during rendered-output read-aloud", data);
          this._renderedOutputTtsActive = false;
          this._setRenderedOutputTtsState("idle");
        }
      });
    } else {
      logWarn(
        "EmbedEventEmitter unavailable — Speak button state will not auto-reset on TTS events",
      );
    }

    this._initRenderedOutputSaveAudio();

    this._renderedOutputTtsWired = true;
    logInfo("Rendered-output TTS initialised");
  }

  _initRenderedOutputSaveAudio() {
    const byId = (suffix) =>
      document.getElementById(RENDERED_SAVE_AUDIO_ID + suffix);
    const save = {
      group: byId("-group"),
      button: byId(""),
      label: byId("-label"),
      formatButton: byId("-format"),
      formatLabel: byId("-format-label"),
    };
    if (!save.group || !save.button) return;
    this._renderedOutputTtsEls.save = save;

    // Same static-markup guard as the Speak button: one listener per element.
    if (save.group.dataset.ttsListenerAttached === "true") return;
    save.button.addEventListener("click", () =>
      this._handleRenderedOutputSaveAudioClick(),
    );
    save.formatButton?.addEventListener("click", () =>
      this._toggleRenderedOutputAudioFormat(),
    );
    // The progress event is page-wide: write only while the export is ours.
    window.EmbedEventEmitter?.on?.("tts:exportProgress", (data) => {
      if (!this._renderedOutputSavingAudio || !data) return;
      window.AudioExportProgress?.setExportProgress(
        data.chunk,
        data.totalChunks,
      );
    });
    save.group.dataset.ttsListenerAttached = "true";
  }

  _setRenderedOutputTtsHidden(hidden) {
    const { button, save } = this._renderedOutputTtsEls;
    button.hidden = hidden;
    if (save) save.group.hidden = hidden;
  }

  _renderedOutputAudioFormat() {
    try {
      const stored = localStorage.getItem(AUDIO_FORMAT_KEY);
      if (stored === AUDIO_FORMATS.mp3 || stored === AUDIO_FORMATS.wav)
        return stored;
    } catch (err) {
      logDebug("Audio format not readable, using the default", err);
    }
    return AUDIO_FORMATS.mp3;
  }

  _showRenderedOutputAudioFormat() {
    const save = this._renderedOutputTtsEls?.save;
    if (!save) return;
    const upper = this._renderedOutputAudioFormat().toUpperCase();
    if (save.label) save.label.textContent = "Save as " + upper;
    if (save.formatLabel) save.formatLabel.textContent = upper;
    save.formatButton?.setAttribute(
      "aria-label",
      "Change audio format. Currently " + upper + ".",
    );
  }

  _toggleRenderedOutputAudioFormat() {
    if (this._renderedOutputSavingAudio) return;
    const next =
      this._renderedOutputAudioFormat() === AUDIO_FORMATS.mp3
        ? AUDIO_FORMATS.wav
        : AUDIO_FORMATS.mp3;
    try {
      localStorage.setItem(AUDIO_FORMAT_KEY, next);
    } catch (err) {
      logWarn("The audio format could not be stored", err);
      return;
    }
    this._showRenderedOutputAudioFormat();
    window.accessibilityHelpers?.announce(
      "Audio format set to " + next.toUpperCase(),
    );
  }

  async _handleRenderedOutputSaveAudioClick() {
    if (this._renderedOutputSavingAudio) return;
    const { button, formatButton } = this._renderedOutputTtsEls.save;

    const format = this._renderedOutputAudioFormat();
    const exporter =
      format === AUDIO_FORMATS.mp3
        ? window.TTSController?.exportMp3
        : window.TTSController?.exportWav;
    if (typeof exporter !== "function") {
      window.notifyError?.(
        AUDIO_SAVE_FAILED_PREFIX +
          format.toUpperCase() +
          " export is not available.",
      );
      return;
    }

    const output = document.getElementById("mathpix-rendered-output");
    if (!(output?.innerText || output?.textContent || "").trim()) return;

    // aria-busy, never disabled: disabling a focused button drops focus.
    this._renderedOutputSavingAudio = true;
    button.setAttribute("aria-busy", "true");
    formatButton?.setAttribute("aria-busy", "true");

    try {
      window.AudioExportProgress?.showExportProgress();
      window.accessibilityHelpers?.announce(
        "Generating " + format.toUpperCase() + " audio file…",
      );

      const payload = await this._buildRenderedOutputTtsPayload(output);
      if (!payload) throw new Error("No text to export");
      await exporter.call(window.TTSController, payload);
      window.notifySuccess?.(AUDIO_SAVED_MESSAGE);
    } catch (err) {
      logError("Rendered-output audio export failed", err);
      window.notifyError?.(
        AUDIO_SAVE_FAILED_PREFIX + (err?.message || "unknown error"),
      );
    } finally {
      this._renderedOutputSavingAudio = false;
      button.removeAttribute("aria-busy");
      formatButton?.removeAttribute("aria-busy");
      window.AudioExportProgress?.hideExportProgress();
    }
  }

  _refreshRenderedOutputTts() {
    if (!ENABLE_RENDERED_OUTPUT_TTS) return;
    if (!this._renderedOutputTtsWired) {
      this._initRenderedOutputTts();
      if (!this._renderedOutputTtsWired) return;
    }

    const output = document.getElementById("mathpix-rendered-output");

    // Show the stored format on the save button.
    this._showRenderedOutputAudioFormat();

    // Always cancel any previous readiness watcher first — render state has
    // changed, the old watcher is no longer relevant.
    this._cleanupRenderedOutputTtsReadyWatcher();

    // If we were speaking when content changed, stop and reset.
    if (this._renderedOutputTtsActive && window.TTSController?.stop) {
      try {
        window.TTSController.stop();
      } catch (err) {
        logWarn("TTSController.stop failed during refresh", err);
      }
      this._renderedOutputTtsActive = false;
    }

    // Reset visual state to idle without announcing.
    this._renderedOutputTtsState = "idle";
    this._setRenderedOutputTtsButtonVisuals("idle");

    const hasOutput = !!(
      output && (output.innerText || output.textContent || "").trim()
    );
    const ttsAvailable = !!window.TTSController?.isAvailable?.();
    if (!hasOutput || !ttsAvailable) {
      this._setRenderedOutputTtsHidden(true);
      return;
    }

    // Gate visibility on render-readiness. Reading raw LaTeX delimiters or
    // an un-enhanced mjx-container produces gobbledygook, so only show the
    // button once the CDN wrapper is in place OR MathJax has rendered AND
    // the post-render enhancement has marked the formula. Plain-text output
    // (no math at all) is shown immediately.
    if (this._isRenderedOutputReady(output)) {
      this._setRenderedOutputTtsHidden(false);
    } else {
      this._setRenderedOutputTtsHidden(true);
      this._watchForRenderedOutputReady(output);
    }
  }

  /**
   * Decide whether the rendered output is in a state that can safely be read
   * aloud. Returns true when:
   * - The output has only plain text (no math markup at all), OR
   * - The CDN renderer has produced a `[role="math"][aria-label]` wrapper, OR
   * - MathJax has produced a `mjx-container` AND the post-render enhancement
   *   has marked it with `data-mathpix-enhanced` (signal that aria-labels
   *   and assistive MathML are in place).
   * Requires `window.MathJaxEnhancementReady` whenever math is detected.
   */
  _isRenderedOutputReady(output) {
    if (!output) return false;
    const text = (output.innerText || output.textContent || "").trim();
    if (!text) return false;

    const hasMjxContainer = !!output.querySelector("mjx-container");
    const hasCdnWrapper = !!output.querySelector('[role="math"][aria-label]');
    const hasSourceFormatTag = !!output.querySelector(
      "mathml, asciimath, latex",
    );
    const hasRawDelimiters = /\\\(|\\\[|\$/.test(text);

    const hasAnyMath =
      hasMjxContainer ||
      hasCdnWrapper ||
      hasSourceFormatTag ||
      hasRawDelimiters;

    // Pure plain text — speak immediately.
    if (!hasAnyMath) return true;

    // Any math present — require MathJax to be globally ready.
    const mathJaxReady =
      window.MathJaxEnhancementReady === true &&
      typeof window.MathJax?.typesetPromise === "function";
    if (!mathJaxReady) return false;

    // CDN wrapper carries the canonical aria-label — sufficient on its own.
    if (hasCdnWrapper) return true;

    // MathJax-only render — wait for the post-render enhancement marker.
    if (hasMjxContainer) {
      return !!output.querySelector(
        "mjx-container[data-mathpix-enhanced]",
      );
    }

    // We have raw delimiters or source-format tags but no rendered math yet.
    return false;
  }

  /**
   * Watch the rendered output for readiness via MutationObserver. Triggers
   * a refresh as soon as readiness flips from false to true (e.g. when the
   * CDN wrapper is inserted, or when MathJax adds the post-render
   * `data-mathpix-enhanced` marker). A 10 s safety timeout prevents the
   * observer leaking if rendering stalls.
   *
   * MathJax + MMD-CDN both render asynchronously and the rendering function
   * does not return a promise that resolves AFTER enhancement, so we cannot
   * reliably await readiness. Observing DOM changes is.
   */
  _watchForRenderedOutputReady(output) {
    if (!output) return;
    if (this._renderedOutputTtsObserver) return; // already watching

    const TIMEOUT_MS = 10000;
    const start = Date.now();

    const finish = (reason) => {
      if (this._renderedOutputTtsObserver) {
        this._renderedOutputTtsObserver.disconnect();
        this._renderedOutputTtsObserver = null;
      }
      if (this._renderedOutputTtsObserverTimeout) {
        clearTimeout(this._renderedOutputTtsObserverTimeout);
        this._renderedOutputTtsObserverTimeout = null;
      }
      logDebug("Rendered-output readiness watcher finished: " + reason, {
        elapsedMs: Date.now() - start,
      });
    };

    const check = () => {
      const current = document.getElementById("mathpix-rendered-output");
      if (this._isRenderedOutputReady(current)) {
        finish("ready");
        this._refreshRenderedOutputTts();
      }
    };

    this._renderedOutputTtsObserver = new MutationObserver(check);
    this._renderedOutputTtsObserver.observe(output, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-mathpix-enhanced", "aria-label", "role", "class"],
    });

    this._renderedOutputTtsObserverTimeout = setTimeout(() => {
      finish("timeout");
      logWarn(
        "Speak button readiness watcher timed out after " +
          TIMEOUT_MS +
          "ms — button stays hidden until next render",
      );
    }, TIMEOUT_MS);

    // Immediate check in case readiness already flipped between caller's
    // check and the observer being attached.
    check();
  }

  _cleanupRenderedOutputTtsReadyWatcher() {
    if (this._renderedOutputTtsObserver) {
      this._renderedOutputTtsObserver.disconnect();
      this._renderedOutputTtsObserver = null;
    }
    if (this._renderedOutputTtsObserverTimeout) {
      clearTimeout(this._renderedOutputTtsObserverTimeout);
      this._renderedOutputTtsObserverTimeout = null;
    }
  }

  async _handleRenderedOutputTtsClick() {
    if (!ENABLE_RENDERED_OUTPUT_TTS) return;
    if (!this._renderedOutputTtsWired) return;

    const controller = window.TTSController;
    if (!controller) {
      logWarn("TTSController not available");
      return;
    }

    // Speaking → idle: stop current speech.
    if (this._renderedOutputTtsState === "speaking") {
      controller.stop();
      return;
    }

    // Re-entrancy guard: if a previous click is still preparing speech,
    // ignore further clicks until that one resolves.
    if (this._renderedOutputTtsState === "loading") {
      logDebug("Speak already preparing — ignoring duplicate click");
      return;
    }

    const output = document.getElementById("mathpix-rendered-output");
    if (!output) {
      logWarn("Rendered output element not found");
      return;
    }

    // Show loading state while SRE downloads on first click. After the
    // first successful click of any tab session, SRE is cached and this is
    // effectively instant. Setting state (not just visuals) means the
    // re-entrancy guard above blocks duplicate clicks during prepare.
    this._setRenderedOutputTtsState("loading");

    const payload = await this._buildRenderedOutputTtsPayload(output);
    if (!payload) {
      this._setRenderedOutputTtsState("idle");
      return;
    }

    this._renderedOutputTtsActive = true;
    // Optimistically flip to speaking state — tts:start will confirm.
    this._setRenderedOutputTtsState("speaking");
    controller.speak(payload);
  }

  /**
   * Build what Speak reads and Save exports. Returns null when preparing fails,
   * the output has left the document, or there is no text.
   */
  async _buildRenderedOutputTtsPayload(output) {
    let target;
    try {
      target = await this._prepareRenderedOutputForTts(output);
    } catch (err) {
      logError("Failed to prepare rendered output for TTS", err);
      return null;
    }

    // After the await, the user may have already moved on (uploaded a new
    // image, switched modes). Bail if the rendered output has changed under
    // us — refresh will fire from the new render.
    if (!document.contains(output)) return null;

    const semantic = window.TTSSemantic;
    let payload = null;
    if (semantic && typeof semantic.linearise === "function") {
      try {
        const verbosity =
          typeof semantic.getVerbosity === "function"
            ? semantic.getVerbosity()
            : "on";
        const linearised = semantic.linearise(target, {
          verbosity,
          // Belt-and-braces: any source-format tags missed by the math
          // selectors above (e.g. unwrapped formulas) are still skipped here.
          skipSelectors: "mathml, asciimath, latex",
        });
        if (linearised && linearised.text && linearised.text.trim()) {
          payload = linearised;
        }
      } catch (err) {
        logWarn("TTSSemantic linearise failed; using plain text", err);
      }
    }
    if (!payload) {
      const plain = (target.innerText || target.textContent || "").trim();
      if (!plain) {
        logWarn("No text to speak from rendered output");
        return null;
      }
      payload = plain;
    }

    payload = this._cleanRenderedOutputTtsPayload(payload);

    // Diagnostic — surfaces what is actually sent to the TTS engine. Drop
    // to logDebug once the read-aloud feature is stable.
    if (typeof payload === "object") {
      logInfo("Speak payload (object)", {
        textPreview: (payload.text || "").slice(0, 200),
        textLength: (payload.text || "").length,
        sectionCount: Array.isArray(payload.sections)
          ? payload.sections.length
          : 0,
        sections: Array.isArray(payload.sections)
          ? payload.sections.map((s) => ({
              type: s?.type,
              textPreview: (s?.text || "").slice(0, 200),
              textLength: (s?.text || "").length,
            }))
          : null,
      });
    } else {
      logInfo("Speak payload (string)", {
        preview: payload.slice(0, 200),
        length: payload.length,
      });
    }

    return payload;
  }

  /**
   * Clone the rendered output and run the shared prepare-for-TTS pipeline
   * (math rewriter + table rewriter) via window.TTSRewriters.preparePanelForTts.
   *
   * Stage 4.1 (post-Stage-3) — MathPix joins Image Describer and Local Chat
   * in delegating to the shared orchestrator. The previous inline implementation
   * was byte-identical to the shared one (same selectors, same MathML
   * extraction, same synthetic mjx-container placeholders, same data-mathpix-
   * enhanced=duplicate skip, same table rewriter call). Chemistry SMILES
   * exclusion remains implicit via selector scope — the shared orchestrator's
   * math selectors do not match `[role="img"]` or `.smiles-inline`, so
   * chemistry aria-labels from addChemistryAltText pass through untouched.
   *
   * MathPix-specific post-processing (stripping MathJax context-menu cues via
   * _cleanRenderedOutputTtsPayload) stays where it is — it runs in
   * _handleRenderedOutputTtsClick after TTSSemantic.linearise, not inside the
   * prepare step.
   *
   * Returns a detached clone safe to pass to TTSSemantic.linearise. The
   * original DOM is untouched.
   */
  async _prepareRenderedOutputForTts(output) {
    if (!output) return null;
    if (
      window.TTSRewriters &&
      typeof window.TTSRewriters.preparePanelForTts === "function"
    ) {
      return window.TTSRewriters.preparePanelForTts(output);
    }
    // Defensive fallback — return an unmodified clone so linearise still
    // has a tree to walk. Mirrors the Image Describer / Local Chat
    // graceful-degradation posture.
    logWarn(
      "TTSRewriters.preparePanelForTts not available — returning unmodified clone",
    );
    return output.cloneNode(true);
  }

  /**
   * Strip MathJax context-menu cues that get appended to mjx-container
   * aria-labels (e.g. "Click to zoom or right-click for options.") so they
   * are not spoken aloud. Operates on both the top-level text and each
   * section's text when the payload is a TTSSemantic linearise result.
   */
  _cleanRenderedOutputTtsPayload(payload) {
    const clean = (text) => {
      if (!text || typeof text !== "string") return text || "";
      return text
        .replace(
          /\s*\.?\s*Click to zoom( or right-click for options)?\s*\.?\s*/gi,
          " ",
        )
        .replace(/\.\s+\./g, ".")
        .replace(/\s+/g, " ")
        .trim();
    };

    if (typeof payload === "string") return clean(payload);
    if (payload && typeof payload === "object" && typeof payload.text === "string") {
      return {
        ...payload,
        text: clean(payload.text),
        sections: Array.isArray(payload.sections)
          ? payload.sections.map((s) =>
              s && typeof s.text === "string" ? { ...s, text: clean(s.text) } : s,
            )
          : payload.sections,
      };
    }
    return payload;
  }

  _setRenderedOutputTtsState(state) {
    if (!this._renderedOutputTtsEls) return;
    const prev = this._renderedOutputTtsState;
    this._renderedOutputTtsState = state;
    this._setRenderedOutputTtsButtonVisuals(state);

    // Announce only on genuine transitions, not on initial setup.
    if (prev === state) return;
    const { status } = this._renderedOutputTtsEls;
    if (!status) return;
    status.textContent = "";
    setTimeout(() => {
      let msg;
      if (state === "speaking") msg = "Reading aloud";
      else if (state === "loading") msg = "Preparing speech";
      else msg = "Stopped";
      status.textContent = msg;
    }, 50);
  }

  _setRenderedOutputTtsButtonVisuals(state) {
    if (!this._renderedOutputTtsEls) return;
    const { button, labelEl } = this._renderedOutputTtsEls;

    // Track the visual state independently of `_renderedOutputTtsState` so
    // the button can render a transient "loading" frame between idle and
    // speaking without needing a full state-machine entry.
    let iconName, label, ariaLabel;
    switch (state) {
      case "speaking":
        iconName = "close";
        label = "Stop";
        ariaLabel = "Stop reading rendered output";
        break;
      case "loading":
        iconName = "hourglass";
        label = "Preparing…";
        ariaLabel = "Preparing speech, please wait";
        break;
      case "idle":
      default:
        iconName = "message";
        label = "Speak";
        ariaLabel = "Read rendered output aloud";
        break;
    }

    labelEl.textContent = label;
    button.setAttribute("aria-label", ariaLabel);
    // Disable the button while loading so a second click can't queue a
    // duplicate prepare. State-machine guard in the click handler is the
    // primary defence; this is just visual reinforcement.
    button.disabled = state === "loading";

    const iconEl = button.querySelector("[data-icon]");
    if (iconEl) {
      iconEl.setAttribute("data-icon", iconName);
      // Re-render the SVG so the icon swap is visible — populateIcons only
      // runs on DOMContentLoaded, so a manual refresh is needed for runtime
      // data-icon swaps. Falls back to populateIcons (whole-document scan)
      // if the per-element helper is not available.
      if (typeof window.getIcon === "function") {
        iconEl.innerHTML = window.getIcon(iconName);
      } else if (window.IconLibrary?.populateIcons) {
        window.IconLibrary.populateIcons();
      }
    }
  }
}

export default MathPixResultRenderer;
