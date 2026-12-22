/**
 * @file image-describer-description-parts.js
 * @description Pure splitter for an Image Describer reply (OA-1b). Takes the reply's Markdown and returns
 * its four parts: title, alt text, long description and text in the image. No DOM, no network, no
 * announcement, and nothing here reads the page. Works the same on every generation path, which the old
 * rendered-page extractor (extractAndApplyAltText, cloud path only) did not.
 *
 * Splits at the four headings the prompts ask for: "## 1. Title", "## 2. Alt Text", "## 3. Long Description"
 * and "## 4. Text Content". Sub-headings inside the long description (### Visual Content and so on) stay in it.
 * Before splitting it removes the closing AI line and, for local models, the reference block that follows a
 * "---" line after the reply.
 *
 * Nothing loads this but tools.html, and nothing calls it yet (OA-2 will).
 *
 * @module ImageDescriberDescriptionParts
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
    if (shouldLog(LOG_LEVELS.ERROR))
      console.error("[ImgDescParts]", message, ...args);
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn("[ImgDescParts]", message, ...args);
  }
  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log("[ImgDescParts]", message, ...args);
  }
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log("[ImgDescParts]", message, ...args);
  }

  // The closing line the controller appends (generate.js AI_NOTICE). Kept as a copy so this file stays
  // pure; the browser rows check the two are equal.
  const AI_NOTICE =
    "Description created using AI. Verify with a subject matter expert before use.";

  // The four section names, in the order the prompts ask for them.
  const SECTION = Object.freeze({
    TITLE: "title",
    ALT: "alt",
    LONG: "longDescription",
    TEXT: "textInImage",
  });

  // Heading line: one to three #, an optional "N." number, then one of the four names. Qwen3.5 writes three
  // (### 2. Alt Text), the prompt asks for two. Sub-headings inside the long description (### Visual Content)
  // never match because their names are not one of the four.
  const HEADING_RE =
    /^[ \t]{0,3}#{1,3}[ \t]+(?:\d+[.)][ \t]*)?(Title|Alt Text|Long Description|Text Content)[ \t]*#*[ \t]*$/gim;
  const HR_RE = /^[ \t]{0,3}-{3,}[ \t]*$/gm;
  // The same line as HR_RE, anchored to the end of a section. Not global, so it has no lastIndex to share with HR_RE.
  const TRAILING_RULE_RE = /(?:^|\n)[ \t]{0,3}-{3,}[ \t]*$/;

  const NAME_TO_SECTION = Object.freeze({
    title: SECTION.TITLE,
    "alt text": SECTION.ALT,
    "long description": SECTION.LONG,
    "text content": SECTION.TEXT,
  });

  /** Removes the closing AI line, if the text ends with it. */
  function stripAiNotice(text) {
    const trimmed = text.replace(/\s+$/, "");
    if (!trimmed.endsWith(AI_NOTICE)) return text;
    return trimmed.slice(0, trimmed.length - AI_NOTICE.length).replace(/\s+$/, "");
  }

  /**
   * Cuts the reference block a local run appends after a "---" line.
   * With a Text Content heading, the cut is the first "---" after it. Without one, the first "---".
   */
  function stripReferenceBlock(text, headings) {
    const textHeading = headings.find((h) => h.section === SECTION.TEXT);
    const from = textHeading ? textHeading.end : 0;
    HR_RE.lastIndex = from;
    const hr = HR_RE.exec(text);
    return hr ? text.slice(0, hr.index) : text;
  }

  /**
   * Removes any "---" lines at the end of a section, then trims (OA-22ve). Some models write a "---" line between
   * the four sections, and it would otherwise stay on the end of the section before it. A "---" inside a section stays.
   */
  function stripTrailingRules(text) {
    let out = text.trim();
    while (TRAILING_RULE_RE.test(out)) {
      out = out.replace(TRAILING_RULE_RE, "").trimEnd();
    }
    return out;
  }

  function findHeadings(text) {
    const found = [];
    HEADING_RE.lastIndex = 0;
    let m;
    while ((m = HEADING_RE.exec(text)) !== null) {
      found.push({
        section: NAME_TO_SECTION[m[1].toLowerCase()],
        start: m.index,
        end: m.index + m[0].length,
      });
    }
    return found;
  }

  function emptyResult() {
    return {
      title: "",
      alt: "",
      longDescription: "",
      textInImage: "",
      complete: false,
    };
  }

  /**
   * @param {string} markdown the reply as stored in lastRawOutput
   * @returns {{title:string, alt:string, longDescription:string, textInImage:string, complete:boolean}}
   *   `complete` is true when title, alt and longDescription are all non-empty: what "Use for this picture"
   *   needs. A reply with no "Alt Text" section (FastVLM, LFM2-VL) is never complete. A missing section is "".
   */
  function split(markdown) {
    const result = emptyResult();
    if (typeof markdown !== "string" || markdown.trim() === "") return result;

    // The reference block is cut first, using headings found in the full text, then headings are found again
    // in what is left so the offsets match the text being sliced.
    const noNotice = stripAiNotice(markdown.replace(/\r\n/g, "\n"));
    const body = stripReferenceBlock(noNotice, findHeadings(noNotice));
    const headings = findHeadings(body);

    headings.forEach((h, i) => {
      // The first heading of each name wins.
      if (result[h.section] !== "") return;
      const next = headings[i + 1];
      result[h.section] = stripTrailingRules(
        body.slice(h.end, next ? next.start : body.length),
      );
    });

    result.complete =
      result.title !== "" && result.alt !== "" && result.longDescription !== "";
    logDebug("split", {
      complete: result.complete,
      altLength: result.alt.length,
    });
    return result;
  }

  window.ImageDescriberDescriptionParts = Object.freeze({ split, AI_NOTICE });
})();
