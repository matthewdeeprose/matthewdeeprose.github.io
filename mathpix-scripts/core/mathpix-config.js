/**
 * @fileoverview MathPix OCR System Configuration and Constants
 * @module MathPixConfig
 * @requires None - Standalone configuration module
 * @author MathPix Development Team
 * @version 1.0.0
 * @since 1.0.0
 *
 * @description
 * Central configuration module for the MathPix mathematics OCR system. Provides
 * GDPR-compliant privacy settings, API configuration, file validation rules,
 * and user interface messages. All settings are optimised for EU data sovereignty
 * and maximum privacy protection.
 *
 * Key Features:
 * - EU-specific API endpoints for GDPR compliance
 * - Privacy-first configuration with data retention opt-out
 * - Comprehensive file validation settings
 * - User experience configuration options
 * - Multilingual message templates with British spelling
 * - Configurable logging system integration
 *
 * Integration:
 * - Used by mathpix-api-client.js for API configuration
 * - Referenced by mathpix-privacy-manager.js for privacy settings
 * - Imported by UI components for validation and messaging
 * - Available globally via window.MATHPIX_CONFIG
 *
 * Privacy Compliance:
 * - Full GDPR compliance with EU-only processing
 * - Data retention disabled by default
 * - No machine learning training on user data
 * - Secure HTTPS transmission requirements
 *
 * Accessibility:
 * - WCAG 2.2 AA compliant message templates
 * - Screen reader friendly notification text
 * - Clear error messaging for assistive technology
 */

// Logging configuration (module level)
const LOG_LEVELS = { ERROR: 0, WARN: 1, INFO: 2, DEBUG: 3 };
const DEFAULT_LOG_LEVEL = LOG_LEVELS.WARN;
const ENABLE_ALL_LOGGING = false;
const DISABLE_ALL_LOGGING = false;

/**
 * @function shouldLog
 * @description Determines if a message should be logged based on current logging configuration
 * @param {number} level - The log level to check (0=ERROR, 1=WARN, 2=INFO, 3=DEBUG)
 * @returns {boolean} True if the message should be logged
 * @since 1.0.0
 */
function shouldLog(level) {
  if (DISABLE_ALL_LOGGING) return false;
  if (ENABLE_ALL_LOGGING) return true;
  return level <= DEFAULT_LOG_LEVEL;
}

/**
 * @function logError
 * @description Logs error messages if error logging is enabled
 * @param {string} message - The error message to log
 * @param {...any} args - Additional arguments to pass to console.error
 * @since 1.0.0
 */
function logError(message, ...args) {
  if (shouldLog(LOG_LEVELS.ERROR)) console.error(message, ...args);
}

/**
 * @function logWarn
 * @description Logs warning messages if warning logging is enabled
 * @param {string} message - The warning message to log
 * @param {...any} args - Additional arguments to pass to console.warn
 * @since 1.0.0
 */
function logWarn(message, ...args) {
  if (shouldLog(LOG_LEVELS.WARN)) console.warn(message, ...args);
}

/**
 * @function logInfo
 * @description Logs informational messages if info logging is enabled
 * @param {string} message - The info message to log
 * @param {...any} args - Additional arguments to pass to console.log
 * @since 1.0.0
 */
function logInfo(message, ...args) {
  if (shouldLog(LOG_LEVELS.INFO)) console.log(message, ...args);
}

/**
 * @function logDebug
 * @description Logs debug messages if debug logging is enabled
 * @param {string} message - The debug message to log
 * @param {...any} args - Additional arguments to pass to console.log
 * @since 1.0.0
 */
function logDebug(message, ...args) {
  if (shouldLog(LOG_LEVELS.DEBUG)) console.log(message, ...args);
}

/**
 * @namespace MATHPIX_CONFIG
 * @description Comprehensive configuration object for the MathPix OCR system
 *
 * @property {Object} ENDPOINTS - Regional API endpoints (US/EU/ASIA). There is
 *   no flat API_BASE key: the base URL is per-region and resolved at runtime by
 *   MathPixAPIClient.updateApiBase() from the selected endpoint.
 * @property {Object} DEFAULT_REQUEST - Default API request configuration with privacy settings
 * @property {Object} PRIVACY - Privacy and GDPR compliance configuration
 * @property {Object} USER_EXPERIENCE - User interface and workflow configuration
 * @property {Array<string>} SUPPORTED_TYPES - File types supported for mathematics processing
 * @property {number} MAX_FILE_SIZE - Maximum file size in bytes (10MB)
 * @property {number} TIMEOUT - API request timeout in milliseconds
 * @property {Object} MESSAGES - User-facing messages and notifications
 * @property {Object} PRIVACY_MESSAGES - Privacy-specific message templates
 *
 * @example
 * import MATHPIX_CONFIG from './mathpix-config.js';
 *
 * // Check if file type is supported
 * const isSupported = MATHPIX_CONFIG.SUPPORTED_TYPES.includes(file.type);
 *
 * // Resolve the API base for the selected region
 * const apiUrl = `${MATHPIX_CONFIG.ENDPOINTS.EU.baseUrl}/text`;
 *
 * @readonly
 * @since 1.0.0
 */
const MATHPIX_CONFIG = {
  /**
   * @memberof MATHPIX_CONFIG
   * @type {Object}
   * @description Regional API endpoint configurations with feature availability matrix
   *
   * Three endpoints available:
   * - US: Full feature support, best latency for Americas
   * - EU: GDPR-compliant, fully EU-resident, full feature support as measured
   *   on 5 August 2026 (see the latex_pdf note on the EU entry)
   * - Asia: Best latency for APAC — hostname and features UNVERIFIED
   *
   * @property {Object} US - United States endpoint configuration
   * @property {Object} EU - European Union endpoint configuration
   * @property {Object} ASIA - Asia Pacific endpoint configuration
   *
   * @since 2.0.0
   */
  ENDPOINTS: {
    US: {
      name: "United States",
      baseUrl: "https://api.mathpix.com/v3",
      location: "US East 1 (N. Virginia)",
      features: {
        text: true, // Image/Draw OCR
        strokes: true, // Handwriting recognition
        pdf: true, // PDF processing
        latex_pdf: true, // ✅ Available
        html: true, // HTML export
        docx: true, // DOCX export
        tex_zip: true, // LaTeX zip export
        pptx: true, // PowerPoint export
        lines_data: true, // Line-level data
      },
      dataLocality: "United States",
      gdprCompliant: false,
      recommendedFor: ["americas", "default"],
    },
    EU: {
      // Fully EU-resident deployment announced by Mathpix on 5 August 2026.
      // This REPLACED eu-central-1.api.mathpix.com, which Mathpix re-routed to
      // US infrastructure roughly a week later — so the old hostname would have
      // gone on serving under a European name while processing in the US.
      name: "European Union",
      baseUrl: "https://eu.api.mathpix.com/v3",
      location: "EU (Frankfurt / Falkenstein)",
      features: {
        text: true, // Image/Draw OCR
        strokes: true, // Handwriting recognition
        pdf: true, // PDF processing
        // Measured 5 August 2026 against eu.api.mathpix.com on BOTH surfaces
        // that can produce one — /v3/converter and /v3/pdf conversion_formats —
        // each returning a real %PDF against a US positive control. The former
        // `false` here ("confirmed by support") was stale: the same probe also
        // succeeded on the OLD eu-central-1 host, so the restriction had already
        // lapsed before this migration rather than being lifted by it.
        latex_pdf: true,
        html: true, // HTML export
        docx: true, // DOCX export
        tex_zip: true, // LaTeX zip export
        pptx: true, // PowerPoint export
        lines_data: true, // Line-level data
      },
      dataLocality: "European Union",
      gdprCompliant: true,
      recommendedFor: ["eu", "uk", "gdpr"],
    },
    ASIA: {
      // UNVERIFIED, and deliberately left alone. ap-southeast-1 is a regional
      // hostname of exactly the shape Mathpix consolidated for the EU (their
      // 5 August 2026 announcement named only the EU ones, but did not say the
      // others were safe). Neither its reachability nor its feature matrix has
      // been measured. Confirm with Mathpix support before relying on this.
      name: "Asia Pacific",
      baseUrl: "https://ap-southeast-1.api.mathpix.com/v3",
      location: "SE Asia (Singapore)",
      features: {
        text: true,
        strokes: true,
        pdf: true,
        latex_pdf: true, // Assumed available — NOT measured (see note above)
        html: true,
        docx: true,
        tex_zip: true,
        pptx: true,
        lines_data: true,
      },
      dataLocality: "Singapore",
      gdprCompliant: false,
      recommendedFor: ["asia", "apac"],
    },
  },

  /**
   * @memberof MATHPIX_CONFIG
   * @type {string}
   * @description Default endpoint for new users (GDPR-safe default)
   * @default "EU"
   * @since 2.0.0
   */
  DEFAULT_ENDPOINT: "EU",

  /**
   * @memberof MATHPIX_CONFIG
   * @type {Object}
   * @description Document format metadata for multi-format support
   *
   * Provides format-specific configuration including MIME types, display names,
   * file size limits, preview capabilities, and UI categorisation. Used by
   * validation and preview systems to handle different document types appropriately.
   *
   * @property {Object} application/pdf - PDF document metadata
   * @property {string} name - Short format name for logging
   * @property {string} displayName - Human-readable name for UI display
   * @property {string} icon - Emoji icon for visual identification
   * @property {number} maxSize - Maximum file size in bytes
   * @property {boolean} showPdfPreview - Whether to show full PDF preview
   * @property {string} category - Format category (document/office)
   *
   * @example
   * const formatInfo = MATHPIX_CONFIG.DOCUMENT_FORMATS['application/pdf'];
   * console.log(formatInfo.displayName); // "PDF Document"
   * console.log(formatInfo.maxSize); // 536870912 (512MB)
   *
   * @accessibility Format metadata ensures appropriate handling for all users
   * @since 4.0.0
   */
  DOCUMENT_FORMATS: {
    "application/pdf": {
      name: "PDF",
      displayName: "PDF Document",
      icon: '<svg height="21" viewBox="0 0 21 21" width="21" xmlns="http://www.w3.org/2000/svg"><g fill="none" fill-rule="evenodd" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" transform="translate(4 3)"><path d="m12.5 12.5v-7l-5-5h-5c-1.1045695 0-2 .8954305-2 2v10c0 1.1045695.8954305 2 2 2h8c1.1045695 0 2-.8954305 2-2z"/><path d="m2.5 7.5h5"/><path d="m2.5 9.5h7"/><path d="m2.5 11.5h3"/><path d="m7.5.5v3c0 1.1045695.8954305 2 2 2h3"/></g></svg>',
      maxSize: 512 * 1024 * 1024, // 512MB
      showPdfPreview: true,
      category: "document",
    },
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": {
      name: "DOCX",
      displayName: "Word Document",
      icon: '<svg height="21" viewBox="0 0 21 21" width="21" xmlns="http://www.w3.org/2000/svg"><g fill="none" fill-rule="evenodd" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" transform="translate(4 3)"><path d="m12.5 12.5v-7l-5-5h-5c-1.1045695 0-2 .8954305-2 2v10c0 1.1045695.8954305 2 2 2h8c1.1045695 0 2-.8954305 2-2z"/><path d="m2.5 7.5h5"/><path d="m2.5 9.5h7"/><path d="m2.5 11.5h3"/><path d="m7.5.5v3c0 1.1045695.8954305 2 2 2h3"/></g></svg>',
      maxSize: 100 * 1024 * 1024, // 100MB
      showPdfPreview: false,
      category: "office",
    },
    "application/vnd.openxmlformats-officedocument.presentationml.presentation":
      {
        name: "PPTX",
        displayName: "PowerPoint Presentation",
        icon: '<svg height="21" viewBox="0 0 21 21" width="21" xmlns="http://www.w3.org/2000/svg"><g fill="none" fill-rule="evenodd" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" transform="translate(1 2)"><path d="m16.5 12.5v-10.01471863h-14v10.01471863c0 .5522847.44771525 1 1 1h12c.5522847 0 1-.4477153 1-1z"/><path d="m7.5 13.5-2 3.5"/><path d="m13.5 13.5-2 3" transform="matrix(-1 0 0 1 25 0)"/><path d="m.5 2.5h18"/><path d="m9.49894742.49789429c1.05502148.00261296 1.91822238.81840641 1.99543358 1.85289779l.0056181.1492082-4.00000003-.00210599c-.00105165-1.1045695.89437885-2 1.99894835-2z"/></g></svg>',
        maxSize: 100 * 1024 * 1024, // 100MB
        showPdfPreview: false,
        category: "office",
      },
  },

  /**
   * @memberof MATHPIX_CONFIG
   * @type {string}
   * @description localStorage key for endpoint preference
   * @since 2.0.0
   */
  ENDPOINT_PREFERENCE_KEY: "mathpix-selected-endpoint",

  /**
   * @memberof MATHPIX_CONFIG
   * @type {string}
   * @description localStorage key for GDPR warning dismissal
   * @since 2.0.0
   */
  GDPR_WARNING_DISMISSED_KEY: "mathpix-gdpr-warning-dismissed",

  /**
   * @memberof MATHPIX_CONFIG
   * @type {Object}
   * @description Default API request configuration optimised for privacy and comprehensive format support
   *
   * @property {Array<string>} formats - Output formats requested from API
   * @property {Object} metadata - API metadata settings with privacy protection
   * @property {boolean} metadata.improve_mathpix - Disabled to prevent training on user data
   * @property {Object} data_options - Additional data format options
   * @property {boolean} data_options.include_latex - Include LaTeX output format
   * @property {boolean} data_options.include_mathml - Include MathML output format
   * @property {boolean} data_options.include_asciimath - Include AsciiMath output format
   */
  DEFAULT_REQUEST: {
    formats: ["text", "data", "html", "markdown"], // ✅ Added "markdown" format
    metadata: { improve_mathpix: false }, // Privacy: No data improvement/training
    data_options: {
      include_latex: true,
      include_mathml: true,
      include_asciimath: true,
      include_table_html: true, // Enable HTML table extraction
      include_tsv: true, // Enable Tab-Separated Values extraction
    },
    enable_tables_fallback: true, // Better handling of complex tables
    // Phase 4: Chemistry — top-level params per MathPix support (Apr 2026)
    include_smiles: true, // SMILES notation for chemistry diagrams
    include_inchi: true, // InChI notation for chemistry diagrams
  },

  /**
   * @memberof MATHPIX_CONFIG
   * @type {Object}
   * @description Privacy and GDPR compliance configuration ensuring maximum user data protection
   *
   * @property {boolean} requireConsent - Always require explicit user consent before processing
   * @property {boolean} dataRetentionOptOut - Files automatically deleted within 24 hours
   * @property {boolean} noDataImprovement - User content not used for model training
   * @property {boolean} secureTransmission - HTTPS encryption required for all communications
   * @property {boolean} gdprCompliant - Full GDPR compliance maintained throughout processing
   * @property {string} processingLocation - Geographic location of data processing
   * @property {string} processingEndpoint - Specific API endpoint ensuring EU processing
   * @property {string} dataLocality - Jurisdiction where data processing occurs
   * @property {number} maxRetentionHours - Maximum data retention time in hours
   */
  PRIVACY: {
    requireConsent: true,
    dataRetentionOptOut: true,
    noDataImprovement: true,
    secureTransmission: true,
    gdprCompliant: true,
    processingLocation: "EU (Frankfurt / Falkenstein)",
    processingEndpoint: "eu.api.mathpix.com",
    dataLocality: "European Union",
    maxRetentionHours: 24,
  },

  /**
   * @memberof MATHPIX_CONFIG
   * @type {Object}
   * @description User experience configuration controlling workflow and interface behaviour
   *
   * @property {boolean} PRIVACY_MODAL_ENABLED - Controls display of privacy consent modal
   * @property {boolean} REQUIRE_FILE_CONFIRMATION - Requires explicit user confirmation before processing
   * @property {boolean} CLEANUP_AFTER_PROCESSING - Automatically hide preview elements after processing
   * @property {boolean} MOVE_BUTTON_TO_COMPARISON - Relocates action buttons to comparison panel
   * @property {boolean} SHOW_CONFIRMATION_BUTTON - Displays process confirmation button
   *
   * @accessibility All UI elements controlled by these settings maintain WCAG 2.2 AA compliance
   */
  USER_EXPERIENCE: {
    PRIVACY_MODAL_ENABLED: false,
    REQUIRE_FILE_CONFIRMATION: true,
    CLEANUP_AFTER_PROCESSING: true,
    MOVE_BUTTON_TO_COMPARISON: true,
    SHOW_CONFIRMATION_BUTTON: true,
  },

  /**
   * @memberof MATHPIX_CONFIG
   * @type {Array<string>}
   * @description File MIME types supported for mathematics OCR processing
   * @default ["image/jpeg", "image/png", "image/webp", "application/pdf"]
   */
  SUPPORTED_TYPES: [
    "image/jpeg",
    "image/png",
    "image/webp",
    "application/pdf",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document", // DOCX
    "application/vnd.openxmlformats-officedocument.presentationml.presentation", // PPTX
  ],

  /**
   * @memberof MATHPIX_CONFIG
   * @type {number}
   * @description Maximum file size in bytes (10MB limit for optimal processing performance)
   * @default 10485760
   */
  MAX_FILE_SIZE: 10 * 1024 * 1024,

  /**
   * @memberof MATHPIX_CONFIG
   * @type {number}
   * @description API request timeout in milliseconds (30 second limit for images)
   * @default 30000
   */
  TIMEOUT: 30000,

  /**
   * @memberof MATHPIX_CONFIG
   * @type {Object}
   * @description Phase 2.1: PDF Document Processing Configuration
   *
   * @property {number} MAX_PDF_SIZE - Maximum PDF file size in bytes (512MB limit)
   * @property {number} PDF_TIMEOUT - PDF processing timeout in milliseconds (5 minute limit)
   * @property {number} STATUS_POLL_INTERVAL - Polling interval for PDF status checks (2 seconds)
   * @property {number} MAX_STATUS_POLLS - Maximum number of status polling attempts (150 = 5 minutes)
   * @property {Array<string>} SUPPORTED_PDF_FORMATS - Output formats available for PDF documents
   * @property {Object} DEFAULT_PDF_OPTIONS - Default PDF processing options
   * @property {string} DEFAULT_PDF_OPTIONS.page_range - Default page range selection
   * @property {Array<string>} DEFAULT_PDF_OPTIONS.formats - Default output formats
   * @property {Object} PDF_PAGE_LIMITS - Page processing limits for different tiers
   * @property {number} PDF_PAGE_LIMITS.free - Free tier page limit
   * @property {number} PDF_PAGE_LIMITS.preview - Preview processing limit
   * @property {number} PDF_PAGE_LIMITS.max - Maximum pages per document
   *
   * @accessibility All PDF processing maintains full accessibility compliance
   * @since 2.1.0
   */
  PDF_PROCESSING: {
    MAX_PDF_SIZE: 512 * 1024 * 1024, // 512MB limit for comprehensive documents
    PDF_TIMEOUT: 5 * 60 * 1000, // 5 minute timeout for PDF processing
    STATUS_POLL_INTERVAL: 2000, // Poll every 2 seconds for status updates
    MAX_STATUS_POLLS: 150, // Maximum 150 polls (5 minutes at 2-second intervals)
    // FORMAT-REGISTRY-SIBLING: adding/removing a format? grep FORMAT-REGISTRY-SIBLING and visit every hit (plus the tools.html checkbox/tab/panel blocks).
    SUPPORTED_PDF_FORMATS: ["mmd", "html", "tex.zip", "docx"],
    DEFAULT_PDF_OPTIONS: {
      page_range: null, // No page range = process all pages
      formats: ["mmd", "html"],
    },
    PDF_PAGE_LIMITS: {
      free: 10, // Free processing up to 10 pages
      preview: 10, // Preview mode limit
      max: 1000, // Technical maximum per document
    },
  },

  /**
   * @memberof MATHPIX_CONFIG
   * @type {Object}
   * @description PDF API request configuration for document processing
   *
   * @property {Object} metadata - PDF-specific metadata settings
   * @property {boolean} metadata.improve_mathpix - Always disabled for privacy
   * @property {Object} conversion_formats - Available output formats for PDFs
   * @property {boolean} conversion_formats.mmd - MultiMarkdown with mathematical notation
   * @property {boolean} conversion_formats.html - HTML with MathML rendering
   * @property {boolean} conversion_formats.latex - LaTeX document format
   * @property {boolean} conversion_formats.docx - Microsoft Word format
   * @property {Object} ocr_settings - OCR optimization for mathematical content
   * @property {boolean} ocr_settings.math_inline_delimiters - Enable inline math detection
   * @property {boolean} ocr_settings.math_display_delimiters - Enable display math detection
   * @property {boolean} ocr_settings.rm_spaces - Remove unnecessary spaces
   * @property {boolean} ocr_settings.rm_fonts - Remove font specifications
   *
   * @privacy All settings optimised for maximum privacy protection
   * @since 2.1.0
   */
  DEFAULT_PDF_REQUEST: {
    metadata: { improve_mathpix: false }, // Privacy: No data improvement/training
    conversion_formats: {
      // Note: MMD is the default output format, not a conversion format
      "tex.zip": false, // LaTeX zip file (corrected from "latex")
      docx: false, // Microsoft Word format
      html: true, // HTML format (valid conversion format)
    },
    // Phase 5: Delimiter defaults at ROOT level (not in ocr_settings)
    // These will be overridden by user preferences from buildFinalProcessingOptions()
    math_inline_delimiters: ["$", "$"],
    math_display_delimiters: ["$$", "$$"],
    rm_spaces: true,
    rm_fonts: true,
    // Phase 5A-1: Chemistry recognition for PDFs
    include_smiles: true,
    include_inchi: true,
    // Phase 5F-1: Request cropped chemistry diagram images from PDF processing
    include_chemistry_as_image: true,
  },

  /**
   * @memberof MATHPIX_CONFIG
   * @type {Object}
   * @description User-facing messages and notifications with British spelling
   *
   * @property {string} UPLOAD_START - Message displayed when processing begins
   * @property {string} UPLOAD_SUCCESS - Success confirmation message
   * @property {string} UPLOAD_ERROR - Generic error message for failed processing
   * @property {string} COPY_SUCCESS - Confirmation when content copied to clipboard
   * @property {string} COPY_ERROR - Error message for failed copy operations
   * @property {string} PRIVACY_CONSENT_REQUIRED - Message when privacy consent needed
   * @property {string} PRIVACY_CONSENT_DENIED - Message when user declines processing
   * @property {string} PRIVACY_PROTECTION_ENABLED - Confirmation of privacy protection status
   *
   * @accessibility All messages designed for screen reader compatibility and clear communication
   */
  MESSAGES: {
    UPLOAD_START: "Processing mathematics...",
    UPLOAD_SUCCESS: "Mathematics converted successfully!",
    UPLOAD_ERROR: "Failed to process mathematics",
    COPY_SUCCESS: "Content copied to clipboard!",
    COPY_ERROR: "Failed to copy content",
    PRIVACY_CONSENT_REQUIRED: "Privacy consent required before processing",
    PRIVACY_CONSENT_DENIED:
      "Processing cancelled - privacy consent not granted",
    PRIVACY_PROTECTION_ENABLED:
      "Privacy protection enabled - no data retention",
    TABLE_DETECTED: "Table detected in image",
    TABLE_EXTRACTED: "Table data extracted successfully",
    TABLE_COPY_SUCCESS: "Table copied to clipboard!",
    NO_TABLE_DETECTED: "No table found in image",
    TABLE_PARSE_ERROR: "Table detected but parsing failed",
    TABLE_TOO_COMPLEX: "Table too complex - simplified extraction used",
    TABLE_EXPORT_FAILED: "Failed to export table data",
    MIXED_CONTENT_WARNING: "Image contains both mathematics and tables",
  },

  /**
   * @memberof MATHPIX_CONFIG
   * @type {Object}
   * @description PDF-specific user messages with British spelling and clear communication
   *
   * @property {string} PDF_UPLOAD_START - Message when PDF processing begins
   * @property {string} PDF_UPLOAD_SUCCESS - Success message for completed PDF processing
   * @property {string} PDF_PROCESSING - Status message during document conversion
   * @property {string} PDF_STATUS_CHECKING - Message while checking processing status
   * @property {string} PDF_DOWNLOAD_READY - Notification when downloads are available
   * @property {string} PDF_TIMEOUT_ERROR - Error message for processing timeouts
   * @property {string} PDF_SIZE_ERROR - Error for oversized PDF files
   * @property {string} PDF_FORMAT_ERROR - Error for unsupported PDF formats
   * @property {string} PDF_PAGE_LIMIT_ERROR - Error when page limit exceeded
   * @property {string} PDF_COPY_SUCCESS - Success message for content copying
   * @property {string} PDF_DOWNLOAD_SUCCESS - Success message for file downloads
   * @property {string} PDF_EXPORT_ERROR - Error message for failed exports
   *
   * @accessibility All PDF messages optimised for screen reader compatibility
   * @since 2.1.0
   */
  PDF_MESSAGES: {
    PDF_UPLOAD_START: "Uploading PDF document...",
    PDF_UPLOAD_SUCCESS: "PDF document processed successfully!",
    PDF_PROCESSING: "Converting document to mathematical formats...",
    PDF_STATUS_CHECKING: "Checking processing status...",
    PDF_DOWNLOAD_READY: "Document formats ready for download",
    PDF_TIMEOUT_ERROR:
      "PDF processing timed out - please try a smaller document",
    PDF_SIZE_ERROR: "PDF file too large (max 512MB) - please reduce file size",
    PDF_FORMAT_ERROR: "Invalid PDF format - please check file integrity",
    PDF_PAGE_LIMIT_ERROR:
      "Document exceeds page limit - please select specific pages",
    PDF_COPY_SUCCESS: "Document content copied to clipboard!",
    PDF_DOWNLOAD_SUCCESS: "Document downloaded successfully",
    PDF_EXPORT_ERROR: "Failed to export document - please try again",
  },

  /**
   * @memberof MATHPIX_CONFIG
   * @type {Object}
   * @description PDF processing status messages for user feedback during document conversion
   *
   * @property {string} UPLOADING - Document upload in progress
   * @property {string} QUEUED - Document queued for processing
   * @property {string} PROCESSING - Active document conversion
   * @property {string} COMPLETED - Processing successfully completed
   * @property {string} ERROR - Processing encountered errors
   * @property {string} TIMEOUT - Processing exceeded time limits
   *
   * @accessibility Status messages provide clear progress indication for all users
   * @since 2.1.0
   */
  PDF_STATUS_MESSAGES: {
    UPLOADING: "Uploading document to processing server...",
    QUEUED: "Document queued for processing...",
    PROCESSING: "Converting mathematical content...",
    COMPLETED: "Document processing completed",
    ERROR: "Processing encountered an error",
    TIMEOUT: "Processing time exceeded - document too complex",
  },

  /**
   * @memberof MATHPIX_CONFIG
   * @type {Object}
   * @description Privacy-specific message templates for consent workflow and policy information
   *
   * @property {string} CONSENT_TITLE - Title for privacy consent modal
   * @property {string} POLICY_TITLE - Title for detailed privacy policy display
   * @property {string} DATA_RETENTION_INFO - Information about automatic file deletion
   * @property {string} NO_DATA_IMPROVEMENT - Explanation of no-training policy
   * @property {string} SECURE_TRANSMISSION - Information about HTTPS encryption
   * @property {string} EU_PROCESSING_ONLY - Guarantee of EU-only processing
   * @property {string} DATA_LOCALITY - Explanation of data jurisdiction requirements
   * @property {string} GDPR_COMPLIANT - Confirmation of GDPR compliance
   *
   * @accessibility Messages designed for clear communication to all users including those using assistive technology
   */
  PRIVACY_MESSAGES: {
    CONSENT_TITLE: "Privacy & Processing Consent",
    POLICY_TITLE: "MathPix Privacy Policy & Data Handling",
    DATA_RETENTION_INFO: "Files automatically deleted within 24 hours",
    NO_DATA_IMPROVEMENT: "Your content will not be used to train AI models",
    SECURE_TRANSMISSION: "All data transmitted securely via HTTPS encryption",
    EU_PROCESSING_ONLY:
      "All processing guaranteed to occur within the European Union",
    DATA_LOCALITY: "Your data never leaves EU jurisdiction during processing",
    GDPR_COMPLIANT: "Full GDPR compliance with EU-only data processing",
  },

  /**
   * @memberof MATHPIX_CONFIG
   * @type {Object}
   * @description Table extraction and processing configuration
   *
   * @property {boolean} ENABLE_TSV_EXPORT - Enable Tab-Separated Values export format
   * @property {boolean} ENABLE_HTML_EXPORT - Enable HTML table format export
   * @property {boolean} ENABLE_MARKDOWN_EXPORT - Enable Markdown table format export
   * @property {string} DEFAULT_FORMAT - Default display format for extracted tables
   * @property {boolean} ENABLE_COMPLEX_TABLES - Use advanced parsing for complex tables
   * @property {number} MAX_TABLE_CELLS - Maximum cells to process (performance limit)
   *
   * @accessibility All table formats maintain WCAG 2.2 AA compliance with semantic HTML
   * @since 1.1.0
   */
  TABLE_PROCESSING: {
    ENABLE_TSV_EXPORT: true,
    ENABLE_HTML_EXPORT: true,
    ENABLE_MARKDOWN_EXPORT: true,
    DEFAULT_FORMAT: "html",
    ENABLE_COMPLEX_TABLES: true,
    MAX_TABLE_CELLS: 1000,
  },

  /**
   * @memberof MATHPIX_CONFIG
   * @type {Object}
   * @description Total Downloader configuration for comprehensive ZIP archive creation
   *
   * Provides configuration for creating complete archives of MathPix processing results,
   * including source files, conversion formats, API data, and auto-generated documentation.
   * Designed for archival, quality assurance, and document remediation workflows.
   *
   * @property {string} FILENAME_TEMPLATE - Template for generated ZIP filenames with timestamp placeholder
   * @property {string} FILENAME_SUFFIX - Suffix appended to custom filenames
   * @property {string} METADATA_ONLY_SUFFIX - Suffix for metadata-only archives (partial failure mode)
   * @property {Object} DIRECTORIES - ZIP archive folder structure
   * @property {string} DIRECTORIES.SOURCE - Folder for original source files (images, PDFs, etc.)
   * @property {string} DIRECTORIES.RESULTS - Folder for conversion results (LaTeX, MathML, HTML, etc.)
   * @property {string} DIRECTORIES.DATA - Folder for metadata and API request/response data
   * @property {Object} MESSAGES - User-facing progress and status messages with British spelling
   * @property {RegExp} FILENAME_ALLOWED_CHARS - Regex for allowed filename characters
   * @property {string} FILENAME_REPLACEMENT - Replacement character for disallowed filename characters
   * @property {number} CLIPBOARD_JPG_QUALITY - JPEG quality for clipboard images (0.0-1.0)
   * @property {string} CANVAS_PNG_FORMAT - Format for canvas snapshots
   *
   * @example
   * // Access configuration
   * const config = MATHPIX_CONFIG.TOTAL_DOWNLOADER;
   * const filename = config.FILENAME_TEMPLATE.replace('{timestamp}', '2025-10-14-143022');
   *
   * @accessibility All generated archives maintain full accessibility with semantic structure
   * @since 1.0.0
   */
  TOTAL_DOWNLOADER: {
    // Filename configuration
    FILENAME_TEMPLATE: "mathpix-results-{timestamp}",
    FILENAME_SUFFIX: "-mathpix",
    METADATA_ONLY_SUFFIX: "-metadata",

    // ZIP structure
    DIRECTORIES: {
      SOURCE: "source",
      RESULTS: "results",
      DATA: "data",
      EDITS: "edits",
      CONVERTED: "converted",
      HISTORY: "history",
    },

    // Progress messages (British spelling)
    MESSAGES: {
      START: "Preparing download...",
      COLLECT_SOURCE: "Collecting source files...",
      COLLECT_RESULTS: "Collecting conversion results...",
      COLLECT_DATA: "Collecting metadata...",
      GENERATE_README: "Generating documentation...",
      CREATE_ZIP: "Creating ZIP archive...",
      COMPLETE: "Download ready!",
      ERROR: "Download failed. See console for details.",
    },

    // File sanitisation (British spelling in comment)
    FILENAME_ALLOWED_CHARS: /[^a-zA-Z0-9\-_\.]/g,
    FILENAME_REPLACEMENT: "-",

    // Image quality (Phase 2)
    CLIPBOARD_JPG_QUALITY: 0.85,
    CANVAS_PNG_FORMAT: "image/png",
  },

  /**
   * @memberof MATHPIX_CONFIG
   * @type {Object}
   * @description Maths delimiter preset configurations for different LaTeX/Markdown ecosystems
   *
   * Provides standard delimiter formats optimised for various documentation systems
   * and mathematics rendering engines. Users can choose between Markdown-friendly,
   * traditional LaTeX, or MathJax-compatible delimiter styles.
   *
   * Each preset includes:
   * - Inline delimiters (for inline maths expressions like $x = 5$)
   * - Display delimiters (for display maths blocks like $$E = mc^2$$)
   * - Human-readable name for UI display
   * - Description explaining ecosystem compatibility
   *
   * @property {Object} markdown - Markdown-style delimiters using $ and $$
   * @property {Array<string>} markdown.inline - Inline maths delimiters ["$", "$"]
   * @property {Array<string>} markdown.display - Display maths delimiters ["$$", "$$"]
   * @property {string} markdown.name - Display name for UI
   * @property {string} markdown.description - Ecosystem compatibility information
   *
   * @property {Object} latex - Traditional LaTeX-style delimiters
   * @property {Array<string>} latex.inline - Inline maths delimiters ["\\(", "\\)"]
   * @property {Array<string>} latex.display - Display maths delimiters ["\\[", "\\]"]
   * @property {string} latex.name - Display name for UI
   * @property {string} latex.description - Traditional LaTeX notation information
   *
   * @property {Object} mathjax - MathJax-compatible delimiters
   * @property {Array<string>} mathjax.inline - Inline maths delimiters ["\\(", "\\)"]
   * @property {Array<string>} mathjax.display - Display maths delimiters ["\\[", "\\]"]
   * @property {string} mathjax.name - Display name for UI
   * @property {string} mathjax.description - MathJax compatibility information
   *
   * @example
   * // Access Markdown preset
   * const preset = MATHPIX_CONFIG.MATH_DELIMITER_PRESETS.markdown;
   * console.log(preset.inline); // ["$", "$"]
   * console.log(preset.display); // ["$$", "$$"]
   *
   * @example
   * // Use in API request
   * const apiRequest = {
   *   ...MATHPIX_CONFIG.DEFAULT_PDF_REQUEST,
   *   math_inline_delimiters: MATHPIX_CONFIG.MATH_DELIMITER_PRESETS.markdown.inline,
   *   math_display_delimiters: MATHPIX_CONFIG.MATH_DELIMITER_PRESETS.markdown.display
   * };
   *
   * @accessibility Delimiter choice affects output compatibility with assistive technology
   * @since 5.0.0
   */
  MATH_DELIMITER_PRESETS: {
    markdown: {
      inline: ["$", "$"],
      display: ["$$", "$$"],
      name: "Markdown Style",
      description: "Best for Markdown processors (Hugo, Jekyll, Pandoc)",
    },
    latex: {
      inline: ["\\(", "\\)"],
      display: ["\\[", "\\]"],
      name: "LaTeX Style",
      description: "Traditional LaTeX notation",
    },
    mathjax: {
      inline: ["\\(", "\\)"],
      display: ["\\[", "\\]"],
      name: "MathJax Compatible",
      description: "Compatible with MathJax rendering",
    },
  },

  /**
   * @memberof MATHPIX_CONFIG
   * @type {string}
   * @description Default delimiter preset for new users and initial configuration
   *
   * Set to 'markdown' for broadest ecosystem compatibility with modern static
   * site generators, documentation systems, and Markdown processors. The Markdown
   * style using $ and $$ delimiters is widely supported and requires less escaping
   * than traditional LaTeX backslash notation.
   *
   * Valid values: 'markdown', 'latex', 'mathjax'
   *
   * @default 'markdown'
   * @since 5.0.0
   */
  DEFAULT_DELIMITER_PRESET: "markdown",

  /**
   * @memberof MATHPIX_CONFIG
   * @type {Object}
   * @description MMD Preview System configuration for rendered preview of Mathpix Markdown
   *
   * Provides configuration for the CDN-based mathpix-markdown-it library integration,
   * view mode management, and future extensibility for split view and edit modes.
   *
   * @property {Object} CDN - CDN configuration for mathpix-markdown-it library
   * @property {Object} RENDER_OPTIONS - Options passed to markdownToHTML() function
   * @property {Object} VIEW_MODES - View mode constants
   * @property {Object} DEFAULTS - Default settings
   * @property {Object} FEATURES - Feature flags for staged rollout
   * @property {Object} MESSAGES - User-facing messages (British spelling)
   * @property {Object} ARIA - Accessibility configuration
   * @property {Object} LOAD_STATES - Load state constants
   *
   * @example
   * // Check if preview is enabled
   * if (MATHPIX_CONFIG.MMD_PREVIEW.FEATURES.PREVIEW_ENABLED) {
   *   // Load preview renderer
   * }
   *
   * @since 4.0.0
   */
  MMD_PREVIEW: {
    /**
     * CDN Configuration for mathpix-markdown-it library
     * @type {Object}
     */
    CDN: {
      URL: "https://cdn.jsdelivr.net/npm/mathpix-markdown-it@2.0.40/es5/bundle.js",
      VERSION: "2.0.40",
      LOAD_TIMEOUT: 15000, // 15 seconds
    },

    /**
     * Options passed to markdownToHTML() function
     * @type {Object}
     *
     * Accessibility:
     * - assistiveMml: adds hidden MathML (<mjx-assistive-mml>) to every rendered
     *   math expression, enabling screen readers to interpret mathematics
     * - Without the Speech Rule Engine (sre), aria-label text descriptions are
     *   not generated, but the MathML structural tree still provides meaningful
     *   screen reader output
     *
     * outMath:
     * - include_asciimath/include_latex/include_mathml: embeds hidden format
     *   elements in the DOM, required for the context menu export feature
     * - include_error: surfaces parse errors in the output for debugging
     *
     * @see https://github.com/Mathpix/mathpix-markdown-it#tmarkdownitoptions
     * @since 4.0.0
     * @updated 7.0.0 - Added accessibility and outMath configuration
     */
    RENDER_OPTIONS: {
      htmlTags: true,
      mmdExtensions: {
        smiles: true, // Phase 5C-3: Enable SMILES chemistry diagram rendering
      },
      accessibility: {
        assistiveMml: true, // Adds <mjx-assistive-mml> for screen reader access
      },
      outMath: {
        include_asciimath: true, // Required for context menu export
        include_latex: true, // Required for context menu export
        include_mathml: true, // Required for context menu export
        include_svg: true, // SVG output (default, explicit for clarity)
        include_table_html: true, // HTML table output (default, explicit)
        include_error: true, // Surface parse errors for debugging
      },
      // Keeps "(c)" as typed: the library's "replacements" rule would turn it into a copyright sign
      disableRules: ["replacements"],
    },

    /**
     * View mode constants
     * @type {Object}
     */
    VIEW_MODES: {
      CODE: "code",
      PREVIEW: "preview",
      SPLIT: "split", // Phase 4.1: Side-by-side code and preview
      PDF_SPLIT: "pdf_split", // Phase 4.2: PDF comparison view
      EDIT: "edit", // Future: Live editing mode
    },

    /**
     * Default settings
     * @type {Object}
     */
    DEFAULTS: {
      INITIAL_VIEW: "code",
      SPLIT_RATIO: 50, // Future: percentage for split view
      MAX_RETRY_ATTEMPTS: 3,
    },

    /**
     * Feature flags for staged rollout
     * @type {Object}
     */
    FEATURES: {
      PREVIEW_ENABLED: true,
      SPLIT_VIEW_ENABLED: true, // Phase 4.1: Enabled
      EDIT_MODE_ENABLED: false, // Future: Phase 4.3
      PDF_COMPARISON_ENABLED: true, // Phase 4.2: Enabled
      PREVIEW_PREPROCESS_FIGURES: true, // Phase 5F-3: Pre-process \includegraphics with <smiles> for preview
      // EX-34: Compare shows source, preview and PDF; a restored PDF session opens in Compare;
      // pane order from PANE_ORDER; focus after a restore goes to the view buttons; Resume is
      // remembered as the last input mode. One switch for all of it. Per-browser override:
      // localStorage["mathpix-source-first-view"] = "off" | "on" (read at call time).
      SOURCE_FIRST_VIEW: true,
      // TB-1: the page-check trial. Adds an empty "Check this page" tab after AI in Resume mode.
      // OFF by default. Per-browser override: localStorage["mathpix-page-check-trial"] = "on" | "off"
      // (read at call time).
      PAGE_CHECK_TRIAL: false,
      // LT-7: "Show on page" for everyone, without the trial's picture questions: the simple "Original page" tab,
      // the note card's button and "Show this line on page". ON by default since LT-10, after the owner's listen of
      // 23 December 2026. Per-browser override: localStorage["mathpix-show-on-page"] = "on" | "off" (read at call
      // time). The trial needs the same parts, so isShowOnPageOn() is also true while the trial is on.
      SHOW_ON_PAGE: true,
      // EX-38: typing in the Resume source stops forcing a whole-page layout on every key, and the
      // PDF pane draws the pages near the view first. One switch for both. Per-browser override:
      // localStorage["mathpix-fast-resume-view"] = "off" | "on" (read at call time).
      FAST_RESUME_VIEW: true,
      // AP-B2: the "Accessible tagged PDF" tick box in the Resume and Convert MMD lists. ON by default since AP-B6
      // (the owner's ruling, 22 December 2026). It is shown only to a signed-in person. Per-browser override:
      // localStorage["mathpix-accessible-pdf"] = "on" | "off" (read at call time).
      ACCESSIBLE_PDF: true,
      // NC-3: after a correction, code writes a unit typed as maths letters (3mm) as a unit, with one note.
      // ON by default. Per-browser override: localStorage["mathpix-mend-units"] = "on" | "off" (read at call time).
      MEND_UNITS: true,
    },

    /** NC-3: storage key for the unit mend override. */
    MEND_UNITS_STORAGE: Object.freeze({
      FLAG: "mathpix-mend-units",
    }),

    /**
     * NC-3: are units written as units after a correction? The override in localStorage ("on" or "off") wins over
     * the config default; any other value falls back to the config. Read at call time, never cached.
     * @returns {boolean}
     */
    isMendUnitsOn() {
      let override = null;
      try {
        override = window.localStorage?.getItem(this.MEND_UNITS_STORAGE.FLAG);
      } catch (e) {
        override = null;
      }
      if (override === "off") return false;
      if (override === "on") return true;
      return this.FEATURES.MEND_UNITS === true;
    },

    /** AP-B2: storage key for the Accessible tagged PDF override. */
    ACCESSIBLE_PDF_STORAGE: Object.freeze({
      FLAG: "mathpix-accessible-pdf",
    }),

    /**
     * AP-B2: is the Accessible tagged PDF option switched on? The override in localStorage ("on" or "off") wins
     * over the config default; any other value falls back to the config. Read at call time, never cached.
     * @returns {boolean}
     */
    isAccessiblePdfOn() {
      let override = null;
      try {
        override = window.localStorage?.getItem(this.ACCESSIBLE_PDF_STORAGE.FLAG);
      } catch (e) {
        override = null;
      }
      if (override === "off") return false;
      if (override === "on") return true;
      return this.FEATURES.ACCESSIBLE_PDF === true;
    },

    /** EX-38: storage key for the fast Resume view override. */
    FAST_RESUME_STORAGE: Object.freeze({
      FLAG: "mathpix-fast-resume-view",
    }),

    /**
     * EX-38: is the fast Resume view on? The override in localStorage ("on" or "off") wins over the
     * config default; any other value falls back to the config. Read at call time, never cached.
     * @returns {boolean}
     */
    isFastResumeViewOn() {
      let override = null;
      try {
        override = window.localStorage?.getItem(this.FAST_RESUME_STORAGE.FLAG);
      } catch (e) {
        override = null;
      }
      if (override === "off") return false;
      if (override === "on") return true;
      return this.FEATURES.FAST_RESUME_VIEW === true;
    },

    /** TB-1: storage key for the page-check trial override. */
    PAGE_CHECK_STORAGE: Object.freeze({
      FLAG: "mathpix-page-check-trial",
    }),

    /**
     * TB-1: is the page-check trial on? The override in localStorage ("on" or "off") wins over the
     * config default; any other value falls back to the config. Read at call time, never cached.
     * @returns {boolean}
     */
    isPageCheckTrialOn() {
      let override = null;
      try {
        override = window.localStorage?.getItem(this.PAGE_CHECK_STORAGE.FLAG);
      } catch (e) {
        override = null;
      }
      if (override === "off") return false;
      if (override === "on") return true;
      return this.FEATURES.PAGE_CHECK_TRIAL === true;
    },

    /** LT-7: storage key for the Show on page override. */
    SHOW_ON_PAGE_STORAGE: Object.freeze({
      FLAG: "mathpix-show-on-page",
    }),

    /**
     * LT-7: is the Show on page switch ITSELF on? The override in localStorage ("on" or "off") wins over the
     * config default; any other value falls back to the config. Read at call time, never cached. Only "Show this
     * line on page" asks this; everything the trial also needs asks isShowOnPageOn().
     * @returns {boolean}
     */
    isShowOnPageSwitchOn() {
      let override = null;
      try {
        override = window.localStorage?.getItem(this.SHOW_ON_PAGE_STORAGE.FLAG);
      } catch (e) {
        override = null;
      }
      if (override === "off") return false;
      if (override === "on") return true;
      return this.FEATURES.SHOW_ON_PAGE === true;
    },

    /**
     * LT-7: are the parts "Show on page" needs switched on (line ties, the page tab, the note card's button)? True
     * when either the Show on page switch or the page-check trial is on.
     * @returns {boolean}
     */
    isShowOnPageOn() {
      return this.isPageCheckTrialOn() || this.isShowOnPageSwitchOn();
    },

    /**
     * EX-34: left-to-right (and DOM, and Tab) order of the three panes in Compare and in
     * Split with Show PDF. Names: "code" (source), "preview", "pdf". A bad value falls back
     * to this default with one warning.
     * @type {string[]}
     */
    PANE_ORDER: ["code", "preview", "pdf"],

    /** EX-34: storage keys (override flag, last MathPix input mode). */
    SOURCE_FIRST_STORAGE: Object.freeze({
      FLAG: "mathpix-source-first-view",
      LAST_INPUT_MODE: "mathpix-last-input-mode",
    }),

    /**
     * EX-34: is the source-first view on? The override in localStorage wins over the
     * config default. Read at call time, never cached.
     * @returns {boolean}
     */
    isSourceFirstViewOn() {
      let override = null;
      try {
        override = window.localStorage?.getItem(
          this.SOURCE_FIRST_STORAGE.FLAG,
        );
      } catch (e) {
        override = null;
      }
      if (override === "off") return false;
      if (override === "on") return true;
      return this.FEATURES.SOURCE_FIRST_VIEW === true;
    },

    /**
     * EX-34: the validated pane order. Tests may set an override with
     * _setPaneOrderOverrideForTests (never a shipped URL flag).
     * @returns {string[]}
     */
    getPaneOrder() {
      const fallback = ["code", "preview", "pdf"];
      const wanted = this._paneOrderOverride || this.PANE_ORDER;
      const ok =
        Array.isArray(wanted) &&
        wanted.length === 3 &&
        fallback.every((name) => wanted.includes(name));
      if (!ok) {
        logWarn("PANE_ORDER is not a permutation of code, preview, pdf; using the default", wanted);
        return fallback.slice();
      }
      return wanted.slice();
    },

    /**
     * EX-34: remember the last MathPix input mode (flag on only).
     * @param {string} mode - "upload" | "draw" | "camera" | "convert" | "resume"
     * @returns {boolean} true when written
     */
    rememberInputMode(mode) {
      if (!this.isSourceFirstViewOn()) return false;
      try {
        window.localStorage.setItem(this.SOURCE_FIRST_STORAGE.LAST_INPUT_MODE, mode);
        return true;
      } catch (e) {
        logWarn("Could not remember the last input mode", e);
        return false;
      }
    },

    /** EX-34: the remembered input mode, or null (flag off, nothing stored). */
    getRememberedInputMode() {
      if (!this.isSourceFirstViewOn()) return null;
      try {
        return window.localStorage.getItem(this.SOURCE_FIRST_STORAGE.LAST_INPUT_MODE);
      } catch (e) {
        return null;
      }
    },

    _paneOrderOverride: null,
    _setPaneOrderOverrideForTests(order) {
      this._paneOrderOverride = order;
    },

    /**
     * EX-34: put the three pane containers into the configured order as siblings of one
     * parent (never to another container, no CSS order). Run once at init, only when the
     * flag is on.
     * @param {{code: HTMLElement, preview: HTMLElement, pdf: HTMLElement}} panes
     * @returns {string[]|null} the order applied, or null when nothing was done
     */
    applyPaneOrder(panes) {
      if (!this.isSourceFirstViewOn()) return null;
      const { code, preview, pdf } = panes || {};
      if (!code || !preview || !pdf) return null;
      const parent = code.parentElement;
      if (!parent || preview.parentElement !== parent || pdf.parentElement !== parent) {
        logWarn("Panes do not share one parent; pane order not applied");
        return null;
      }
      const order = this.getPaneOrder();
      // anchor: the node after the last of the three in current DOM order
      const all = [code, preview, pdf];
      const last = all.reduce((a, b) =>
        a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? b : a,
      );
      const anchor = last.nextSibling;
      order.forEach((name) => parent.insertBefore(panes[name], anchor));
      logInfo("Pane order applied", order);
      return order;
    },

    /**
     * Split view configuration
     * Controls the side-by-side code/preview display
     * @type {Object}
     * @since 4.1.0
     */
    SPLIT_VIEW: {
      DEFAULT_RATIO: 0.5, // 50/50 split
      MIN_PANE_WIDTH: 200, // Minimum pane width in pixels
      MOBILE_BREAKPOINT: 768, // Stack vertically below this width
      DIVIDER_WIDTH: 1, // Divider line width in pixels
      // Future extension hooks
      ENABLE_RESIZE: false, // Drag to resize (future)
      ENABLE_SCROLL_SYNC: false, // Sync scrolling (future)
      ENABLE_COLLAPSE: false, // Double-click collapse (future)
    },

    /**
     * Edit mode configuration (future Phase 4.2)
     * Controls live editing behaviour
     * @type {Object}
     * @since 4.1.0
     */
    EDIT_MODE: {
      ENABLED: false, // Master toggle (future)
      DEBOUNCE_MS: 500, // Preview update delay
      WARN_ON_NAVIGATE: true, // Show unsaved warning
      AUTO_SAVE: false, // Auto-save to localStorage
    },

    /**
     * Keyboard shortcuts configuration (future extension)
     * @type {Object}
     * @since 4.1.0
     */
    KEYBOARD_SHORTCUTS: {
      ENABLED: false, // Master toggle (future)
      VIEW_CODE: "Ctrl+1",
      VIEW_PREVIEW: "Ctrl+2",
      VIEW_SPLIT: "Ctrl+3",
      TOGGLE_EDIT: "Ctrl+E",
      FULL_SCREEN: "F11",
    },

    /**
     * User-facing messages (British spelling)
     * @type {Object}
     */
    MESSAGES: {
      LOADING: "Loading preview renderer...",
      LOAD_SUCCESS: "Preview renderer ready",
      LOAD_ERROR: "Failed to load preview renderer",
      LOAD_TIMEOUT: "Preview renderer timed out",
      RENDER_ERROR: "Failed to render preview",
      RETRY_PROMPT: "Click to retry loading",
      NO_CONTENT: "No MMD content available to preview",
      RETRY_ATTEMPT: "Retrying... (attempt {current} of {max})",
      // Split view messages (Phase 4.1)
      SPLIT_VIEW: "Viewing code and preview",
      PDF_SPLIT_VIEW: "Comparing PDF and preview",
      // Edit mode messages (future)
      UNSAVED_WARNING:
        "You have unsaved changes. Are you sure you want to leave?",
      EDIT_MODE_ON: "Edit mode enabled",
      EDIT_MODE_OFF: "Edit mode disabled",
    },

    /**
     * Accessibility configuration
     * @type {Object}
     */
    ARIA: {
      VIEW_TOGGLE_LABEL: "MMD view options",
      CODE_VIEW_LABEL: "View raw MMD code",
      PREVIEW_VIEW_LABEL: "View rendered preview",
      SPLIT_VIEW_LABEL: "View code and preview side by side",
      EDIT_VIEW_LABEL: "Edit MMD with live preview",
      LOADING_ANNOUNCEMENT: "Loading preview renderer, please wait",
      LOADED_ANNOUNCEMENT: "Preview renderer loaded successfully",
      ERROR_ANNOUNCEMENT: "Preview renderer failed to load",
      VIEW_CHANGED_ANNOUNCEMENT: "Now viewing {view}",
      RETRY_ANNOUNCEMENT: "Retrying preview load",
      // Split view ARIA labels (Phase 4.1)
      SPLIT_VIEW: "Split view showing code and preview side by side",
      SPLIT_BUTTON: "Split view",
      CODE_PANE: "Code pane",
      PREVIEW_PANE: "Preview pane",
      DIVIDER: "Resize divider between code and preview panes",
      // PDF comparison ARIA labels (Phase 4.2)
      PDF_SPLIT_VIEW:
        "PDF comparison view showing original PDF and rendered preview",
    },

    /**
     * Load state constants (for internal use)
     * @type {Object}
     */
    LOAD_STATES: {
      IDLE: "idle",
      LOADING: "loading",
      READY: "ready",
      ERROR: "error",
    },
  },

  /**
   * @memberof MATHPIX_CONFIG
   * @type {Object}
   * @description Phase 6.1: Convert API configuration for MMD to document format conversion
   *
   * The Convert API enables conversion of MMD (Mathpix Markdown) content to various
   * document formats including DOCX, PDF, LaTeX, and PowerPoint. This configuration
   * provides endpoint settings, polling parameters, format metadata, and default options.
   *
   * Key Features:
   * - Asynchronous conversion with status polling
   * - Seven output formats: md, docx, tex.zip, html, pdf, latex.pdf, pptx
   * - British English defaults for document generation
   * - Configurable polling intervals and timeout limits
   * - Format-specific customisation options
   *
   * @property {string} ENDPOINT - Convert API endpoint URL
   * @property {number} POLL_INTERVAL_MS - Milliseconds between status checks
   * @property {number} MAX_POLL_ATTEMPTS - Maximum polling attempts before timeout
   * @property {number} MAX_MMD_SIZE_BYTES - Maximum MMD content size (10MB)
   * @property {Object} FORMATS - Format metadata with labels, extensions, and MIME types
   * @property {Object} DEFAULT_OPTIONS - Format-specific default conversion options
   * @property {Object} MESSAGES - User-facing messages with British spelling
   *
   * @example
   * // Start a conversion
   * const client = getMathPixConvertClient();
   * const result = await client.convertAndDownload(mmdContent, ['docx', 'pdf']);
   *
   * @accessibility All generated documents maintain semantic structure for accessibility
   * @since 6.1.0
   */
  CONVERT: {
    /**
     * Convert API endpoint
     * @type {string}
     * @description Uses the main MathPix API endpoint (not EU-specific as Convert API
     * may not be available in all regions - documentation does not specify regional endpoints)
     */
    ENDPOINT: "https://api.mathpix.com/v3/converter",

    /**
     * Polling configuration
     * @type {number}
     * @description Interval between status checks when waiting for conversion completion
     */
    POLL_INTERVAL_MS: 2000, // 2 seconds between status checks

    /**
     * Maximum polling attempts
     * @type {number}
     * @description 60 attempts × 2 seconds = 2 minutes maximum wait time
     */
    MAX_POLL_ATTEMPTS: 60,

    /**
     * Maximum MMD content size
     * @type {number}
     * @description API limit is 10MB for the JSON request body
     */
    MAX_MMD_SIZE_BYTES: 10 * 1024 * 1024, // 10MB

    /**
     * F-M Phase 4 — embedding policy for resume-mode convert.
     *
     * Replaces the prior reverse-translation-to-CDN behaviour in
     * getMMDForAPI with a bytes-first embedding policy. For each image
     * with live registry bytes (post-swap content, chemistry RDKit
     * renders, user-added uploads), encode the bytes to the smallest
     * candidate dataURI and embed. Fall back to CDN URL only when no
     * live bytes are available.
     *
     * See pre-stage-7-prompt-03b-f-m-convert-strategy.md §4 for the
     * encoder-selection rule and §4a for the WebP-behind-flag rationale.
     *
     * @memberof MATHPIX_CONFIG.CONVERT
     */
    EMBEDDING: {
      /**
       * JPEG quality for the JPEG candidate in the per-image encoder
       * comparison. q90 balances fidelity against file size; lower
       * values trade more aggressively. Reserved for tuning if real-
       * world payloads consistently push past MAX_MMD_SIZE_BYTES.
       * @type {number}
       */
      JPEG_QUALITY: 0.9,

      /**
       * Master flag for WebP encoder participation in the candidate
       * comparison. Default is `false` because Mathpix's Convert API
       * has format-specific WebP bugs in DOCX, PPTX, and LaTeX-PDF
       * output as of 29 May 2026 (DOCX/PPTX fix in code review, LaTeX-
       * PDF a separate follow-up). When the fixes deploy, set this to
       * `true` and the pickEncoders helper will add WebP to the
       * comparison for safe formats only.
       *
       * Flipping this alone does NOT bypass format safety — see
       * FORMATS_SUPPORTING_WEBP below.
       *
       * ⚠️ **Before flipping this, fix `_encodeCached`'s memo key**
       * (session-restorer-images.js). That memo is keyed on the registry id
       * ALONE, so the first encode of an image decides its codec for every
       * later call in the session, whatever encoder list the caller passes.
       * Harmless today only because `pickEncoders` has a single possible
       * return while this flag is `false` (measured 27 July 2026: it returns
       * `["png","jpeg"]` for every input). Set this to `true` and it returns
       * two distinct sets — and a session that converts to `html` first and
       * `docx` second will serve the memoised **WebP** dataURI to DOCX,
       * defeating FORMATS_SUPPORTING_WEBP entirely. Fix: include the encoder
       * set in the memo key.
       * @type {boolean}
       */
      ENABLE_WEBP_EMBEDDING: false,

      /**
       * Output formats that render WebP dataURIs cleanly. The
       * pickEncoders helper consults this list when ENABLE_WEBP_EMBEDDING
       * is true: WebP joins the encoder comparison only if EVERY
       * selected format is on this list (format-aware activation).
       *
       * Update list as Mathpix's fixes deploy. Today's WebP-safe set
       * is the non-DOCX, non-PPTX, non-LaTeX-rendering formats:
       *   - html, html.zip  (HTML rendering)
       *   - pdf  (PDF via HTML rendering)
       *   - md, md.zip, mmd.zip  (markdown / mmd archives, dataURI preserved)
       *
       * Excluded today:
       *   - docx  (Mathpix Content_Types omission, fix in code review)
       *   - pptx  (same root cause as docx)
       *   - latex.pdf, tex.zip  (LaTeX engines don't natively support WebP)
       *
       * @type {Array<string>}
       */
      FORMATS_SUPPORTING_WEBP: ["html", "html.zip", "pdf", "md", "md.zip", "mmd.zip"],

      /**
       * Maximum encoded MMD size before pre-flight fires. Same as
       * MAX_MMD_SIZE_BYTES (10MB) — the API limit is the binding
       * constraint. Surfaced as a separate constant for clarity:
       * this is "size after embedding" rather than "size before".
       * @type {number}
       */
      MAX_EMBEDDED_MMD_SIZE_BYTES: 10 * 1024 * 1024,
    },

    /**
     * Available conversion formats with metadata
     * @type {Object}
     * @description Each format includes label, extension, binary flag, MIME type, and priority
     *
     * Priority values determine display order in UI (lower = higher priority):
     * 1 = DOCX (most commonly requested)
     * 2 = PDF (standard document format)
     * 3 = LaTeX ZIP (academic use)
     * 4 = LaTeX PDF (academic PDF)
     * 5 = HTML (web use)
     * 6 = Markdown (plain text)
     * 7 = PowerPoint (presentations)
     * 11 = Excel (tabular content only)
     */
    // FORMAT-REGISTRY-SIBLING: adding/removing a format? grep FORMAT-REGISTRY-SIBLING and visit every hit (plus the tools.html checkbox/tab/panel blocks).
    FORMATS: {
      docx: {
        label: "Word Document",
        extension: ".docx",
        binary: true,
        mimeType:
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        priority: 1,
        description: "Microsoft Word format with full formatting",
      },
      pdf: {
        label: "PDF",
        extension: "-html.pdf", // Parcel O-01: distinct from latex.pdf
        binary: true,
        mimeType: "application/pdf",
        priority: 2,
        description: "PDF rendered from HTML",
      },
      "tex.zip": {
        label: "LaTeX (ZIP)",
        extension: ".tex.zip",
        binary: true,
        mimeType: "application/zip",
        priority: 3,
        description: "LaTeX source files in ZIP archive",
      },
      "latex.pdf": {
        label: "LaTeX PDF",
        extension: "-latex.pdf", // Parcel O-01: distinct from pdf
        binary: true,
        mimeType: "application/pdf",
        priority: 4,
        description: "PDF rendered via LaTeX (higher quality maths)",
      },
      html: {
        label: "HTML",
        extension: ".html",
        binary: false,
        mimeType: "text/html",
        priority: 5,
        description: "Web page with MathML rendering",
      },
      md: {
        label: "Markdown",
        extension: ".md",
        binary: false,
        mimeType: "text/markdown",
        priority: 6,
        description: "Standard Markdown format",
      },
      pptx: {
        label: "PowerPoint",
        extension: ".pptx",
        binary: true,
        mimeType:
          "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        priority: 7,
        description: "Microsoft PowerPoint format",
      },
      "mmd.zip": {
        label: "MMD (ZIP)",
        extension: ".mmd.zip",
        binary: true,
        mimeType: "application/zip",
        priority: 8,
        description: "MMD source files in ZIP archive",
      },
      "md.zip": {
        label: "Markdown (ZIP)",
        extension: ".md.zip",
        binary: true,
        mimeType: "application/zip",
        priority: 9,
        description: "Markdown files in ZIP archive",
      },
      "html.zip": {
        label: "HTML (ZIP)",
        extension: ".html.zip",
        binary: true,
        mimeType: "application/zip",
        priority: 10,
        description: "HTML files in ZIP archive",
      },
      xlsx: {
        label: "Excel (xlsx)",
        extension: ".xlsx",
        binary: true,
        mimeType:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        priority: 11,
        description:
          "Microsoft Excel format — tabular content only; each detected table becomes its own sheet",
      },
    },

    /**
     * Default conversion options per format
     * @type {Object}
     * @description British English defaults for document generation
     *
     * DOCX options:
     * - font: Georgia (clear, readable serif font)
     * - fontSize: 22 (readable body text size)
     * - language: English (UK) (British spelling)
     * - orientation: portrait (standard document layout)
     *
     * PDF options:
     * - fontSize: 14 (clear reading size)
     * - margin: 70 (generous margins for readability)
     */
    DEFAULT_OPTIONS: {
      docx: {
        font: "Georgia",
        fontSize: "22",
        language: "English (UK)",
        orientation: "portrait",
      },
      pdf: {
        fontSize: "14",
        margin: "70",
      },
      html: {
        // Native MathML for browser-native math rendering (modern browsers all support).
        math_output_format: "mathml",
        // Runtime-injected speech text for screen readers (MathPix October 2025 release).
        // MathPix's auto-render script reads accessibility.include_speech from
        // window.MathpixRenderConfig and injects speech text + assistive MathML at runtime.
        // Static HTML (no JS) falls back to native MathML rendering. Verified by Test B.
        accessibility: {
          include_speech: true,
          // context_menu intentionally omitted — project already implements its own
          // copy-as-LaTeX/MathML/AsciiMath context menu in mathpix-math-context-menu.js.
          // Also silently ignored by the API when probed on 2026-05-02; see Re-check 1.
        },
      },
    },

    /**
     * User-facing messages with British spelling
     * @type {Object}
     * @description Status and progress messages for the conversion workflow
     */
    MESSAGES: {
      STARTING: "Starting conversion...",
      POLLING: "Converting: {format}...",
      POLLING_PROGRESS: "Converting ({completed}/{total} formats complete)...",
      COMPLETED: "Conversion complete!",
      ERROR: "Conversion failed: {error}",
      TIMEOUT: "Conversion timed out after {seconds} seconds",
      DOWNLOADING: "Downloading {format}...",
      DOWNLOAD_COMPLETE: "{format} ready for download",
      VALIDATION_ERROR: "Invalid MMD content",
      SIZE_ERROR: "MMD content exceeds 10MB limit",
      FORMAT_ERROR: "Unsupported format: {format}",
      PARTIAL_SUCCESS: "{completed} of {total} formats converted successfully",
      CANCELLED: "Conversion cancelled",
    },
  },

  // Phase 7C: Chemistry rendering presets
  CHEMISTRY_RENDERING: {
    STORAGE_KEY: "mathpix_chemistry_preset",
    CUSTOM_STORAGE_KEY: "mathpix_chemistry_custom_options",
    DEFAULT_PRESET: "skeletal",

    PRESETS: {
      skeletal: {
        label: "Skeletal",
        description:
          "Standard skeletal formula — compact, no explicit hydrogens",
        bondLineWidth: 2.0,
        // Bumped from 6/9 to 13/18 (Phase 12-1b follow-up): the previous
        // SmilesDrawer-derived sizes rendered atom labels too small to read
        // comfortably. 13/18 keeps headroom below RDKit's auto-shrink for
        // dense molecules while exceeding the legibility of High Contrast
        // (9/13). User-tuned across two iterations: 11/16 → 13/18.
        minFontSize: 13,
        maxFontSize: 18,
        atomColourPalette: "element",
        addHsInPlace: false,
        // Phase 12-4c (C3.5): useCoordGen made explicit on every preset.
        // Previously injected at runtime by _resolveRdkitDrawOptions; the
        // implicit-default pattern made `_populate*` reads via
        // `values.useCoordGen !== false` accidentally-correct rather than
        // intentional. Sub-decision 2 (b) of C3.5 lock.
        useCoordGen: true,
      },
      textbook: {
        // Preset KEY stays "textbook" for localStorage stability; UI label is
        // "All hydrogens" (see PRESETS.textbook.label and the matching
        // radio-button text in tools.html).
        label: "All hydrogens",
        description: "All hydrogens rendered explicitly — clearer for learning",
        bondLineWidth: 2.0,
        // Bumped from 8/11 to 13/18 alongside Skeletal/Monochrome.
        minFontSize: 13,
        maxFontSize: 18,
        atomColourPalette: "element",
        addHsInPlace: true,
        useCoordGen: true,
      },
      monochrome: {
        label: "Monochrome",
        description:
          "Single colour — suitable for print or high-contrast needs",
        bondLineWidth: 2.0,
        // Bumped from 6/9 to 13/18 alongside Skeletal/All hydrogens.
        minFontSize: 13,
        maxFontSize: 18,
        atomColourPalette: "monochrome",
        addHsInPlace: false,
        useCoordGen: true,
      },
      "high-contrast": {
        label: "High Contrast",
        description: "Bold bonds, large labels — optimised for visibility",
        bondLineWidth: 3.0,
        // Bumped from 9/13 to 20/26 alongside the other presets (Phase 12-1b
        // follow-up). Preserves the ~1.5× legibility advantage HC originally
        // had over Skeletal/Monochrome (HC was 9/13 when others were 6/9);
        // applied that ratio to the new 13/18 baseline.
        minFontSize: 20,
        maxFontSize: 26,
        atomColourPalette: "high-contrast",
        addHsInPlace: false,
        useCoordGen: true,
      },
    },

    // RDKit takes atomColourPalette as { atomicNumber: [r, g, b] } with floats
    // in 0–1 range. Atomic numbers covered: H(1), C(6), N(7), O(8), F(9),
    // P(15), S(16), Cl(17), Br(35), I(53). Plus a BACKGROUND entry per theme.
    // The Phase 7C-3 contrast swaps (light S/P, high-contrast S) are preserved.
    COLOUR_PALETTES: {
      element: {
        light: {
          1: [0.067, 0.067, 0.067], // H  #111111
          6: [0.067, 0.067, 0.067], // C  #111111
          7: [0.051, 0.278, 0.631], // N  #0d47a1
          8: [0.718, 0.11, 0.11], // O  #b71c1c
          9: [0.18, 0.49, 0.196], // F  #2e7d32
          15: [0.651, 0.235, 0.0], // P  #a63c00 (Phase 7C-3 contrast swap)
          16: [0.478, 0.361, 0.0], // S  #7a5c00 (Phase 7C-3 contrast swap)
          17: [0.18, 0.49, 0.196], // Cl #2e7d32
          35: [0.553, 0.431, 0.388], // Br #8d6e63
          53: [0.416, 0.106, 0.604], // I  #6a1b9a
          BACKGROUND: [1.0, 1.0, 1.0], // #ffffff
        },
        dark: {
          1: [0.878, 0.878, 0.878], // H  #e0e0e0
          6: [0.878, 0.878, 0.878], // C  #e0e0e0
          7: [0.392, 0.71, 0.965], // N  #64b5f6
          8: [0.937, 0.325, 0.314], // O  #ef5350
          9: [0.506, 0.78, 0.518], // F  #81c784
          15: [1.0, 0.671, 0.569], // P  #ffab91
          16: [1.0, 0.945, 0.463], // S  #fff176
          17: [0.506, 0.78, 0.518], // Cl #81c784
          35: [0.737, 0.667, 0.643], // Br #bcaaa4
          53: [0.808, 0.576, 0.847], // I  #ce93d8
          BACKGROUND: [0.118, 0.118, 0.118], // #1e1e1e
        },
      },
      monochrome: {
        light: {
          1: [0.067, 0.067, 0.067],
          6: [0.067, 0.067, 0.067],
          7: [0.067, 0.067, 0.067],
          8: [0.067, 0.067, 0.067],
          9: [0.067, 0.067, 0.067],
          15: [0.067, 0.067, 0.067],
          16: [0.067, 0.067, 0.067],
          17: [0.067, 0.067, 0.067],
          35: [0.067, 0.067, 0.067],
          53: [0.067, 0.067, 0.067],
          BACKGROUND: [1.0, 1.0, 1.0],
        },
        dark: {
          1: [0.878, 0.878, 0.878],
          6: [0.878, 0.878, 0.878],
          7: [0.878, 0.878, 0.878],
          8: [0.878, 0.878, 0.878],
          9: [0.878, 0.878, 0.878],
          15: [0.878, 0.878, 0.878],
          16: [0.878, 0.878, 0.878],
          17: [0.878, 0.878, 0.878],
          35: [0.878, 0.878, 0.878],
          53: [0.878, 0.878, 0.878],
          BACKGROUND: [0.118, 0.118, 0.118],
        },
      },
      "high-contrast": {
        light: {
          1: [0.0, 0.0, 0.0], // H  #000000
          6: [0.0, 0.0, 0.0], // C  #000000
          7: [0.0, 0.0, 0.8], // N  #0000cc
          8: [0.835, 0.0, 0.0], // O  #d50000
          9: [0.0, 0.4, 0.0], // F  #006600
          15: [0.8, 0.2, 0.0], // P  #cc3300
          16: [0.42, 0.282, 0.0], // S  #6b4800 (Phase 7C-3 contrast swap)
          17: [0.0, 0.4, 0.0], // Cl #006600
          35: [0.4, 0.2, 0.0], // Br #663300
          53: [0.29, 0.0, 0.502], // I  #4a0080
          BACKGROUND: [1.0, 1.0, 1.0], // #ffffff
        },
        dark: {
          1: [1.0, 1.0, 1.0], // H  #ffffff
          6: [1.0, 1.0, 1.0], // C  #ffffff
          7: [0.51, 0.694, 1.0], // N  #82b1ff
          8: [1.0, 0.322, 0.322], // O  #ff5252
          9: [0.412, 0.941, 0.682], // F  #69f0ae
          15: [1.0, 0.62, 0.502], // P  #ff9e80
          16: [1.0, 1.0, 0.0], // S  #ffff00
          17: [0.412, 0.941, 0.682], // Cl #69f0ae
          35: [0.843, 0.8, 0.784], // Br #d7ccc8
          53: [0.918, 0.502, 0.988], // I  #ea80fc
          BACKGROUND: [0.0, 0.0, 0.0], // #000000
        },
      },
    },
  },

  /**
   * @memberof MATHPIX_CONFIG
   * @type {Object}
   * @description Phase 13-α: Chemistry description-engine display configuration
   *
   * Controls visible-presentation flags for the chemistry description tiers
   * (SHORT alt-text, STANDARD caption, COMPREHENSIVE walkthrough). Distinct
   * from CHEMISTRY_RENDERING (which controls structure-diagram rendering).
   *
   * @property {boolean} PREVIEW_MODE - When true, appends a "Preview" pill +
   *   disclosure text to STD and COMP containers (canonical + resume),
   *   signalling to learners that descriptions are being refined. SHORT tier
   *   (alt-text) is excluded by design — character-budget-constrained, and
   *   screen-reader users already receive the disclosure via STD.
   *
   *   When false, no preview UI is shown anywhere; this is the single removal
   *   trigger. Flip to false once Phase 14 accuracy audit clears the engine
   *   for permanent presentation.
   *
   *   See chemistry-phase13-masterplan.md (Phase 13-α section) for the
   *   removal-trigger criteria.
   *
   * @since 13.α
   */
  CHEMISTRY_DESCRIPTIONS: {
    PREVIEW_MODE: true,
  },

  /**
   * Get format information for a given MIME type
   * @param {string} mimeType - MIME type to look up
   * @returns {Object|null} Format metadata or null
   * @since 4.0.0
   */
  getFormatInfo(mimeType) {
    return this.DOCUMENT_FORMATS[mimeType] || null;
  },
};

/**
 * @constant {Object} MATHPIX_PRICING
 * @description MathPix API list prices, used for the cost notices shown before
 * a billable request in upload mode. USD list price, 0–1M tier, read from the
 * pricing page on CHECKED_ON. The University's account rate may differ, so
 * every notice says "MathPix list price, US dollars" rather than converting.
 *
 * The static notices in tools.html (class "mathpix-cost-notice") quote these
 * figures in prose. Update them together when a price changes. Every notice
 * carries "mathjax-ignore": MathJax's inline delimiter is "$", so two dollar
 * amounts in one paragraph were otherwise typeset as a formula (measured).
 *
 * @property {string} SOURCE_URL - Where the prices were read
 * @property {string} CHECKED_ON - ISO date the prices were read
 * @property {string} CURRENCY - Currency of every figure
 * @property {number} IMAGE_PER_REQUEST - /v3/text, per image (upload, paste, camera)
 * @property {number} STROKES_PER_REQUEST - /v3/strokes (Draw), per request
 * @property {number} PDF_PER_PAGE - /v3/pdf, per page; all output formats included
 * @property {number} DENSE_IMAGE_ROW_THRESHOLD - An image with more rows of
 *   text than this may be billed at the PDF page rate
 * @property {null} CONVERTER_PER_REQUEST - /v3/converter: not published
 * @since 24 September 2026
 */
const MATHPIX_PRICING = Object.freeze({
  SOURCE_URL: "https://mathpix.com/pricing/api",
  CHECKED_ON: "2026-09-24",
  CURRENCY: "USD",
  IMAGE_PER_REQUEST: 0.002,
  STROKES_PER_REQUEST: 0.002,
  PDF_PER_PAGE: 0.005,
  DENSE_IMAGE_ROW_THRESHOLD: 12,
  // Unpublished: neither the pricing page nor docs.mathpix.com gives a figure.
  // Never substitute an estimate here.
  CONVERTER_PER_REQUEST: null,
});

// Costs are held to a tenth of a cent, because a single PDF page is $0.005
const MATHPIX_COST_ROUNDING_FACTOR = 1000;
const MATHPIX_COST_SUB_DOLLAR_DECIMALS = 3;
const MATHPIX_COST_DOLLAR_DECIMALS = 2;

/**
 * Format a USD amount for a cost notice
 * @param {number} amount - Amount in US dollars
 * @returns {string|null} "$0.005", "$0.05", "$0.50", "$1.25"; null if invalid
 * @since 24 September 2026
 *
 * @example
 * formatMathPixCost(0.015); // "$0.015"
 * formatMathPixCost(0.5);   // "$0.50"
 */
function formatMathPixCost(amount) {
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0) {
    return null;
  }

  if (amount >= 1) {
    return `$${amount.toFixed(MATHPIX_COST_DOLLAR_DECIMALS)}`;
  }

  // Keep a tenth of a cent below a dollar, then drop one trailing zero so
  // $0.050 reads as $0.05 and $0.500 as $0.50
  const fixed = amount.toFixed(MATHPIX_COST_SUB_DOLLAR_DECIMALS);
  return `$${fixed.endsWith("0") ? fixed.slice(0, -1) : fixed}`;
}

/**
 * Estimate the list price of processing a number of PDF pages
 * @param {number|null} pages - Pages that will be sent to MathPix
 * @returns {number|null} Estimated cost in USD, or null when pages is unknown
 * @since 24 September 2026
 */
function estimateMathPixPdfCost(pages) {
  if (!Number.isInteger(pages) || pages < 1) return null;
  return (
    Math.round(pages * MATHPIX_PRICING.PDF_PER_PAGE * MATHPIX_COST_ROUNDING_FACTOR) /
    MATHPIX_COST_ROUNDING_FACTOR
  );
}

/**
 * Get endpoint configuration by key
 * @param {string} endpointKey - Endpoint key (US, EU, ASIA)
 * @returns {Object} Endpoint configuration
 * @since 2.0.0
 */
function getEndpointConfig(endpointKey) {
  return (
    MATHPIX_CONFIG.ENDPOINTS[endpointKey] ||
    MATHPIX_CONFIG.ENDPOINTS[MATHPIX_CONFIG.DEFAULT_ENDPOINT]
  );
}

/**
 * Get available features for endpoint
 * @param {string} endpointKey - Endpoint key
 * @returns {Object} Feature availability object
 * @since 2.0.0
 */
function getEndpointFeatures(endpointKey) {
  const config = getEndpointConfig(endpointKey);
  return config.features;
}

/**
 * Check if feature is available on endpoint
 * @param {string} endpointKey - Endpoint key
 * @param {string} featureName - Feature to check
 * @returns {boolean} True if feature available
 * @since 2.0.0
 */
function isFeatureAvailable(endpointKey, featureName) {
  const features = getEndpointFeatures(endpointKey);
  return features[featureName] === true;
}

/**
 * Get format information for a given MIME type
 * @param {string} mimeType - MIME type to look up (e.g., 'application/pdf')
 * @returns {Object|null} Format metadata object or null if not found
 * @since 4.0.0
 *
 * @example
 * const info = getFormatInfo('application/pdf');
 * console.log(info.displayName); // "PDF Document"
 * console.log(info.maxSize); // 536870912
 */
function getFormatInfo(mimeType) {
  return MATHPIX_CONFIG.DOCUMENT_FORMATS[mimeType] || null;
}

/**
 * @constant MATHPIX_FORMAT_RESULT_KEYS
 * @description Maps each UI format name to the key under which the PDF
 *   processor stores that format's result. One table, read by the PDF result
 *   renderer (five lookups) and the PDF handler (three lookups).
 *
 * FORMAT-REGISTRY-SIBLING: adding/removing a format? grep FORMAT-REGISTRY-SIBLING and visit every hit (plus the tools.html checkbox/tab/panel blocks). This table and the formats lists in the renderer move together.
 * @since 13 October 2026
 */
const MATHPIX_FORMAT_RESULT_KEYS = Object.freeze({
  mmd: "mmd",
  md: "md", // Feature 3: Plain Markdown
  html: "html",
  pdf: "pdf", // Phase 1: PDF (HTML Rendering)
  latexpdf: "latex.pdf", // Phase 1: PDF (LaTeX Rendering); Parcel T-04: the processor stores it as "latex.pdf"
  latex: "tex.zip", // Critical fix: the latex UI format maps to the tex.zip result key
  docx: "docx",
  pptx: "pptx", // Phase 2: PowerPoint
  xlsx: "xlsx", // SuperNet-200: Excel
  mmdzip: "mmd.zip", // Phase 2B: MMD Archive
  mdzip: "md.zip", // Phase 2B: MD Archive
  htmlzip: "html.zip", // Phase 2B: HTML Archive
});

export default MATHPIX_CONFIG;
export {
  logError,
  logWarn,
  logInfo,
  logDebug,
  getEndpointConfig,
  getEndpointFeatures,
  isFeatureAvailable,
  getFormatInfo,
  MATHPIX_PRICING,
  MATHPIX_FORMAT_RESULT_KEYS,
  formatMathPixCost,
  estimateMathPixPdfCost,
};
