/**
 * MathPix Total Downloader - Core Module
 * Phase 1: Basic Infrastructure & ZIP Creation
 *
 * Purpose: Creates comprehensive ZIP archives of MathPix processing results
 * Status: Phase 1 - Basic structure with test data
 */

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
    console.error(`[TotalDownloader] ${message}`, ...args);
}

function logWarn(message, ...args) {
  if (shouldLog(LOG_LEVELS.WARN))
    console.warn(`[TotalDownloader] ${message}`, ...args);
}

function logInfo(message, ...args) {
  if (shouldLog(LOG_LEVELS.INFO))
    console.log(`[TotalDownloader] ${message}`, ...args);
}

function logDebug(message, ...args) {
  if (shouldLog(LOG_LEVELS.DEBUG))
    console.log(`[TotalDownloader] ${message}`, ...args);
}

// ============================================================================
// IMPORTS
// ============================================================================

import MathPixBaseModule from "./mathpix-base-module.js";
import MATHPIX_CONFIG from "./mathpix-config.js";

// ============================================================================
// MAIN CLASS
// ============================================================================

class MathPixTotalDownloader extends MathPixBaseModule {
  constructor(controller) {
    // Phase 1: Provide mock controller for testing if none provided
    const mockController = controller || {
      elements: {},
      showNotification: (message, type) => {
        logInfo(`[Mock Notification - ${type}] ${message}`);
      },
    };

    super(mockController);
    this.config = MATHPIX_CONFIG.TOTAL_DOWNLOADER;

    logInfo("Initialising Total Downloader...");

    // F-L Phase 2 — forward-defensive module-presence assertion. The image
    // subsystem (MathPixImageRegistry, MathPixImageDownloader) loads via
    // separate IIFE scripts in tools.html. Loading order is verified for
    // current builds, but a future refactor or async tweak could re-introduce
    // a race. Catch any such drift at construction so the user can reload
    // before going through the whole pipeline.
    if (typeof window.MathPixImageRegistry !== "function") {
      logError(
        "MathPixImageRegistry not loaded at construction — saved archives will not contain images",
      );
      if (typeof window.notifyError === "function") {
        window.notifyError(
          "Image packaging subsystem unavailable — saved archives will not contain images. Please reload the page.",
        );
      }
    }
    if (typeof window.MathPixImageDownloader !== "function") {
      logError(
        "MathPixImageDownloader not loaded at construction — saved archives will not contain images",
      );
      if (typeof window.notifyError === "function") {
        window.notifyError(
          "Image download subsystem unavailable — saved archives will not contain images. Please reload the page.",
        );
      }
    }
  }

  /**
   * Initialise the module
   */
  initialize() {
    logInfo("Initialization starting...");

    // Check JSZip availability
    if (typeof JSZip === "undefined") {
      logError("JSZip library not loaded! Total Downloader disabled.");
      return false;
    }

    logInfo("JSZip library detected");
    logInfo("Initialization complete");
    return true;
  }

  // =========================================================================
  // PHASE 1: BASIC ZIP CREATION
  // =========================================================================

  /**
   * Create test ZIP with source, results, AND data collection
   * Phase 4: Enhanced with data collection testing
   *
   * @param {string} sourceType - 'upload' | 'clipboard' | 'canvas'
   * @param {string} apiType - 'text' | 'pdf' | 'strokes'
   * @returns {Promise<void>}
   */
  async createTestZip(sourceType = "upload", apiType = "text") {
    logInfo(`Creating test ZIP with source: ${sourceType}, API: ${apiType}`);

    try {
      const zip = new JSZip();

      // Create folders
      const sourceFolder = zip.folder(this.config.DIRECTORIES.SOURCE);
      const resultsFolder = zip.folder(this.config.DIRECTORIES.RESULTS);
      const dataFolder = zip.folder(this.config.DIRECTORIES.DATA);

      // Collect source files (Phase 2)
      const mockSourceState = this.createMockState(sourceType);
      const sourceResult = await this.collectSourceFiles(
        mockSourceState,
        sourceFolder,
      );
      logInfo("Source collection result:", sourceResult);

      // Collect result files (Phase 3)
      const mockResponse = this.createMockResponse(apiType);
      const resultsResult = await this.collectResultFiles(
        mockResponse,
        resultsFolder,
        sourceResult, // Pass source result for filename generation in tests too
      );
      logInfo("Results collection result:", resultsResult);

      // Collect data files (Phase 4 - NEW!)
      const mockRequest = this.createMockRequest(apiType);
      const mockDebugData = this.createMockDebugData(apiType);
      const collectionData = {
        sourceResult,
        resultsResult,
        response: mockResponse,
        request: mockRequest,
        debugData: mockDebugData,
      };
      const dataResult = await this.collectDataFiles(
        collectionData,
        dataFolder,
      );
      logInfo("Data collection result:", dataResult);

      // Generate production README (Phase 4 - NEW!)
      // Generate production README (Phase 4)
      // Include edits result, history result, and converted result for README generation
      const manifest = {
        sourceResult,
        resultsResult,
        editsResult,
        historyResult, // Version history from localStorage
        convertedResult, // Phase 6.2: Add converted files to manifest
        response: data.response, // rawResponse for metadata
        metadata: this.generateMetadata(
          sourceResult,
          resultsResult,
          data.response,
        ),
      };
      const readme = this.generateProductionReadme(manifest);
      zip.file("README.txt", readme);

      // Generate ZIP
      logInfo("Generating ZIP blob...");
      const blob = await zip.generateAsync({
        type: "blob",
        compression: "DEFLATE",
        compressionOptions: { level: 6 },
      });

      // Create filename
      const filename = this.generateFilename(`test-${sourceType}-${apiType}`);

      // Trigger download
      logInfo(`Triggering download: ${filename}`);
      this.triggerDownload(blob, filename);

      logInfo("Test ZIP created successfully!");

      if (typeof notifySuccess === "function") {
        notifySuccess(
          `Test ZIP (${sourceType}/${apiType}) downloaded successfully!`,
        );
      }
    } catch (error) {
      logError("Failed to create test ZIP:", error);
      if (typeof notifyError === "function") {
        notifyError("Failed to create test ZIP: " + error.message);
      }
      throw error;
    }
  }
  /**
   * Generate test README content
   * Phase 3: Enhanced with API type and format information
   *
   * @param {string} sourceType - Source type for this test
   * @param {string} apiType - API type for this test
   * @returns {string}
   */
  generateTestReadme(sourceType = "unknown", apiType = "unknown") {
    return `
================================================================================
                  MathPix Total Downloader - Test Archive
================================================================================

This is a test archive generated during Phase 3 development.

Generated: ${new Date().toISOString()}
Archive Version: 1.0-phase3
Source Type: ${sourceType}
API Type: ${apiType}

================================================================================
ARCHIVE CONTENTS
================================================================================

/source/
  ${this.getSourceDescription(sourceType)}

/results/
  ${this.getResultsDescription(apiType)}

/data/
  test-metadata.json - Test metadata with collection results

================================================================================
PHASE 3 STATUS
================================================================================

✓ JSZip library integration
✓ Basic ZIP creation
✓ Folder structure creation
✓ Filename generation
✓ Download triggering
✓ Source type detection
✓ Uploaded file collection
✓ Clipboard image conversion
✓ Canvas snapshot capture
✓ Stroke data extraction
✓ API type detection
✓ Text API format collection
✓ PDF API format collection
✓ Strokes API format collection
✓ Table format handling
✓ Binary format pass-through
✓ Markdown generation

Upcoming phases:
- Phase 4: Data & debug collection
- Phase 5: UI integration
- Phase 6: Error handling
- Phase 7: Testing & validation

================================================================================
`.trim();
  }

  /**
   * Get description of source files based on type
   * Phase 2: Helper for README generation
   * Phase 5.7: Enhanced with operation type mapping
   *
   * @param {Object} sourceResult - Source result object
   * @param {Object} metadata - Metadata object with processing info
   * @returns {string} - Description
   */
  getSourceDescription(sourceResult, metadata = null) {
    // Handle legacy string input (for test methods)
    if (typeof sourceResult === "string") {
      const sourceType = sourceResult;
      switch (sourceType) {
        case "upload":
          return "test-upload.txt - Test uploaded file";
        case "clipboard":
          return "clipboard-image.jpg - Test clipboard image (converted from base64)";
        case "canvas":
          return `canvas-drawing.png - Test canvas snapshot (400x300)
  strokes-data.json - Test stroke coordinate data`;
        default:
          return "Unknown source type";
      }
    }

    // Enhanced description using metadata
    const sourceType = sourceResult?.sourceType || "unknown";
    const inputSource = metadata?.processing?.inputSource;

    switch (sourceType) {
      case "upload":
        if (inputSource === "image-upload") {
          return "Image Upload";
        } else if (inputSource === "file-upload") {
          return "File Upload";
        } else {
          return "Uploaded File";
        }
      case "clipboard":
        return "Clipboard Paste";
      case "canvas":
        return "Canvas Drawing";
      default:
        return "Unknown source type";
    }
  }

  /**
   * Get description of result files based on API type
   * Phase 3: Helper for README generation
   *
   * @param {string} apiType - API type
   * @returns {string} - Description
   */
  getResultsDescription(apiType) {
    switch (apiType) {
      case "text":
        return `latex.tex - LaTeX mathematical notation
  mathml.xml - MathML XML format
  asciimath.txt - AsciiMath plain text
  html.html - HTML with styled mathematics
  markdown.md - Markdown with LaTeX
  json-response.json - Complete API response`;

      case "pdf":
        return `mmd.mmd - MathPix Markdown format
  markdown.md - Standard Markdown
  html.html - HTML document
  document.docx - Microsoft Word format (binary)
  latex.zip - LaTeX archive (nested ZIP)`;

      case "strokes":
        return `(Same formats as Text API)
  latex.tex - LaTeX mathematical notation
  mathml.xml - MathML XML format
  asciimath.txt - AsciiMath plain text
  html.html - HTML with styled mathematics
  markdown.md - Markdown with LaTeX
  json-response.json - Complete API response`;

      default:
        return "Unknown API type";
    }
  }

  // =========================================================================
  // FILENAME GENERATION
  // =========================================================================

  /**
   * Generate filename for ZIP archive
   * Phase 1: Basic implementation with configurable template
   *
   * @param {string} [baseName] - Optional base name (e.g., original filename)
   * @returns {string} - Sanitised filename with .zip extension
   */
  generateFilename(baseName = null) {
    logDebug("Generating filename...", { baseName });

    let filename;

    if (baseName) {
      // Use provided base name (sanitised)
      const sanitised = this.sanitizeFilename(baseName);
      filename = `${sanitised}${this.config.FILENAME_SUFFIX}.zip`;
    } else {
      // Use template with timestamp
      const timestamp = this.generateTimestamp();
      filename =
        this.config.FILENAME_TEMPLATE.replace("{timestamp}", timestamp) +
        ".zip";
    }

    logDebug("Generated filename:", filename);
    return filename;
  }

  /**
   * Sanitise filename by removing special characters
   *
   * @param {string} filename - Original filename
   * @returns {string} - Sanitised filename
   */
  sanitizeFilename(filename) {
    if (!filename) return "";

    // Remove file extension if present
    const nameWithoutExt = filename.replace(/\.[^/.]+$/, "");

    // Replace disallowed characters with configured replacement
    const sanitised = nameWithoutExt
      .replace(
        this.config.FILENAME_ALLOWED_CHARS,
        this.config.FILENAME_REPLACEMENT,
      )
      .replace(/^-+|-+$/g, ""); // Remove leading/trailing hyphens

    logDebug("Sanitised filename:", { original: filename, sanitised });
    return sanitised || "download"; // Fallback if completely invalid
  }

  /**
   * Generate timestamp string for filename
   * Format: YYYY-MM-DD-HHMMSS
   *
   * @returns {string}
   */
  generateTimestamp() {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, "0");
    const day = String(now.getDate()).padStart(2, "0");
    const hours = String(now.getHours()).padStart(2, "0");
    const minutes = String(now.getMinutes()).padStart(2, "0");
    const seconds = String(now.getSeconds()).padStart(2, "0");

    return `${year}-${month}-${day}-${hours}${minutes}${seconds}`;
  }

  // =========================================================================
  // PHASE 5.6: FILE SIZE UTILITIES
  // =========================================================================

  /**
   * Calculate total size of files in bytes
   * Phase 5.6: Enhanced metadata - file size statistics
   *
   * @param {Array} filesCollected - Array of collected file objects
   * @returns {number} Total size in bytes
   */
  calculateTotalSize(filesCollected) {
    if (!filesCollected || !Array.isArray(filesCollected)) {
      logWarn("Invalid filesCollected array provided to calculateTotalSize");
      return 0;
    }

    const total = filesCollected.reduce((sum, file) => {
      const fileSize = file.size || 0;
      return sum + fileSize;
    }, 0);

    logDebug("Total size calculated:", {
      fileCount: filesCollected.length,
      totalBytes: total,
      totalFormatted: this.formatFileSize(total),
    });

    return total;
  }

  /**
   * Create size breakdown by file
   * Phase 5.6: Enhanced metadata - individual file sizes
   *
   * @param {Array} filesCollected - Array of collected file objects
   * @returns {Object} Map of filename to formatted size
   */
  createFileSizeMap(filesCollected) {
    if (!filesCollected || !Array.isArray(filesCollected)) {
      logWarn("Invalid filesCollected array provided to createFileSizeMap");
      return {};
    }

    const sizeMap = {};

    filesCollected.forEach((file) => {
      const filename = file.filename || file.originalName || "unknown";
      const size = file.size || 0;
      sizeMap[filename] = this.formatFileSize(size);
    });

    logDebug("File size map created:", {
      fileCount: Object.keys(sizeMap).length,
      files: sizeMap,
    });

    return sizeMap;
  }

  /**
   * Format file size for human readability
   * Phase 5.6: Reusable utility for consistent size formatting
   *
   * @param {number} bytes - Size in bytes
   * @returns {string} Formatted size string (e.g., "1.2 KB", "570 KB", "2.3 MB")
   */
  formatFileSize(bytes) {
    if (bytes === 0) return "0 Bytes";
    if (!bytes || isNaN(bytes)) return "Unknown";

    const k = 1024;
    const sizes = ["Bytes", "KB", "MB", "GB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    const value = bytes / Math.pow(k, i);

    return parseFloat(value.toFixed(1)) + " " + sizes[i];
  }

  /**
   * Detect processing mode from source and response
   * Phase 5.6: Enhanced metadata - descriptive processing mode
   * Phase 5.7: Enhanced with operation type detection
   *
   * @param {Object} sourceResult - Source collection result
   * @param {Object} response - API response
   * @param {Object} debugData - Debug panel data (optional)
   * @returns {Object} Processing mode info { mode: string, source: string }
   */
  detectProcessingMode(sourceResult, response, debugData = null) {
    logDebug("Detecting processing mode...", {
      sourceResult,
      response,
      debugData,
    });

    let mode = "Unknown";
    let source = "unknown";

    // Detect source type
    const sourceType = sourceResult?.sourceType || "unknown";

    // Enhanced detection using debug data operation type
    const operation =
      debugData?.operation || this.extractOperationFromDebugPanel();

    switch (sourceType) {
      case "upload":
        // Check if PDF
        const isPDF = sourceResult.filesCollected?.some(
          (file) =>
            file.mimeType === "application/pdf" ||
            file.filename?.toLowerCase().endsWith(".pdf"),
        );

        if (isPDF) {
          mode = "PDF Document";
          source = "file-upload";
        } else {
          // Image upload - check if handwritten or printed
          if (response?.is_handwritten || response?.isHandwritten) {
            mode = "Handwritten Math";
            source =
              operation === "processImage" ? "image-upload" : "file-upload";
          } else {
            mode = "Printed Math";
            source =
              operation === "processImage" ? "image-upload" : "file-upload";
          }
        }
        break;

      case "canvas":
        mode = "Handwritten Math";
        source = "canvas-draw";
        break;

      case "clipboard":
        // Check if handwritten or printed from response
        if (response?.is_handwritten || response?.isHandwritten) {
          mode = "Handwritten Math";
          source = "clipboard-paste";
        } else {
          mode = "Pasted Image";
          source = "clipboard-paste";
        }
        break;

      default:
        logWarn(
          "Unknown source type for processing mode detection:",
          sourceType,
        );
        // Enhanced fallback using operation type
        if (operation === "processImage") {
          mode = response?.is_handwritten ? "Handwritten Math" : "Printed Math";
          source = "image-upload";
        } else {
          mode = "Unknown";
          source = "unknown";
        }
    }

    logInfo("Processing mode detected:", { mode, source, operation });

    return { mode, source };
  }

  /**
   * Extract operation type from debug panel DOM
   * Phase 5.7: Helper for operation type detection
   * @returns {string|null} Operation type or null
   */
  extractOperationFromDebugPanel() {
    try {
      const operationElement = document.getElementById("debug-operation");
      const operation = operationElement?.textContent?.trim();
      logDebug("Operation extracted from debug panel:", operation);
      return operation || null;
    } catch (error) {
      logDebug("Failed to extract operation from debug panel:", error);
      return null;
    }
  }

  /**
   * Extract endpoint from debug panel DOM
   * Phase 5.7: Helper for geographic region detection
   * @returns {string|null} Endpoint URL or null
   */
  extractEndpointFromDebugPanel() {
    try {
      const endpointElement = document.getElementById("debug-endpoint");
      const endpoint = endpointElement?.textContent?.trim();
      logDebug("Endpoint extracted from debug panel:", endpoint);
      return endpoint || null;
    } catch (error) {
      logDebug("Failed to extract endpoint from debug panel:", error);
      return null;
    }
  }

  /**
   * Detect table presence from multiple sources
   * Phase 5.7: Comprehensive table detection
   * @param {Object} response - API response
   * @param {Object} debugData - Debug panel data
   * @returns {boolean} True if table detected
   */
  detectTableFromMultipleSources(response, debugData) {
    logDebug("Detecting table from multiple sources...", {
      response,
      debugData,
    });

    // Priority 1: API response properties
    if (response.contains_table === true || response.containsTable === true) {
      logInfo("✓ Table detected from API response property");
      return true;
    }

    // Priority 2: Check debug panel content type
    try {
      const typeElement = document.getElementById("mathpix-type");
      const typeText = typeElement?.textContent?.toLowerCase() || "";
      if (typeText.includes("table")) {
        logInfo("✓ Table detected from debug panel type:", typeText);
        return true;
      }
    } catch (error) {
      logDebug("Failed to check debug panel type:", error);
    }

    // Priority 3: Check for table-related data in response
    if (response.data && Array.isArray(response.data)) {
      const hasTableData = response.data.some(
        (item) =>
          item.type === "html" && item.value && item.value.includes("<table"),
      );
      if (hasTableData) {
        logInfo("✓ Table detected from response data HTML");
        return true;
      }
    }

    // Priority 4: Check result renderer table formats (if available)
    try {
      if (window.getMathPixController) {
        const controller = window.getMathPixController();
        const currentResult = controller.resultRenderer?.currentResult;
        if (
          currentResult?.tableHtml ||
          currentResult?.tableTsv ||
          currentResult?.tableMarkdown
        ) {
          logInfo("✓ Table detected from result renderer formats");
          return true;
        }
      }
    } catch (error) {
      logDebug("Failed to check result renderer:", error);
    }

    logInfo("No table detected from any source");
    return false;
  }

  /**
   * Generate enhanced timing metadata
   * Phase 5.6: Enhanced metadata - human-readable timing with British formatting
   * Phase 5.7: Enhanced with debug panel timing extraction
   *
   * @param {Object} response - API response with timing data
   * @param {Object} debugData - Debug panel data (optional)
   * @returns {Object} Enhanced timing info
   */
  generateEnhancedTiming(response, debugData = null) {
    logDebug("Generating enhanced timing metadata...");

    const now = new Date();

    // ISO timestamp
    const downloadTimestamp = now.toISOString();

    // British date format: "16 January 2025"
    const downloadDate = now.toLocaleDateString("en-GB", {
      day: "numeric",
      month: "long",
      year: "numeric",
    });

    // Time with GMT: "15:30 GMT"
    const downloadTime =
      now.toLocaleTimeString("en-GB", {
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "UTC",
      }) + " GMT";

    // Processing duration - enhanced extraction
    let processingDuration = "Unknown";
    let processingDurationMs = 0;

    // Priority 1: Extract from debug panel timing format
    const debugTiming = debugData?.timing || this.extractTimingFromDebugPanel();
    if (debugTiming) {
      const parsedTiming = this.parseDebugTiming(debugTiming);
      if (parsedTiming.totalMs > 0) {
        processingDurationMs = parsedTiming.totalMs;
        processingDuration = `${parsedTiming.totalSeconds}s`;
        logInfo("Timing extracted from debug panel:", {
          debugTiming,
          parsedTiming,
        });
      }
    }

    // Priority 2: Fallback to response timing (original logic)
    if (processingDuration === "Unknown") {
      if (response?.processingTiming?.total) {
        processingDurationMs = response.processingTiming.total;
        const seconds = (processingDurationMs / 1000).toFixed(1);
        processingDuration = `${seconds}s`;
        logInfo("Timing extracted from response.processingTiming");
      } else if (response?.processing_time) {
        // Alternative format
        processingDurationMs = response.processing_time;
        const seconds = (processingDurationMs / 1000).toFixed(1);
        processingDuration = `${seconds}s`;
        logInfo("Timing extracted from response.processing_time");
      }
    }

    const timing = {
      downloadTimestamp,
      downloadDate,
      downloadTime,
      processingDuration,
      processingDurationMs,
    };

    logInfo("Enhanced timing generated:", timing);

    return timing;
  }

  /**
   * Extract timing from debug panel DOM
   * Phase 5.7: Helper for timing extraction
   * @returns {string|null} Timing string or null
   */
  extractTimingFromDebugPanel() {
    try {
      const timingElement = document.getElementById("debug-timing");
      const timing = timingElement?.textContent?.trim();
      logDebug("Timing extracted from debug panel:", timing);
      return timing || null;
    } catch (error) {
      logDebug("Failed to extract timing from debug panel:", error);
      return null;
    }
  }

  /**
   * Parse debug panel timing format
   * Phase 5.7: Parse "Total: 0.58s | Processing: 0.00s" format
   * @param {string} timingString - Timing string from debug panel
   * @returns {Object} Parsed timing info
   */
  parseDebugTiming(timingString) {
    const result = {
      totalSeconds: "0.0",
      totalMs: 0,
      processingSeconds: "0.0",
      processingMs: 0,
    };

    if (!timingString || typeof timingString !== "string") {
      return result;
    }

    try {
      // Parse format: "Total: 0.58s | Processing: 0.00s"
      const totalMatch = timingString.match(/Total:\s*([\d.]+)s/);
      const processingMatch = timingString.match(/Processing:\s*([\d.]+)s/);

      if (totalMatch) {
        result.totalSeconds = totalMatch[1];
        result.totalMs = Math.round(parseFloat(totalMatch[1]) * 1000);
      }

      if (processingMatch) {
        result.processingSeconds = processingMatch[1];
        result.processingMs = Math.round(parseFloat(processingMatch[1]) * 1000);
      }

      logDebug("Debug timing parsed:", { input: timingString, result });
    } catch (error) {
      logError("Failed to parse debug timing:", error);
    }

    return result;
  }

  /**
   * Endpoint to region mapping table
   * Phase 5.7: Maintainable endpoint mapping system
   * @private
   */
  static ENDPOINT_REGION_MAP = {
    // EU Endpoints.
    // NOTE: this table is matched by exact hostname first, then by a loose
    // subdomain fallback in extractGeographicRegion(). "eu.api.mathpix.com"
    // MUST have an exact entry here — without one it falls through to the
    // fallback, matches "api" from "api.mathpix.com", and reports EU-processed
    // documents as "Global endpoint (USA)" in the metadata users download.
    "eu.api.mathpix.com":
      "European Union (Frankfurt / Falkenstein) - EU-resident processing",
    "eu-central-1.api.mathpix.com":
      "European Union (Frankfurt) - legacy regional host, re-routed to US infrastructure by Mathpix in August 2026",
    "eu-west-1.api.mathpix.com": "European Union (Ireland)",
    "eu-north-1.api.mathpix.com": "European Union (Stockholm)",

    // US Endpoints
    "us-east-1.api.mathpix.com": "United States (Virginia)",
    "us-west-1.api.mathpix.com": "United States (California)",
    "us-west-2.api.mathpix.com": "United States (Oregon)",

    // Asia Pacific Endpoints
    "ap-southeast-1.api.mathpix.com": "Asia Pacific (Singapore)",
    "ap-northeast-1.api.mathpix.com": "Asia Pacific (Tokyo)",
    "ap-south-1.api.mathpix.com": "Asia Pacific (Mumbai)",

    // Global/Legacy Endpoints
    "api.mathpix.com": "Global endpoint (USA)",
    "mathpix.com": "Global endpoint",

    // Development/Testing Endpoints
    "dev.api.mathpix.com": "Development environment",
    "staging.api.mathpix.com": "Staging environment",
    "beta.api.mathpix.com": "Beta environment",
  };

  /**
   * Extract geographic processing region from API endpoint
   * Phase 5.7: Lookup table-based region detection
   * @param {string} endpoint - API endpoint URL
   * @returns {string} Geographic region description
   */
  extractGeographicRegion(endpoint) {
    if (!endpoint || typeof endpoint !== "string") {
      logDebug("No endpoint provided for region extraction");
      return "Unknown region";
    }

    logDebug("Extracting geographic region from endpoint:", endpoint);

    // Clean the endpoint - remove protocol and path
    let cleanEndpoint = endpoint
      .replace(/^https?:\/\//, "") // Remove protocol
      .replace(/\/.*$/, ""); // Remove path and everything after

    logDebug("Cleaned endpoint for lookup:", cleanEndpoint);

    // Direct lookup in mapping table
    if (MathPixTotalDownloader.ENDPOINT_REGION_MAP[cleanEndpoint]) {
      const region = MathPixTotalDownloader.ENDPOINT_REGION_MAP[cleanEndpoint];
      logInfo("✓ Geographic region found:", region);
      return region;
    }

    // Fallback: Partial matching for known patterns
    for (const [pattern, description] of Object.entries(
      MathPixTotalDownloader.ENDPOINT_REGION_MAP,
    )) {
      if (cleanEndpoint.includes(pattern.split(".")[0])) {
        // Match subdomain
        logInfo("✓ Geographic region found via pattern match:", description);
        return description;
      }
    }

    // Ultimate fallback
    logWarn("Geographic region not found for endpoint:", cleanEndpoint);
    return `Unknown region (${cleanEndpoint})`;
  }

  /**
   * Add new endpoint to region mapping
   * Phase 5.7: Runtime endpoint registration
   * @param {string} endpoint - Endpoint hostname
   * @param {string} description - Human-friendly description
   * @static
   */
  static addEndpointMapping(endpoint, description) {
    MathPixTotalDownloader.ENDPOINT_REGION_MAP[endpoint] = description;
    console.log(`✓ Added endpoint mapping: ${endpoint} → ${description}`);
  }

  /**
   * Get all registered endpoints
   * Phase 5.7: Debugging helper
   * @returns {Object} Current endpoint mappings
   * @static
   */
  static getEndpointMappings() {
    return { ...MathPixTotalDownloader.ENDPOINT_REGION_MAP };
  }

  // =========================================================================
  // DOWNLOAD UTILITIES
  // =========================================================================

  /**
   * Trigger browser download of blob
   *
   * @param {Blob} blob - File blob
   * @param {string} filename - Download filename
   */
  triggerDownload(blob, filename) {
    logInfo("Triggering browser download...", { filename, size: blob.size });

    try {
      // Create object URL
      const url = URL.createObjectURL(blob);

      // Create temporary link
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      link.style.display = "none";

      // Append to body, click, and remove
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      // Clean up object URL after a delay
      setTimeout(() => URL.revokeObjectURL(url), 1000);

      logInfo("Download triggered successfully");
    } catch (error) {
      logError("Failed to trigger download:", error);
      throw error;
    }
  }

  // =========================================================================
  // PHASE 2: SOURCE FILE COLLECTION
  // =========================================================================

  /**
   * Detect which source type was used for this interaction
   * Phase 2: Detection logic for three source types
   *
   * @param {Object} state - Controller state or mock state data
   * @returns {string} - 'upload' | 'clipboard' | 'canvas'
   */
  detectSourceType(state) {
    logDebug("Detecting source type...", state);

    // Check for explicit sourceType property (mock data)
    if (state.sourceType) {
      logDebug("Source type from state property:", state.sourceType);
      return state.sourceType;
    }

    // Detect from available properties
    if (state.file) {
      logDebug("Detected upload source (file property present)");
      return "upload";
    }

    if (state.base64 || state.clipboardData) {
      logDebug("Detected clipboard source (base64/clipboardData present)");
      return "clipboard";
    }

    if (state.canvas || state.strokes) {
      logDebug("Detected canvas source (canvas/strokes present)");
      return "canvas";
    }

    // Fallback
    logWarn("Could not detect source type, defaulting to upload");
    return "upload";
  }

  /**
   * Create mock state data for testing
   * Phase 2: Simulate different source types
   *
   * @param {string} sourceType - 'upload' | 'clipboard' | 'canvas'
   * @returns {Object} - Mock state data
   */
  createMockState(sourceType) {
    logDebug("Creating mock state for source type:", sourceType);

    switch (sourceType) {
      case "upload":
        // Create mock File object
        const fileContent = "This is a test uploaded file";
        const blob = new Blob([fileContent], { type: "text/plain" });
        const file = new File([blob], "test-upload.txt", {
          type: "text/plain",
        });

        return {
          sourceType: "upload",
          file: file,
        };

      case "clipboard":
        // Create mock base64 image (1x1 red pixel PNG)
        const redPixelPNG =
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";

        return {
          sourceType: "clipboard",
          base64: `data:image/png;base64,${redPixelPNG}`,
        };

      case "canvas":
        // Create mock canvas
        const canvas = document.createElement("canvas");
        canvas.width = 400;
        canvas.height = 300;
        const ctx = canvas.getContext("2d");

        // Draw test content
        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(0, 0, 400, 300);
        ctx.fillStyle = "#000000";
        ctx.font = "24px Arial";
        ctx.fillText("Test Canvas", 150, 150);

        // Mock stroke data
        const strokes = [
          { x: [10, 20, 30], y: [10, 20, 30], t: [0, 100, 200] },
          { x: [50, 60, 70], y: [50, 60, 70], t: [300, 400, 500] },
        ];

        return {
          sourceType: "canvas",
          canvas: canvas,
          strokes: strokes,
        };

      default:
        throw new Error(`Unknown source type: ${sourceType}`);
    }
  }

  /**
   * Collect uploaded file
   * Phase 2: Handle file upload source type
   *
   * @param {Object} state - State containing file data
   * @param {JSZip.folder} sourceFolder - ZIP folder to add files to
   * @param {Object} result - Result object to populate
   * @returns {Promise<void>}
   */
  async collectUploadedFile(state, sourceFolder, result) {
    logInfo("Collecting uploaded file...");

    const file = state.file;
    if (!file) {
      throw new Error("No file found in state");
    }

    // Preserve extension but sanitise the filename
    const originalName = file.name;
    const extensionMatch = originalName.match(/(\.[^/.]+)$/);
    const extension = extensionMatch ? extensionMatch[0] : "";
    const baseName = originalName.replace(/\.[^/.]+$/, "");

    // Sanitise base name and reconstruct with extension
    const sanitizedBase = this.sanitizeFilename(baseName);
    const filename = (sanitizedBase || "uploaded-file") + extension;

    logDebug("Original filename:", originalName);
    logDebug("Sanitised filename:", filename);

    // Add file to ZIP
    sourceFolder.file(filename, file);

    result.filesCollected.push({
      type: "upload",
      filename,
      originalName: file.name,
      size: file.size,
      mimeType: file.type,
    });

    logInfo(`✓ Uploaded file collected: ${filename} (${file.size} bytes)`);
  }

  /**
   * Convert base64 string to blob
   * Phase 2: Utility for clipboard image conversion
   *
   * @param {string} base64 - Base64 encoded data (with or without data URI prefix)
   * @param {string} mimeType - MIME type for the blob
   * @returns {Promise<Blob>} - Decoded blob
   */
  async base64ToBlob(base64, mimeType) {
    logDebug("Converting base64 to blob...", { mimeType });

    try {
      // Remove data URI prefix if present
      const base64Data = base64.includes(",") ? base64.split(",")[1] : base64;

      // Decode base64
      const byteString = atob(base64Data);
      const byteArray = new Uint8Array(byteString.length);

      for (let i = 0; i < byteString.length; i++) {
        byteArray[i] = byteString.charCodeAt(i);
      }

      const blob = new Blob([byteArray], { type: mimeType });

      logDebug("Base64 conversion successful:", blob.size, "bytes");
      return blob;
    } catch (error) {
      logError("Base64 conversion failed:", error);
      throw error;
    }
  }

  /**
   * Convert clipboard base64 image to JPG and add to ZIP
   * Phase 2: Handle clipboard paste source type
   *
   * @param {Object} state - State containing base64 data
   * @param {JSZip.folder} sourceFolder - ZIP folder to add files to
   * @param {Object} result - Result object to populate
   * @returns {Promise<void>}
   */
  async collectClipboardImage(state, sourceFolder, result) {
    logInfo("Collecting clipboard image...");

    const base64Data = state.base64 || state.clipboardData;
    if (!base64Data) {
      throw new Error("No clipboard data found in state");
    }

    // Convert base64 to JPG blob
    const mimeType = "image/jpeg";
    const blob = await this.base64ToBlob(base64Data, mimeType);

    // Add to ZIP
    const filename = "clipboard-image.jpg";
    sourceFolder.file(filename, blob);

    result.filesCollected.push({
      type: "clipboard",
      filename,
      size: blob.size,
      mimeType,
    });

    logInfo(`✓ Clipboard image collected: ${filename} (${blob.size} bytes)`);
  }

  /**
   * Convert canvas to blob with specified format
   * Phase 2: Utility for canvas snapshot conversion
   *
   * @param {HTMLCanvasElement} canvas - Canvas element
   * @param {string} format - MIME type (e.g., 'image/png', 'image/jpeg')
   * @param {number} quality - Quality for lossy formats (0.0-1.0)
   * @returns {Promise<Blob>} - Image blob
   */
  canvasToBlob(canvas, format = "image/png", quality = 1.0) {
    logDebug("Converting canvas to blob...", { format, quality });

    return new Promise((resolve, reject) => {
      try {
        canvas.toBlob(
          (blob) => {
            if (blob) {
              logDebug("Canvas conversion successful:", blob.size, "bytes");
              resolve(blob);
            } else {
              reject(new Error("Canvas toBlob returned null"));
            }
          },
          format,
          quality,
        );
      } catch (error) {
        logError("Canvas conversion failed:", error);
        reject(error);
      }
    });
  }

  /**
   * Collect canvas drawing and stroke data
   * Phase 2: Handle canvas drawing source type
   *
   * @param {Object} state - State containing canvas and stroke data
   * @param {JSZip.folder} sourceFolder - ZIP folder to add files to
   * @param {Object} result - Result object to populate
   * @returns {Promise<void>}
   */
  async collectCanvasDrawing(state, sourceFolder, result) {
    logInfo("Collecting canvas drawing...");

    const canvas = state.canvas;
    const strokes = state.strokes;

    if (!canvas) {
      throw new Error("No canvas found in state");
    }

    // Convert canvas to PNG blob
    const pngBlob = await this.canvasToBlob(canvas, "image/png");
    const pngFilename = "canvas-drawing.png";

    sourceFolder.file(pngFilename, pngBlob);

    result.filesCollected.push({
      type: "canvas-image",
      filename: pngFilename,
      size: pngBlob.size,
      mimeType: "image/png",
      dimensions: {
        width: canvas.width,
        height: canvas.height,
      },
    });

    logInfo(
      `✓ Canvas snapshot collected: ${pngFilename} (${canvas.width}x${canvas.height})`,
    );

    // Collect stroke data if available
    if (strokes && Array.isArray(strokes) && strokes.length > 0) {
      const strokesJson = JSON.stringify(strokes, null, 2);
      const strokesFilename = "strokes-data.json";

      sourceFolder.file(strokesFilename, strokesJson);

      result.filesCollected.push({
        type: "stroke-data",
        filename: strokesFilename,
        size: strokesJson.length,
        strokeCount: strokes.length,
      });

      logInfo(
        `✓ Stroke data collected: ${strokesFilename} (${strokes.length} strokes)`,
      );
    }
  }

  /**
   * Collect all source files based on interaction type
   * Phase 2: Main orchestration method
   *
   * @param {Object} state - Controller state or mock state data
   * @param {JSZip.folder} sourceFolder - ZIP folder to add files to
   * @returns {Promise<Object>} - Collection result with success/failure details
   */
  async collectSourceFiles(state, sourceFolder) {
    logInfo("Collecting source files...");

    const sourceType = this.detectSourceType(state);
    logInfo(`Detected source type: ${sourceType}`);

    const result = {
      sourceType,
      filesCollected: [],
      errors: [],
    };

    try {
      switch (sourceType) {
        case "upload":
          await this.collectUploadedFile(state, sourceFolder, result);
          break;
        case "clipboard":
          await this.collectClipboardImage(state, sourceFolder, result);
          break;
        case "canvas":
          await this.collectCanvasDrawing(state, sourceFolder, result);
          break;
        default:
          throw new Error(`Unknown source type: ${sourceType}`);
      }

      logInfo(`Source files collected: ${result.filesCollected.length}`);
      return result;
    } catch (error) {
      logError("Failed to collect source files:", error);
      result.errors.push({ error: error.message });
      return result;
    }
  }

  // =========================================================================
  // PHASE 3: RESULTS FORMAT COLLECTION
  // =========================================================================

  /**
   * Detect which API type was used for this interaction
   * Phase 3: Detection logic for three API types
   *
   * @param {Object} response - API response object
   * @returns {string} - 'text' | 'pdf' | 'strokes'
   */
  detectApiType(response) {
    logDebug("Detecting API type...", response);

    // Check for explicit apiType property (mock data)
    if (response.apiType) {
      logDebug("API type from response property:", response.apiType);
      return response.apiType;
    }

    // Detect from response structure
    // PDF API: has pdf_id and PDF-specific formats
    if (response.pdf_id || response.mmd || response.docx) {
      logDebug("Detected PDF API (pdf_id/mmd/docx present)");
      return "pdf";
    }

    // Strokes API: has stroke_count or canvas_dimensions
    if (response.stroke_count || response.canvas_dimensions) {
      logDebug("Detected Strokes API (stroke_count/canvas_dimensions present)");
      return "strokes";
    }

    // Text API: default/fallback (has text/latex_styled)
    if (response.text || response.latex_styled || response.data) {
      logDebug("Detected Text API (default)");
      return "text";
    }

    // Fallback
    logWarn("Could not detect API type, defaulting to text");
    return "text";
  }

  /**
   * Create mock API response for testing
   * Phase 3: Simulate different API responses
   *
   * @param {string} apiType - 'text' | 'pdf' | 'strokes'
   * @returns {Object} - Mock API response
   */
  createMockResponse(apiType) {
    logDebug("Creating mock response for API type:", apiType);

    switch (apiType) {
      case "text":
        return {
          apiType: "text", // Explicit marker for testing
          request_id: "2025_10_15_test_text",
          version: "3.0",
          confidence: 0.98,
          text: "x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}",
          latex_styled: "x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}",
          html: '<div class="math">x = <span class="math-tex">\\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}</span></div>',
          data: [
            {
              type: "mathml",
              value:
                '<math xmlns="http://www.w3.org/1998/Math/MathML"><mi>x</mi><mo>=</mo><mfrac><mrow><mo>−</mo><mi>b</mi><mo>±</mo><msqrt><msup><mi>b</mi><mn>2</mn></msup><mo>−</mo><mn>4</mn><mi>a</mi><mi>c</mi></msqrt></mrow><mrow><mn>2</mn><mi>a</mi></mrow></mfrac></math>',
            },
            {
              type: "asciimath",
              value: "x = (-b +- sqrt(b^2 - 4ac))/(2a)",
            },
          ],
        };

      case "pdf":
        return {
          apiType: "pdf", // Explicit marker for testing
          pdf_id: "test_pdf_123",
          version: "3.0",
          mmd: "# Test Document\n\n$$x = 2$$\n\nThis is a test PDF document.",
          md: "# Test Document\n\nx = 2\n\nThis is a test PDF document.",
          html: "<!DOCTYPE html><html><head><title>Test</title></head><body><h1>Test Document</h1><p>x = 2</p></body></html>",
          docx: new Blob(["Mock DOCX content"], {
            type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          }),
          "tex.zip": new Blob(["Mock LaTeX ZIP content"], {
            type: "application/zip",
          }),
        };

      case "strokes":
        return {
          apiType: "strokes", // Explicit marker for testing
          request_id: "2025_10_15_test_strokes",
          version: "3.0",
          confidence: 0.95,
          stroke_count: 5,
          canvas_dimensions: { width: 400, height: 300 },
          text: "a^2 + b^2 = c^2",
          latex_styled: "a^2 + b^2 = c^2",
          html: '<div class="math">a² + b² = c²</div>',
          data: [
            {
              type: "mathml",
              value:
                '<math xmlns="http://www.w3.org/1998/Math/MathML"><msup><mi>a</mi><mn>2</mn></msup><mo>+</mo><msup><mi>b</mi><mn>2</mn></msup><mo>=</mo><msup><mi>c</mi><mn>2</mn></msup></math>',
            },
            {
              type: "asciimath",
              value: "a^2 + b^2 = c^2",
            },
          ],
        };

      default:
        throw new Error(`Unknown API type: ${apiType}`);
    }
  }

  /**
   * Generate Markdown from API response (client-side)
   * Phase 3: Convert LaTeX to Markdown format
   *
   * @param {Object} response - API response
   * @returns {string|null} - Markdown content or null if not available
   */
  generateMarkdownFromResponse(response) {
    logDebug("Generating Markdown from response...");

    // Get LaTeX content
    const latex = response.latex_styled || response.text;
    if (!latex) {
      logDebug("No LaTeX content available for Markdown generation");
      return null;
    }

    // Simple conversion: wrap LaTeX in $$ delimiters for display math
    const markdown = `# Mathematics Conversion\n\n$$\n${latex}\n$$\n`;

    logDebug("Markdown generated successfully");
    return markdown;
  }

  /**
   * Convert TSV table data to Markdown format
   * Phase 3: Client-side table conversion
   *
   * @param {string} tsv - Tab-separated values
   * @returns {string} - Markdown table
   */
  convertTsvToMarkdown(tsv) {
    logDebug("Converting TSV to Markdown...");

    if (!tsv || typeof tsv !== "string") {
      logWarn("Invalid TSV data provided");
      return "";
    }

    const lines = tsv.trim().split("\n");
    if (lines.length === 0) {
      logWarn("Empty TSV data");
      return "";
    }

    // Parse TSV
    const rows = lines.map((line) => line.split("\t"));

    // Build Markdown table
    let markdown = "";

    // Header row
    markdown += "| " + rows[0].join(" | ") + " |\n";

    // Separator row
    markdown += "| " + rows[0].map(() => "---").join(" | ") + " |\n";

    // Data rows
    for (let i = 1; i < rows.length; i++) {
      markdown += "| " + rows[i].join(" | ") + " |\n";
    }

    logDebug("TSV to Markdown conversion complete");
    return markdown;
  }

  /**
   * Collect table-specific formats
   * Phase 3: Handle table data from API responses
   *
   * @param {Object} tableData - Table data from API response
   * @param {JSZip.folder} resultsFolder - ZIP folder to add files to
   * @param {Object} result - Result object to populate
   * @returns {Promise<void>}
   */
  async collectTableFormats(tableData, resultsFolder, result) {
    logInfo("Collecting table formats...");

    if (!tableData) {
      logDebug("No table data provided");
      return;
    }

    // HTML table
    if (tableData.html) {
      resultsFolder.file("table.html", tableData.html);
      result.filesCollected.push({
        type: "table-html",
        filename: "table.html",
        size: tableData.html.length,
        format: "text/html",
      });
      logInfo("✓ Table HTML collected");
    }

    // TSV table
    if (tableData.tsv) {
      resultsFolder.file("table.tsv", tableData.tsv);
      result.filesCollected.push({
        type: "table-tsv",
        filename: "table.tsv",
        size: tableData.tsv.length,
        format: "text/tab-separated-values",
      });
      logInfo("✓ Table TSV collected");
    }

    // Generate Markdown table from TSV (client-side)
    if (tableData.tsv) {
      const markdownTable = this.convertTsvToMarkdown(tableData.tsv);
      if (markdownTable) {
        resultsFolder.file("table.md", markdownTable);
        result.filesCollected.push({
          type: "table-markdown",
          filename: "table.md",
          size: markdownTable.length,
          format: "text/markdown",
        });
        logInfo("✓ Table Markdown generated");
      }
    }

    logInfo(`Table formats collected: ${result.filesCollected.length} files`);
  }

  /**
   * Collect formats from Text API response
   * Phase 3: Comprehensive format collection for Text API
   * Phase 5.5: Smart detection of format source (result renderer OR raw API response)
   *
   * @param {Object} data - Either formats from result renderer OR raw API response
   * @param {JSZip.folder} resultsFolder - ZIP folder to add files to
   * @param {Object} result - Result object to populate
   * @returns {Promise<void>}
   */
  async collectTextApiFormats(
    data,
    resultsFolder,
    result,
    baseFilename = null,
  ) {
    logInfo("Collecting Text API formats...");

    // Helper function to check if format is valid (not empty/null)
    const isValidFormat = (value) =>
      value && value.trim && value.trim().length > 0;

    // SMART DETECTION: Is this result renderer formats or raw API response?
    const isResultRenderer = !!data.latex; // Result renderer has 'latex'
    const isRawResponse = !!data.latex_styled; // Raw API has 'latex_styled'

    logInfo(
      `Format source detected: ${
        isResultRenderer
          ? "Result Renderer"
          : isRawResponse
            ? "Raw API Response"
            : "Unknown"
      }`,
    );

    // ========================================================================
    // COLLECT LATEX
    // ========================================================================
    let latexContent = null;
    if (isResultRenderer && isValidFormat(data.latex)) {
      latexContent = data.latex;
    } else if (isRawResponse && isValidFormat(data.latex_styled)) {
      latexContent = data.latex_styled;
    } else if (isRawResponse && isValidFormat(data.text)) {
      latexContent = data.text;
    }

    if (latexContent) {
      const latexFilename = baseFilename ? `${baseFilename}.tex` : "latex.tex";
      resultsFolder.file(latexFilename, latexContent);
      result.filesCollected.push({
        type: "latex",
        filename: "latex.tex",
        size: latexContent.length,
        format: "text/x-latex",
      });
      logInfo("✓ LaTeX collected");
    }

    // ========================================================================
    // COLLECT MATHML
    // ========================================================================
    let mathmlContent = null;
    if (isResultRenderer && isValidFormat(data.mathml)) {
      mathmlContent = data.mathml;
    } else if (isRawResponse && Array.isArray(data.data)) {
      const mathmlData = data.data.find((d) => d.type === "mathml");
      if (mathmlData && isValidFormat(mathmlData.value)) {
        mathmlContent = mathmlData.value;
      }
    }

    if (mathmlContent) {
      const mathmlFilename = baseFilename
        ? `${baseFilename}.xml`
        : "mathml.xml";
      resultsFolder.file(mathmlFilename, mathmlContent);
      result.filesCollected.push({
        type: "mathml",
        filename: "mathml.xml",
        size: mathmlContent.length,
        format: "application/mathml+xml",
      });
      logInfo("✓ MathML collected");
    }

    // ========================================================================
    // COLLECT ASCIIMATH
    // ========================================================================
    let asciimathContent = null;
    if (isResultRenderer && isValidFormat(data.asciimath)) {
      asciimathContent = data.asciimath;
    } else if (isRawResponse && Array.isArray(data.data)) {
      const asciimathData = data.data.find((d) => d.type === "asciimath");
      if (asciimathData && isValidFormat(asciimathData.value)) {
        asciimathContent = asciimathData.value;
      }
    }

    if (asciimathContent) {
      const asciimathFilename = baseFilename
        ? `${baseFilename}-asciimath.txt`
        : "asciimath.txt";
      resultsFolder.file(asciimathFilename, asciimathContent);
      result.filesCollected.push({
        type: "asciimath",
        filename: "asciimath.txt",
        size: asciimathContent.length,
        format: "text/plain",
      });
      logInfo("✓ AsciiMath collected");
    }

    // ========================================================================
    // COLLECT HTML
    // ========================================================================
    if (isValidFormat(data.html)) {
      const htmlFilename = baseFilename ? `${baseFilename}.html` : "html.html";
      resultsFolder.file(htmlFilename, data.html);
      result.filesCollected.push({
        type: "html",
        filename: "html.html",
        size: data.html.length,
        format: "text/html",
      });
      logInfo("✓ HTML collected");
    }

    // ========================================================================
    // COLLECT TABLE FORMATS
    // ========================================================================

    // Result Renderer format (already processed)
    if (isResultRenderer) {
      if (isValidFormat(data.tableHtml)) {
        resultsFolder.file("table.html", data.tableHtml);
        result.filesCollected.push({
          type: "table-html",
          filename: "table.html",
          size: data.tableHtml.length,
          format: "text/html",
        });
        logInfo("✓ Table HTML collected (result renderer)");
      }

      if (isValidFormat(data.tableTsv) || isValidFormat(data.tsv)) {
        const tsvContent = data.tableTsv || data.tsv;
        resultsFolder.file("table.tsv", tsvContent);
        result.filesCollected.push({
          type: "table-tsv",
          filename: "table.tsv",
          size: tsvContent.length,
          format: "text/tab-separated-values",
        });
        logInfo("✓ Table TSV collected (result renderer)");
      }

      if (isValidFormat(data.tableMarkdown)) {
        resultsFolder.file("table.md", data.tableMarkdown);
        result.filesCollected.push({
          type: "table-markdown",
          filename: "table.md",
          size: data.tableMarkdown.length,
          format: "text/markdown",
        });
        logInfo("✓ Table Markdown collected (result renderer)");
      }
    }

    // Raw API Response format (extract from data array)
    if (isRawResponse && Array.isArray(data.data)) {
      // Extract table HTML from data array
      const tableHtmlData = data.data.find((d) => d.type === "html");
      if (tableHtmlData && isValidFormat(tableHtmlData.value)) {
        resultsFolder.file("table.html", tableHtmlData.value);
        result.filesCollected.push({
          type: "table-html",
          filename: "table.html",
          size: tableHtmlData.value.length,
          format: "text/html",
        });
        logInfo("✓ Table HTML collected (raw API)");
      }

      // Extract TSV from data array
      const tsvData = data.data.find((d) => d.type === "tsv");
      if (tsvData && isValidFormat(tsvData.value)) {
        resultsFolder.file("table.tsv", tsvData.value);
        result.filesCollected.push({
          type: "table-tsv",
          filename: "table.tsv",
          size: tsvData.value.length,
          format: "text/tab-separated-values",
        });
        logInfo("✓ Table TSV collected (raw API)");

        // Generate Markdown table from TSV (client-side)
        const markdownTable = this.convertTsvToMarkdown(tsvData.value);
        if (markdownTable) {
          resultsFolder.file("table.md", markdownTable);
          result.filesCollected.push({
            type: "table-markdown",
            filename: "table.md",
            size: markdownTable.length,
            format: "text/markdown",
          });
          logInfo("✓ Table Markdown generated from TSV (raw API)");
        }
      }
    }
    // ========================================================================
    // COLLECT MARKDOWN
    // ========================================================================
    if (isResultRenderer && isValidFormat(data.markdown)) {
      const markdownFilename = baseFilename
        ? `${baseFilename}.md`
        : "markdown.md";
      resultsFolder.file(markdownFilename, data.markdown);
      result.filesCollected.push({
        type: "markdown",
        filename: "markdown.md",
        size: data.markdown.length,
        format: "text/markdown",
      });
      logInfo("✓ Markdown collected");
    } else if (latexContent) {
      // Generate Markdown from LaTeX if not already present
      const markdown = `# Mathematics Conversion\n\n$$\n${latexContent}\n$$\n`;
      const markdownFilename = baseFilename
        ? `${baseFilename}.md`
        : "markdown.md";
      resultsFolder.file(markdownFilename, markdown);
      result.filesCollected.push({
        type: "markdown",
        filename: "markdown.md",
        size: markdown.length,
        format: "text/markdown",
      });
      logInfo("✓ Markdown generated from LaTeX");
    }

    // ========================================================================
    // COLLECT JSON
    // ========================================================================
    if (isResultRenderer && isValidFormat(data.rawJson)) {
      const jsonFilename = baseFilename
        ? `${baseFilename}-response.json`
        : "api-response.json";
      resultsFolder.file(jsonFilename, data.rawJson);
      result.filesCollected.push({
        type: "json",
        filename: "api-response.json",
        size: data.rawJson.length,
        format: "application/json",
      });
      logInfo("✓ Raw JSON collected");
    } else if (isRawResponse) {
      // Generate JSON from raw response object
      const jsonContent = JSON.stringify(data, null, 2);
      const jsonFilename = baseFilename
        ? `${baseFilename}-response.json`
        : "api-response.json";
      resultsFolder.file(jsonFilename, jsonContent);
      result.filesCollected.push({
        type: "json",
        filename: "api-response.json",
        size: jsonContent.length,
        format: "application/json",
      });
      logInfo("✓ JSON generated from raw response");
    }

    logInfo(`Text API formats collected: ${result.filesCollected.length}`);
  }

  /**
   * Collect formats from PDF API conversion results
   * Phase 3: Handle all PDF API output formats
   * Phase 5.5 Step 2.1: Added base filename support for descriptive filenames
   *
   * @param {Object} conversionResult - PDF API conversion response
   * @param {JSZip.folder} resultsFolder - ZIP folder to add files to
   * @param {Object} result - Result object to populate
   * @param {string|null} baseFilename - Base filename from source (optional)
   * @returns {Promise<void>}
   */
  async collectPdfApiFormats(
    conversionResult,
    resultsFolder,
    result,
    baseFilename = null,
  ) {
    logInfo("Collecting PDF API formats...");

    // Text formats - use descriptive filenames when available
    const textFormats = {
      mmd: {
        filename: baseFilename ? `${baseFilename}.mmd` : "mmd.mmd",
        format: "text/x-mmd",
      },
      md: {
        filename: baseFilename ? `${baseFilename}.md` : "markdown.md",
        format: "text/markdown",
      },
      html: {
        filename: baseFilename ? `${baseFilename}.html` : "html.html",
        format: "text/html",
      },
    };

    for (const [key, info] of Object.entries(textFormats)) {
      if (conversionResult[key]) {
        resultsFolder.file(info.filename, conversionResult[key]);
        result.filesCollected.push({
          type: key,
          filename: info.filename,
          size: conversionResult[key].length,
          format: info.format,
        });
        logInfo(`✓ ${key.toUpperCase()} collected`);
      }
    }

    // Phase 8 (Conv AE): When AI-enhanced, overwrite main .mmd with original content
    // The enhanced version is written to /edits by createArchive (needs editsFolder access)
    try {
      const aiController = window.getMathPixController?.();
      const aiRenderer = aiController?.pdfResultRenderer;

      if (aiRenderer?._aiEnhancementMetadata && aiRenderer._originalMMD) {
        // Overwrite the main .mmd file with original (canonical) content
        const mainMmdFilename = baseFilename
          ? `${baseFilename}.mmd`
          : "mmd.mmd";
        resultsFolder.file(mainMmdFilename, aiRenderer._originalMMD);
        logInfo(
          "✓ Main MMD overwritten with original (pre-enhancement) content",
        );
      }
    } catch (e) {
      logWarn("Failed to collect AI enhancement data for ZIP:", e);
      // Non-critical — don't block ZIP creation
    }

    // Binary formats (pass-through as Blobs) - use descriptive filenames when available
    // FORMAT-REGISTRY-SIBLING: adding/removing a format? grep FORMAT-REGISTRY-SIBLING and visit every hit (plus the tools.html checkbox/tab/panel blocks).
    const binaryFormats = {
      docx: {
        filename: baseFilename ? `${baseFilename}.docx` : "document.docx",
        format:
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      },
      pptx: {
        filename: baseFilename ? `${baseFilename}.pptx` : "presentation.pptx",
        format:
          "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      },
      xlsx: {
        filename: baseFilename ? `${baseFilename}.xlsx` : "workbook.xlsx",
        format:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      },
      pdf: {
        // Parcel T-04: named as the single download names it (O-01)
        filename: baseFilename ? `${baseFilename}-html.pdf` : "html.pdf",
        format: "application/pdf",
      },
      // Parcel T-04: the LaTeX PDF, stored by the processor under "latex.pdf"
      "latex.pdf": {
        filename: baseFilename ? `${baseFilename}-latex.pdf` : "latex.pdf",
        format: "application/pdf",
      },
    };

    for (const [key, info] of Object.entries(binaryFormats)) {
      if (conversionResult[key] instanceof Blob) {
        resultsFolder.file(info.filename, conversionResult[key]);
        result.filesCollected.push({
          type: key,
          filename: info.filename,
          size: conversionResult[key].size,
          format: info.format,
          binary: true,
        });
        logInfo(`✓ ${key.toUpperCase()} (binary) collected`);
      }
    }

    // Nested ZIP formats (do NOT extract - add as-is) - use descriptive filenames when available
    const zipFormats = {
      "tex.zip": {
        filename: baseFilename ? `${baseFilename}-latex.zip` : "latex.zip",
      },
      "mmd.zip": {
        filename: baseFilename ? `${baseFilename}-mmd.zip` : "mmd-archive.zip",
      },
      "md.zip": {
        filename: baseFilename ? `${baseFilename}-md.zip` : "md-archive.zip",
      },
      "html.zip": {
        filename: baseFilename
          ? `${baseFilename}-html.zip`
          : "html-archive.zip",
      },
    };

    for (const [key, info] of Object.entries(zipFormats)) {
      if (conversionResult[key] instanceof Blob) {
        resultsFolder.file(info.filename, conversionResult[key]);
        result.filesCollected.push({
          type: "zip",
          filename: info.filename,
          size: conversionResult[key].size,
          format: "application/zip",
          binary: true,
          nested: true, // Flag to indicate this is a nested ZIP
        });
        logInfo(`✓ ${info.filename} (nested ZIP) collected`);
      }
    }

    logInfo(`PDF API formats collected: ${result.filesCollected.length}`);
  }

  /**
   * Collect formats from Strokes API response
   * Phase 3: Strokes API uses same structure as Text API
   * Phase 5.5 Step 2.1: Pass through base filename to Text API collector
   *
   * NOTE: Strokes API returns identical format structure to Text API,
   * just with additional stroke-related metadata (handled in Phase 4)
   *
   * @param {Object} response - Strokes API response
   * @param {JSZip.folder} resultsFolder - ZIP folder to add files to
   * @param {Object} result - Result object to populate
   * @param {string|null} baseFilename - Base filename from source (optional)
   * @returns {Promise<void>}
   */
  async collectStrokesApiFormats(
    response,
    resultsFolder,
    result,
    baseFilename = null,
  ) {
    logInfo("Collecting Strokes API formats...");

    // Strokes API has same format structure as Text API - pass through base filename
    await this.collectTextApiFormats(
      response,
      resultsFolder,
      result,
      baseFilename,
    );

    logInfo(`Strokes API formats collected: ${result.filesCollected.length}`);
  }

  /**
   * Collect all result files based on API type
   * Phase 3: Main orchestration method
   * Phase 5.5: Updated to accept format data (not raw response)
   * Phase 5.5 Step 2.1: Added base filename support
   *
   * @param {Object} formats - Format data from result renderer
   * @param {JSZip.folder} resultsFolder - ZIP folder to add files to
   * @param {Object} sourceResult - Source collection result for filename generation
   * @returns {Promise<Object>} - Collection result with success/failure details
   */
  async collectResultFiles(formats, resultsFolder, sourceResult) {
    logInfo("Collecting result files...");

    const apiType = this.detectApiType(formats);
    logInfo(`Detected API type: ${apiType}`);

    // Extract base filename from source for better result naming
    const baseFilename = this.extractBaseFilenameForResults(sourceResult);

    if (baseFilename) {
      logInfo(`Using base filename for results: "${baseFilename}"`);
    } else {
      logInfo("Using default filenames (no source filename available)");
    }

    const result = {
      apiType,
      filesCollected: [],
      errors: [],
    };

    try {
      switch (apiType) {
        case "text":
          await this.collectTextApiFormats(
            formats,
            resultsFolder,
            result,
            baseFilename,
          );
          break;
        case "pdf":
          await this.collectPdfApiFormats(
            formats,
            resultsFolder,
            result,
            baseFilename,
          );
          break;
        case "strokes":
          await this.collectStrokesApiFormats(
            formats,
            resultsFolder,
            result,
            baseFilename,
          );
          break;
        default:
          throw new Error(`Unknown API type: ${apiType}`);
      }

      logInfo(`Result files collected: ${result.filesCollected.length}`);
      return result;
    } catch (error) {
      logError("Failed to collect result files:", error);
      result.errors.push({ error: error.message });
      return result;
    }
  }
  // =========================================================================
  // PHASE 4: DATA & DEBUG COLLECTION
  // =========================================================================

  /**
   * Sanitize API request by removing credentials
   * Phase 4: Critical for security - NEVER include API keys in archives
   *
   * @param {Object} request - Original API request object
   * @returns {Object} - Sanitized request safe for archival
   */
  sanitizeApiRequest(request) {
    logInfo("Sanitizing API request...");

    if (!request) {
      logWarn("No request to sanitize");
      return null;
    }

    // Deep clone to avoid modifying original
    const sanitized = JSON.parse(JSON.stringify(request));

    // Remove ALL possible credential fields
    delete sanitized.app_id;
    delete sanitized.app_key;
    delete sanitized.app_token;
    delete sanitized.api_key;
    delete sanitized.apiKey;
    delete sanitized.authorization;
    delete sanitized.Authorization;

    // Add sanitization metadata
    sanitized._sanitized = true;
    sanitized._sanitization_date = new Date().toISOString();
    sanitized._note = "API credentials removed for security";

    logInfo("✓ API request sanitized");
    return sanitized;
  }

  /**
   * Format debug panel content as Markdown
   * Phase 4: Extract and format debug information
   *
   * For Phase 4 testing, accept mock debug data
   * For Phase 5 integration, extract from DOM
   *
   * @param {Object|string} debugData - Debug information (mock or DOM-extracted)
   * @returns {string} - Formatted Markdown content
   */
  formatDebugInfo(debugData) {
    logInfo("Formatting debug information...");

    // Phase 4: Handle mock data (string or object)
    if (typeof debugData === "string") {
      logDebug("Using provided debug string");
      return debugData;
    }

    if (debugData && typeof debugData === "object") {
      logDebug("Formatting debug object as Markdown");

      let markdown = "# Debug Information\n\n";

      // Request section
      if (debugData.request) {
        markdown += "## Request Details\n\n";
        markdown += "```json\n";
        markdown += JSON.stringify(debugData.request, null, 2);
        markdown += "\n```\n\n";
      }

      // Response section
      if (debugData.response) {
        markdown += "## Response Metadata\n\n";
        for (const [key, value] of Object.entries(debugData.response)) {
          markdown += `- **${key}**: ${value}\n`;
        }
        markdown += "\n";
      }

      // Processing section
      if (debugData.processing) {
        markdown += "## Processing Details\n\n";
        for (const [key, value] of Object.entries(debugData.processing)) {
          markdown += `- **${key}**: ${value}\n`;
        }
        markdown += "\n";
      }

      logInfo("✓ Debug information formatted");
      return markdown;
    }

    // Fallback
    logWarn("No debug data available");
    return "# Debug Information\n\nNo debug information available for this session.\n";
  }

  /**
   * Detect content type from response
   * Phase 4: Helper for metadata generation
   * Phase 5.5: Fixed to handle result renderer format structure
   *
   * @param {Object} response - Format data from result renderer
   * @returns {string} - Content type: 'math' | 'text' | 'table' | 'mixed'
   */
  detectContentType(response) {
    // Check for table formats
    if (response.tableHtml || response.tableTsv || response.tableMarkdown) {
      return "table";
    }

    // Check for mathematics (presence of LaTeX or MathML)
    const hasLatex = response.latex || response.latex_styled;
    const hasMathML = response.mathml;
    if (hasLatex || hasMathML) return "math";

    // Check for general text/html content
    if (response.html || response.text) return "text";

    // Default
    return "math"; // Most MathPix content is mathematical
  }

  /**
   * Generate comprehensive metadata.json
   * Phase 4: Create structured metadata for the archive
   * Phase 5.6: Enhanced with file sizes, processing mode, and timing
   * Phase 5.7b: Enhanced with PDF debug data integration
   *
   * @param {Object} sourceResult - Result from collectSourceFiles()
   * @param {Object} resultsResult - Result from collectResultFiles()
   * @param {Object} response - API response
   * @returns {Object} - Structured metadata object
   */
  generateMetadata(sourceResult, resultsResult, response) {
    logInfo("Generating metadata...");

    // Calculate file size statistics (Phase 5.6)
    const sourceTotalSize = this.calculateTotalSize(
      sourceResult.filesCollected,
    );
    const resultsTotalSize = this.calculateTotalSize(
      resultsResult.filesCollected,
    );
    const totalSize = sourceTotalSize + resultsTotalSize;

    // Create file size maps (Phase 5.6)
    const sourceFileSizes = this.createFileSizeMap(sourceResult.filesCollected);
    const resultFileSizes = this.createFileSizeMap(
      resultsResult.filesCollected,
    );

    // Extract debug data for enhanced processing (Phase 5.7 + 5.7b + H.1)
    // Phase H.1: Prefer stored debugData from createArchive (has controller access)
    // Fallback to DOM extraction if not available
    const debugData =
      this.currentDebugData ||
      (this.getRealDebugData ? this.getRealDebugData() : null);

    // Detect processing mode (Phase 5.6 + 5.7) - now with debug data
    const processingModeInfo = this.detectProcessingMode(
      sourceResult,
      response,
      debugData,
    );

    // Generate enhanced timing (Phase 5.6 + 5.7) - now with debug data
    const enhancedTiming = this.generateEnhancedTiming(response, debugData);

    // Extract source filename (Phase 5.6)
    const sourceFileName =
      sourceResult.filesCollected[0]?.originalName ||
      sourceResult.filesCollected[0]?.filename ||
      null;

    // Phase 5.7b: Parse confidence values from debug data for PDF
    const confidenceValue = this.parseConfidenceValue(
      debugData?.confidence,
      response.confidence,
    );
    const confidenceRateValue = this.parseConfidenceValue(
      debugData?.confidenceRate,
      response.confidence_rate,
    );

    const metadata = {
      // Download metadata
      download: {
        timestamp: new Date().toISOString(),
        archiveVersion: "1.0",
        generatedBy: "MathPix Total Downloader",
        sourceType: sourceResult.sourceType,
        apiType: resultsResult.apiType,
      },

      // Processing metadata (enhanced in Phase 5.6 + 5.7b + H.1)
      processing: {
        // Phase 5.7b: Prioritize debug panel data for PDF
        requestId:
          debugData?.requestId !== "Unknown"
            ? debugData.requestId
            : response.request_id || response.pdf_id || "unknown",
        apiVersion:
          debugData?.apiVersion !== "Unknown"
            ? debugData.apiVersion
            : response.version || "unknown",
        confidence: confidenceValue,
        confidenceRate: confidenceRateValue,
        processingModel:
          debugData?.processingModel !== "Unknown"
            ? debugData.processingModel
            : null,
        isHandwritten: response.is_handwritten || false,
        isPrinted: response.is_printed || false,
        // Phase 5.6: Processing context fields
        processingMode: processingModeInfo.mode,
        inputSource: processingModeInfo.source,
        sourceFileName: sourceFileName,
        // Phase H.1: Page range tracking for partial PDF processing
        pageRange: debugData?.metadata?.pageRange || "all",
        totalPdfPages: debugData?.metadata?.totalPdfPages || null,
        pagesProcessed:
          this.currentLinesData?.pages?.length ||
          debugData?.metadata?.pageCount ||
          null,
      },

      // Content analysis - Phase 5.7b: Enhanced with Lines API data
      content: {
        detectedType: this.detectContentType(response),
        // Phase 5.7b: Use Lines API line count if available (PDF), fallback to response
        lineCount:
          debugData?.linesApi?.lineCount || response.line_data?.length || 0,
        mathElements: debugData?.linesApi?.mathElements || 0,
        handwrittenLines: debugData?.linesApi?.handwrittenLines || 0,
        printedLines: debugData?.linesApi?.printedLines || 0,
        containsTable:
          response.contains_table || response.containsTable || false,
        // Phase 5.7b: Enhanced table detection using Lines API
        hasTable: this.detectTableFromMultipleSourcesEnhanced(
          response,
          debugData,
        ),
      },

      // Formats included (enhanced in Phase 5.6)
      formats: {
        source: sourceResult.filesCollected.map((f) => f.type),
        results: resultsResult.filesCollected.map((f) => f.type),
        sourceCount: sourceResult.filesCollected.length,
        resultsCount: resultsResult.filesCollected.length,
        totalFiles:
          sourceResult.filesCollected.length +
          resultsResult.filesCollected.length,
        // Phase 5.6: NEW fields
        totalSize: this.formatFileSize(totalSize),
        sourceTotalSize: this.formatFileSize(sourceTotalSize),
        resultsTotalSize: this.formatFileSize(resultsTotalSize),
        sourceFileSizes: sourceFileSizes,
        resultFileSizes: resultFileSizes,
      },

      // File manifest
      files: {
        source: sourceResult.filesCollected.map((f) => ({
          filename: f.filename,
          size: f.size,
          type: f.type,
        })),
        results: resultsResult.filesCollected.map((f) => ({
          filename: f.filename,
          size: f.size,
          type: f.type,
          format: f.format,
        })),
      },

      // Phase 5.6: Timing section
      timing: enhancedTiming,
    };

    logInfo("✓ Metadata generated (Phase 5.7b enhanced with PDF debug data)");
    return metadata;
  }

  /**
   * Parse confidence value from debug panel or API response
   * Phase 5.7b: Helper for confidence extraction
   * @param {string} debugValue - Value from debug panel (e.g., "100.0%")
   * @param {number} responseValue - Value from API response (e.g., 1.0 or 0.98)
   * @returns {number|null} Normalized confidence value (0-1) or null
   */
  parseConfidenceValue(debugValue, responseValue) {
    // Try debug panel value first (PDF processing)
    if (
      debugValue &&
      debugValue !== "Unknown" &&
      typeof debugValue === "string"
    ) {
      // Parse percentage string: "100.0%" -> 1.0
      const percentMatch = debugValue.match(/([\d.]+)%/);
      if (percentMatch) {
        const percent = parseFloat(percentMatch[1]);
        const normalized = percent / 100;
        logDebug(
          `Confidence parsed from debug panel: ${debugValue} -> ${normalized}`,
        );
        return normalized;
      }
    }

    // Fallback to API response value
    if (typeof responseValue === "number") {
      logDebug(`Confidence from API response: ${responseValue}`);
      return responseValue;
    }

    return null;
  }

  /**
   * Enhanced table detection with Lines API integration
   * Phase 5.7b: Use Lines API table count for PDF processing
   * @param {Object} response - API response
   * @param {Object} debugData - Debug data with Lines API statistics
   * @returns {boolean} True if table detected
   */
  detectTableFromMultipleSourcesEnhanced(response, debugData) {
    // Phase 5.7b: Priority 1 - Lines API table count (PDF processing)
    if (debugData?.linesApi?.tableCount > 0) {
      logInfo(
        "✓ Table detected from Lines API statistics:",
        debugData.linesApi.tableCount,
      );
      return true;
    }

    // Fallback to original multi-source detection
    return this.detectTableFromMultipleSources(response, debugData);
  }
  /**
   * Get confidence rating description
   * Phase 4: Helper for README generation
   *
   * @param {number} confidence - Confidence score (0-1)
   * @returns {string} - Rating description
   */
  getConfidenceRating(confidence) {
    if (!confidence) return "Unknown";
    if (confidence >= 0.95) return "Very High";
    if (confidence >= 0.85) return "High";
    if (confidence >= 0.7) return "Medium";
    return "Low";
  }

  /**
   * Format file list for README
   * Phase 4: Helper for README generation
   *
   * @param {Array} files - Array of file objects
   * @param {string} indent - Indentation string
   * @returns {string} - Formatted file list
   */
  formatFileList(files, indent = "") {
    if (!files || files.length === 0) {
      return `${indent}No files collected`;
    }

    return files
      .map((file) => {
        const size =
          file.size >= 1024
            ? `${(file.size / 1024).toFixed(1)} KB`
            : `${file.size} bytes`;
        return `${indent}- ${file.filename} (${size})`;
      })
      .join("\n");
  }

  /**
   * Format file size list for README with descriptions
   * Phase 5.6: Enhanced README - detailed file listing
   *
   * @param {Array} filesCollected - Array of file objects
   * @param {Object} fileSizeMap - Map of filename to formatted size
   * @returns {string} - Formatted list with sizes and descriptions
   */
  formatFileSizeList(filesCollected, fileSizeMap) {
    if (!filesCollected || filesCollected.length === 0) {
      return "  No files";
    }

    return filesCollected
      .map((file) => {
        const size = fileSizeMap[file.filename] || "unknown";
        const description = file.format
          ? ` (${this.getFormatDescription(file.format)})`
          : "";
        // Pad filename to 40 characters for alignment
        const paddedName = file.filename.padEnd(40);
        return `  - ${paddedName} ${size}${description}`;
      })
      .join("\n");
  }

  /**
   * Get human-readable format description
   * Phase 5.6: Enhanced README - format descriptions
   *
   * @param {string} mimeType - MIME type
   * @returns {string} - Human-readable description
   */
  getFormatDescription(mimeType) {
    const descriptions = {
      "text/x-latex": "LaTeX source",
      "text/html": "Web format",
      "text/x-mmd": "MathPix Markdown",
      "text/markdown": "Markdown format",
      "application/mathml+xml": "MathML XML",
      "text/plain": "Plain text",
      "application/json": "JSON data",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
        "Microsoft Word",
      "application/vnd.openxmlformats-officedocument.presentationml.presentation":
        "Microsoft PowerPoint",
      "application/pdf": "PDF document",
      "application/zip": "ZIP archive",
      "image/png": "PNG image",
      "image/jpeg": "JPEG image",
    };
    return descriptions[mimeType] || mimeType;
  }

  /**
   * Format format descriptions for README
   * Phase 4: Helper for README generation
   *
   * @param {string} apiType - API type
   * @returns {string} - Formatted descriptions
   */
  formatFormatDescriptions(apiType) {
    const descriptions = {
      text: `
LaTeX (.tex)
    Mathematical typesetting format for equations and formulas
    
MathML (.xml)
    XML-based mathematical markup language
    
AsciiMath (.txt)
    Plain text mathematical notation
    
HTML (.html)
    Web-compatible format with styled mathematics
    
Markdown (.md)
    Markdown format with LaTeX equations
    
JSON (.json)
    Complete API response in JSON format
`.trim(),

      pdf: `
MathPix Markdown (.mmd)
    MathPix's enhanced Markdown format with mathematics
    
Markdown (.md)
    Standard Markdown format
    
HTML (.html)
    Web-compatible HTML document
    
Microsoft Word (.docx)
    Editable Word document format (binary)
    
LaTeX Archive (.zip)
    Complete LaTeX project in nested ZIP (not extracted)
`.trim(),

      strokes: `
(Same formats as Text API - handwriting recognition)

LaTeX (.tex)
    Mathematical typesetting format for equations and formulas
    
MathML (.xml)
    XML-based mathematical markup language
    
AsciiMath (.txt)
    Plain text mathematical notation
    
HTML (.html)
    Web-compatible format with styled mathematics
    
Markdown (.md)
    Markdown format with LaTeX equations
    
JSON (.json)
    Complete API response in JSON format
`.trim(),
    };

    return descriptions[apiType] || "Format descriptions not available";
  }

  /**
   * Generate production README.txt with comprehensive documentation
   * Phase 4: Create user-facing documentation for the archive
   * Phase 5.6: Enhanced with processing summary and archive statistics
   * Phase 5.7: Enhanced with dynamic geographic processing region
   * Phase 5.7b: Enhanced with PDF-specific quality metrics display
   *
   * @param {Object} manifest - Complete manifest with all collection results
   * @param {Object} debugData - Debug panel data for endpoint extraction
   * @returns {string} - Formatted README content
   */
  generateProductionReadme(manifest, debugData = null) {
    logInfo("Generating production README...");

    const {
      sourceResult,
      resultsResult,
      editsResult,
      historyResult,
      convertedResult,
      response,
      metadata,
    } = manifest;

    // Extract debug data if not provided
    if (!debugData) {
      debugData = this.getRealDebugData ? this.getRealDebugData() : null;
    }

    // Format timestamp (use enhanced timing from metadata - Phase 5.6)
    const timestamp =
      metadata.timing?.downloadTimestamp || new Date().toISOString();
    const displayDate =
      metadata.timing?.downloadDate && metadata.timing?.downloadTime
        ? `${metadata.timing.downloadDate} at ${metadata.timing.downloadTime}`
        : new Date().toLocaleString("en-GB", {
            year: "numeric",
            month: "long",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            timeZone: "UTC",
          }) + " UTC";

    // Format confidence scores
    const confidencePercent = metadata.processing.confidence
      ? (metadata.processing.confidence * 100).toFixed(1)
      : "N/A";

    const confidenceRating = this.getConfidenceRating(
      metadata.processing.confidence,
    );

    const confidenceRatePercent = metadata.processing.confidenceRate
      ? (metadata.processing.confidenceRate * 100).toFixed(1)
      : "N/A";

    // Phase 5.7b: Generate PDF-specific content analysis section
    const contentAnalysisSection = this.generateContentAnalysisSection(
      metadata,
      debugData,
    );

    const readme = `
================================================================================
                        MathPix Processing Archive
================================================================================

Generated: ${displayDate}
Archive Version: ${metadata.download.archiveVersion}
Archive Type: Complete Processing Archive

================================================================================
INTERACTION SUMMARY
================================================================================

API Type:          ${metadata.download.apiType.toUpperCase()}
Source:            ${this.getSourceDescription(sourceResult, metadata)}
Processing Date:   ${displayDate}
Confidence Score:  ${confidencePercent}% (${confidenceRating})

Content Type:      ${metadata.content.detectedType}
Processing Mode:   ${metadata.processing.processingMode}

================================================================================
PROCESSING SUMMARY
================================================================================

Processing Date:     ${displayDate}
Processing Duration: ${metadata.timing?.processingDuration || "Unknown"}
Processing Mode:     ${metadata.processing.processingMode || "Unknown"}
Source File:         ${metadata.processing.sourceFileName || "Unknown"} (${
      metadata.formats.sourceTotalSize || "Unknown"
    })
Pages Processed:     ${this.formatPageRangeForReadme(metadata.processing)}

Quality Metrics:
- Confidence Score:    ${confidencePercent}% (${confidenceRating})
- Confidence Rate:     ${confidenceRatePercent}%
- Processing Model:    ${metadata.processing.processingModel || "N/A"}
- Content Type:        ${metadata.content.detectedType}
- Processing Status:   Completed Successfully

================================================================================
ARCHIVE CONTENTS
================================================================================

This archive contains all resources from your MathPix processing session,
organised for accessibility remediation and quality assurance purposes.

/source/
  Original input materials:
${this.formatFileList(sourceResult.filesCollected, "    ")}

/results/
  Conversion outputs in multiple formats:
${this.formatFileList(resultsResult.filesCollected, "    ")}

/data/
  Processing metadata and debug information:
  - api-request.json:    Sanitized API request (credentials removed)
  - api-response.json:   Complete API response data
  - debug-info.md:       Debug information in Markdown format
  - metadata.json:       Structured processing metadata
${this.generateEditsSection(editsResult)}
  ${this.generateConvertedSection(convertedResult)}
  ${this.generateHistorySection(historyResult)}




README.txt
  This file - Archive documentation

================================================================================
ARCHIVE STATISTICS
================================================================================

Total Archive Size:  ${metadata.formats.totalSize || "Unknown"}
- Source Files:    ${metadata.formats.sourceTotalSize || "Unknown"} (${
      metadata.formats.sourceCount
    } file${metadata.formats.sourceCount !== 1 ? "s" : ""})
- Result Files:    ${metadata.formats.resultsTotalSize || "Unknown"} (${
      metadata.formats.resultsCount
    } file${metadata.formats.resultsCount !== 1 ? "s" : ""})

Result Files by Size:
${this.formatFileSizeList(
  resultsResult.filesCollected,
  metadata.formats.resultFileSizes,
)}

Source Files:
${this.formatFileSizeList(
  sourceResult.filesCollected,
  metadata.formats.sourceFileSizes,
)}

================================================================================
PROCESSING DETAILS
================================================================================

${contentAnalysisSection}

Processing Quality:
- Confidence:        ${confidencePercent}% (${confidenceRating})
- Confidence Rate:   ${confidenceRatePercent}%
- Processing Model:  ${metadata.processing.processingModel || "N/A"}
- Type:              ${metadata.processing.processingMode}

================================================================================
FORMATS INCLUDED
================================================================================

${this.formatFormatDescriptions(resultsResult.apiType)}

================================================================================
TECHNICAL INFORMATION
================================================================================

Request ID:        ${metadata.processing.requestId}
API Version:       ${metadata.processing.apiVersion}
Processing Region: ${this.extractGeographicRegion(
      debugData?.endpoint || this.extractEndpointFromDebugPanel(),
    )}
Total Files:       ${metadata.formats.totalFiles} (${
      metadata.formats.sourceCount
    } source + ${metadata.formats.resultsCount} results)

For detailed processing information, see:
- /data/api-response.json for complete API response
- /data/debug-info.md for debug information
- /data/metadata.json for structured metadata

================================================================================
ACCESSIBILITY NOTES
================================================================================

This archive is designed for document remediation workflows:

1. Source materials are preserved for reference
2. Multiple format options for maximum compatibility
3. Complete metadata for quality assurance
4. Structured folder organisation for easy navigation

For accessibility remediation:
- Use HTML or DOCX formats for screen reader testing
- LaTeX provides semantic structure for mathematical content
- Metadata includes confidence scores to identify areas needing review
- Multiple formats ensure compatibility with various tools

================================================================================
Picture descriptions in the .mmd files
================================================================================

A closing square bracket inside a picture description (the alt text) is stored
as the code &#93; so that the image line stays valid markdown. This tool reads
the code back as ]. Pandoc also shows ]. A plain text editor shows the code. Do
not replace the code with a bare bracket in the edits folder: the picture would
no longer render when the archive is restored.

================================================================================
SUPPORT
================================================================================

For questions about this archive or MathPix processing:
- Review /data/api-response.json for detailed processing information
- Check /data/debug-info.md for technical details
- Consult /data/metadata.json for structured data

Archive Format Version: ${metadata.download.archiveVersion}
Generated by: MathPix Total Downloader
Timestamp: ${timestamp}
================================================================================
`.trim();

    logInfo(
      "✓ Production README generated (Phase 5.7b with PDF quality metrics)",
    );
    return readme;
  }

  /**
   * Format page range information for README display
   * Phase H.1: Human-readable page range description
   *
   * @param {Object} processing - Processing metadata from generateMetadata
   * @returns {string} Formatted page range string
   */
  formatPageRangeForReadme(processing) {
    const pageRange = processing?.pageRange || "all";
    const totalPages = processing?.totalPdfPages;
    const pagesProcessed = processing?.pagesProcessed;

    // If all pages or no PDF processing
    if (pageRange === "all" || !totalPages) {
      if (pagesProcessed && totalPages) {
        return `All pages (${pagesProcessed} of ${totalPages})`;
      }
      return "All pages";
    }

    // Partial processing
    if (pagesProcessed && totalPages) {
      return `${pageRange} of ${totalPages} (${pagesProcessed} pages processed)`;
    }

    if (totalPages) {
      return `${pageRange} of ${totalPages}`;
    }

    return pageRange;
  }

  /**
   * Generate content analysis section for README
   * Phase 5.7b: Dynamic content analysis with PDF-specific metrics
   * @param {Object} metadata - Metadata object
   * @param {Object} debugData - Debug panel data
   * @returns {string} Formatted content analysis section
   */
  generateContentAnalysisSection(metadata, debugData) {
    const lines = [
      "Content Analysis:",
      `  - Content Type:    ${metadata.content.detectedType}`,
    ];

    // Phase 5.7b: PDF-specific Lines API statistics
    if (debugData?.linesApi) {
      lines.push(`  - Total Lines:     ${metadata.content.lineCount}`);
      lines.push(`  - Math Elements:   ${metadata.content.mathElements}`);
      lines.push(
        `  - Handwritten:     ${metadata.content.handwrittenLines} line${
          metadata.content.handwrittenLines !== 1 ? "s" : ""
        }`,
      );
      lines.push(
        `  - Printed:         ${metadata.content.printedLines} line${
          metadata.content.printedLines !== 1 ? "s" : ""
        }`,
      );
      lines.push(`  - Tables Detected: ${debugData.linesApi.tableCount}`);
    } else {
      // Standard format for non-PDF processing
      lines.push(`  - Text Lines:      ${metadata.content.lineCount}`);
      lines.push(
        `  - Contains at least one table: ${
          metadata.content.hasTable ? "Yes" : "No"
        }`,
      );
    }

    return lines.join("\n");
  }

  /**
   * Generate edits section for README
   * Documents user's MMD edits if present in the archive
   * @param {Object} editsResult - Edits collection result
   * @returns {string} Formatted edits section or empty string
   */
  generateEditsSection(editsResult) {
    // Return empty string if no edits
    if (!editsResult?.hasEdits) {
      return "";
    }

    const charDiff = editsResult.characterDifference;
    const charDiffStr =
      charDiff >= 0 ? `+${charDiff} characters` : `${charDiff} characters`;

    // Check if this is an AI-enhanced version
    const aiMeta = editsResult.aiEnhanced;
    const aiLineage = editsResult.aiLineage;

    if (aiMeta) {
      // Direct AI-enhanced version - include AI metadata
      const modelName = this.formatModelName(aiMeta.model);
      const costStr = aiMeta.cost > 0 ? `$${aiMeta.cost.toFixed(4)}` : "N/A";

      return `
/edits/
  AI-Enhanced MMD content:
  - ${editsResult.filename}:  AI-enhanced version (${charDiffStr} from original)
    Enhancement details:
      Model: ${modelName}
      Prompt version: ${aiMeta.promptVersion || "unknown"}
      Picture descriptions put back: ${aiMeta.descriptionsRestored ?? "not recorded"}
      Lines added: +${aiMeta.linesAdded}
      Lines removed: -${aiMeta.linesRemoved}
      Total lines changed: ${aiMeta.linesChanged}
      Processing cost: ${costStr}
      Enhanced at: ${aiMeta.appliedAt || "Unknown"}
    Original MathPix output preserved in: results/${
      editsResult.sourceFileName?.replace(/\.pdf$/i, ".mmd") || "mmd.mmd"
    }
    Last modified: ${editsResult.lastModified || "Unknown"}
`;
    }

    if (aiLineage) {
      // User edit built upon AI enhancement - show lineage
      const modelName = this.formatModelName(aiLineage.model);
      const costStr =
        aiLineage.cost > 0 ? `$${aiLineage.cost.toFixed(4)}` : "N/A";

      return `
/edits/
  User's edited MMD content (based on AI-enhanced version):
  - ${editsResult.filename}:  User edits (${charDiffStr} from original)
    Built upon AI enhancement:
      Model: ${modelName}
      Prompt version: ${aiLineage.promptVersion || "unknown"}
      Picture descriptions put back: ${aiLineage.descriptionsRestored ?? "not recorded"}
      AI lines added: +${aiLineage.linesAdded}
      AI lines removed: -${aiLineage.linesRemoved}
      AI lines changed: ${aiLineage.linesChanged}
      AI processing cost: ${costStr}
      AI enhanced at: ${aiLineage.appliedAt || "Unknown"}
    Original MathPix output preserved in: results/${
      editsResult.sourceFileName?.replace(/\.pdf$/i, ".mmd") || "mmd.mmd"
    }
    Last modified: ${editsResult.lastModified || "Unknown"}
`;
    }

    // Standard user edit (no AI involvement)
    return `
/edits/
  User's edited MMD content:
  - ${editsResult.filename}:  Edited version (${charDiffStr} from original)
    Original MathPix output preserved in: results/${
      editsResult.sourceFileName?.replace(/\.pdf$/i, ".mmd") || "mmd.mmd"
    }
    Last modified: ${editsResult.lastModified || "Unknown"}
`;
  }

  /**
   * Format model ID to human-readable name
   * @param {string} modelId - Model ID (e.g., "anthropic/claude-sonnet-4")
   * @returns {string} Formatted model name
   */
  formatModelName(modelId) {
    if (!modelId || modelId === "unknown") return "Unknown model";

    // Extract model name from provider/model format
    const parts = modelId.split("/");
    if (parts.length === 2) {
      const provider = parts[0].charAt(0).toUpperCase() + parts[0].slice(1);
      const model = parts[1]
        .split("-")
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join(" ");
      return `${provider} ${model}`;
    }

    return modelId;
  }

  /**
   * Generate README section for converted files
   * Phase 6.2: Convert API integration
   * @param {Object} convertedResult - Converted files collection result
   * @returns {string} README section content
   */
  generateConvertedSection(convertedResult) {
    // Don't show section if no converted files
    if (!convertedResult?.hasConvertedFiles) {
      return "";
    }

    const fileList = convertedResult.files
      .map((file) => {
        const sizeKB = (file.size / 1024).toFixed(1);
        return `  - ${file.filename} (${sizeKB} KB)`;
      })
      .join("\n");

    return `
/converted/
  Document format conversions via MathPix Convert API:
${fileList}
`;
  }

  /**
   * Collect all data files (API request, response, debug info, metadata)
   * Phase 4: Main orchestration method for data collection
   *
   * @param {Object} collectionData - Complete collection data
   * @param {JSZip.folder} dataFolder - ZIP folder to add files to
   * @returns {Promise<Object>} - Collection result
   */
  async collectDataFiles(collectionData, dataFolder) {
    logInfo("Collecting data files...");

    const result = {
      filesCollected: [],
      errors: [],
    };

    try {
      const { sourceResult, resultsResult, response, request, debugData } =
        collectionData;

      // 1. Sanitized API request
      if (request) {
        const sanitizedRequest = this.sanitizeApiRequest(request);
        if (sanitizedRequest) {
          const requestJson = JSON.stringify(sanitizedRequest, null, 2);
          dataFolder.file("api-request.json", requestJson);
          result.filesCollected.push({
            type: "api-request",
            filename: "api-request.json",
            size: requestJson.length,
            format: "application/json",
            sanitized: true,
          });
          logInfo("✓ API request collected (sanitized)");
        }
      } else {
        logWarn("No API request available");
      }

      // 2. Complete API response
      if (response) {
        const responseJson = JSON.stringify(response, null, 2);
        dataFolder.file("api-response.json", responseJson);
        result.filesCollected.push({
          type: "api-response",
          filename: "api-response.json",
          size: responseJson.length,
          format: "application/json",
        });
        logInfo("✓ API response collected");
      } else {
        logWarn("No API response available");
      }

      // 3. Debug information
      const debugInfo = this.formatDebugInfo(debugData);
      dataFolder.file("debug-info.md", debugInfo);
      result.filesCollected.push({
        type: "debug-info",
        filename: "debug-info.md",
        size: debugInfo.length,
        format: "text/markdown",
      });
      logInfo("✓ Debug info collected");

      // 4. Metadata
      const metadata = this.generateMetadata(
        sourceResult,
        resultsResult,
        response,
      );
      const metadataJson = JSON.stringify(metadata, null, 2);
      dataFolder.file("metadata.json", metadataJson);
      result.filesCollected.push({
        type: "metadata",
        filename: "metadata.json",
        size: metadataJson.length,
        format: "application/json",
      });
      logInfo("✓ Metadata collected");

      logInfo(`Data files collected: ${result.filesCollected.length}`);
      return result;
    } catch (error) {
      logError("Failed to collect data files:", error);
      result.errors.push({ error: error.message });
      return result;
    }
  }

  /**
   * Create mock API request for testing
   * Phase 4: Simulate API requests with credentials (for sanitization testing)
   *
   * @param {string} apiType - 'text' | 'pdf' | 'strokes'
   * @returns {Object} - Mock API request
   */
  createMockRequest(apiType) {
    logDebug("Creating mock request for API type:", apiType);

    const baseRequest = {
      app_id: "test_app_id_12345", // Will be removed by sanitization
      app_key: "test_app_key_secret", // Will be removed by sanitization
      timestamp: new Date().toISOString(),
      endpoint: "https://eu.api.mathpix.com/v3",
    };

    switch (apiType) {
      case "text":
        return {
          ...baseRequest,
          endpoint: baseRequest.endpoint + "/text",
          formats: ["text", "latex_styled", "data", "html"],
          data_options: {
            include_latex: true,
            include_mathml: true,
            include_asciimath: true,
            include_table_html: true,
            include_tsv: true,
          },
          enable_tables_fallback: true,
        };

      case "pdf":
        return {
          ...baseRequest,
          endpoint: baseRequest.endpoint + "/pdf",
          conversion_formats: {
            mmd: true,
            md: true,
            html: true,
            docx: true,
            "tex.zip": true,
          },
          page_ranges: "all",
        };

      case "strokes":
        return {
          ...baseRequest,
          endpoint: baseRequest.endpoint + "/strokes",
          formats: ["text", "latex_styled", "data", "html"],
          data_options: {
            include_latex: true,
            include_mathml: true,
            include_asciimath: true,
          },
          strokes: [{ x: [10, 20, 30], y: [10, 20, 30], t: [0, 100, 200] }],
        };

      default:
        return baseRequest;
    }
  }

  /**
   * Create mock debug data for testing
   * Phase 4: Simulate debug panel content
   *
   * @param {string} apiType - 'text' | 'pdf' | 'strokes'
   * @returns {Object} - Mock debug data
   */
  createMockDebugData(apiType) {
    logDebug("Creating mock debug data for API type:", apiType);

    return {
      request: {
        endpoint: `https://eu.api.mathpix.com/v3/${apiType}`,
        method: "POST",
        timestamp: new Date().toISOString(),
      },
      response: {
        "Request ID": "2025_10_15_test_" + apiType,
        "API Version": "3.0",
        Model: "SuperNet-107",
        "Processing Time": "2.3s",
        Confidence: "98%",
      },
      processing: {
        "Content Type":
          apiType === "strokes" ? "Handwritten Math" : "Printed Math",
        "Lines Detected": 5,
        "Tables Detected": 0,
        "Processing Status": "Success",
      },
    };
  }

  // =========================================================================
  // PHASE 5: REAL DATA INTEGRATION
  // =========================================================================

  /**
   * Get real source state from controller (replaces mock data)
   * Phase 5: Real data integration
   * Phase 5.5: Fixed canvas stroke data collection
   * Phase 5.5 Step 2: Added PDF handler file collection
   * @param {Object} controller - MathPix main controller
   * @returns {Object} Source state object
   */
  getRealSourceState(controller) {
    logInfo("Collecting real source state...");

    const fileHandler = controller.fileHandler;
    const pdfHandler = controller.pdfHandler;
    const canvasSystem = controller.strokesCanvas;

    // Collect stroke data if canvas exists
    let strokeData = null;
    if (canvasSystem?.strokes && Array.isArray(canvasSystem.strokes)) {
      strokeData = canvasSystem.strokes;
      logInfo("✓ Stroke data collected from canvas system", {
        strokeCount: strokeData.length,
      });
    }

    const state = {
      // Determine source type (now includes PDF handler check)
      sourceType: this.detectRealSourceType(
        fileHandler,
        canvasSystem,
        pdfHandler,
      ),

      // Source data - check BOTH file handler AND PDF handler
      file:
        fileHandler?.currentUploadedFile || pdfHandler?.currentPDFFile || null,
      base64: fileHandler?.clipboardData || null,
      canvas: canvasSystem?.canvas || null,
      strokes: strokeData,
    };

    logInfo("✓ Real source state collected:", state.sourceType);

    // Log which storage location was used (for debugging)
    if (state.file) {
      const source = fileHandler?.currentUploadedFile
        ? "fileHandler"
        : "pdfHandler";
      logInfo(`✓ File collected from ${source}:`, {
        fileName: state.file.name,
        fileSize: state.file.size,
        fileType: state.file.type,
      });
    }

    return state;
  }
  /**
   * Detect real source type from controller state
   * Phase 5.5 Step 2: Added PDF handler check
   * @param {Object} fileHandler - File handler instance
   * @param {Object} canvasSystem - Canvas system instance
   * @param {Object} pdfHandler - PDF handler instance (optional)
   * @returns {string} 'upload' | 'clipboard' | 'canvas'
   */
  detectRealSourceType(fileHandler, canvasSystem, pdfHandler) {
    // Check for uploaded file (images)
    if (fileHandler?.currentUploadedFile) {
      logDebug("Source type: upload (from fileHandler)");
      return "upload";
    }

    // Check for PDF file
    if (pdfHandler?.currentPDFFile) {
      logDebug("Source type: upload (from pdfHandler - PDF)");
      return "upload";
    }

    // Check for clipboard data
    if (fileHandler?.clipboardData) {
      logDebug("Source type: clipboard");
      return "clipboard";
    }

    // Check for canvas drawing
    if (
      canvasSystem?.canvas &&
      canvasSystem?.hasStrokes &&
      canvasSystem.hasStrokes()
    ) {
      logDebug("Source type: canvas");
      return "canvas";
    }

    // Default fallback
    logWarn("Could not determine source type, defaulting to upload");
    return "upload";
  }

  /**
   * Get real API response from controller (for metadata/debug)
   * Phase 5: Real data integration
   * Phase 5.5: Returns rawResponse for metadata, not formats
   * @param {Object} controller - MathPix main controller
   * @returns {Object} Raw API response object
   */
  getRealResponse(controller) {
    logInfo("Collecting real API response for metadata...");

    // Check PDF results first (stored in result renderer)
    if (controller.pdfResultRenderer?.currentResults) {
      const response = controller.pdfResultRenderer.currentResults;
      logInfo("✓ PDF API response collected from result renderer");
      return response;
    }

    // For Text/Strokes API: Get raw response from result renderer
    if (controller.resultRenderer?.currentResult?.rawResponse) {
      const response = controller.resultRenderer.currentResult.rawResponse;
      logInfo("✓ Raw API response collected from result renderer");
      return response;
    }

    // Fallback: Check debug data
    if (controller.strokesAPIClient?.lastDebugData?.response) {
      const response = controller.strokesAPIClient.lastDebugData.response;
      logInfo("✓ Strokes API response collected from debug data (fallback)");
      return response;
    }

    if (controller.apiClient?.lastDebugData?.response) {
      const response = controller.apiClient.lastDebugData.response;
      logInfo("✓ Text API response collected from debug data (fallback)");
      return response;
    }

    logWarn("No API response found in controller");
    return null;
  }

  /**
   * Get real API request from controller
   * Phase 5: Real data integration
   * Phase 5.5: Fixed to use lastDebugData structure
   * @param {Object} controller - MathPix main controller
   * @returns {Object} API request object
   */
  getRealRequest(controller) {
    logInfo("Collecting real API request...");

    // ✅ FIXED: Check for PDF request in Text API debug data
    if (controller.apiClient?.lastDebugData?.operation === "processPDF") {
      const request = controller.apiClient.lastDebugData.request;
      logInfo("✓ PDF API request collected from Text API debug data");
      return request;
    }

    // ✅ FIXED: Check Strokes API debug data
    if (controller.strokesAPIClient?.lastDebugData?.request) {
      const request = controller.strokesAPIClient.lastDebugData.request;
      logInfo("✓ Strokes API request collected from debug data");
      return request;
    }

    // ✅ FIXED: Check Text API debug data
    if (controller.apiClient?.lastDebugData?.request) {
      const request = controller.apiClient.lastDebugData.request;
      logInfo("✓ Text API request collected from debug data");
      return request;
    }

    logWarn("No API request found in controller");
    return null;
  }

  /**
   * Get formats from result renderer (real data source)
   * Phase 5.5: Corrected data source - formats are in result renderer, not API response
   *
   * The API response.data contains metadata, not format array!
   * Actual formats are stored in controller.resultRenderer.currentResult
   *
   * @param {Object} controller - MathPix main controller
   * @returns {Object|null} Current result object with all formats
   */
  getRealFormats(controller) {
    logInfo("Collecting formats from result renderer...");

    const currentResult = controller.resultRenderer?.currentResult;

    if (!currentResult) {
      logWarn("No current result in result renderer");
      return null;
    }

    const availableFormats = Object.keys(currentResult).filter(
      (key) => currentResult[key] && currentResult[key] !== "",
    );

    logInfo("✓ Formats collected from result renderer", {
      formatCount: availableFormats.length,
      formats: availableFormats,
    });

    return currentResult;
  }

  /**
   * Get real debug data from controller/DOM
   * Phase 5: Real data integration
   * Phase 5.7b: Enhanced with PDF debug panel and Lines API statistics extraction
   * @param {Object} controller - MathPix main controller
   * @returns {Object} Debug data object with PDF-specific fields
   */
  getRealDebugData(controller) {
    logInfo("Collecting real debug data...");

    // Try to extract from debug panel in DOM
    const debugPanel = document.getElementById("mathpix-debug-panel");

    if (!debugPanel) {
      logWarn("Debug panel not found in DOM");
      return {
        endpoint: "Unknown",
        operation: "Unknown",
        timing: "Unknown",
        confidence: "Unknown",
        contentType: "Unknown",
      };
    }

    // Extract standard debug information from DOM elements
    const debugData = {
      endpoint:
        document.getElementById("debug-endpoint")?.textContent || "Unknown",
      operation:
        document.getElementById("debug-operation")?.textContent || "Unknown",
      timing: document.getElementById("debug-timing")?.textContent || "Unknown",
      confidence:
        document.getElementById("debug-confidence")?.textContent || "Unknown",
      contentType:
        document.getElementById("debug-content-type")?.textContent || "Unknown",
      requestId:
        document.getElementById("debug-request-id")?.textContent || "Unknown",

      // Phase 5.7b: PDF-specific debug panel elements
      confidenceRate:
        document.getElementById("debug-confidence-rate")?.textContent ||
        "Unknown",
      apiVersion:
        document.getElementById("debug-api-version")?.textContent || "Unknown",
      processingModel:
        document.getElementById("debug-processing-model")?.textContent ||
        "Unknown",
    };

    // Phase 5.7b: Extract Lines API statistics for PDF processing
    const linesApiStats = this.extractLinesApiStatistics();
    if (linesApiStats) {
      debugData.linesApi = linesApiStats;
      logInfo("✓ Lines API statistics extracted:", linesApiStats);
    }

    // Phase H.1: Extract PDF processor metadata for pageRange tracking
    // This provides structured data that DOM extraction may miss
    if (controller?.pdfProcessor?.getLastDebugData) {
      const pdfProcessorData = controller.pdfProcessor.getLastDebugData();
      if (pdfProcessorData?.metadata) {
        // Get total PDF pages from uploadVerification (PDF.js document)
        const totalPdfPages =
          controller?.pdfHandler?.uploadVerification?.pdfDocument?.numPages ||
          null;

        debugData.metadata = {
          pageRange: pdfProcessorData.metadata.pageRange || "all",
          pageCount: pdfProcessorData.metadata.pageCount || null,
          totalPdfPages: totalPdfPages,
          requestedFormats: pdfProcessorData.metadata.requestedFormats || [],
          completedFormats: pdfProcessorData.metadata.completedFormats || [],
          processingModel: pdfProcessorData.metadata.processingModel || null,
        };
        logInfo("✓ PDF processor metadata extracted:", debugData.metadata);
      }
    }

    logInfo("✓ Debug data collected from DOM (including PDF-specific data)");
    return debugData;
  }

  /**
   * Extract Lines API statistics from DOM
   * Phase 5.7b: PDF-specific statistics extraction
   * @returns {Object|null} Lines API statistics or null if not available
   */
  extractLinesApiStatistics() {
    const statsContainer = document.getElementById("mathpix-page-statistics");

    if (!statsContainer) {
      logDebug(
        "Lines API statistics container not found (not a PDF processing)",
      );
      return null;
    }

    const stats = {
      lineCount: parseInt(
        document.getElementById("page-stat-lines")?.textContent || "0",
      ),
      mathElements: parseInt(
        document.getElementById("page-stat-math")?.textContent || "0",
      ),
      tableCount: parseInt(
        document.getElementById("page-stat-tables")?.textContent || "0",
      ),
      handwrittenLines: parseInt(
        document.getElementById("page-stat-handwritten")?.textContent || "0",
      ),
      printedLines: parseInt(
        document.getElementById("page-stat-printed")?.textContent || "0",
      ),
    };

    logDebug("Lines API statistics extracted:", stats);
    return stats;
  }

  // =========================================================================
  // PHASE 6.2: CONVERTED FILES COLLECTION
  // =========================================================================

  /**
   * Collect converted files from the Convert UI
   * Phase 6.2: Integration with MathPix Convert API
   *
   * @param {JSZip} convertedFolder - JSZip folder object for converted files
   * @returns {Object} Collection result with file count and details
   */
  collectConvertedFiles(convertedFolder) {
    logInfo("Collecting converted files...");

    const result = {
      fileCount: 0,
      files: [],
      hasConvertedFiles: false,
    };

    try {
      // Get the Convert UI instance
      const convertUI = window.getMathPixConvertUI?.();

      if (!convertUI) {
        logDebug("Convert UI not available - no converted files to collect");
        return result;
      }

      // Get completed downloads with filenames
      const completedDownloads =
        convertUI.getCompletedDownloadsWithFilenames?.();

      if (!completedDownloads || completedDownloads.length === 0) {
        logDebug("No converted files available");
        return result;
      }

      // Add each converted file to the folder
      completedDownloads.forEach(({ filename, blob, format }) => {
        convertedFolder.file(filename, blob);
        result.files.push({
          filename: filename,
          format: format,
          size: blob.size,
        });
        result.fileCount++;
        logDebug(`Added converted file: ${filename} (${blob.size} bytes)`);
      });

      result.hasConvertedFiles = result.fileCount > 0;
      logInfo(`Collected ${result.fileCount} converted files`);
    } catch (error) {
      logWarn("Error collecting converted files:", error);
    }

    return result;
  }

  /**
   * Check if converted files are available
   * Phase 6.2: Helper for UI state
   * @returns {boolean} True if converted files exist
   */
  hasConvertedFiles() {
    try {
      const convertUI = window.getMathPixConvertUI?.();
      if (!convertUI) return false;

      const downloads = convertUI.getCompletedDownloads?.();
      return downloads && downloads.size > 0;
    } catch (error) {
      return false;
    }
  }

  /**
   * Get converted files description for README
   * Phase 6.2: README generation helper
   * @param {Object} convertedResult - Result from collectConvertedFiles
   * @returns {string} Description for README
   */
  getConvertedDescription(convertedResult) {
    if (!convertedResult || !convertedResult.hasConvertedFiles) {
      return "No converted files in this archive";
    }

    const lines = convertedResult.files.map((file) => {
      const sizeKB = (file.size / 1024).toFixed(1);
      return `  ${file.filename} (${sizeKB} KB)`;
    });

    return lines.join("\n");
  }

  /**
   * Stage 8 (Q1/Q2): write the document context snapshot into the archive.
   *
   * Writes metadata/context.json — a flat eight-key object of strings,
   * blanks serialised as "" — ALWAYS written so the schema is consistent
   * across every ZIP (an absent file therefore always means a pre-Stage-8
   * archive, never "blank this session").
   *
   * Deliberately free of `this` so tests can drive it via
   * MathPixTotalDownloader.prototype.addContextToArchive.call(null, zip)
   * against a fresh JSZip on a bare page. The "metadata" path is a string
   * literal by design: no METADATA constant exists anywhere to reuse, and
   * the three sibling metadata writers in createArchive already use the
   * literal. Values are opaque — never validated against option lists.
   * Never throws.
   *
   * @param {JSZip} zip - The archive under construction
   * @param {string} [copy] - Which copy of the settings (MathPixContextManager.COPIES);
   *   the session's when omitted
   * @returns {void}
   */
  addContextToArchive(zip, copy) {
    try {
      if (!window.MathPixContextManager) {
        logWarn(
          "Context manager unavailable — context.json not written to archive",
        );
        return;
      }
      const context = window.MathPixContextManager.getContext(copy);
      zip
        .folder("metadata")
        .file("context.json", JSON.stringify(context, null, 2));
      logDebug("Document context written to metadata/context.json");
    } catch (error) {
      logError("Failed to write document context to archive:", error);
    }
  }

  /**
   * QZ-11 — save the open session's practice quiz as data/quiz.json:
   * { format: 1, savedAt, quiz }. Writes nothing when no quiz is held, so a
   * session without a quiz builds the same archive as before. Non-critical in
   * the way data/chemistry-settings.json is: a failure is logged and the
   * archive is still made. Written at ONE point (not beside each chemistry
   * write) because those two sit inside chemistry-only branches and a quiz
   * must be saved whether or not the document has chemistry. Never throws.
   *
   * @param {JSZip} zip - The archive under construction
   * @returns {void}
   */
  addQuizToArchive(zip) {
    try {
      const store = window.MathPixQuizStore;
      if (!store || typeof store.quizForSession !== "function") return;
      const quiz = store.quizForSession();
      if (!quiz) return;
      zip.file(
        store.SAVED_PATH,
        JSON.stringify(
          { format: store.SAVED_FORMAT, savedAt: new Date().toISOString(), quiz },
          null,
          2,
        ),
      );
      logDebug("Practice quiz written to data/quiz.json");
    } catch (error) {
      logWarn("Failed to write the practice quiz to the archive (non-critical)", error);
    }
  }

  /**
   * NS-1 — save the open session's notes as metadata/notes.json:
   * { format: 1, savedAt, notes }. Writes nothing when the list is empty or was
   * never held, so a session without notes builds the same archive, entry for
   * entry and byte for byte, as before. Notes go ONLY here: never into
   * edits/, history/, the text, or any file a reader receives. Non-critical:
   * a failure is logged and the archive is still made. Never throws.
   *
   * @param {JSZip} zip - The archive under construction
   * @returns {void}
   */
  addNotesToArchive(zip) {
    try {
      const store = window.MathPixNotesStore;
      if (!store || typeof store.notesForSession !== "function") return;
      const notes = store.notesForSession();
      if (!Array.isArray(notes) || notes.length === 0) return;
      zip.file(
        store.SAVED_PATH,
        JSON.stringify(
          { format: store.SAVED_FORMAT, savedAt: new Date().toISOString(), notes },
          null,
          2,
        ),
      );
      logDebug("Notes written to metadata/notes.json");
    } catch (error) {
      logWarn("Failed to write the notes to the archive (non-critical)", error);
    }
  }

  /**
   * TB-4 — save the page-check answers as metadata/page-checks.json, beside the notes file. The text comes
   * from MathPixPageCheck.savedText(): the answers when the trial is on and there is at least one, otherwise
   * the file the restored ZIP carried, exactly as it was read; null when there is nothing, and then nothing
   * is written, so a session without answers builds the same archive, entry for entry, as before. Never read
   * by any export. Non-critical: a failure is logged and the archive is still made. Never throws.
   *
   * @param {JSZip} zip - The archive under construction
   * @returns {void}
   */
  addPageChecksToArchive(zip) {
    try {
      const pageCheck = window.MathPixPageCheck;
      if (!pageCheck || typeof pageCheck.savedText !== "function") return;
      const text = pageCheck.savedText();
      if (typeof text !== "string" || text === "") return;
      zip.file(pageCheck.SAVED_PATH, text);
      logDebug("Page-check answers written to metadata/page-checks.json");
    } catch (error) {
      logWarn("Failed to write the page-check answers to the archive (non-critical)", error);
    }
  }

  /**
   * LT-2c-2 — save the stored line ties as metadata/line-ties.json, beside the page-check file. The text comes from
   * MathPixLineTieStore.savedText(): the held ties as JSON, otherwise the file the restored ZIP carried exactly as
   * it was read; null when there is nothing, and then nothing is written, so a session without ties builds the same
   * archive, entry for entry, as before. Never read by any export. Non-critical: a failure is logged and the archive
   * is still made. Never throws.
   *
   * @param {JSZip} zip - The archive under construction
   * @returns {void}
   */
  addLineTiesToArchive(zip) {
    try {
      const store = window.MathPixLineTieStore;
      if (!store || typeof store.savedText !== "function") return;
      const text = store.savedText();
      if (typeof text !== "string" || text === "") return;
      zip.file(store.SAVED_PATH, text);
      logDebug("Line ties written to metadata/line-ties.json");
    } catch (error) {
      logWarn("Failed to write the line ties to the archive (non-critical)", error);
    }
  }

  /**
   * S6-1b — build the session archive and stop: everything createArchive did up
   * to and including generateAsync and the DL-1 picture report. It does not
   * trigger a download and raises no tail toast. (The image-block error toasts
   * and the Document Health Check dialog stay here exactly as they were.)
   * S6-1d: {interactive: false} skips the Health Check dialog, proceeds as
   * "continue", and returns the dialog's findings as `health` (null when the
   * check would not have fired). Default unchanged.
   * LT-11: {sessionStores: false} leaves out the notes, practice quiz,
   * page-check answers and line ties. They belong to the open Resume session,
   * so the Convert callers pass it: their document is another one.
   * @param {Object} data - Real data from controller
   * @param {{interactive?: boolean, sessionStores?: boolean}} [options]
   * @returns {Promise<{blob: Blob, filename: string, report: Object, health: ?Object, entries: string[], imageCount: number}|null>}
   *   null when the person cancels at the Document Health Check
   */
  async buildArchive(data, { interactive = true, sessionStores = true } = {}) {
    logInfo("Creating archive with real data...");
    let health = null;

    // Phase H.1: Store references for use in generateMetadata
    // These are needed because generateMetadata is called from collectDataFiles
    // which doesn't have direct access to the original data object
    this.currentLinesData = data.linesData || null;
    this.currentDebugData = data.debugData || null;

    try {
      const zip = new JSZip();

      // Create folders
      const sourceFolder = zip.folder(this.config.DIRECTORIES.SOURCE);
      const resultsFolder = zip.folder(this.config.DIRECTORIES.RESULTS);
      const dataFolder = zip.folder(this.config.DIRECTORIES.DATA);
      const editsFolder = zip.folder(this.config.DIRECTORIES.EDITS);
      const convertedFolder = zip.folder(this.config.DIRECTORIES.CONVERTED);
      const historyFolder = zip.folder(this.config.DIRECTORIES.HISTORY);

      // Stage 8 (Q2): snapshot the document context at the save click —
      // written immediately after folder creation, before any awaited or
      // conditional step, so a document-boundary reset cannot race the save.
      // LT-25: a Convert mode archive carries the Convert document's settings.
      this.addContextToArchive(
        zip,
        sessionStores ? undefined : window.MathPixContextManager?.COPIES?.CONVERT,
      );

      // LT-11: these four are the open Resume session's; a Convert mode archive leaves them out.
      if (sessionStores) {
        // QZ-11: the practice quiz, when one is held for the open session.
        this.addQuizToArchive(zip);

        // NS-1: the notes saved beside the text, when the open session holds any.
        this.addNotesToArchive(zip);

        // TB-4: the page-check answers, when there are any (or when the ZIP carried a file to keep).
        this.addPageChecksToArchive(zip);

        // LT-2c-2: the stored line ties, when there are any (or when the ZIP carried a file to keep).
        this.addLineTiesToArchive(zip);
      }

      // Collect source files (Phase 2)
      const sourceResult = await this.collectSourceFiles(
        data.sourceState,
        sourceFolder,
      );
      logInfo("Source collection result:", sourceResult);

      // Collect result files (Phase 3)
      // Phase 5.5: Use formats (from data.formats) instead of response
      // Phase 5.5 Step 2.1: Pass sourceResult for filename generation
      const resultsResult = await this.collectResultFiles(
        data.formats || data.response, // Use formats if available, fallback to response
        resultsFolder,
        sourceResult, // Pass source result for base filename extraction
      );
      logInfo("Results collection result:", resultsResult);

      // Phase 8.3.1: Carry forward existing edits from resumed ZIP
      // These preserve the edit history across multiple resume sessions
      let existingEditsCount = 0;
      if (data.existingEdits && data.existingEdits.length > 0) {
        for (const edit of data.existingEdits) {
          if (edit.filename && edit.content) {
            editsFolder.file(edit.filename, edit.content);
            existingEditsCount++;
            logDebug(`Carried forward existing edit: ${edit.filename}`);
          }
        }
        logInfo(`Carried forward ${existingEditsCount} existing edits`);
      }

      // Collect NEW MMD edits from current session (if any)
      const editsResult = this.collectMMDEdits(editsFolder);

      // Phase 8.4: Include manually saved MMD versions
      let savedVersionsCount = 0;
      if (data.savedMMDVersions && data.savedMMDVersions.length > 0) {
        // Build list of all files already in edits folder
        const existingFilenames = new Set();

        // Add carried forward edits
        if (data.existingEdits) {
          data.existingEdits.forEach((edit) => {
            if (edit.filename) existingFilenames.add(edit.filename);
          });
        }

        // Add current edit filename
        if (editsResult.filename) {
          existingFilenames.add(editsResult.filename);
        }

        for (const savedVersion of data.savedMMDVersions) {
          if (savedVersion.filename && savedVersion.content) {
            // Check if filename already exists
            if (existingFilenames.has(savedVersion.filename)) {
              logDebug(
                `Skipping saved version (filename exists): ${savedVersion.filename}`,
              );
              continue;
            }

            // Note: We no longer skip saved versions based on content matching current edit.
            // Users explicitly save versions as deliberate checkpoints, even if content
            // hasn't changed since. The filename deduplication above is sufficient.
            //
            // Previously this checked: savedVersion.content === persistence.session.current
            // But this incorrectly skipped intentional save points.

            editsFolder.file(savedVersion.filename, savedVersion.content);
            existingFilenames.add(savedVersion.filename);
            savedVersionsCount++;
            logDebug(`Added saved MMD version: ${savedVersion.filename}`);
          }
        }
        logInfo(
          `Added ${savedVersionsCount} manually saved MMD versions to edits folder`,
        );
      }
      // Combine counts for reporting
      editsResult.existingEditsCarriedForward = existingEditsCount;
      editsResult.savedVersionsIncluded = savedVersionsCount;
      editsResult.totalEditsInArchive =
        existingEditsCount +
        (editsResult.hasEdits ? 1 : 0) +
        savedVersionsCount;
      logInfo("Edits collection result:", editsResult);

      // Collect localStorage version history
      const sourceFileName =
        data.sourceState?.file?.name || editsResult.sourceFileName || "unknown";
      const historyResult = this.collectVersionHistory(
        historyFolder,
        sourceFileName,
      );
      logInfo("History collection result:", historyResult);

      // Phase 6.2: Collect converted files if any
      const convertedResult = this.collectConvertedFiles(convertedFolder);
      logInfo("Converted collection result:", convertedResult);

      // Phase 3.2: Add lines.json for confidence visualisation (PDF only)
      if (data.linesData && data.linesData.pages) {
        const linesContent = JSON.stringify(data.linesData, null, 2);
        dataFolder.file("lines.json", linesContent);
        logInfo("Lines data added to archive", {
          pageCount: data.linesData.pages.length,
          size: linesContent.length,
        });
      }

      // Collect data files (Phase 4)
      // Phase 5.5: Use rawResponse for metadata
      const collectionData = {
        sourceResult,
        resultsResult,
        response: data.response, // This is now rawResponse
        request: data.request,
        debugData: data.debugData,
      };
      const dataResult = await this.collectDataFiles(
        collectionData,
        dataFolder,
      );
      logInfo("Data collection result:", dataResult);

      // Phase 8 (Conv AE): Include AI enhancement in ZIP
      try {
        const aiController = window.getMathPixController?.();
        const aiRenderer = aiController?.pdfResultRenderer;
        if (aiRenderer?._aiEnhancementMetadata) {
          // Add metadata to /metadata folder
          const metadataFolder = zip.folder("metadata");
          metadataFolder.file(
            "ai-enhancement.json",
            JSON.stringify(aiRenderer._aiEnhancementMetadata, null, 2),
          );
          logInfo("✓ AI enhancement metadata added to ZIP");

          // Add enhanced MMD to /edits folder (session restorer picks this up)
          const enhancedContent =
            aiRenderer._enhancedMMD || aiRenderer.currentResults?.mmd;
          if (enhancedContent) {
            const now = new Date();
            const pad = (n) => String(n).padStart(2, "0");
            const timestamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}-${pad(now.getMinutes())}`;
            const baseName = this.extractBaseNameFromSource(data.sourceState);
            const enhancedFilename = baseName
              ? `${baseName}-ai-enhanced-${timestamp}.mmd`
              : `ai-enhanced-${timestamp}.mmd`;

            editsFolder.file(enhancedFilename, enhancedContent);
            logInfo(
              "✓ AI-enhanced MMD added to edits folder:",
              enhancedFilename,
            );
          }
        }
      } catch (aiMetaError) {
        logWarn("Failed to add AI enhancement data to ZIP:", aiMetaError);
      }

      // Phase 8H.2 / 8E: Image packaging for ZIP
      // Two modes:
      //   1. Resume mode — live registry passed from session restorer (has blobs already)
      //   2. Fresh mode  — build registry from MMD and download from CDN
      let imageDownloadResult = null;
      // F-L Phase 2 — effective registry + filenameMap hoisted to outer scope so
      // the post-image-block Document Health Check can verify that every
      // registry entry with content (blob || dataUri) actually landed in the
      // ZIP at /images/<filename>. Both branches assign these after building
      // their state; the chemistry replacement block updates filename entries
      // in-place, so the map points at the rendered PNG by check time.
      let effectiveImageRegistry = null;
      let effectiveFilenameMap = null;
      // DL-1 — every picture the archive was planned to hold and does not.
      // Each failure path pushes { id, filename, reason }; the ONE tail line
      // and the report below read this, so no path raises a line of its own.
      const missingPictures = [];
      let plannedPictureCount = 0;
      try {
        if (
          data.imageRegistry &&
          typeof data.imageRegistry.getAllImages === "function"
        ) {
          // ================================================================
          // RESUME MODE: Package images from live session-restorer registry.
          // Blobs are already attached (from ZIP extraction, user swaps, or
          // user adds). Deleted images are already removed from the registry.
          // No CDN download required.
          // ================================================================
          logInfo("Resume mode: packaging images from live registry");

          const liveRegistry = data.imageRegistry;
          const allImages = liveRegistry.getAllImages();
          const imageCount = allImages.length;

          if (imageCount > 0) {
            // F-L Phase 2 — capture for post-block Health Check.
            effectiveImageRegistry = liveRegistry;
            const docBaseName =
              this.extractBaseNameFromSource(data.sourceState) || "document";
            const imagesFolder = zip.folder("images");
            const existingFilenameMap = data.imageFilenameMap || {};
            const newFilenameMap = {};
            const addedFiles = new Set();
            let succeeded = 0;
            let failed = 0;

            // Counter for generating filenames for user-added images.
            // Start after the highest-numbered existing image to avoid clashes.
            let addedImageCounter = Object.keys(existingFilenameMap).length + 1;

            for (const img of allImages) {
              // ----------------------------------------------------------
              // 1. Determine filename
              // ----------------------------------------------------------
              let filename = null;
              const existingEntry = existingFilenameMap[img.id];

              if (existingEntry?.filename) {
                // Known image (OCR original or swapped) — keep existing slot.
                // If the user swapped it, the file content is different but the
                // "slot" in the document is the same, so same filename is fine.
                filename = existingEntry.filename;
              }

              if (!filename) {
                // User-added image or missing map entry — generate filename
                const ext =
                  img.mimeType === "image/png"
                    ? ".png"
                    : img.mimeType === "image/webp"
                      ? ".webp"
                      : ".jpg";
                filename = `${docBaseName}-image-${addedImageCounter}${ext}`;
                addedImageCounter++;
              }

              // ----------------------------------------------------------
              // 2. Get blob and add to ZIP
              // ----------------------------------------------------------
              let addedToZip = false;

              if (img.blob && img.blob instanceof Blob && img.blob.size > 0) {
                // Primary path: blob is attached to registry entry
                if (!addedFiles.has(filename)) {
                  imagesFolder.file(filename, img.blob);
                  addedFiles.add(filename);
                  addedToZip = true;
                  succeeded++;
                  logDebug(
                    `Added to ZIP /images/: ${filename} (${img.blob.size} bytes, status: ${img.status})`,
                  );
                }
              } else if (img.dataUri) {
                // Fallback: convert data URI to blob (user-added images may
                // have had their blob revoked but dataUri preserved)
                try {
                  const fallbackBlob = await this.base64ToBlob(
                    img.dataUri,
                    img.mimeType || "image/jpeg",
                  );
                  if (!addedFiles.has(filename)) {
                    imagesFolder.file(filename, fallbackBlob);
                    addedFiles.add(filename);
                    addedToZip = true;
                    succeeded++;
                    logDebug(
                      `Added to ZIP /images/ (from dataUri): ${filename}`,
                    );
                  }
                } catch (convError) {
                  logWarn(
                    `Failed to convert dataUri for ${img.id}: ${convError.message}`,
                  );
                  failed++;
                  missingPictures.push({
                    id: img.id,
                    filename,
                    reason: `could not read the picture data: ${convError.message}`,
                  });
                }
              } else {
                logWarn(
                  `No blob or dataUri for image ${img.id} (status: ${img.status}) — skipping`,
                );
                failed++;
                missingPictures.push({
                  id: img.id,
                  filename,
                  reason: "no picture data held",
                });
              }

              // ----------------------------------------------------------
              // 3. Record in filenameMap
              // ----------------------------------------------------------
              newFilenameMap[img.id] = {
                filename,
                url: img.originalUrl,
                downloaded: addedToZip,
                status: img.status,
              };
            }

            logInfo(
              `Resume image packaging: ${succeeded}/${imageCount} images added to ZIP`,
            );

            // ============================================================
            // Phase 7C-7: Chemistry replacement in RESUME mode.
            //
            // The fresh-mode Phase 6G branch below handles chemistry for
            // newly-processed documents, but resume mode never enters
            // that branch — it takes its own live-registry path. Without
            // this block, resume-mode ZIP downloads carry whatever images
            // were originally in the ZIP, ignore per-image renderOptions
            // set via the chemistry panel, and never write the manifest.
            //
            // We use `data.formats.mmd` (the original MMD with CDN URLs,
            // not the blob-rewritten preview content) so matching against
            // `img.originalUrl` in the registry works the same way the
            // fresh-mode branch does.
            // ============================================================
            if (
              typeof window.MathPixChemistryUtils?.renderStructureToBlob ===
              "function"
            ) {
              try {
                const originalMmd = data.formats?.mmd || "";
                const includeGfxRegex =
                  /\\includegraphics\s*\[alt=\{[^}]*<smiles[^>]*>(.*?)<\/smiles>[^}]*\}[^\]]*\]\s*\{([^}]+)\}/g;
                const urlToSmiles = new Map();
                let chemMatch;
                while (
                  (chemMatch = includeGfxRegex.exec(originalMmd)) !== null
                ) {
                  const smilesNotation = chemMatch[1];
                  const imgUrl = chemMatch[2].trim();
                  if (smilesNotation && imgUrl) {
                    urlToSmiles.set(imgUrl, smilesNotation);
                  }
                }
                // Mathpix also emits chemistry images in markdown-image form
                // (![<smiles>X</smiles>](URL)) for some PDFs (typically Word-
                // derived). Capture those alongside the LaTeX form so neither
                // path silently no-ops.
                const mdGfxRegex =
                  /!\[<smiles[^>]*>(.*?)<\/smiles>\]\(([^)]+)\)/g;
                while ((chemMatch = mdGfxRegex.exec(originalMmd)) !== null) {
                  const smilesNotation = chemMatch[1];
                  const imgUrl = chemMatch[2].trim();
                  if (smilesNotation && imgUrl) {
                    urlToSmiles.set(imgUrl, smilesNotation);
                  }
                }

                logInfo(
                  `Phase 7C-7 resume: ${urlToSmiles.size} chemistry image(s) found in original MMD`,
                );

                if (urlToSmiles.size > 0) {
                  // Pull per-image overrides from the result renderer
                  const ctrl =
                    typeof window.getMathPixController === "function"
                      ? window.getMathPixController()
                      : null;
                  const chemistryData = Array.isArray(
                    ctrl?.resultRenderer?._chemistryData,
                  )
                    ? ctrl.resultRenderer._chemistryData
                    : [];

                  const smilesToRenderOptions = new Map();
                  const smilesToRenderPreset = new Map();
                  for (const entry of chemistryData) {
                    if (
                      entry?.notation &&
                      entry?.renderOptions &&
                      typeof entry.renderOptions === "object" &&
                      Object.keys(entry.renderOptions).length > 0 &&
                      !smilesToRenderOptions.has(entry.notation)
                    ) {
                      smilesToRenderOptions.set(
                        entry.notation,
                        entry.renderOptions,
                      );
                      if (entry.renderPresetName) {
                        smilesToRenderPreset.set(
                          entry.notation,
                          entry.renderPresetName,
                        );
                      }
                    }
                  }

                  logInfo(
                    `Phase 7C-7 resume: ${smilesToRenderOptions.size} per-image override(s) in _chemistryData`,
                  );

                  const originalsFolder = zip.folder("images/originals");
                  const perImageOverrideRecords = [];
                  let replacedCount = 0;

                  // Lane C C-P2b export host: generate chemistry descriptions into the live
                  // registry before the archive serialises it. Keying and PubChem reuse are
                  // the writer's own; this host only supplies the registry, the pristine MMD,
                  // and the chemistry data. No reconcile on this path, so the write is clean.
                  try {
                    const chemWriter = window.MathPixChemistryRegistryWriter;
                    if (
                      chemWriter &&
                      typeof chemWriter.writeChemistryDescriptions === "function"
                    ) {
                      // No workingMmd here, by design. The reload-protection content gate exists to
                      // recover a human edit whose provenance stamp was reset to null by a
                      // buildFromMMD rebuild after a localStorage reload — which only happens on the
                      // manager-open path. On export the edit lives in liveRegistry with its source
                      // intact and is carried by toJSON() into the ZIP, so the source gate freezes it
                      // before any slot is read. Passing originalMmd (pristine, raw <smiles>) would
                      // classify every field as refresh anyway — harmless but misleading.
                      const chemResult =
                        await chemWriter.writeChemistryDescriptions({
                          registry: liveRegistry,
                          pristineMmd: originalMmd,
                          chemistryData,
                        });
                      const chemWritten = Array.isArray(chemResult?.results)
                        ? chemResult.results.filter(
                            (r) =>
                              r.altWritten || r.longWritten || r.textWritten,
                          ).length
                        : 0;
                      logInfo(
                        `Lane C export-host: chemistry descriptions generated for ${chemResult?.total ?? 0} image(s), ${chemWritten} wrote a field`,
                      );
                    }
                  } catch (chemErr) {
                    logError(
                      "Lane C export-host chemistry generation failed",
                      chemErr,
                    );
                  }

                  for (const img of allImages) {
                    const smiles = urlToSmiles.get(img.originalUrl);
                    if (!smiles) continue;

                    const mapEntry = newFilenameMap[img.id];
                    if (!mapEntry || !mapEntry.downloaded) continue;

                    const perImageOptions =
                      smilesToRenderOptions.get(smiles) || null;

                    // Phase 7C-7: retry once on a null return. SmilesDrawer
                    // has an intermittent "canvas appears blank" race on
                    // back-to-back renders sharing the same hidden canvas —
                    // a short async gap is enough for the next call to succeed.
                    let renderedBlob =
                      await window.MathPixChemistryUtils.renderStructureToBlob(
                        smiles,
                        { perImageOptions },
                      );

                    if (!renderedBlob) {
                      logWarn(
                        `Phase 7C-7 resume: first render returned null for "${smiles.substring(0, 30)}..." — retrying`,
                      );
                      await new Promise((resolve) => setTimeout(resolve, 50));
                      renderedBlob =
                        await window.MathPixChemistryUtils.renderStructureToBlob(
                          smiles,
                          { perImageOptions },
                        );
                    }

                    if (!renderedBlob) {
                      logWarn(
                        `Phase 7C-7 resume: render still failed after retry for "${smiles.substring(0, 30)}..." — keeping registry image`,
                      );
                      continue;
                    }

                    // Move the registry image to /images/originals/
                    const origFilename = mapEntry.filename;
                    const baseName = origFilename.replace(/\.[^/.]+$/, "");
                    const origExt =
                      origFilename.match(/\.[^/.]+$/)?.[0] || ".jpg";

                    if (img.blob) {
                      originalsFolder.file(
                        `${baseName}-original${origExt}`,
                        img.blob,
                      );
                    }

                    // Replace with rendered PNG
                    const renderedFilename = `${baseName}.png`;
                    imagesFolder.file(renderedFilename, renderedBlob);
                    if (origFilename !== renderedFilename) {
                      zip.remove(`images/${origFilename}`);
                    }

                    mapEntry.filename = renderedFilename;
                    mapEntry.replacedBy = "smiles-render";
                    mapEntry.replacedAt = Date.now();
                    mapEntry.smilesSource = smiles;
                    mapEntry.originalFilename = origFilename;

                    replacedCount++;
                    if (perImageOptions) {
                      const record = {
                        smiles,
                        filename: renderedFilename,
                        options: { ...perImageOptions },
                      };
                      const presetName = smilesToRenderPreset.get(smiles);
                      if (presetName) record.preset = presetName;
                      perImageOverrideRecords.push(record);
                    }

                    logInfo(
                      `Phase 7C-7 resume: ✓ replaced ${origFilename} → ${renderedFilename} (${renderedBlob.size} bytes)` +
                        (perImageOptions ? " [per-image]" : ""),
                    );
                  }

                  if (replacedCount > 0) {
                    logInfo(
                      `Phase 7C-7 resume: replaced ${replacedCount} chemistry image(s) ` +
                        `(${perImageOverrideRecords.length} with per-image overrides)`,
                    );

                    // Write chemistry-settings.json manifest
                    try {
                      const utils = window.MathPixChemistryUtils;
                      const activePreset = utils.getActivePreset();
                      const customOptions =
                        activePreset === "custom"
                          ? utils.getCustomOptions()
                          : null;

                      const manifest = {
                        schemaVersion: 1,
                        exportedAt: new Date().toISOString(),
                        globalPreset: activePreset,
                        customOptions,
                        perImageOverrides: perImageOverrideRecords,
                        renderedCount: replacedCount,
                        perImageCount: perImageOverrideRecords.length,
                      };

                      zip.file(
                        "data/chemistry-settings.json",
                        JSON.stringify(manifest, null, 2),
                      );
                      logInfo(
                        `Phase 7C-7 resume: data/chemistry-settings.json written ` +
                          `(preset=${activePreset}, perImage=${perImageOverrideRecords.length})`,
                      );
                    } catch (manifestError) {
                      logWarn(
                        "Phase 7C-7 resume: failed to write chemistry-settings.json (non-critical)",
                        manifestError,
                      );
                    }
                  } else {
                    logWarn(
                      "Phase 7C-7 resume: no chemistry images were replaced. " +
                        "Check whether img.originalUrl matches keys in the original MMD.",
                    );
                  }
                }
              } catch (chemErr) {
                logWarn(
                  "Phase 7C-7 resume: chemistry replacement failed (non-critical)",
                  chemErr,
                );
              }
            }

            // F-L Phase 2 — capture filenameMap for the Health Check.
            // Phase 7C-7 chemistry replacement (above) updates mapEntry
            // filename in place where applicable.
            effectiveFilenameMap = newFilenameMap;
            plannedPictureCount = imageCount;

            // DL-1 — the per-image loss summary that stood here raised a
            // second line beside the tail toast (rule C10). The failures are
            // in missingPictures and the tail line carries them.

            // Write registry JSON to /metadata/
            const registryJson = liveRegistry.toJSON();
            registryJson.filenameMap = newFilenameMap;
            registryJson.downloadSummary = {
              total: imageCount,
              succeeded,
              failed,
              missing: missingPictures.map((m) => m.filename),
              source: "session-restorer",
              packagedAt: new Date().toISOString(),
            };

            const metadataFolder = zip.folder("metadata");
            metadataFolder.file(
              "image-registry.json",
              JSON.stringify(registryJson, null, 2),
            );
            logInfo("✓ Live image registry JSON added to ZIP /metadata/");
          } else {
            // SC1 — legitimate zero-image resume case.
            logDebug("Live registry has no images — skipping image step");
          }
        } else if (
          typeof window.MathPixImageRegistry === "function" &&
          typeof window.MathPixImageDownloader === "function"
        ) {
          // ================================================================
          // FRESH MODE: Build registry from MMD and download from CDN.
          // This is the original Phase 8E (Conv AG) path, used when creating
          // a ZIP from a fresh MathPix processing session (not a resume).
          // ================================================================
          const aiController = window.getMathPixController?.();
          const pdfRenderer = aiController?.pdfResultRenderer;
          const mmdContent =
            pdfRenderer?.currentResults?.mmd ||
            document.querySelector("#mathpix-pdf-content-mmd")?.textContent;

          if (mmdContent && mmdContent.length > 0) {
            const imageRegistry = new window.MathPixImageRegistry();
            // F-L Phase 2 primary fix — buildFromMMD returns {added, removed},
            // not a number. The pre-fix code (`const imageCount = buildFromMMD(...)`
            // then `if (imageCount > 0)`) treated the object as a number, NaN-coerced
            // it for >, and gated SC4 permanently — every document with images
            // silently fell through, skipping both /images/ packaging and the
            // metadata write inside this branch. Reading the count from
            // getAllImages() decouples the call site from buildFromMMD's return
            // shape, which is itself the class of bug that caused this regression.
            imageRegistry.buildFromMMD(mmdContent);
            const imageCount = imageRegistry.getAllImages().length;

            if (imageCount > 0) {
              // F-L Phase 2 — capture the registry for the post-block Health Check.
              effectiveImageRegistry = imageRegistry;
              const docBaseName =
                this.extractBaseNameFromSource(data.sourceState) || "document";
              imageRegistry.setDocumentId(docBaseName);

              logInfo(`Image registry built: ${imageCount} images detected`);

              const imageDownloader = new window.MathPixImageDownloader();

              // Strategy 1 (preferred): Fetch via MathPix API mmd.zip
              // This bypasses CDN CORS restrictions entirely
              const pdfId = aiController?.pdfProcessor?.currentPdfId;
              // Read credentials from the API client (not DOM inputs, which may be
              // overwritten by OpenRouter credentials during the session)
              const appId = aiController?.apiClient?.appId;
              const appKey = aiController?.apiClient?.apiKey;
              // Results are only queryable from the region that processed them,
              // so the live endpoint travels with the credentials.
              const apiBase = aiController?.apiClient?.apiBase;

              if (pdfId && appId && appKey && apiBase) {
                logInfo(`Using mmd.zip strategy (pdf_id: ${pdfId})`, { apiBase });
                imageDownloadResult = await imageDownloader.downloadFromMmdZip(
                  imageRegistry,
                  pdfId,
                  { appId, appKey, apiBase },
                  docBaseName,
                );
              } else {
                // Strategy 2 (fallback): Direct CDN download
                logInfo(
                  "mmd.zip prerequisites missing, falling back to CDN download",
                );
                logDebug("Missing:", {
                  pdfId: !!pdfId,
                  appId: !!appId,
                  appKey: !!appKey,
                  apiBase: !!apiBase,
                });
                imageDownloadResult = await imageDownloader.downloadAll(
                  imageRegistry,
                  docBaseName,
                );
              }

              logInfo("Image download result:", {
                total: imageDownloadResult.total,
                succeeded: imageDownloadResult.succeeded,
                failed: imageDownloadResult.failed,
                elapsedMs: imageDownloadResult.elapsedMs,
              });

              // Add downloaded images to /images/ folder in ZIP
              if (imageDownloadResult.succeeded > 0) {
                const imagesFolder = zip.folder("images");
                const addedFiles = new Set();

                const allImages = imageRegistry.getAllImages();
                for (const img of allImages) {
                  const mapEntry = imageDownloadResult.filenameMap[img.id];
                  if (!mapEntry || !mapEntry.downloaded) continue;
                  if (addedFiles.has(mapEntry.filename)) continue;

                  if (img.status === "downloaded" && img.blob) {
                    imagesFolder.file(mapEntry.filename, img.blob);
                    addedFiles.add(mapEntry.filename);
                    logDebug(`Added to ZIP /images/: ${mapEntry.filename}`);
                  }
                }

                logInfo(
                  `Added ${addedFiles.size} image files to ZIP /images/ folder`,
                );

                // ============================================================
                // Phase 6G: Replace chemistry images with SmilesDrawer renders
                // ============================================================
                if (
                  typeof window.MathPixChemistryUtils?.renderStructureToBlob ===
                  "function"
                ) {
                  try {
                    // Phase 7C-7: in resume mode the live MMD content can
                    // contain blob: URLs (the MMD editor bakes the preview
                    // rewrite into its textarea). Reverse those back to the
                    // original CDN URLs before extraction so the regex keys
                    // match `img.originalUrl` in the image registry lookup
                    // below — otherwise no replacements happen and the
                    // manifest is never written.
                    const mmdPreview =
                      typeof window.getMathPixMMDPreview === "function"
                        ? window.getMathPixMMDPreview()
                        : null;
                    const normalisedMmd =
                      mmdPreview &&
                      typeof mmdPreview.getMMDWithOriginalChemistryUrls ===
                        "function"
                        ? mmdPreview.getMMDWithOriginalChemistryUrls(mmdContent)
                        : mmdContent;

                    // Build a map of CDN URL → SMILES notation from the MMD
                    const chemUrlToSmiles = new Map();
                    const includeGfxRegex =
                      /\\includegraphics\s*\[alt=\{[^}]*<smiles[^>]*>(.*?)<\/smiles>[^}]*\}[^\]]*\]\s*\{([^}]+)\}/g;
                    let chemMatch;
                    while (
                      (chemMatch = includeGfxRegex.exec(normalisedMmd)) !== null
                    ) {
                      const smilesNotation = chemMatch[1];
                      const cdnUrl = chemMatch[2].trim();
                      if (smilesNotation && cdnUrl) {
                        chemUrlToSmiles.set(cdnUrl, smilesNotation);
                      }
                    }
                    // Mathpix also emits chemistry images in markdown-image
                    // form (![<smiles>X</smiles>](URL)) for some PDFs
                    // (typically Word-derived). Capture those alongside the
                    // LaTeX form so neither path silently no-ops.
                    const mdGfxRegex =
                      /!\[<smiles[^>]*>(.*?)<\/smiles>\]\(([^)]+)\)/g;
                    while (
                      (chemMatch = mdGfxRegex.exec(normalisedMmd)) !== null
                    ) {
                      const smilesNotation = chemMatch[1];
                      const cdnUrl = chemMatch[2].trim();
                      if (smilesNotation && cdnUrl) {
                        chemUrlToSmiles.set(cdnUrl, smilesNotation);
                      }
                    }

                    if (chemUrlToSmiles.size > 0) {
                      logInfo(
                        `Phase 6G: Found ${chemUrlToSmiles.size} chemistry image(s) to replace`,
                      );

                      const originalsFolder = zip.folder("images/originals");
                      let replacedCount = 0;
                      let chemIndex = 0;
                      const chemTotal = chemUrlToSmiles.size;

                      // Phase 7C-5: read per-image overrides from the result
                      // renderer. Both image and PDF flows store chemistry data
                      // on controller.resultRenderer (PDF delegates to it).
                      // Access via window.getMathPixController() — the other
                      // window.mathPixController globals are not defined.
                      const ctrl =
                        typeof window.getMathPixController === "function"
                          ? window.getMathPixController()
                          : null;
                      const chemistryData = Array.isArray(
                        ctrl?.resultRenderer?._chemistryData,
                      )
                        ? ctrl.resultRenderer._chemistryData
                        : [];
                      logDebug("Phase 7C-5: chemistry data lookup", {
                        entries: chemistryData.length,
                        withRenderOptions: chemistryData.filter(
                          (e) =>
                            e?.renderOptions &&
                            Object.keys(e.renderOptions).length > 0,
                        ).length,
                      });
                      const smilesToRenderOptions = new Map();
                      const smilesToRenderPreset = new Map();
                      for (const entry of chemistryData) {
                        if (
                          entry?.notation &&
                          entry.renderOptions &&
                          typeof entry.renderOptions === "object" &&
                          Object.keys(entry.renderOptions).length > 0
                        ) {
                          if (!smilesToRenderOptions.has(entry.notation)) {
                            smilesToRenderOptions.set(entry.notation, {
                              ...entry.renderOptions,
                            });
                            if (entry.renderPresetName) {
                              smilesToRenderPreset.set(
                                entry.notation,
                                entry.renderPresetName,
                              );
                            }
                          }
                        }
                      }
                      const perImageOverrideRecords = [];

                      // Match registry images to chemistry data by URL
                      // (reuse allImages from the image-adding loop above)
                      const chemFilenameMap = imageDownloadResult.filenameMap;

                      for (const img of allImages) {
                        const mapEntry = chemFilenameMap[img.id];
                        if (!mapEntry || !mapEntry.downloaded) continue;

                        const smiles = chemUrlToSmiles.get(img.originalUrl);
                        if (!smiles) continue;

                        chemIndex++;
                        const perImageOptions =
                          smilesToRenderOptions.get(smiles) || null;
                        logInfo(
                          `Rendering chemistry structure ${chemIndex} of ${chemTotal}` +
                            (perImageOptions ? " (per-image)" : ""),
                        );

                        const renderedBlob =
                          await window.MathPixChemistryUtils.renderStructureToBlob(
                            smiles,
                            { perImageOptions },
                          );

                        if (!renderedBlob) {
                          logWarn(
                            `Phase 6G: Render failed for "${smiles.substring(0, 30)}..." — keeping CDN crop`,
                          );
                          continue;
                        }

                        // Move original CDN image to /images/originals/
                        const origFilename = mapEntry.filename;
                        const baseName = origFilename.replace(/\.[^/.]+$/, "");
                        const origExt =
                          origFilename.match(/\.[^/.]+$/)?.[0] || ".jpg";

                        // Copy original blob to /images/originals/
                        if (img.blob) {
                          originalsFolder.file(
                            `${baseName}-original${origExt}`,
                            img.blob,
                          );
                        }

                        // Replace with rendered PNG in /images/
                        const renderedFilename = `${baseName}.png`;
                        imagesFolder.file(renderedFilename, renderedBlob);

                        // Remove original file from /images/ if extension changed
                        if (origFilename !== renderedFilename) {
                          zip.remove(`images/${origFilename}`);
                        }

                        // Update filenameMap entry
                        mapEntry.filename = renderedFilename;
                        mapEntry.replacedBy = "smiles-render";
                        mapEntry.replacedAt = Date.now();
                        mapEntry.smilesSource = smiles;
                        mapEntry.originalFilename = origFilename;

                        replacedCount++;
                        if (perImageOptions) {
                          const presetName =
                            smilesToRenderPreset.get(smiles) || null;
                          const record = {
                            smiles,
                            filename: renderedFilename,
                            options: { ...perImageOptions },
                          };
                          if (presetName) record.preset = presetName;
                          perImageOverrideRecords.push(record);
                        }
                        logInfo(
                          `✓ Replaced ${origFilename} → ${renderedFilename} (${renderedBlob.size} bytes)`,
                        );
                      }

                      if (replacedCount > 0) {
                        logInfo(
                          `Phase 6G/7C-5: Replaced ${replacedCount} chemistry image(s) ` +
                            `(${perImageOverrideRecords.length} with per-image overrides)`,
                        );

                        // Phase 7C-5: write chemistry-settings.json manifest
                        if (window.MathPixChemistryUtils?.getActivePreset) {
                          try {
                            const utils = window.MathPixChemistryUtils;
                            const activePreset = utils.getActivePreset();
                            const customOptions =
                              activePreset === "custom"
                                ? utils.getCustomOptions()
                                : null;

                            const manifest = {
                              schemaVersion: 1,
                              exportedAt: new Date().toISOString(),
                              globalPreset: activePreset,
                              customOptions,
                              perImageOverrides: perImageOverrideRecords,
                              renderedCount: replacedCount,
                              perImageCount: perImageOverrideRecords.length,
                            };

                            zip.file(
                              "data/chemistry-settings.json",
                              JSON.stringify(manifest, null, 2),
                            );
                            logInfo(
                              `Phase 7C-5: data/chemistry-settings.json written ` +
                                `(preset=${activePreset}, perImage=${perImageOverrideRecords.length})`,
                            );
                          } catch (manifestError) {
                            logWarn(
                              "Phase 7C-5: failed to write chemistry-settings.json (non-critical)",
                              manifestError,
                            );
                          }
                        }
                      } else {
                        logDebug(
                          "Phase 6G: No chemistry images were replaced (no successful renders)",
                        );
                      }
                    } else {
                      logDebug(
                        "Phase 6G: No chemistry \\includegraphics found in MMD",
                      );
                    }
                  } catch (chemRenderError) {
                    logWarn(
                      "Phase 6G: Chemistry image replacement failed (non-critical):",
                      chemRenderError,
                    );
                  }
                }
              }

              // F-L Phase 2 — capture filenameMap for the Health Check. Note
              // that Phase 6G chemistry replacement (above) has already updated
              // mapEntry.filename in place where applicable, so this reference
              // points at the post-replacement filenames.
              effectiveFilenameMap = imageDownloadResult.filenameMap;
              plannedPictureCount = imageCount;

              // DL-1 — count by PICTURE (registry entry), not by unique URL:
              // a picture whose fetch failed has no downloaded flag in the map.
              for (const img of imageRegistry.getAllImages()) {
                const mapEntry = imageDownloadResult.filenameMap[img.id];
                if (mapEntry && mapEntry.downloaded) continue;
                missingPictures.push({
                  id: img.id,
                  filename: mapEntry?.filename || `${docBaseName}-${img.id}`,
                  reason: "the picture could not be fetched",
                });
              }

              // F-L Phase 2 — SC6: log loud when downloads partially or fully
              // failed. DL-1: the user-facing line is the tail toast (one
              // line, rule C10); the error toast that stood here is gone.
              if (imageDownloadResult.succeeded < imageDownloadResult.total) {
                logError(
                  `Image downloads partially failed: ${imageDownloadResult.succeeded}/${imageDownloadResult.total} succeeded`,
                );
              }

              // Always add registry JSON to /metadata/
              const registryJson = imageRegistry.toJSON();
              registryJson.filenameMap = imageDownloadResult.filenameMap;
              registryJson.downloadSummary = {
                total: imageDownloadResult.total,
                succeeded: imageDownloadResult.succeeded,
                failed: imageDownloadResult.failed,
                missing: missingPictures.map((m) => m.filename),
                elapsedMs: imageDownloadResult.elapsedMs,
                downloadedAt: new Date().toISOString(),
              };

              const metadataFolder = zip.folder("metadata");
              metadataFolder.file(
                "image-registry.json",
                JSON.stringify(registryJson, null, 2),
              );
              logInfo("✓ Image registry JSON added to ZIP /metadata/");
            } else {
              // SC4 — legitimate non-image documents (text, strokes). Stays at
              // logDebug post-fix; the Health Check covers any future regression.
              logDebug("No images found in MMD — skipping image download step");
            }
          } else {
            // SC3 — post-OCR with no MMD is a real failure.
            logError("No MMD content available — skipping image download step");
            if (typeof window.notifyError === "function") {
              window.notifyError(
                "Could not read MMD content — images will not be included in the archive.",
              );
            }
          }
        } else {
          // SC5 — image subsystem modules missing at createArchive time.
          // The constructor-level assertion catches this forward-defensively;
          // this is the runtime fallback if a future race lets it through.
          logError(
            "Image registry/downloader modules not loaded — skipping image step",
          );
          if (typeof window.notifyError === "function") {
            window.notifyError(
              "Image packaging subsystem unavailable — images will not be included in the archive. Please reload the page.",
            );
          }
        }
      } catch (imageError) {
        // SC7 — any exception inside the image block (CDN-CORS, network,
        // JSZip failure, etc.). Pre-fix this was logWarn with a misleading
        // "(non-critical)" suffix — but the failure aborts both /images/ AND
        // the unconditional metadata write that lives inside the imageCount>0
        // gate, breaking resume completely.
        logError(
          "Image download/ZIP integration failed:",
          imageError,
        );
        if (typeof window.notifyError === "function") {
          window.notifyError(
            `Image packaging failed: ${imageError.message || "unknown error"}. The archive may be incomplete.`,
          );
        }
      }

      // Generate production README (Phase 4)
      // Include edits result and converted result for README generation
      const manifest = {
        sourceResult,
        resultsResult,
        editsResult,
        convertedResult, // Phase 6.2: Add converted files to manifest
        response: data.response, // rawResponse for metadata
        metadata: this.generateMetadata(
          sourceResult,
          resultsResult,
          data.response,
        ),
      };
      const readme = this.generateProductionReadme(manifest);
      zip.file("README.txt", readme);

      // F-L Phase 2 — Document Health Check.
      //
      // Count-based predicate: how many registry entries have content (blob ||
      // dataUri) AND landed in the ZIP at /images/<filename>? If fewer than
      // expected, the archive is incomplete and the user must opt in before we
      // produce the download.
      //
      // Walks the registry rather than enumerating /images/ folder contents so
      // /images/originals/ (chemistry's preserved Mathpix crops) doesn't
      // inflate the count. Phase 6G / 7C-7 update mapEntry.filename in place
      // to point at the rendered PNG; that's the filename this check looks up.
      if (
        effectiveImageRegistry &&
        typeof effectiveImageRegistry.getAllImages === "function"
      ) {
        const imagesWithContent = effectiveImageRegistry
          .getAllImages()
          .filter((img) => !!img.blob || !!img.dataUri);
        const expected = imagesWithContent.length;

        const landedInZip = (img) => {
          const filename = effectiveFilenameMap?.[img.id]?.filename;
          return !!filename && zip.file(`images/${filename}`) !== null;
        };
        const actualInZip = imagesWithContent.filter(landedInZip).length;

        if (expected > 0 && actualInZip < expected) {
          const isTotal = actualInZip === 0;
          const missing = expected - actualInZip;

          logError(
            `Document Health Check failed: registry has ${expected} image(s) with content, ZIP has ${actualInZip}`,
          );

          const message = isTotal
            ? `This document contains ${expected === 1 ? "1 image" : `${expected} images`}, but none were saved to the ZIP. Saving will produce an incomplete archive — reloading it will show the document without its images. Save anyway?`
            : `${missing} of ${expected} images failed to save to the ZIP. Saving will produce an incomplete archive — reloading it will show the document missing those images. Save anyway?`;

          // S6-1d: a non-interactive build asks nothing, proceeds as "continue"
          // and hands the dialog's findings back to the caller instead.
          if (!interactive) {
            health = {
              message,
              title: "Image data missing from ZIP",
              expected,
              actualInZip,
              entries: imagesWithContent
                .filter((img) => !landedInZip(img))
                .map((img) => img.id),
            };
          }

          // safeConfirm hard-codes autofocus on the confirm (Yes) button.
          // Override via onOpen so default focus lands on cancel — the safe
          // option for an action that produces an incomplete artefact.
          const proceed = !interactive
            ? true
            : typeof window.safeConfirm === "function"
              ? await window.safeConfirm(message, "Image data missing from ZIP", {
                  confirmText: "Save anyway",
                  cancelText: "Cancel",
                  onOpen: (modalInstance) => {
                    try {
                      const cancelBtn = modalInstance?.modal?.querySelector(
                        ".universal-confirm-no",
                      );
                      if (cancelBtn && typeof cancelBtn.focus === "function") {
                        cancelBtn.focus();
                        // Parcel T-09a: the manager focuses the dialog one frame later; make that call land on Cancel for this dialog alone.
                        modalInstance.modal.focus = () => cancelBtn.focus();
                      }
                    } catch (focusError) {
                      logWarn(
                        "Could not move default focus to cancel button:",
                        focusError,
                      );
                    }
                  },
                })
              : window.confirm(message);

          if (!proceed) {
            // S6-1b: the "Download cancelled." toast is raised by createArchive
            logInfo(
              "Document Health Check failed — user cancelled the download",
            );
            return null;
          }

          logWarn(
            `Document Health Check failed but user chose to proceed (${actualInZip}/${expected} images saved)`,
          );
        }
      }

      // Generate ZIP
      logInfo("Generating ZIP blob...");
      const blob = await zip.generateAsync({
        type: "blob",
        compression: "DEFLATE",
        compressionOptions: { level: 6 },
      });

      // Create filename based on source
      const baseName = this.extractBaseNameFromSource(data.sourceState);
      const filename = this.generateFilename(baseName);

      logInfo("✓ Archive built successfully");

      const finalImageCount =
        effectiveImageRegistry &&
        typeof effectiveImageRegistry.getAllImages === "function"
          ? effectiveImageRegistry.getAllImages().length
          : 0;
      // DL-1 — the picture report: planned, present, and the missing named by
      // file. S6-1b: returned here as well as spoken by createArchive.
      const pictureReport = {
        planned: plannedPictureCount,
        present: plannedPictureCount - missingPictures.length,
        missing: missingPictures.slice(),
      };
      this.lastPictureReport = pictureReport;
      if (missingPictures.length > 0) {
        logWarn(
          `Picture report: ${pictureReport.planned} planned, ${pictureReport.present} present, missing: ${missingPictures.map((m) => m.filename).join(", ")}`,
        );
      }

      const entries = Object.keys(zip.files).filter((p) => !zip.files[p].dir);

      return {
        blob,
        filename,
        report: pictureReport,
        health,
        entries,
        imageCount: finalImageCount,
      };
    } catch (error) {
      logError("Failed to create archive:", error);
      throw error;
    }
  }

  /**
   * Create archive with real data (Phase 5 entry point)
   * Phase 5.5: Updated to separate formats from response
   * S6-1b: now the thin wrapper — buildArchive, then the download and the one
   * tail line, exactly as before the split.
   * @param {Object} data - Real data from controller
   * @param {{sessionStores?: boolean}} [options] passed to buildArchive
   * @returns {Promise<{filename: string, imageCount: number, pictureReport: Object}|null>}
   */
  async createArchive(data, options) {
    const built = await this.buildArchive(data, options);

    if (!built) {
      if (typeof window.notifyInfo === "function") {
        window.notifyInfo("Download cancelled.");
      }
      return null;
    }

    const { blob, filename, report: pictureReport, imageCount: finalImageCount } = built;

    // Trigger download
    logInfo(`Triggering download: ${filename}`);
    this.triggerDownload(blob, filename);

    logInfo("✓ Archive created successfully");

    // F-L Phase 2 — positive post-save notification. Turns silent success
    // into visible success, with image count when applicable. The
    // download-manager caller no longer fires its own generic notifySuccess
    // (avoids double-toast).
    // DL-1 — the tail line is the ONE line (rule C10); it says so when any
    // picture is missing and is the pre-DL-1 literal when none is.
    if (pictureReport.missing.length === 0) {
      if (typeof window.notifySuccess === "function") {
        window.notifySuccess(
          finalImageCount > 0
            ? `Saved successfully — includes ${finalImageCount} image${finalImageCount === 1 ? "" : "s"}`
            : "Saved successfully",
        );
      }
    } else if (typeof window.notifyWarning === "function") {
      // A warning a person has to read stays until dismissed (duration 0).
      window.notifyWarning(
        this.composePictureLossMessage(pictureReport),
        { duration: 0 },
      );
    }

    return { filename, imageCount: finalImageCount, pictureReport };
  }

  /**
   * DL-1 — the single tail line when pictures are missing: the success
   * sentence (with the count of pictures actually present) followed by the
   * loss sentence.
   * @param {{planned: number, present: number, missing: Array}} report
   * @returns {string}
   */
  composePictureLossMessage(report) {
    const success =
      report.present > 0
        ? `Saved successfully — includes ${report.present} image${report.present === 1 ? "" : "s"}`
        : "Saved successfully";
    return `${success}. ${this.composePictureLossSentence(report)}`;
  }

  /**
   * S6-1e — DL-1's loss sentence on its own, so the Upload-to-Resume line
   * reuses the wording instead of copying it.
   * @param {{planned: number, missing: Array}} report
   * @returns {string}
   */
  composePictureLossSentence(report) {
    const missingCount = report.missing.length;
    const noun = report.planned === 1 ? "picture" : "pictures";
    const verb = missingCount === 1 ? "is" : "are";
    return `${missingCount} of ${report.planned} ${noun} could not be downloaded and ${verb} missing from the archive.`;
  }

  /**
   * Extract base name from source state for filename generation
   * @param {Object} sourceState - Source state object
   * @returns {string|null} Base name or null
   */
  extractBaseNameFromSource(sourceState) {
    if (sourceState.file && sourceState.file.name) {
      // Remove extension from uploaded file name
      return sourceState.file.name.replace(/\.[^/.]+$/, "");
    }

    if (sourceState.sourceType === "clipboard") {
      return "clipboard-math";
    }

    if (sourceState.sourceType === "canvas") {
      return "handwritten-math";
    }

    return null; // Will use timestamp-based name
  }

  /**
   * Generate timestamped filename for edited MMD content
   * @param {string} sourceFileName - Original source file name
   * @returns {string} Formatted filename with timestamp
   */
  generateEditsFilename(sourceFileName) {
    // Remove .pdf extension if present
    let baseName = sourceFileName?.replace(/\.pdf$/i, "") || "mathpix-export";

    // Sanitise filename - remove unsafe characters
    baseName = baseName.replace(/[<>:"/\\|?*]/g, "-");

    // Format date: YYYY-MM-DD
    const now = new Date();
    const date = now.toISOString().split("T")[0];

    // Format time: HH-MM
    const time = now.toTimeString().slice(0, 5).replace(":", "-");

    return `${baseName}-${date}-${time}.mmd`;
  }

  collectMMDEdits(editsFolder) {
    const result = {
      hasEdits: false,
      filename: null,
      originalLength: 0,
      editedLength: 0,
      characterDifference: 0,
      sourceFileName: null,
      lastModified: null,
      aiEnhanced: null, // AI enhancement metadata if present (direct AI edit)
      aiLineage: null, // AI lineage info if built upon AI enhancement
      errors: [],
    };

    try {
      // Access the persistence module via global function
      const persistence = window.getMathPixMMDPersistence?.();

      if (!persistence) {
        logDebug("MMD Persistence module not available");
        return result;
      }

      if (!persistence.hasSession?.()) {
        logDebug("No MMD editing session active");
        return result;
      }

      const session = persistence.session;

      // Only include if content has been modified
      if (!session.current || !session.original) {
        logDebug("Session missing current or original content");
        return result;
      }

      if (session.current === session.original) {
        logDebug("MMD content not modified, skipping edits collection");
        return result;
      }

      // Check for AI enhancement metadata
      const aiMetadata = session.aiEnhanced || null;
      const hasAIMetadata = aiMetadata && aiMetadata.appliedAt;

      // Determine if this IS the AI enhancement or is BASED ON it
      // Compare current content with the AI-enhanced content snapshot
      const isDirectAIEnhancement =
        hasAIMetadata &&
        aiMetadata.content &&
        session.current === aiMetadata.content;

      const isBasedOnAI = hasAIMetadata && !isDirectAIEnhancement;

      // Generate timestamped filename - use special pattern for direct AI-enhanced versions
      const filename = isDirectAIEnhancement
        ? this.generateAIEnhancedFilename(session.sourceFileName)
        : this.generateEditsFilename(session.sourceFileName);

      // Add edited content to ZIP
      editsFolder.file(filename, session.current);

      // Populate result
      result.hasEdits = true;
      result.filename = filename;
      result.originalLength = session.original?.length || 0;
      result.editedLength = session.current?.length || 0;
      result.characterDifference = result.editedLength - result.originalLength;
      result.sourceFileName = session.sourceFileName || "unknown";
      result.lastModified = session.lastModified
        ? new Date(session.lastModified).toISOString()
        : new Date().toISOString();

      // Include AI metadata based on whether this IS AI or BASED ON AI
      if (isDirectAIEnhancement) {
        result.aiEnhanced = {
          model: aiMetadata.model || "unknown",
          promptVersion: aiMetadata.promptVersion || "unknown",
          // M-5x: null for data saved before the field existed; 0 stays 0
          descriptionsRestored: Number.isInteger(aiMetadata.descriptionsRestored)
            ? aiMetadata.descriptionsRestored
            : null,
          linesAdded: aiMetadata.linesAdded || 0,
          linesRemoved: aiMetadata.linesRemoved || 0,
          linesChanged: aiMetadata.linesChanged || 0,
          cost: aiMetadata.cost || 0,
          appliedAt: aiMetadata.appliedAt
            ? new Date(aiMetadata.appliedAt).toISOString()
            : null,
        };
        logInfo("AI-enhanced MMD collected", {
          filename: result.filename,
          model: result.aiEnhanced.model,
          linesChanged: result.aiEnhanced.linesChanged,
        });
      } else if (isBasedOnAI) {
        // Content has been modified since AI enhancement - track lineage
        result.aiLineage = {
          model: aiMetadata.model || "unknown",
          promptVersion: aiMetadata.promptVersion || "unknown",
          // M-5x: null for data saved before the field existed; 0 stays 0
          descriptionsRestored: Number.isInteger(aiMetadata.descriptionsRestored)
            ? aiMetadata.descriptionsRestored
            : null,
          linesAdded: aiMetadata.linesAdded || 0,
          linesRemoved: aiMetadata.linesRemoved || 0,
          linesChanged: aiMetadata.linesChanged || 0,
          cost: aiMetadata.cost || 0,
          appliedAt: aiMetadata.appliedAt
            ? new Date(aiMetadata.appliedAt).toISOString()
            : null,
        };
        logInfo("MMD edits collected (based on AI enhancement)", {
          filename: result.filename,
          aiModel: result.aiLineage.model,
          aiAppliedAt: result.aiLineage.appliedAt,
        });
      } else {
        logInfo("MMD edits collected", {
          filename: result.filename,
          originalLength: result.originalLength,
          editedLength: result.editedLength,
          characterDifference: result.characterDifference,
        });
      }
    } catch (error) {
      logError("Failed to collect MMD edits:", error);
      result.errors.push(error.message);
    }

    return result;
  }

  /**
   * Generate filename for AI-enhanced MMD content
   * Uses pattern: {basename}-ai-enhanced-{date}-{time}.mmd
   * @param {string} sourceFileName - Original source filename
   * @returns {string} Generated filename
   */
  generateAIEnhancedFilename(sourceFileName) {
    // Remove .pdf extension if present
    let baseName = sourceFileName?.replace(/\.pdf$/i, "") || "mathpix-export";

    // Sanitise filename - remove unsafe characters
    baseName = baseName.replace(/[<>:"/\\|?*]/g, "-");

    // Format date: YYYY-MM-DD
    const now = new Date();
    const date = now.toISOString().split("T")[0];

    // Format time: HH-MM
    const time = now.toTimeString().slice(0, 5).replace(":", "-");

    return `${baseName}-ai-enhanced-${date}-${time}.mmd`;
  }

  /**
   * Collect all localStorage version history for the current source
   * Saves all auto-saved checkpoints to /history/ folder
   * @param {JSZip.folder} historyFolder - The history folder in the ZIP
   * @param {string} sourceFileName - Source filename to match sessions
   * @returns {Object} Collection result with history information
   */
  collectVersionHistory(historyFolder, sourceFileName) {
    const result = {
      hasHistory: false,
      versionsCollected: 0,
      versions: [],
      errors: [],
    };

    try {
      if (!sourceFileName) {
        logDebug("No source filename provided for history collection");
        return result;
      }

      // Get base name for matching (without extension)
      const sourceBaseName = sourceFileName.replace(/\.[^/.]+$/, "");

      // Find all matching localStorage sessions
      const keys = Object.keys(localStorage).filter((k) =>
        k.startsWith("mathpix-resume-session"),
      );

      logDebug(`Found ${keys.length} total localStorage session keys`);

      const matchingSessions = [];

      for (const key of keys) {
        try {
          const data = JSON.parse(localStorage.getItem(key));

          // Handle both property name variants for backwards compatibility
          const storedName = data?.sourceFileName || data?.sourceFilename || "";
          const storedBaseName = storedName.replace(/\.[^/.]+$/, "");

          // Match by base filename
          if (
            storedBaseName &&
            storedBaseName === sourceBaseName &&
            data.current
          ) {
            matchingSessions.push({
              key,
              data,
              lastModified: data.lastModified || 0,
              contentLength: data.current?.length || 0,
              hasAIEnhancement: !!(
                data.aiEnhanced && data.aiEnhanced.appliedAt
              ),
            });
          }
        } catch (e) {
          logDebug("Skipping invalid localStorage entry:", key);
        }
      }

      // Sort by lastModified descending (newest first)
      matchingSessions.sort((a, b) => b.lastModified - a.lastModified);

      logInfo(
        `Found ${matchingSessions.length} localStorage sessions for ${sourceBaseName}`,
      );

      // Get current session content to avoid duplicating in history
      // (current session is already saved to /edits/ folder)
      const persistence = window.getMathPixMMDPersistence?.();
      const currentContent = persistence?.session?.current || null;
      let skippedAsCurrent = 0;

      // Add each session to history folder (excluding current)
      for (let i = 0; i < matchingSessions.length; i++) {
        const session = matchingSessions[i];
        const data = session.data;

        // Skip if this session's content matches the current session
        // (already being saved to /edits/ folder)
        if (currentContent && data.current === currentContent) {
          skippedAsCurrent++;
          logDebug(
            `Skipping session (matches current in /edits/): ${session.key}`,
          );
          continue;
        }

        try {
          // Generate filename with timestamp and index
          const timestamp = new Date(session.lastModified);
          const dateStr = timestamp.toISOString().split("T")[0];
          const timeStr = timestamp
            .toTimeString()
            .slice(0, 5)
            .replace(":", "-");

          // Add AI indicator if applicable
          const aiSuffix = session.hasAIEnhancement ? "-ai" : "";
          const filename = `${this.sanitizeFilename(sourceBaseName)}-${dateStr}-${timeStr}${aiSuffix}.mmd`;

          // Add to history folder
          historyFolder.file(filename, data.current);

          // Track version info
          result.versions.push({
            filename,
            lastModified: timestamp.toISOString(),
            size: data.current.length,
            hasAIEnhancement: session.hasAIEnhancement,
            aiModel: session.hasAIEnhancement ? data.aiEnhanced?.model : null,
          });

          result.versionsCollected++;
          logDebug(`Added history version: ${filename}`);
        } catch (e) {
          logWarn(`Failed to add history version for key ${session.key}:`, e);
          result.errors.push(`Failed to process session: ${e.message}`);
        }
      }

      if (skippedAsCurrent > 0) {
        logDebug(
          `Skipped ${skippedAsCurrent} session(s) matching current edit (already in /edits/)`,
        );
      }

      result.hasHistory = result.versionsCollected > 0;

      logInfo(`Collected ${result.versionsCollected} version history entries`);
    } catch (error) {
      logError("Failed to collect version history:", error);
      result.errors.push(error.message);
    }

    return result;
  }

  /**
   * Generate history section for README
   * Documents all localStorage versions included in the archive
   * @param {Object} historyResult - History collection result
   * @returns {string} Formatted history section or empty string
   */
  generateHistorySection(historyResult) {
    // Return empty string if no history
    if (!historyResult?.hasHistory || historyResult.versionsCollected === 0) {
      return "";
    }

    const versionList = historyResult.versions
      .map((v) => {
        const sizeKB = (v.size / 1024).toFixed(1);
        const aiTag = v.hasAIEnhancement
          ? ` [AI: ${this.formatModelName(v.aiModel)}]`
          : "";
        return `  - ${v.filename} (${sizeKB} KB)${aiTag}`;
      })
      .join("\n");

    const aiCount = historyResult.versions.filter(
      (v) => v.hasAIEnhancement,
    ).length;
    const aiNote =
      aiCount > 0
        ? `\n  Note: ${aiCount === 1 ? "1 version includes" : `${aiCount} versions include`} AI enhancements (marked with [AI])`
        : "";

    return `
/history/
  Browser localStorage version history (${historyResult.versionsCollected} checkpoints):
  Auto-saved editing checkpoints, newest first:
${versionList}${aiNote}
`;
  }

  /**
   * Extract and sanitize base filename from source file
   * Phase 5.5 Step 2.1: Filename improvement
   *
   * @param {Object} sourceResult - Source collection result with file info
   * @returns {string|null} - Sanitized base filename or null
   * @private
   */
  extractBaseFilenameForResults(sourceResult) {
    if (
      !sourceResult ||
      !sourceResult.filesCollected ||
      sourceResult.filesCollected.length === 0
    ) {
      logDebug("No source files to extract base filename from");
      return null;
    }

    // Get the first collected file (primary source)
    const primaryFile = sourceResult.filesCollected[0];

    // Try to get original name (preferred) or filename
    const originalName = primaryFile.originalName || primaryFile.filename;

    if (!originalName) {
      logDebug("No filename found in source result");
      return null;
    }

    // Remove file extension (everything after last dot)
    const baseName = originalName.replace(/\.[^/.]+$/, "");

    // Sanitize (already done by collectUploadedFile, but ensure consistency)
    const sanitized = this.sanitizeFilename(baseName);

    logDebug("Extracted base filename for results", {
      original: originalName,
      base: baseName,
      sanitized: sanitized,
    });

    return sanitized || "result";
  }

  // =========================================================================
  // PHASE 1 TEST METHODS
  // =========================================================================

  /**
   * Test filename generation with various inputs
   */
  testFilenameGeneration() {
    logInfo("=== FILENAME GENERATION TESTS ===");

    const testCases = [
      { input: null, expected: /mathpix-results-\d{4}-\d{2}-\d{2}-\d{6}\.zip/ },
      { input: "my-document", expected: "my-document-mathpix.zip" },
      { input: "My Document.pdf", expected: "My-Document-mathpix.zip" },
      { input: "file with spaces", expected: "file-with-spaces-mathpix.zip" },
      { input: "special!@#$chars", expected: "special----chars-mathpix.zip" },
      {
        input: "---leading-trailing---",
        expected: "leading-trailing-mathpix.zip",
      },
    ];

    let passed = 0;
    let failed = 0;

    testCases.forEach(({ input, expected }, index) => {
      const result = this.generateFilename(input);

      if (typeof expected === "string") {
        if (result === expected) {
          console.log(`✓ Test ${index + 1} PASSED:`, { input, result });
          passed++;
        } else {
          console.error(`✗ Test ${index + 1} FAILED:`, {
            input,
            expected,
            result,
          });
          failed++;
        }
      } else {
        // Regex test
        if (expected.test(result)) {
          console.log(`✓ Test ${index + 1} PASSED:`, { input, result });
          passed++;
        } else {
          console.error(`✗ Test ${index + 1} FAILED:`, {
            input,
            pattern: expected,
            result,
          });
          failed++;
        }
      }
    });

    logInfo(`Tests complete: ${passed} passed, ${failed} failed`);
    return { passed, failed, total: testCases.length };
  }

  /**
   * Test basic ZIP creation functionality
   */
  async testBasicZipCreation() {
    logInfo("=== BASIC ZIP CREATION TEST ===");

    try {
      const zip = new JSZip();

      // Add simple test file
      zip.file("test.txt", "Hello World");

      // Generate blob
      const blob = await zip.generateAsync({ type: "blob" });

      logInfo("✓ Basic ZIP creation successful:", { size: blob.size });
      return true;
    } catch (error) {
      logError("✗ Basic ZIP creation failed:", error);
      return false;
    }
  }

  /**
   * Test folder structure creation
   */
  async testFolderStructure() {
    logInfo("=== FOLDER STRUCTURE TEST ===");

    try {
      const zip = new JSZip();

      // Create folders
      const source = zip.folder(this.config.DIRECTORIES.SOURCE);
      const results = zip.folder(this.config.DIRECTORIES.RESULTS);
      const data = zip.folder(this.config.DIRECTORIES.DATA);

      // Add files to folders
      source.file("source-test.txt", "Source content");
      results.file("result-test.txt", "Result content");
      data.file("metadata-test.json", '{"test": true}');

      // Generate blob
      const blob = await zip.generateAsync({ type: "blob" });

      logInfo("✓ Folder structure creation successful:", { size: blob.size });
      return true;
    } catch (error) {
      logError("✗ Folder structure creation failed:", error);
      return false;
    }
  }
}

// ============================================================================
// GLOBAL EXPOSURE FOR TESTING
// ============================================================================

// Store class globally for console testing
window.MathPixTotalDownloader = MathPixTotalDownloader;

// ============================================================================
// CONSOLE TEST COMMANDS
// ============================================================================

/**
 * Global test commands for Phase 1 validation
 */
window.testMathPixDownloader = {
  /**
   * Run all Phase 1 tests
   */
  async runAllTests() {
    console.log("\n".repeat(2));
    console.log("═══════════════════════════════════════════════════");
    console.log("  MathPix Total Downloader - Phase 1 Test Suite");
    console.log("═══════════════════════════════════════════════════\n");

    // Check prerequisites
    if (typeof JSZip === "undefined") {
      console.error("✗ FATAL: JSZip library not loaded!");
      return false;
    }
    console.log("✓ JSZip library loaded\n");

    if (typeof MathPixBaseModule === "undefined") {
      console.error("✗ FATAL: MathPixBaseModule not available!");
      return false;
    }
    console.log("✓ MathPixBaseModule available\n");

    // Create test instance
    const downloader = new MathPixTotalDownloader(null);

    // Test 1: Initialisation
    console.log("TEST 1: Module Initialisation");
    console.log("─────────────────────────────");
    const initResult = downloader.initialize();
    if (initResult) {
      console.log("✓ Module initialised successfully\n");
    } else {
      console.error("✗ Module initialisation failed\n");
      return false;
    }

    // Test 2: Filename Generation
    console.log("TEST 2: Filename Generation");
    console.log("─────────────────────────────");
    const filenameResults = downloader.testFilenameGeneration();
    console.log(
      `\nResult: ${filenameResults.passed}/${filenameResults.total} tests passed\n`,
    );

    // Test 3: Basic ZIP Creation
    console.log("TEST 3: Basic ZIP Creation");
    console.log("─────────────────────────────");
    const zipResult = await downloader.testBasicZipCreation();
    console.log("");

    // Test 4: Folder Structure
    console.log("TEST 4: Folder Structure Creation");
    console.log("─────────────────────────────────");
    const folderResult = await downloader.testFolderStructure();
    console.log("");

    // Test 5: Full Test ZIP Download
    console.log("TEST 5: Full Test ZIP Download");
    console.log("─────────────────────────────────");
    console.log("Creating and downloading test ZIP...");
    await downloader.createTestZip();
    console.log("Check your downloads folder for the ZIP file");
    console.log("Extract and verify folder structure\n");

    // Summary
    console.log("═══════════════════════════════════════════════════");
    console.log("  Phase 1 Test Suite Complete");
    console.log("═══════════════════════════════════════════════════\n");
    console.log("Next steps:");
    console.log("1. Check downloads folder for test ZIP");
    console.log("2. Extract and verify contents");
    console.log("3. Verify folder structure (source/, results/, data/)");
    console.log("4. Read README.txt in the archive\n");

    return true;
  },

  /**
   * Quick test - just create and download test ZIP
   */
  async quickTest() {
    console.log("Creating test ZIP...");
    const downloader = new MathPixTotalDownloader(null);
    downloader.initialize();
    await downloader.createTestZip();
  },

  /**
   * Test filename generation only
   */
  testFilenames() {
    const downloader = new MathPixTotalDownloader(null);
    downloader.initialize();
    return downloader.testFilenameGeneration();
  },

  /**
   * Check prerequisites
   */
  checkPrerequisites() {
    console.log("\n═══════════════════════════════════════════════════");
    console.log("  Prerequisites Check");
    console.log("═══════════════════════════════════════════════════\n");

    const checks = {
      "JSZip library": typeof JSZip !== "undefined",
      MathPixBaseModule: typeof MathPixBaseModule !== "undefined",
      MATHPIX_CONFIG: typeof MATHPIX_CONFIG !== "undefined",
      "MATHPIX_CONFIG.TOTAL_DOWNLOADER":
        MATHPIX_CONFIG?.TOTAL_DOWNLOADER !== undefined,
      "notifySuccess function": typeof notifySuccess === "function",
      "notifyError function": typeof notifyError === "function",
    };

    let allPass = true;
    Object.entries(checks).forEach(([name, passed]) => {
      console.log(`${passed ? "✓" : "✗"} ${name}`);
      if (!passed) allPass = false;
    });

    console.log("\n═══════════════════════════════════════════════════\n");
    console.log(
      allPass ? "✓ All prerequisites met!" : "✗ Some prerequisites missing!",
    );
    console.log("");

    return allPass;
  },

  // ==========================================================================
  // PHASE 2 TEST COMMANDS
  // ==========================================================================

  /**
   * Test upload file collection
   */
  async testUploadCollection() {
    console.log("\n=== UPLOAD FILE COLLECTION TEST ===");

    const downloader = new MathPixTotalDownloader(null);
    downloader.initialize();

    const mockState = downloader.createMockState("upload");
    const zip = new JSZip();
    const sourceFolder = zip.folder("source");
    const result = { filesCollected: [], errors: [] };

    await downloader.collectUploadedFile(mockState, sourceFolder, result);

    console.log("✓ Upload collection result:", result);
    return result.filesCollected.length === 1;
  },

  /**
   * Test clipboard image conversion
   */
  async testClipboardCollection() {
    console.log("\n=== CLIPBOARD IMAGE COLLECTION TEST ===");

    const downloader = new MathPixTotalDownloader(null);
    downloader.initialize();

    const mockState = downloader.createMockState("clipboard");
    const zip = new JSZip();
    const sourceFolder = zip.folder("source");
    const result = { filesCollected: [], errors: [] };

    await downloader.collectClipboardImage(mockState, sourceFolder, result);

    console.log("✓ Clipboard collection result:", result);
    return result.filesCollected.length === 1;
  },

  /**
   * Test canvas drawing and stroke data collection
   */
  async testCanvasCollection() {
    console.log("\n=== CANVAS DRAWING COLLECTION TEST ===");

    const downloader = new MathPixTotalDownloader(null);
    downloader.initialize();

    const mockState = downloader.createMockState("canvas");
    const zip = new JSZip();
    const sourceFolder = zip.folder("source");
    const result = { filesCollected: [], errors: [] };

    await downloader.collectCanvasDrawing(mockState, sourceFolder, result);

    console.log("✓ Canvas collection result:", result);
    return result.filesCollected.length === 2; // PNG + JSON
  },

  /**
   * Test all three source types
   */
  async testAllSourceTypes() {
    console.log("\n═══════════════════════════════════════════════════");
    console.log("  Phase 2: Source File Collection Tests");
    console.log("═══════════════════════════════════════════════════\n");

    const tests = [
      { name: "Upload", fn: this.testUploadCollection },
      { name: "Clipboard", fn: this.testClipboardCollection },
      { name: "Canvas", fn: this.testCanvasCollection },
    ];

    let passed = 0;
    let failed = 0;

    for (const test of tests) {
      try {
        const result = await test.fn.call(this);
        if (result) {
          console.log(`✓ ${test.name} test PASSED\n`);
          passed++;
        } else {
          console.error(`✗ ${test.name} test FAILED\n`);
          failed++;
        }
      } catch (error) {
        console.error(`✗ ${test.name} test ERROR:`, error, "\n");
        failed++;
      }
    }

    console.log("═══════════════════════════════════════════════════");
    console.log(`  Results: ${passed} passed, ${failed} failed`);
    console.log("═══════════════════════════════════════════════════\n");

    return failed === 0;
  },

  /**
   * Test ZIP creation with each source type
   */
  async testPhase2ZipCreation() {
    console.log("\n═══════════════════════════════════════════════════");
    console.log("  Phase 2: Complete ZIP Creation Tests");
    console.log("═══════════════════════════════════════════════════\n");

    const sourceTypes = ["upload", "clipboard", "canvas"];

    for (const sourceType of sourceTypes) {
      console.log(`Creating test ZIP for: ${sourceType}`);
      const downloader = new MathPixTotalDownloader(null);
      downloader.initialize();
      await downloader.createTestZip(sourceType);
      console.log(`✓ ${sourceType} ZIP downloaded\n`);
    }

    console.log("Check your downloads folder for three ZIP files:");
    console.log("1. test-upload-mathpix.zip");
    console.log("2. test-clipboard-mathpix.zip");
    console.log("3. test-canvas-mathpix.zip\n");

    console.log("Extract and verify:");
    console.log("- Upload ZIP should contain test-upload.txt");
    console.log("- Clipboard ZIP should contain clipboard-image.jpg");
    console.log(
      "- Canvas ZIP should contain canvas-drawing.png and strokes-data.json\n",
    );

    return true;
  },

  /**
   * Run all Phase 2 tests
   */
  async runPhase2Tests() {
    console.log("\n".repeat(2));
    console.log("═══════════════════════════════════════════════════");
    console.log("  MathPix Total Downloader - Phase 2 Test Suite");
    console.log("═══════════════════════════════════════════════════\n");

    // Prerequisites check
    const prereqsPassed = this.checkPrerequisites();
    if (!prereqsPassed) {
      console.error("Prerequisites check failed. Cannot continue.");
      return false;
    }

    console.log("");

    // Source type collection tests
    const collectionPassed = await this.testAllSourceTypes();

    // Full ZIP creation tests
    await this.testPhase2ZipCreation();

    console.log("═══════════════════════════════════════════════════");
    console.log("  Phase 2 Test Suite Complete");
    console.log("═══════════════════════════════════════════════════\n");

    return collectionPassed;
  },

  // ==========================================================================
  // PHASE 3 TEST COMMANDS
  // ==========================================================================

  /**
   * Test Text API format collection
   */
  async testTextApiCollection() {
    console.log("\n=== TEXT API FORMAT COLLECTION TEST ===");

    const downloader = new MathPixTotalDownloader(null);
    downloader.initialize();

    const mockResponse = downloader.createMockResponse("text");
    const zip = new JSZip();
    const resultsFolder = zip.folder("results");
    const result = { filesCollected: [], errors: [] };

    await downloader.collectTextApiFormats(mockResponse, resultsFolder, result);

    console.log("✓ Text API collection result:", result);
    console.log("Files collected:", result.filesCollected.length);
    console.log(
      "Expected: 6 formats (LaTeX, MathML, AsciiMath, HTML, JSON, Markdown)",
    );

    return result.filesCollected.length >= 5; // At least 5 formats
  },

  /**
   * Test PDF API format collection
   */
  async testPdfApiCollection() {
    console.log("\n=== PDF API FORMAT COLLECTION TEST ===");

    const downloader = new MathPixTotalDownloader(null);
    downloader.initialize();

    const mockResponse = downloader.createMockResponse("pdf");
    const zip = new JSZip();
    const resultsFolder = zip.folder("results");
    const result = { filesCollected: [], errors: [] };

    await downloader.collectPdfApiFormats(mockResponse, resultsFolder, result);

    console.log("✓ PDF API collection result:", result);
    console.log("Files collected:", result.filesCollected.length);
    console.log("Expected: 5 formats (MMD, MD, HTML, DOCX, LaTeX ZIP)");

    return result.filesCollected.length >= 4; // At least 4 formats
  },

  /**
   * Test Strokes API format collection
   */
  async testStrokesApiCollection() {
    console.log("\n=== STROKES API FORMAT COLLECTION TEST ===");

    const downloader = new MathPixTotalDownloader(null);
    downloader.initialize();

    const mockResponse = downloader.createMockResponse("strokes");
    const zip = new JSZip();
    const resultsFolder = zip.folder("results");
    const result = { filesCollected: [], errors: [] };

    await downloader.collectStrokesApiFormats(
      mockResponse,
      resultsFolder,
      result,
    );

    console.log("✓ Strokes API collection result:", result);
    console.log("Files collected:", result.filesCollected.length);
    console.log("Expected: 6 formats (same as Text API)");

    return result.filesCollected.length >= 5; // At least 5 formats
  },

  /**
   * Test results orchestrator with all three API types
   */
  async testResultsOrchestrator() {
    console.log("\n═══════════════════════════════════════════════════");
    console.log("  Phase 3: Results Collection Orchestrator Tests");
    console.log("═══════════════════════════════════════════════════\n");

    const downloader = new MathPixTotalDownloader(null);
    downloader.initialize();

    const apiTypes = ["text", "pdf", "strokes"];
    let passed = 0;
    let failed = 0;

    for (const apiType of apiTypes) {
      console.log(`Testing ${apiType.toUpperCase()} API orchestrator...`);

      const mockResponse = downloader.createMockResponse(apiType);
      const zip = new JSZip();
      const resultsFolder = zip.folder("results");
      const result = await downloader.collectResultFiles(
        mockResponse,
        resultsFolder,
      );

      console.log(`API type detected: ${result.apiType}`);
      console.log(`Files collected: ${result.filesCollected.length}`);
      console.log(`Errors: ${result.errors.length}`);

      const success =
        result.apiType === apiType &&
        result.filesCollected.length > 0 &&
        result.errors.length === 0;

      if (success) {
        console.log(`✓ ${apiType.toUpperCase()} API test PASSED\n`);
        passed++;
      } else {
        console.error(`✗ ${apiType.toUpperCase()} API test FAILED\n`);
        failed++;
      }
    }

    console.log("═══════════════════════════════════════════════════");
    console.log(`  Results: ${passed}/3 tests passed`);
    console.log("═══════════════════════════════════════════════════\n");

    return failed === 0;
  },

  /**
   * Test complete ZIP creation with all combinations
   */
  async testPhase3ZipCreation() {
    console.log("\n═══════════════════════════════════════════════════");
    console.log("  Phase 3: Complete ZIP Creation Tests");
    console.log("═══════════════════════════════════════════════════\n");

    const downloader = new MathPixTotalDownloader(null);
    downloader.initialize();

    // Test matrix: 3 source types × 3 API types = 9 combinations
    const sourceTypes = ["upload", "clipboard", "canvas"];
    const apiTypes = ["text", "pdf", "strokes"];

    console.log("Creating 9 test ZIPs (3 source types × 3 API types)...\n");

    for (const sourceType of sourceTypes) {
      for (const apiType of apiTypes) {
        console.log(`Creating: ${sourceType} + ${apiType}`);
        await downloader.createTestZip(sourceType, apiType);
        console.log(`✓ test-${sourceType}-${apiType}-mathpix.zip downloaded\n`);
      }
    }

    console.log("Check your downloads folder for 9 ZIP files:");
    console.log("- test-upload-text-mathpix.zip");
    console.log("- test-upload-pdf-mathpix.zip");
    console.log("- test-upload-strokes-mathpix.zip");
    console.log("- test-clipboard-text-mathpix.zip");
    console.log("- test-clipboard-pdf-mathpix.zip");
    console.log("- test-clipboard-strokes-mathpix.zip");
    console.log("- test-canvas-text-mathpix.zip");
    console.log("- test-canvas-pdf-mathpix.zip");
    console.log("- test-canvas-strokes-mathpix.zip\n");

    console.log("Extract and verify:");
    console.log("- Each ZIP has source/ folder with appropriate files");
    console.log("- Each ZIP has results/ folder with API-specific formats");
    console.log("- Text API: 6 formats");
    console.log("- PDF API: 5 formats including binary files");
    console.log("- Strokes API: 6 formats (same as Text)");

    return true;
  },

  /**
   * Run all Phase 3 tests
   */
  async runPhase3Tests() {
    console.log("\n".repeat(2));
    console.log("═══════════════════════════════════════════════════");
    console.log("  MathPix Total Downloader - Phase 3 Test Suite");
    console.log("═══════════════════════════════════════════════════\n");

    // Prerequisites check
    const prereqsPassed = this.checkPrerequisites();
    if (!prereqsPassed) {
      console.error("Prerequisites check failed. Cannot continue.");
      return false;
    }

    console.log("");

    // Individual API collection tests
    console.log("STEP 1: Individual API Collection Tests");
    console.log("─────────────────────────────────────────\n");

    const textPassed = await this.testTextApiCollection();
    const pdfPassed = await this.testPdfApiCollection();
    const strokesPassed = await this.testStrokesApiCollection();

    console.log("\nStep 1 Results:");
    console.log(
      textPassed ? "✓ Text API test passed" : "✗ Text API test failed",
    );
    console.log(pdfPassed ? "✓ PDF API test passed" : "✗ PDF API test failed");
    console.log(
      strokesPassed ? "✓ Strokes API test passed" : "✗ Strokes API test failed",
    );

    // Orchestrator tests
    console.log("\n\nSTEP 2: Results Orchestrator Tests");
    console.log("─────────────────────────────────────────\n");

    const orchestratorPassed = await this.testResultsOrchestrator();

    // Full ZIP creation tests
    console.log("\n\nSTEP 3: Complete ZIP Creation Tests");
    console.log("─────────────────────────────────────────\n");

    await this.testPhase3ZipCreation();

    // Summary
    console.log("\n═══════════════════════════════════════════════════");
    console.log("  Phase 3 Test Suite Complete");
    console.log("═══════════════════════════════════════════════════\n");

    const allPassed =
      textPassed && pdfPassed && strokesPassed && orchestratorPassed;
    console.log(allPassed ? "✓ All tests passed!" : "✗ Some tests failed");

    return allPassed;
  },

  // ==========================================================================
  // PHASE 4 TEST COMMANDS
  // ==========================================================================

  /**
   * Test API request sanitization
   */
  testApiSanitization() {
    console.log("\n=== API REQUEST SANITIZATION TEST ===");

    const downloader = new MathPixTotalDownloader(null);
    downloader.initialize();

    // Create request with credentials
    const mockRequest = downloader.createMockRequest("text");
    console.log("Original request has credentials:", {
      hasAppId: !!mockRequest.app_id,
      hasAppKey: !!mockRequest.app_key,
    });

    // Sanitize
    const sanitized = downloader.sanitizeApiRequest(mockRequest);
    console.log("Sanitized request:", {
      hasAppId: !!sanitized.app_id,
      hasAppKey: !!sanitized.app_key,
      hasSanitizationFlag: sanitized._sanitized === true,
      hasNote: !!sanitized._note,
    });

    const passed =
      !sanitized.app_id && !sanitized.app_key && sanitized._sanitized === true;

    console.log(
      passed ? "✓ Sanitization test PASSED" : "✗ Sanitization test FAILED",
    );
    return passed;
  },

  /**
   * Test debug info formatting
   */
  testDebugFormatting() {
    console.log("\n=== DEBUG INFO FORMATTING TEST ===");

    const downloader = new MathPixTotalDownloader(null);
    downloader.initialize();

    const mockDebugData = downloader.createMockDebugData("text");
    const formatted = downloader.formatDebugInfo(mockDebugData);

    console.log("Debug info formatted:", {
      length: formatted.length,
      hasMarkdownHeaders: formatted.includes("##"),
      hasRequestSection: formatted.includes("Request Details"),
      hasResponseSection: formatted.includes("Response Metadata"),
    });

    const passed =
      formatted.length > 0 &&
      formatted.includes("##") &&
      formatted.includes("Request Details");

    console.log(
      passed
        ? "✓ Debug formatting test PASSED"
        : "✗ Debug formatting test FAILED",
    );
    return passed;
  },

  /**
   * Test metadata generation
   */
  testMetadataGeneration() {
    console.log("\n=== METADATA GENERATION TEST ===");

    const downloader = new MathPixTotalDownloader(null);
    downloader.initialize();

    // Create mock collection results
    const sourceResult = {
      sourceType: "upload",
      filesCollected: [{ type: "upload", filename: "test.txt", size: 100 }],
      errors: [],
    };

    const resultsResult = {
      apiType: "text",
      filesCollected: [
        {
          type: "latex",
          filename: "latex.tex",
          size: 50,
          format: "text/x-latex",
        },
        { type: "html", filename: "html.html", size: 100, format: "text/html" },
      ],
      errors: [],
    };

    const mockResponse = downloader.createMockResponse("text");

    // Generate metadata
    const metadata = downloader.generateMetadata(
      sourceResult,
      resultsResult,
      mockResponse,
    );

    console.log("Metadata generated:", {
      hasDownloadSection: !!metadata.download,
      hasProcessingSection: !!metadata.processing,
      hasContentSection: !!metadata.content,
      hasFormatsSection: !!metadata.formats,
      sourceType: metadata.download.sourceType,
      apiType: metadata.download.apiType,
      totalFiles: metadata.formats.totalFiles,
    });

    const passed =
      metadata.download &&
      metadata.processing &&
      metadata.content &&
      metadata.formats &&
      metadata.formats.totalFiles === 3;

    console.log(
      passed
        ? "✓ Metadata generation test PASSED"
        : "✗ Metadata generation test FAILED",
    );
    return passed;
  },

  /**
   * Test production README generation
   */
  testReadmeGeneration() {
    console.log("\n=== PRODUCTION README GENERATION TEST ===");

    const downloader = new MathPixTotalDownloader(null);
    downloader.initialize();

    // Create mock manifest
    const sourceResult = {
      sourceType: "upload",
      filesCollected: [{ type: "upload", filename: "test.txt", size: 100 }],
      errors: [],
    };

    const resultsResult = {
      apiType: "text",
      filesCollected: [
        {
          type: "latex",
          filename: "latex.tex",
          size: 50,
          format: "text/x-latex",
        },
      ],
      errors: [],
    };

    const mockResponse = downloader.createMockResponse("text");
    const metadata = downloader.generateMetadata(
      sourceResult,
      resultsResult,
      mockResponse,
    );

    const manifest = {
      sourceResult,
      resultsResult,
      response: mockResponse,
      metadata,
    };

    // Generate README
    const readme = downloader.generateProductionReadme(manifest);

    console.log("README generated:", {
      length: readme.length,
      hasHeader: readme.includes("MathPix Processing Archive"),
      hasSummary: readme.includes("INTERACTION SUMMARY"),
      hasContents: readme.includes("ARCHIVE CONTENTS"),
      hasFormats: readme.includes("FORMATS INCLUDED"),
      hasTechnical: readme.includes("TECHNICAL INFORMATION"),
    });

    const passed =
      readme.length > 1000 &&
      readme.includes("MathPix Processing Archive") &&
      readme.includes("INTERACTION SUMMARY");

    console.log(
      passed
        ? "✓ README generation test PASSED"
        : "✗ README generation test FAILED",
    );
    return passed;
  },

  /**
   * Test data collection orchestrator
   */
  async testDataCollection() {
    console.log("\n=== DATA COLLECTION TEST ===");

    const downloader = new MathPixTotalDownloader(null);
    downloader.initialize();

    // Create mock data
    const sourceResult = {
      sourceType: "upload",
      filesCollected: [{ type: "upload", filename: "test.txt", size: 100 }],
      errors: [],
    };

    const resultsResult = {
      apiType: "text",
      filesCollected: [
        {
          type: "latex",
          filename: "latex.tex",
          size: 50,
          format: "text/x-latex",
        },
      ],
      errors: [],
    };

    const mockResponse = downloader.createMockResponse("text");
    const mockRequest = downloader.createMockRequest("text");
    const mockDebugData = downloader.createMockDebugData("text");

    const collectionData = {
      sourceResult,
      resultsResult,
      response: mockResponse,
      request: mockRequest,
      debugData: mockDebugData,
    };

    // Create ZIP and collect data
    const zip = new JSZip();
    const dataFolder = zip.folder("data");
    const result = await downloader.collectDataFiles(
      collectionData,
      dataFolder,
    );

    console.log("Data collection result:", result);
    console.log("Files collected:", result.filesCollected.length);
    console.log(
      "Expected: 4 files (api-request, api-response, debug-info, metadata)",
    );

    // Verify each file
    result.filesCollected.forEach((file) => {
      console.log(`✓ ${file.type}: ${file.filename} (${file.size} bytes)`);
    });

    const passed =
      result.filesCollected.length === 4 && result.errors.length === 0;

    console.log(
      passed
        ? "✓ Data collection test PASSED"
        : "✗ Data collection test FAILED",
    );
    return passed;
  },

  /**
   * Test complete Phase 4 ZIP creation
   */
  async testPhase4ZipCreation() {
    console.log("\n═══════════════════════════════════════════════════");
    console.log("  Phase 4: Complete ZIP Creation Test");
    console.log("═══════════════════════════════════════════════════\n");

    const downloader = new MathPixTotalDownloader(null);
    downloader.initialize();

    console.log("Creating test ZIP with complete Phase 4 data collection...");
    await downloader.createTestZip("upload", "text");
    console.log("✓ test-upload-text-mathpix.zip downloaded\n");

    console.log("Extract and verify:");
    console.log("- /source/ folder with test-upload.txt");
    console.log("- /results/ folder with 6 format files");
    console.log("- /data/ folder with 4 data files:");
    console.log("  - api-request.json (sanitized - no credentials)");
    console.log("  - api-response.json (complete response)");
    console.log("  - debug-info.md (formatted debug info)");
    console.log("  - metadata.json (comprehensive metadata)");
    console.log("- README.txt (production README with processing details)\n");

    return true;
  },

  /**
   * Run all Phase 4 tests
   */
  async runPhase4Tests() {
    console.log("\n".repeat(2));
    console.log("═══════════════════════════════════════════════════");
    console.log("  MathPix Total Downloader - Phase 4 Test Suite");
    console.log("═══════════════════════════════════════════════════\n");

    // Prerequisites check
    const prereqsPassed = this.checkPrerequisites();
    if (!prereqsPassed) {
      console.error("Prerequisites check failed. Cannot continue.");
      return false;
    }

    console.log("");

    // Individual component tests
    console.log("STEP 1: Component Tests");
    console.log("─────────────────────────────────────────\n");

    const sanitizationPassed = this.testApiSanitization();
    const debugPassed = this.testDebugFormatting();
    const metadataPassed = this.testMetadataGeneration();
    const readmePassed = this.testReadmeGeneration();

    console.log("\nStep 1 Results:");
    console.log(
      sanitizationPassed
        ? "✓ Sanitization test passed"
        : "✗ Sanitization test failed",
    );
    console.log(
      debugPassed
        ? "✓ Debug formatting test passed"
        : "✗ Debug formatting test failed",
    );
    console.log(
      metadataPassed
        ? "✓ Metadata generation test passed"
        : "✗ Metadata generation test failed",
    );
    console.log(
      readmePassed
        ? "✓ README generation test passed"
        : "✗ README generation test failed",
    );

    // Data collection test
    console.log("\n\nSTEP 2: Data Collection Test");
    console.log("─────────────────────────────────────────\n");

    const collectionPassed = await this.testDataCollection();

    // Full ZIP creation test
    console.log("\n\nSTEP 3: Complete ZIP Creation Test");
    console.log("─────────────────────────────────────────\n");

    await this.testPhase4ZipCreation();

    // Summary
    console.log("\n═══════════════════════════════════════════════════");
    console.log("  Phase 4 Test Suite Complete");
    console.log("═══════════════════════════════════════════════════\n");

    const allPassed =
      sanitizationPassed &&
      debugPassed &&
      metadataPassed &&
      readmePassed &&
      collectionPassed;
    console.log(allPassed ? "✓ All tests passed!" : "✗ Some tests failed");

    return allPassed;
  },
};

// ============================================================================
// INITIALIZATION
// ============================================================================

logInfo("MathPix Total Downloader loaded (Phase 4 Complete)");
logInfo("✓ Source file collection (Phase 2)");
logInfo("✓ Results format collection (Phase 3)");
logInfo("✓ Data & debug collection (Phase 4)");
logInfo("Ready for Phase 5: UI Integration");

export default MathPixTotalDownloader;
