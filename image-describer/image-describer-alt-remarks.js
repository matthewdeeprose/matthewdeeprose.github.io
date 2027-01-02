/**
 * ═══════════════════════════════════════════════════════════════
 * IMAGE DESCRIBER — REMARKS ON ALT TEXT THAT CAME WITH A FILE (OA-53)
 * ═══════════════════════════════════════════════════════════════
 *
 * A pure rule: it takes the words of one alt text and returns one reason
 * to look at it, or null. It reads only the words. It has no page access,
 * so Node can test it, and it changes nothing.
 *
 * Publishes window.ImageDescriberAltRemarks. Must load before
 * image-describer-controller-document.js.
 * ═══════════════════════════════════════════════════════════════
 */

(function () {
  "use strict";

  const LOG_LEVELS = { ERROR: 0, WARN: 1, INFO: 2, DEBUG: 3 };
  const DEFAULT_LOG_LEVEL = LOG_LEVELS.WARN;
  const ENABLE_ALL_LOGGING = false;
  const DISABLE_ALL_LOGGING = false;

  function shouldLog(level) {
    if (DISABLE_ALL_LOGGING) return false;
    if (ENABLE_ALL_LOGGING) return true;
    return level <= DEFAULT_LOG_LEVEL;
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) console.log(`[IDC-AltRemarks] ${message}`, ...args);
  }

  /** The reasons, in the order they are tried. The order is also the order of the list above the cards. */
  const REASON = Object.freeze({
    FILE_NAME: "file-name",
    OFFICE_NAME: "office-name",
    PROGRAM: "program",
    SEARCH: "search",
    CUT_OFF: "cut-off",
    SHORT: "short",
  });

  const MIN_WORDS = 4;
  /** Chinese, Japanese and Thai do not put spaces between words, so length is counted in characters instead. */
  const MIN_UNSPACED_CHARS = 9;
  /** A name that ends in a picture extension may hold a space or two ("my holiday.jpg"); a sentence holds more. */
  const MAX_FILE_NAME_WORDS = 3;

  const PICTURE_EXTENSION = /\.(png|jpe?g|jfif|gif|bmp|tiff?|svg|webp|emf|wmf|heic|avif)$/i;
  const PATH_START = /^([a-z]:\\|\\\\|https?:\/\/|file:)/i;
  const SENTENCE_MARKS = /[,;!?]/;
  /** "IMG_2231", "DSC01234", "PXL_20210101_123456789": one run with no spaces. */
  const CAMERA_TOKEN = /^(img|dsc[a-z]?|pxl|screenshot)[_-]?\d\S*$/i;
  /** "Screenshot 2024-03-01 at 10.22.33", "Screen Shot 2021-03-01 at 9.00.00 AM". Digits and marks only after the name. */
  const SCREENSHOT = /^(screenshot|screen shot|img|dsc|photo)[\s_-]*\d[\d\s_.:()-]*(at[\d\s.:]*(am|pm)?)?$/i;

  const OFFICE_NAME = /^(picture placeholder|picture|image|graphic|figure)\s*\d+$/i;

  const GENERATED_END = /description automatically generated(\s+with\s+(very\s+)?(low|medium|high)\s+confidence)?\.?$/i;
  const AI_END = /ai-generated content may be incorrect\.?$/i;
  const SEARCH_START = /^(image result for\b|related image\b)/i;

  /** Ends in an ellipsis, or on a small word no description finishes with. Lower case only: "Group A" is not cut off. */
  const CUT_OFF_END = /(\.{3}|…|\s(the|a|an|and|or|of))$/;

  const UNSPACED_SCRIPTS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;

  const words = (text) => text.split(/\s+/).filter(Boolean);

  function isFileName(text) {
    if (PICTURE_EXTENSION.test(text)) {
      if (PATH_START.test(text)) return true;
      if (!SENTENCE_MARKS.test(text) && words(text).length <= MAX_FILE_NAME_WORDS) return true;
    }
    return CAMERA_TOKEN.test(text) || SCREENSHOT.test(text);
  }

  function isShort(text) {
    if (UNSPACED_SCRIPTS.test(text)) return Array.from(text.replace(/\s+/g, "")).length < MIN_UNSPACED_CHARS;
    return words(text).length < MIN_WORDS;
  }

  /**
   * @param {string} alt the alt text as it came with the file
   * @returns {string|null} one of REASON, or null when nothing about the words asks for a look
   */
  function reasonFor(alt) {
    const raw = typeof alt === "string" ? alt : "";
    if (!raw) return null;
    const text = raw.trim();
    // Only spaces or line breaks: there are no words at all, so it is not one to keep unread.
    if (!text) return REASON.SHORT;

    let reason = null;
    if (isFileName(text)) reason = REASON.FILE_NAME;
    else if (OFFICE_NAME.test(text)) reason = REASON.OFFICE_NAME;
    else if (GENERATED_END.test(text) || AI_END.test(text)) reason = REASON.PROGRAM;
    else if (SEARCH_START.test(text)) reason = REASON.SEARCH;
    else if (CUT_OFF_END.test(text)) reason = REASON.CUT_OFF;
    else if (isShort(text)) reason = REASON.SHORT;
    logDebug("Reason for one alt text:", reason);
    return reason;
  }

  window.ImageDescriberAltRemarks = Object.freeze({ REASON, reasonFor });
})();
