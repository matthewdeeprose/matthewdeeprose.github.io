/**
 * @file image-describer-document-job.js
 * @description OA-7c: the words added to a cloud request for a picture from a Word file or a deck, and the pure functions that build
 * them from the notes in the "What the file says about this picture" box. Design: docs/office-files/office-picture-job-design.md § 3.
 *
 * The three shared prompt files are not changed. These words are sent only for an Office picture, only on the cloud route, and only
 * when the box holds text. Nothing here reads the page or the file: the caller passes the kind of file and the box's text.
 *
 * OA-7e4 (11 December 2026): stricter POINT.EVIDENCE words (no names known only from the notes, no mention of the notes).
 *
 * Publishes window.ImageDescriberDocumentJob.
 * @module ImageDescriberDocumentJob
 */
(function () {
  "use strict";

  // Logging configuration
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
    if (shouldLog(LOG_LEVELS.ERROR)) console.error("[ImgDescDocumentJob]", message, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) console.warn("[ImgDescDocumentJob]", message, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) console.log("[ImgDescDocumentJob]", message, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) console.log("[ImgDescDocumentJob]", message, ...args);
  }

  // ============================================================================
  // THE WORDS (design § 3, word for word)
  // ============================================================================

  /** The kind of file, as the words name it. */
  const KIND_WORDS = Object.freeze({ docx: "Word document", pptx: "PowerPoint presentation" });

  const HEADING = "### How this picture is used in the document";

  /** The number of ways, written as a word, for the "Use the notes in … ways" line. */
  const COUNT_WORDS = Object.freeze({ 3: "three", 4: "four" });

  const POINT = Object.freeze({
    JOB:
      "Before you write, decide what job the picture does at this point in the document: for example, it shows the thing the text explains, gives the data behind a statement, shows one step of a procedure, is set beside another picture to be compared with it, or identifies an organisation. Do not announce the job or give it a heading. Let it decide what you put first and how much room each part gets.",
    FIRST:
      "Put first what the job needs. In the Alt Text and at the start of Visual Content, lead with the plainly shown facts that the caption and the nearby text depend on. Give less room to detail the job does not need.",
    ADDS:
      "In Educational Significance, say what the picture adds at this point that the words around it do not already say. Do not repeat the caption or the nearby text: the reader already has them.",
    EVIDENCE:
      "The notes are never evidence of what the picture shows. Name a person, place, date, event or organisation only if the picture itself shows it, for example in readable text; never name one you know only from the notes. Do not mention the notes, the caption, the nearby text, the slide, the lecture or the document anywhere in your description. If the picture and the caption disagree, describe only what the picture shows.",
  });

  const CLOSING =
    "If the notes show that the picture is a logo, a border or another repeated mark, keep all four components and keep each one short.";

  /**
   * The block's labels that carry no caption and no nearby text (office-files/office-context.js LABEL: file, place, onSlide, sameAs,
   * neighbours). A block whose lines all carry one of these has no caption and no nearby text, so point 3 is left out (design § 2).
   * Typed here because office-context.js does not publish its labels; a suite row checks them against blocks that module builds.
   */
  const NO_TEXT_LABELS = Object.freeze([
    "File",
    "Place",
    "On the slide",
    "The same picture is also used as",
    "The pictures next to it in the file",
  ]);

  /** A labelled line of the block: "- **Label:** value". */
  const LABELLED_LINE = /^- \*\*(.+?):\*\* /;

  // ============================================================================
  // PURE FUNCTIONS
  // ============================================================================

  /**
   * Whether the notes hold a caption or any nearby text. Any line that is not one of the no-text labels counts, so a line the person
   * typed in their own words keeps point 3.
   * @param {string} notes
   * @returns {boolean}
   */
  function hasCaptionOrNearbyText(notes) {
    const lines = String(notes || "")
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    return lines.some((line) => {
      const m = LABELLED_LINE.exec(line);
      return !m || !NO_TEXT_LABELS.includes(m[1]);
    });
  }

  /**
   * The section added to the cloud request, or "" when there is nothing to send.
   * @param {{ kind: string, notes: string }} input  kind is "docx" or "pptx"; notes is the box's text as it is now
   * @returns {string}
   */
  function buildSection(input) {
    const opts = input && typeof input === "object" ? input : {};
    const notes = String(opts.notes || "").trim();
    if (!notes) return "";
    const kindWords = KIND_WORDS[opts.kind];
    if (!kindWords) {
      logWarn("Unknown kind of file; no notes section built:", opts.kind);
      return "";
    }

    // Point 3 is left out when the notes hold no caption and no nearby text; the points are then numbered 1 to 3.
    const points = hasCaptionOrNearbyText(notes) ? [POINT.JOB, POINT.FIRST, POINT.ADDS, POINT.EVIDENCE] : [POINT.JOB, POINT.FIRST, POINT.EVIDENCE];
    const lines = [
      HEADING,
      "",
      `This picture comes from a ${kindWords}. A program read the notes below from the file. They tell you what job the picture does there. They are not part of the picture.`,
      "",
      notes,
      "",
      `Use the notes in ${COUNT_WORDS[points.length]} ways. Every rule of the output structure still applies.`,
      "",
      ...points.map((p, i) => `${i + 1}. ${p}`),
      "",
      CLOSING,
    ];
    logDebug("Notes section built", { kind: opts.kind, notesChars: notes.length, points: points.length });
    return lines.join("\n");
  }

  // ============================================================================
  // PUBLISH
  // ============================================================================

  if (window.ImageDescriberDocumentJob) {
    logError("ImageDescriberDocumentJob is already published; keeping the first one");
    return;
  }
  window.ImageDescriberDocumentJob = Object.freeze({
    HEADING,
    KIND_WORDS,
    POINT,
    CLOSING,
    NO_TEXT_LABELS,
    hasCaptionOrNearbyText,
    buildSection,
  });
  logInfo("Document job words loaded");
})();
