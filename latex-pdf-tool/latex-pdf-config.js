/**
 * ═══════════════════════════════════════════════════════════════════════════
 * LATEX PDF TOOL — configuration
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * The one place the page keeps the service address, the sign-in scope name and
 * the limits. Nothing here is a secret: every request to the service needs a
 * signed-in University token (tools/latex-pdf/docs/API.md).
 *
 * LIMITS are the FALLBACK. At run time the page reads the service's own limits
 * from GET /health and prefers those (latex-pdf-api.js, readLimits), so a
 * change on the server needs no change here. The numbers below are the ones
 * API.md § Limits records since B2f (D-144, D-147): a service built before B2f
 * reports its own smaller figures from /health, and the page uses those.
 *
 * Loaded by a plain <script> tag, before latex-pdf-utils.js. IIFE with a
 * window global, no import/export (AGENTS.md § Architecture).
 * ═══════════════════════════════════════════════════════════════════════════
 */

window.LatexPdfConfig = (function () {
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
    if (shouldLog(LOG_LEVELS.ERROR)) console.error("[LatexPdfConfig]", message, ...args);
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) console.warn("[LatexPdfConfig]", message, ...args);
  }
  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) console.log("[LatexPdfConfig]", message, ...args);
  }
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) console.log("[LatexPdfConfig]", message, ...args);
  }

  /** The limits the page enforces before it sends anything. */
  const LIMITS = Object.freeze({
    UPLOAD_BYTES: 1048576, // the .tex source: 1 MB
    FILES_TOTAL_BYTES: 41943040, // all the added files (pictures, bibliography files and other source files), decoded: 40 MB (B2f, D-144)
    MAX_FILES: 50,
    PATH_CHARS: 200,
    BODY_BYTES: 58720256, // the JSON body: 56 MB (B2f, D-144 and D-147)
  });

  const CONFIG = Object.freeze({
    // Not a secret; see the header.
    SERVICE_URL: "https://accesstools-latexpdf.jollycliff-695cd799.uksouth.azurecontainerapps.io",

    // The key in EntraAuth's SCOPES (auth/entra-auth.js). The scope itself,
    // api://<app id>/LatexPdf.Use, lives there, so the app id is held once.
    SCOPE_NAME: "latexPdf",

    LIMITS: LIMITS,

    // Azure ends any request not answered in 240 s (API.md item 4). The page
    // waits for the whole of it, then says the request failed.
    REQUEST_TIMEOUT_MS: 240000,

    // A wake-up request only needs to start the container, not finish a job.
    WAKE_TIMEOUT_MS: 60000,

    // D-32: on "busy", retry after retryAfterSeconds, up to this many times.
    BUSY_MAX_ATTEMPTS: 6,
    BUSY_FALLBACK_RETRY_SECONDS: 30,

    // Text the progress line and the busy message use (plain words).
    COLD_START_SECONDS: 30,
    BUILD_SECONDS_FROM: 10,
    BUILD_SECONDS_TO: 15,

    // Above this many bytes a body is slower to send; the page says so.
    SLOW_BODY_BYTES: 4 * 1024 * 1024,

    // Image types the service accepts, with the first bytes' extension names.
    IMAGE_EXTENSIONS: Object.freeze(["pdf", "png", "jpg", "jpeg"]),

    // The text file types the service takes in `files` (B2c2). Mirrors TEXT_EXTENSIONS in
    // tools/latex-pdf/server/images.mjs (.bib, .bbl, .bst, .tex, .sty, .cls, .clo, .cfg, .def, .pgf): check it when that list changes.
    TEXT_FILE_EXTENSIONS: Object.freeze([".bib", ".bbl", ".bst", ".tex", ".sty", ".cls", ".clo", ".cfg", ".def", ".pgf"]),
  });

  /**
   * 4.80: what the result says about the person's PDF pictures (`pictureFonts` in the reply). "one" is the words
   * before and after the file's name; "many" leads a list of names. It says "picture file" because, with
   * `page=2`, the fault can be on a page of the file that the paper does not show.
   */
  const PICTURE_FONT_WORDS = Object.freeze({
    faulty: Object.freeze({
      one: Object.freeze(["The picture file ", " has a font problem."]),
      many: "These picture files have font problems:",
      adviceOne: "Export it again with its fonts included, or as a PNG.",
      adviceMany: "Export each one again with its fonts included, or as a PNG.",
    }),
    unchecked: Object.freeze({
      one: Object.freeze(["We could not check the picture file ", " for font problems."]),
      many: "We could not check these picture files for font problems:",
      adviceOne: "",
      adviceMany: "",
    }),
  });

  logDebug("Config loaded", CONFIG);

  return { CONFIG: CONFIG, PICTURE_FONT_WORDS: PICTURE_FONT_WORDS };
})();
