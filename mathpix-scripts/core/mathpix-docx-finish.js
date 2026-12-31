/**
 * MathPix Word finishing step (WX-1)
 *
 * window.MathPixDocxFinish.finish(blob, { mmd, documentName }) gives a converted Word file a
 * document title, which the converter leaves empty. The writing and its read-back are
 * OfficeFiles.answerFixes (office-files/, another lane's: loaded and called, never edited).
 *
 * THE TITLE: the text's own \title{...}, or its one level 1 heading when nothing but comments
 * and page breaks stands before it; otherwise the document's name without its file ending;
 * otherwise none. A heading with maths or LaTeX that would be lost is not used.
 *
 * It never throws and never speaks. If a module is missing, refuses, throws or takes too long,
 * the blob it was given is returned unchanged, so no download is lost to this step.
 * The office-files/ scripts are fetched only when a Word file has been converted.
 *
 * @version 1.0.0
 * @date 31 December 2026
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
    if (shouldLog(LOG_LEVELS.ERROR)) console.error("[DocxFinish]", message, ...args);
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) console.warn("[DocxFinish]", message, ...args);
  }
  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) console.log("[DocxFinish]", message, ...args);
  }
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) console.log("[DocxFinish]", message, ...args);
  }

  // =========================================================================
  // Constants
  // =========================================================================

  /** How long the whole step (loading and writing) may take before the file goes out as it is. */
  const TIMEOUT_MS = 5000;

  const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

  /** In the order office-answer-fixes.js names in its header. */
  const MODULES = Object.freeze([
    { src: "office-files/office-package.js", ready: (of) => typeof of?.open === "function" },
    { src: "office-files/office-pictures.js", ready: (of) => typeof of?.pictures === "function" },
    { src: "office-files/office-write.js", ready: (of) => typeof of?.write === "function" },
    { src: "office-files/office-checks.js", ready: (of) => typeof of?.checks === "function" },
    { src: "office-files/office-answer-fixes.js", ready: (of) => !!of?.answerFixes },
  ]);

  /** Names a person never gave: the convert places' own fallbacks, and blob-like ids. */
  const GENERIC_NAMES = Object.freeze([
    "converted-document",
    "document",
    "pasted-content",
    "source-document",
    "restored-document",
    "untitled",
    "blob",
    "download",
  ]);
  const ID_NAME_RE = /^(?:blob:.*|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{24,}|\d{4}_\d{2}_\d{2}_[0-9a-f]{16,}g?)$/i;
  const FILE_ENDING_RE = /\.(?:pdf|mmd|md|markdown|txt|tex|docx?|pptx?|zip|png|jpe?g|webp|gif|bmp|heic|heif|tiff?|avif)$/i;

  /** A heading must hold a real word: a scrap such as a misread "Name." is not a title. */
  const HEADING_WORD_RE = /\p{L}{4,}/u;
  const HEADING_MAX_LENGTH = 200;

  /** Anything left over after unwrapping that would be lost or shown as code in a title. */
  const LOSSY_RE = /[\\${}^<>|]|!\[/;

  // =========================================================================
  // The title
  // =========================================================================

  /** Text without fenced code, HTML comments or % comment lines. */
  function visibleText(mmd) {
    return String(mmd)
      .replace(/^[ \t]*(```|~~~)[\s\S]*?^[ \t]*\1[^\n]*$/gm, "```")
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/^[ \t]*%.*$/gm, "");
  }

  /** The argument of the first \title{...}, braces matched; null when there is none. */
  function titleCommand(text) {
    const at = /^[ \t]*\\title\s*\{/m.exec(text);
    if (!at) return null;
    let depth = 1;
    const from = at.index + at[0].length;
    for (let i = from; i < text.length; i++) {
      if (text[i] === "\\") i++;
      else if (text[i] === "{") depth++;
      else if (text[i] === "}" && --depth === 0) return text.slice(from, i);
    }
    return null;
  }

  /** The one "# " heading, when only blank lines and page breaks come before it. */
  function loneHeading(text) {
    const lines = text.split(/\r?\n/);
    const headings = lines.filter((line) => /^# /.test(line));
    if (headings.length !== 1) return null;
    const before = lines.slice(0, lines.indexOf(headings[0]));
    const onlyBreaks = before.every((line) => /^\s*(?:\\(?:pagebreak|newpage|clearpage))?\s*$/.test(line));
    return onlyBreaks ? headings[0].slice(2).replace(/\s+#+\s*$/, "") : null;
  }

  /** The heading in plain words, or null when plain words would lose something. */
  function plainWords(raw) {
    let out = String(raw)
      .replace(/\\\\/g, " ")
      .replace(/\\([&%#_])/g, "$1")
      .replace(/(?<!!)\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\\(?:textbf|textit|emph|underline|textsl|textsc|texttt|textrm|textsf|textup|textmd)\s*\{([^{}]*)\}/g, "$1")
      .replace(/(\*\*|__)(.+?)\1/g, "$2")
      .replace(/(?<![\p{L}\p{N}])([*_])([^*_]+)\1(?![\p{L}\p{N}])/gu, "$2");
    if (LOSSY_RE.test(out)) return null;
    out = out.replace(/~/g, " ").replace(/\s+/g, " ").trim();
    const usable = out.length <= HEADING_MAX_LENGTH && HEADING_WORD_RE.test(out) && !GENERIC_NAMES.includes(out.toLowerCase());
    return usable ? out : null;
  }

  function usableName(documentName) {
    if (typeof documentName !== "string") return null;
    const name = documentName.trim().replace(FILE_ENDING_RE, "").replace(/\s+/g, " ").trim();
    if (!/\p{L}/u.test(name) || ID_NAME_RE.test(name) || GENERIC_NAMES.includes(name.toLowerCase())) return null;
    return name;
  }

  /**
   * @param {string} mmd - the text sent to the converter
   * @param {string} [documentName] - the document's name as the person sees it
   * @returns {{title: string|null, from: "text"|"name"|null}}
   */
  function titleFrom(mmd, documentName) {
    if (typeof mmd === "string") {
      const text = visibleText(mmd);
      const command = titleCommand(text);
      const found = command !== null ? command : loneHeading(text);
      const words = found === null ? null : plainWords(found);
      if (words) return { title: words, from: "text" };
    }
    const name = usableName(documentName);
    return name ? { title: name, from: "name" } : { title: null, from: null };
  }

  // =========================================================================
  // Loading the Office modules
  // =========================================================================

  let loading = null;

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const el = document.createElement("script");
      el.src = src;
      el.onload = () => resolve();
      el.onerror = () => {
        el.remove();
        reject(new Error(`${src} did not load`));
      };
      document.head.appendChild(el);
    });
  }

  /** Loads what is not there yet, once. A failure clears the promise so a later conversion may try again. */
  function loadModules() {
    if (loading) return loading;
    loading = (async () => {
      for (const file of MODULES) {
        if (file.ready(window.OfficeFiles)) continue;
        await loadScript(file.src);
        if (!file.ready(window.OfficeFiles)) throw new Error(`${file.src} loaded but did not publish what was expected`);
      }
      return window.OfficeFiles;
    })();
    loading.catch(() => {
      loading = null;
    });
    return loading;
  }

  // =========================================================================
  // Finishing a file
  // =========================================================================

  async function write(blob, title, options) {
    const of = await (options.load || loadModules)();
    const pkg = await of.open(new Uint8Array(await blob.arrayBuffer()));
    const result = await of.answerFixes.apply(pkg, { title }, { date: options.date || new Date() });
    if (!result.bytes) {
      logInfo("title not written:", result.kept.map((k) => k.reason).join(", "));
      return blob;
    }
    return new Blob([result.bytes], { type: blob.type || DOCX_MIME });
  }

  /**
   * @param {Blob} blob - the Word file after the heading step
   * @param {Object} [options]
   * @param {string} [options.mmd] - the text sent
   * @param {string} [options.documentName]
   * @param {Date} [options.date] - a fixed date gives the same bytes each time
   * @param {number} [options.timeoutMs]
   * @param {Function} [options.load] - resolves to an OfficeFiles (tests)
   * @returns {Promise<Blob>} the finished file, or `blob` itself
   */
  async function finish(blob, options = {}) {
    let timer = null;
    try {
      const { title, from } = titleFrom(options.mmd, options.documentName);
      if (!title) {
        logWarn("no usable title in the text or the document name, title left empty");
        return blob;
      }
      const limit = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("took too long")), options.timeoutMs ?? TIMEOUT_MS);
      });
      const out = await Promise.race([write(blob, title, options), limit]);
      logDebug(`title from the ${from}`, out !== blob);
      return out;
    } catch (error) {
      logWarn("title step failed, file delivered as it was:", error?.message || error);
      return blob;
    } finally {
      clearTimeout(timer);
    }
  }

  if (window.MathPixDocxFinish) {
    logError("MathPixDocxFinish is already published; keeping the first one");
    return;
  }
  // PW-2: loadModules is the one list of office-files/ scripts; the PowerPoint step loads through it.
  window.MathPixDocxFinish = Object.freeze({ finish, titleFrom, loadModules });
})();
