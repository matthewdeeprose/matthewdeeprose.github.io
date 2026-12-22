/**
 * @file mathpix-accessible-pdf.js
 * @description The shared piece behind the "Accessible tagged PDF" convert option (parcel AP-B1).
 * It answers: is the option available (signed in), what is the document called, which zip picture is
 * which sent picture, will the PDF service take it, and what do the words say. It has no DOM, makes no
 * network call, speaks nothing and writes to no live region: it only returns words and values. The
 * convert places (AP-B2, AP-B3) decide where those words go. Nothing calls it yet.
 *
 * Plain script with a window global (no import or export). It reads window.EntraAuth,
 * window.LatexPdfConfig and window.LatexPdfTexZip at call time, never at load, because
 * entra-auth.js loads deferred, after any plain script. It never calls EntraAuth.init().
 *
 * @module MathPixAccessiblePdf
 */
window.MathPixAccessiblePdf = (function () {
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
    if (shouldLog(LOG_LEVELS.ERROR)) console.error("[AccessiblePdf]", message, ...args);
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) console.warn("[AccessiblePdf]", message, ...args);
  }
  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) console.log("[AccessiblePdf]", message, ...args);
  }
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) console.log("[AccessiblePdf]", message, ...args);
  }

  // ── Constants ─────────────────────────────────────────────────────────────

  /** The event EntraAuth dispatches on window when sign-in state changes (auth/entra-auth.js CHANGE_EVENT). */
  const FALLBACK_CHANGE_EVENT = "entra:changed";

  /** Levels describeOutcome returns. */
  const LEVEL = Object.freeze({ SUCCESS: "success", WARNING: "warning", ERROR: "error" });

  /** Refusal reasons preflight returns. */
  const REFUSAL = Object.freeze({ TOO_MANY_PICTURES: "too-many-pictures", TEXT_TOO_LARGE: "text-too-large" });

  /** The validation statuses the PDF service reports (latex-pdf-utils.js outcomeSummary). */
  const VALIDATION = Object.freeze({ PASSED: "PASSED", FAILED: "FAILED" });

  /** The title when nothing better exists. */
  const DEFAULT_TITLE = "Document";

  /** Names the convert places write when the person gave none (mathpix-convert-mode.js:105, :905, :1430, :1560-1569; mathpix-convert-ui.js:212, :514; session-restorer-convert.js:1316). */
  const GENERIC_NAMES = Object.freeze(["pasted-content", "converted-document", "document"]);

  /** Picture extensions, used only when LatexPdfConfig is absent (it holds the same list). */
  const FALLBACK_PICTURE_EXTENSIONS = Object.freeze(["pdf", "png", "jpg", "jpeg"]);

  const HASH_ALGORITHM = "SHA-256";
  const BYTES_PER_MEGABYTE = 1048576;
  const COUNT_TOKEN = "{count}";
  const LIMIT_TOKEN = "{limit}";
  const DATA_URI = /^data:([^,]*),([\s\S]*)$/i;
  const HEADING_LINE = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/;
  const FENCE_LINE = /^\s{0,3}(```|~~~)/;

  /**
   * A Markdown picture. The alt may hold a lone square bracket, so it runs lazily up to the first "](" that is
   * followed by an address (data, blob, web or relative). Groups: 1 alt, 2 address, 3 optional title.
   * The same pattern Resume uses for counting (session-restorer-convert.js PICTURE_PATTERN), so the two agree.
   */
  const PICTURE_PATTERN = /!\[([^\n]*?)\]\(((?:data:|blob:|https?:|\.{0,2}\/)[^)\s]*)((?:\s+"[^"]*")?)\)/g;

  /** The alt inside an \includegraphics option list (an appendix copy). Groups: 1 text up to the alt's brace, 2 alt, 3 closing brace. */
  const LATEX_ALT_PATTERN = /(\\includegraphics\[[^\n]*?alt=\{)([^}\n]*)(\})/g;

  /**
   * AP-B2e: a whole appendix copy, \includegraphics[...alt={X}...]{address}. The alt is read the way the serialiser
   * writes it: "\\", "\{" and "\}" are escapes, so an escaped brace does not end the alt. Groups: 1 alt, 2 address.
   * The address stops at ")" or a space, because the Markdown form it becomes cannot hold either.
   */
  const LATEX_PICTURE_PATTERN =
    /\\includegraphics\[[^\n]*?alt=\{((?:\\[\\{}]|[^}\n])*)\}[^\n]*?\]\{((?:data:|blob:|https?:)[^}\s)]*)\}/g;

  /** AP-B2e: the serialiser's backslash escapes (unescapeAltFromLatex's second step), one left-to-right pass. */
  const ALT_BACKSLASH_ESCAPE = /\\([\\{}])/g;

  /**
   * AP-B2e: the serialiser's Markdown alt escapes, read from decodeAltFromMarkdown (mathpix-alt-text-mmd-serialiser.js
   * :274-277): "\\" and "\[" only. encodeAltForMarkdown writes no "\]", so none is decoded.
   */
  const MARKDOWN_ALT_ESCAPE = /\\([\\[])/g;

  /**
   * AP-B2d: the bracket entity the serialiser writes for "]" (mathpix-alt-text-mmd-serialiser.js BRACKET_ENTITY_RE
   * and AMP_ENTITY_UNIT). Group 1 is the run of "amp;" units: none means a real "]", one or more means a literal
   * entity that gained one unit on write and loses one here. The serialiser is not changed, so the form is copied.
   */
  const BRACKET_ENTITY_PATTERN = /&((?:amp;)*)#93;/g;
  const AMP_ENTITY_UNIT = "amp;";

  // ── Words ─────────────────────────────────────────────────────────────────

  /**
   * Every word the option uses. One plain sentence per refusal and per LatexPdfTexZip.REASON value.
   * {count} and {limit} are replaced by the functions below, never by a caller.
   */
  const WORDS = Object.freeze({
    label: "Accessible tagged PDF",
    description: "Tagged PDF for screen readers, built by the University's PDF service. Takes 30 seconds to over a minute.",
    runStart: "Building the Accessible tagged PDF. This can take a minute.",
    undescribedOne: "1 picture has no description, so a screen reader will read its file name.",
    undescribedMany: "{count} pictures have no description, so a screen reader will read their file names.",
    cancelClause: "The PDF service may still finish it.",
    notAvailable: "The Accessible tagged PDF is only available when you are signed in with your University account.",
    checkFailedLead: "The PDF was built, but it failed {count} PDF/UA-2 machine checks, so a screen reader may not read all of it.",
    checkFailedLeadOne: "The PDF was built, but it failed 1 PDF/UA-2 machine check, so a screen reader may not read all of it.",
    notChecked: "The PDF was built, but the PDF/UA-2 checker was not available, so it was not checked.",
    notEmbedded: "Some pictures in this text are web addresses, not pictures stored in the text, so the PDF would have no pictures. No PDF was built.",
    refusals: Object.freeze({
      [REFUSAL.TOO_MANY_PICTURES]: "This document has {count} pictures, and the PDF service takes up to {limit}. Remove some pictures and try again.",
      [REFUSAL.TEXT_TOO_LARGE]: "This document's text is larger than the {limit} MB the PDF service takes. Shorten the document and try again.",
    }),
    reasons: Object.freeze({
      "no-main-tex": "The converted file has no main document, so the PDF service has nothing to build.",
      "no-document-body": "The converted file has no document body, so the PDF service has nothing to build.",
      "pictures-not-sent": "The pictures did not reach the converter, so the PDF would have no pictures. No PDF was built.",
      "no-jszip": "The tool that opens the converted file did not load. Reload the page and try again.",
      "no-drafts": "The pictures could not be matched to their descriptions. No PDF was built.",
      "bad-zip": "The converted file could not be opened. No PDF was built.",
      "unsafe-path": "The converted file holds a file name the PDF service will not take. No PDF was built.",
      "check-failed": "The PDF service could not check the document, so no PDF was built.",
      "build-failed": "The PDF service could not build the PDF. Try again in a minute.",
    }),
    unknownReason: "The PDF could not be built. Try again in a minute.",
  });

  // ── Helpers ───────────────────────────────────────────────────────────────

  /** The sentence for a count of undescribed pictures, or "" for none. */
  function undescribedLine(count) {
    if (!(count > 0)) return "";
    if (count === 1) return WORDS.undescribedOne;
    return WORDS.undescribedMany.replace(COUNT_TOKEN, String(count));
  }

  /** The service's limits, read at call time; null when the config is absent. */
  function limits() {
    const config = window.LatexPdfConfig && window.LatexPdfConfig.CONFIG;
    return config && config.LIMITS ? config.LIMITS : null;
  }

  /** Picture extensions, from the service config when present. */
  function pictureExtensions() {
    const config = window.LatexPdfConfig && window.LatexPdfConfig.CONFIG;
    return config && Array.isArray(config.IMAGE_EXTENSIONS) ? config.IMAGE_EXTENSIONS : FALLBACK_PICTURE_EXTENSIONS;
  }

  /** The lower-case extension of a path, without the dot. */
  function extensionOf(path) {
    const match = /\.([^./\\]+)$/.exec(String(path || ""));
    return match ? match[1].toLowerCase() : "";
  }

  /** Turns bytes or a data URI into a Uint8Array, or null. */
  function toBytes(input) {
    if (input instanceof Uint8Array) return input;
    if (input instanceof ArrayBuffer) return new Uint8Array(input);
    if (typeof input !== "string") return null;
    const parts = DATA_URI.exec(input);
    if (!parts) return null;
    if (/;base64$/i.test(parts[1])) {
      const binary = atob(parts[2]);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      return bytes;
    }
    return new TextEncoder().encode(decodeURIComponent(parts[2]));
  }

  /** A heading's text with the maths delimiters, emphasis marks and link syntax taken off. */
  function plainHeading(text) {
    return String(text)
      .replace(/\\\(([\s\S]*?)\\\)/g, "$1")
      .replace(/\$([^$]+)\$/g, "$1")
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/[*_`]/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  /** The first heading's text in some MMD, or "". Headings inside a code fence do not count. */
  function firstHeading(mmd) {
    if (typeof mmd !== "string") return "";
    let fenced = false;
    const lines = mmd.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      if (FENCE_LINE.test(lines[i])) {
        fenced = !fenced;
        continue;
      }
      if (fenced) continue;
      const found = HEADING_LINE.exec(lines[i]);
      if (!found) continue;
      const text = plainHeading(found[1]);
      if (text) return text;
    }
    return "";
  }

  /**
   * An alt text the converter will not strip the picture line for (AP-B2, MEASURED 19 December 2026): a lone
   * "[" or "]" in an alt makes the converter drop the picture line; a matched "[x]" pair survives. So matched
   * pairs stay as they are and a bracket with no partner becomes a round one.
   */
  function safeAltText(alt, options) {
    // AP-B2d: the appendix copy's alt is written with "]" as "&#93;" (the serialiser's encodeBracketEntities), so
    // decode first, or a "[...&#93;" pair looks lone and the entity reaches the PDF as "&##93;".
    const entityFree = String(alt === null || alt === undefined ? "" : alt).replace(
      BRACKET_ENTITY_PATTERN,
      (whole, amps) => (amps === "" ? "]" : "&" + amps.slice(AMP_ENTITY_UNIT.length) + "#93;"),
    );
    // AP-B2e: a body picture's Markdown alt is written by the serialiser's encodeAltForMarkdown, which turns every "["
    // into "\[" when the alt is unbalanced and doubles a backslash before a backslash, a "[" or the end. Undo that after
    // the entities (the serialiser's own decode order) and before pairing, or the converter meets "\[0, 5]" and drops
    // the picture line. Not applied to an appendix alt, which already had its own escapes undone.
    const decoded = options && options.markdownEscapes === true ? entityFree.replace(MARKDOWN_ALT_ESCAPE, "$1") : entityFree;
    const chars = Array.from(decoded);
    const opens = [];
    const paired = new Set();
    chars.forEach((ch, index) => {
      if (ch === "[") {
        opens.push(index);
        return;
      }
      if (ch !== "]" || opens.length === 0) return;
      paired.add(opens.pop());
      paired.add(index);
    });
    return chars
      .map((ch, index) => {
        if (paired.has(index)) return ch;
        if (ch === "[") return "(";
        if (ch === "]") return ")";
        return ch;
      })
      .join("");
  }

  // ── Public API ────────────────────────────────────────────────────────────

  /**
   * The bracket-safe alt applied to every picture in some MMD, with the appendix copies of described pictures
   * turned into Markdown pictures (AP-B2e: the converter strips both square brackets from an \includegraphics alt
   * and keeps a matched pair in a Markdown one). Resume's _accessiblePdfSafeAlts and Convert mode both return this.
   * Apply it to the accessible group's own copy only; every other format's text keeps its raw brackets.
   * @param {string} mmd
   * @returns {string}
   */
  function safeAlt(mmd) {
    // Order matters: the Markdown pass runs first, so the pictures the appendix rewrite makes next are not
    // given the Markdown escapes' decode a second time.
    return String(mmd === null || mmd === undefined ? "" : mmd)
      .replace(
        PICTURE_PATTERN,
        (whole, alt, address, title) => "![" + safeAltText(alt, { markdownEscapes: true }) + "](" + address + title + ")",
      )
      .replace(LATEX_PICTURE_PATTERN, (whole, alt, address) => {
        const text = alt.replace(ALT_BACKSLASH_ESCAPE, "$1");
        // An empty alt carries nothing to keep, so the line is left as it is.
        return text.trim() === "" ? whole : "![" + safeAltText(text) + "](" + address + ")";
      })
      .replace(LATEX_ALT_PATTERN, (whole, before, alt, after) => before + safeAltText(alt) + after);
  }

  /**
   * True only when EntraAuth exists and says the person is signed in. Never calls init.
   * @returns {boolean}
   */
  function isAvailable() {
    try {
      const auth = window.EntraAuth;
      if (!auth || typeof auth.isSignedIn !== "function") return false;
      return auth.isSignedIn() === true;
    } catch (error) {
      logWarn("isSignedIn threw", error);
      return false;
    }
  }

  /**
   * Calls fn(isAvailable()) each time EntraAuth announces a sign-in change. Adds one window listener.
   * @param {function(boolean):void} fn
   * @returns {function():void} removes the listener
   */
  function onAvailabilityChange(fn) {
    if (typeof fn !== "function") return function () {};
    const auth = window.EntraAuth;
    const eventName = (auth && typeof auth.CHANGE_EVENT === "string" && auth.CHANGE_EVENT) || FALLBACK_CHANGE_EVENT;
    const listener = function () {
      try {
        fn(isAvailable());
      } catch (error) {
        logError("An availability listener threw", error);
      }
    };
    window.addEventListener(eventName, listener);
    return function () {
      window.removeEventListener(eventName, listener);
    };
  }

  /**
   * The PDF's title: the person's own file name without its extension, else the first heading, else "Document".
   * A generic name counts as no name. Never the zip's id.
   * @param {{filename?:string, mmd?:string}} [source]
   * @returns {string}
   */
  function titleFor(source) {
    try {
      const given = source || {};
      const name = typeof given.filename === "string" ? given.filename.trim().replace(/\.[^./\\]+$/, "").trim() : "";
      if (name && GENERIC_NAMES.indexOf(name.toLowerCase()) === -1) return name;
      return firstHeading(given.mmd) || DEFAULT_TITLE;
    } catch (error) {
      logError("titleFor failed", error);
      return DEFAULT_TITLE;
    }
  }

  /**
   * SHA-256 (hex) of the exact picture bytes. A data URI is decoded first.
   * @param {Uint8Array|ArrayBuffer|string} bytesOrDataUri
   * @returns {Promise<string|null>} null when the input cannot be read
   */
  async function digest(bytesOrDataUri) {
    try {
      const bytes = toBytes(bytesOrDataUri);
      if (!bytes) return null;
      const hash = await crypto.subtle.digest(HASH_ALGORITHM, bytes);
      return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
    } catch (error) {
      logError("digest failed", error);
      return null;
    }
  }

  /**
   * Matches the pictures in the converter's zip to the pictures that were sent, by the digest of their bytes.
   * A picture sent twice (an appendix copy) matches its first key.
   * @param {Array<{key:string, dataUri:string}>} sent
   * @param {Object<string,Uint8Array>} zipFiles path -> bytes; only picture files are considered
   * @returns {Promise<{matched:Object<string,string>, unmatched:string[]}>}
   */
  async function matchPictures(sent, zipFiles) {
    const out = { matched: {}, unmatched: [] };
    try {
      const keyByDigest = new Map();
      for (const picture of Array.isArray(sent) ? sent : []) {
        const sum = await digest(picture && picture.dataUri);
        if (sum && !keyByDigest.has(sum)) keyByDigest.set(sum, picture.key);
      }
      const extensions = pictureExtensions();
      for (const path of Object.keys(zipFiles || {})) {
        if (extensions.indexOf(extensionOf(path)) === -1) continue;
        const sum = await digest(zipFiles[path]);
        if (sum && keyByDigest.has(sum)) out.matched[path] = keyByDigest.get(sum);
        else out.unmatched.push(path);
      }
    } catch (error) {
      logError("matchPictures failed", error);
    }
    return out;
  }

  /**
   * Refuses, before anything is sent, a document the PDF service would refuse.
   * @param {{pictureCount?:number, texBytes?:number}} sizes
   * @returns {{reason:string, message:string}|null}
   */
  function preflight(sizes) {
    try {
      const limit = limits();
      if (!limit) {
        logWarn("LatexPdfConfig limits are missing, so nothing is checked before sending");
        return null;
      }
      const given = sizes || {};
      if (given.pictureCount > limit.MAX_FILES) {
        const message = WORDS.refusals[REFUSAL.TOO_MANY_PICTURES].replace(COUNT_TOKEN, String(given.pictureCount)).replace(LIMIT_TOKEN, String(limit.MAX_FILES));
        return { reason: REFUSAL.TOO_MANY_PICTURES, message: message };
      }
      if (given.texBytes > limit.UPLOAD_BYTES) {
        const message = WORDS.refusals[REFUSAL.TEXT_TOO_LARGE].replace(LIMIT_TOKEN, String(Math.round((limit.UPLOAD_BYTES / BYTES_PER_MEGABYTE) * 10) / 10));
        return { reason: REFUSAL.TEXT_TOO_LARGE, message: message };
      }
      return null;
    } catch (error) {
      logError("preflight failed", error);
      return null;
    }
  }

  /** One failed rule in plain words (the shape the LaTeX PDF tool lists). */
  function ruleLine(rule) {
    const times = rule.count === 1 ? "1 time" : rule.count + " times";
    return "Clause " + rule.clause + ", test " + rule.test + " (" + rule.specification + "): " + rule.description + " Found " + times + ".";
  }

  /**
   * Turns buildFromTexZip's result into the ONE clause for the run's closing line, a level, and details for the results area.
   * @param {Object} result buildFromTexZip's result
   * @param {{undescribedCount?:number}} [options] falls back to result.undescribed.length
   * @returns {{level:string, clause:string, details:string[]}}
   */
  function describeOutcome(result, options) {
    try {
      const given = result || {};
      const notes = Array.isArray(given.notes) ? given.notes.slice() : [];
      if (!given.ok) {
        const clause = WORDS.reasons[given.reason] || WORDS.unknownReason;
        return { level: LEVEL.ERROR, clause: clause, details: notes };
      }
      const opts = options || {};
      const count = typeof opts.undescribedCount === "number" ? opts.undescribedCount : (given.undescribed || []).length;
      const pictures = undescribedLine(count);
      const validation = given.validation || {};
      const failedRules = Array.isArray(validation.failedRules) ? validation.failedRules : [];
      const details = notes.concat(failedRules.map(ruleLine));

      if (validation.status === VALIDATION.FAILED) {
        const lead = failedRules.length === 1 ? WORDS.checkFailedLeadOne : WORDS.checkFailedLead.replace(COUNT_TOKEN, String(failedRules.length));
        // AP-B5: a failed check still gives the PDF, so it is a warning that stays, not an error.
        return { level: LEVEL.WARNING, clause: [lead, pictures].filter(Boolean).join(" "), details: details };
      }
      if (validation.status !== VALIDATION.PASSED) {
        return { level: LEVEL.WARNING, clause: [WORDS.notChecked, pictures].filter(Boolean).join(" "), details: details };
      }
      return { level: pictures ? LEVEL.WARNING : LEVEL.SUCCESS, clause: pictures, details: details };
    } catch (error) {
      logError("describeOutcome failed", error);
      return { level: LEVEL.ERROR, clause: WORDS.unknownReason, details: [] };
    }
  }

  logDebug("Accessible PDF module loaded");

  return Object.freeze({
    WORDS: WORDS,
    isAvailable: isAvailable,
    onAvailabilityChange: onAvailabilityChange,
    titleFor: titleFor,
    digest: digest,
    matchPictures: matchPictures,
    preflight: preflight,
    describeOutcome: describeOutcome,
    safeAlt: safeAlt,
  });
})();
