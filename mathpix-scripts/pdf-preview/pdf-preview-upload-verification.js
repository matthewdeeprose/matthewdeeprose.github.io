/**
 * MathPix PDF Preview - Upload Verification Module
 * Phase 3.4.1 - Shows PDF preview on file selection for verification
 *
 * Purpose: Display first page of PDF immediately after file selection,
 * allowing users to verify correct file before processing begins.
 */

// Logging configuration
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
    console.error(`[PDFUploadVerification] ${message}`, ...args);
}

function logWarn(message, ...args) {
  if (shouldLog(LOG_LEVELS.WARN))
    console.warn(`[PDFUploadVerification] ${message}`, ...args);
}

function logInfo(message, ...args) {
  if (shouldLog(LOG_LEVELS.INFO))
    console.log(`[PDFUploadVerification] ${message}`, ...args);
}

function logDebug(message, ...args) {
  if (shouldLog(LOG_LEVELS.DEBUG))
    console.log(`[PDFUploadVerification] ${message}`, ...args);
}

/**
 * PDFUploadVerification Class
 * Handles the upload preview workflow
 */
export class PDFUploadVerification {
  constructor() {
    this.uploadPreviewCanvas = null;
    this.pdfFile = null;
    this.pdfDocument = null;

    // Track current render task to prevent concurrent renders
    this.currentRenderTask = null;

    // Element cache
    this.elements = {
      container: null,
      canvas: null,
    };

    logInfo("PDFUploadVerification initialised");
  }

  /**
   * Initialise and cache DOM elements
   */
  initialiseElements() {
    this.elements.container = document.getElementById("mathpix-upload-preview");
    this.elements.canvas = document.getElementById("upload-preview-canvas");

    const allPresent = Object.values(this.elements).every((el) => el !== null);

    if (!allPresent) {
      logError("Failed to find all required DOM elements", this.elements);
      return false;
    }

    logDebug("All DOM elements cached successfully");
    return true;
  }

  /**
   * Show the first page of a chosen PDF, and read its page count
   * @param {File} file - The PDF file to preview
   * @returns {Promise<boolean>} Success status
   */
  async showUploadPreview(file) {
    logInfo("Showing upload preview for file", file.name);

    this.pdfFile = file;
    // An earlier file's count must not be read as this one's.
    this.pdfDocument?.destroy();
    this.pdfDocument = null;

    // Initialise elements if not already done
    if (!this.elements.container) {
      if (!this.initialiseElements()) {
        logError("Cannot show preview: elements not found");
        return false;
      }
    }

    // Validate file type
    if (file.type !== "application/pdf") {
      logWarn("File is not a PDF", file.type);
      if (window.notifyWarning) {
        window.notifyWarning(
          "Selected file is not a PDF. Please select a PDF file."
        );
      }
      return false;
    }

    // Show container
    this.elements.container.hidden = false;

    // Load and render first page
    try {
      await this.loadAndRenderFirstPage(file);

      logInfo("Upload preview displayed successfully");
      return true;
    } catch (error) {
      // Another file has taken over: nothing to say about this one.
      if (this.pdfFile !== file) return false;

      logError("Upload preview failed", error);

      if (window.notifyError) {
        window.notifyError(
          "Failed to preview PDF. You can still proceed with processing."
        );
      }

      // Hide preview on error
      this.hide();
      return false;
    }
  }

  /**
   * Load PDF and render first page
   * @param {File} file - The PDF file
   */
  async loadAndRenderFirstPage(file) {
    logInfo("Loading PDF for preview");

    // Check if PDF.js is available
    if (typeof pdfjsLib === "undefined") {
      throw new Error("PDF.js library not loaded");
    }

    // Set PDF.js worker path
    pdfjsLib.GlobalWorkerOptions.workerSrc =
      "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";

    // Read file as array buffer
    const arrayBuffer = await file.arrayBuffer();

    // Load PDF document
    const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
    this.pdfDocument = await loadingTask.promise;

    logInfo("PDF loaded", {
      pages: this.pdfDocument.numPages,
    });

    // Render first page
    await this.renderFirstPage();
  }

  /**
   * Render the first page of the PDF
   */
  async renderFirstPage() {
    logDebug("Rendering first page");

    try {
      // Cancel any existing render task to prevent concurrent render error
      if (this.currentRenderTask) {
        logDebug("Cancelling previous render task");
        try {
          this.currentRenderTask.cancel();
        } catch (cancelError) {
          // Ignore cancellation errors - task may have already completed
          logDebug("Previous render task cancellation:", cancelError.message);
        }
        this.currentRenderTask = null;
      }

      // Get first page
      const page = await this.pdfDocument.getPage(1);

      // Calculate scale to fit canvas
      const scale = 1.0;
      const viewport = page.getViewport({ scale });

      // Set canvas dimensions
      const canvas = this.elements.canvas;
      const context = canvas.getContext("2d");

      // Clear canvas before setting new dimensions
      context.clearRect(0, 0, canvas.width, canvas.height);

      canvas.height = viewport.height;
      canvas.width = viewport.width;

      // Render page
      const renderContext = {
        canvasContext: context,
        viewport: viewport,
      };

      // Store render task so it can be cancelled if needed
      this.currentRenderTask = page.render(renderContext);

      await this.currentRenderTask.promise;

      // Clear reference after successful completion
      this.currentRenderTask = null;

      // MS-5: the handler's "is ready" toast is the one voice for a chosen file.
      logInfo("First page rendered successfully");
    } catch (error) {
      // Clear render task reference on error
      this.currentRenderTask = null;

      // Don't log cancellation as an error - it's expected when user uploads new file quickly
      if (error.name === "RenderingCancelledException") {
        logDebug("Render cancelled (expected during rapid file changes)");
        return; // Don't throw - this is normal behaviour
      }

      logError("Failed to render first page", error);
      throw error;
    }
  }

  /**
   * Let go of this file, quietly (parcel P20): another one has taken over.
   */
  abandon() {
    logInfo("Upload preview abandoned: another file took over");
    this.hide();
    this.cleanup();
  }

  /**
   * Hide the upload preview
   */
  hide() {
    if (this.elements.container) {
      this.elements.container.hidden = true;
      logDebug("Upload preview hidden");
    }
  }

  /**
   * Clean up resources
   */
  cleanup() {
    // Cancel any pending render task first
    if (this.currentRenderTask) {
      try {
        this.currentRenderTask.cancel();
      } catch (e) {
        // Ignore - task may have completed
      }
      this.currentRenderTask = null;
    }

    this.pdfFile = null;

    if (this.pdfDocument) {
      this.pdfDocument.destroy();
      this.pdfDocument = null;
    }

    // Clear canvas
    if (this.elements.canvas) {
      const context = this.elements.canvas.getContext("2d");
      context.clearRect(
        0,
        0,
        this.elements.canvas.width,
        this.elements.canvas.height
      );
    }

    logDebug("Upload verification cleaned up");
  }

  /**
   * Format file size for display
   * @param {number} bytes - File size in bytes
   * @returns {string} Formatted file size
   */
  formatFileSize(bytes) {
    if (bytes < 1024) {
      return `${bytes} B`;
    } else if (bytes < 1048576) {
      return `${(bytes / 1024).toFixed(1)} KB`;
    } else {
      return `${(bytes / 1048576).toFixed(1)} MB`;
    }
  }
}

// Export for testing
if (typeof window !== "undefined") {
  window.PDFUploadVerification = PDFUploadVerification;
}
