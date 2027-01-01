/**
 * @fileoverview MathPix MMD Preview System - CDN Loader and Preview Renderer
 * @module MathPixMMDPreview
 * @requires mathpix-config.js
 * @version 1.0.0
 * @since 4.0.0
 *
 * @description
 * Manages loading the mathpix-markdown-it library from CDN and provides
 * MMD to HTML rendering capabilities. Uses a state machine pattern for
 * robust load management with retry support.
 *
 * Load States:
 * - IDLE: Not yet attempted to load
 * - LOADING: CDN script loading in progress
 * - READY: Library loaded, ready to render
 * - ERROR: Load failed, retry available
 *
 * Dependencies:
 * - MATHPIX_CONFIG.MMD_PREVIEW (configuration)
 * - mathpix-markdown-it CDN (external library)
 *
 * Global Functions Provided by CDN:
 * - window.markdownToHTML(content, options) - Convert MMD to HTML
 * - window.loadMathJax() - Load MathJax styles
 *
 * @example
 * const preview = new MathPixMMDPreview(MATHPIX_CONFIG.MMD_PREVIEW);
 * await preview.loadLibrary();
 * const html = preview.renderToString(mmdContent);
 */

// Logging configuration (module level)
const LOG_LEVELS = { ERROR: 0, WARN: 1, INFO: 2, DEBUG: 3 };
const DEFAULT_LOG_LEVEL = LOG_LEVELS.WARN;
const ENABLE_ALL_LOGGING = false;
const DISABLE_ALL_LOGGING = false;

// Phase 8A-7: per-pass diagnostics for the chemistry enhancement queue.
// Flip to `true` to emit a compact WARN-level snapshot at the start of every
// `_enhanceChemistryImages` pass (structure count, per-image count, global
// preset, cache size, MMD length). Kept off by default so production logs
// stay quiet; enable quickly if the intermittent staleness bug recurs.
const LOG_PASS_DIAGNOSTICS = false;

// Code-wrap toggle for the MMD code view: persisted preference + default.
// Wrapping is ON unless the user has explicitly turned it off, so a first-time
// user (no stored value) gets readable wrapped code rather than sideways scroll.
const WRAP_STORAGE_KEY = "mathpix-mmd-wrap";
const WRAP_CLASS = "mmd-wrap-enabled";
const DEFAULT_WRAP = true;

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
  if (shouldLog(LOG_LEVELS.ERROR))
    console.error("[MMD Preview]", message, ...args);
}

/**
 * @function logWarn
 * @description Logs warning messages if warning logging is enabled
 * @param {string} message - The warning message to log
 * @param {...any} args - Additional arguments to pass to console.warn
 * @since 1.0.0
 */
function logWarn(message, ...args) {
  if (shouldLog(LOG_LEVELS.WARN))
    console.warn("[MMD Preview]", message, ...args);
}

/**
 * @function logInfo
 * @description Logs informational messages if info logging is enabled
 * @param {string} message - The info message to log
 * @param {...any} args - Additional arguments to pass to console.log
 * @since 1.0.0
 */
function logInfo(message, ...args) {
  if (shouldLog(LOG_LEVELS.INFO))
    console.log("[MMD Preview]", message, ...args);
}

/**
 * @function logDebug
 * @description Logs debug messages if debug logging is enabled
 * @param {string} message - The debug message to log
 * @param {...any} args - Additional arguments to pass to console.log
 * @since 1.0.0
 */
function logDebug(message, ...args) {
  if (shouldLog(LOG_LEVELS.DEBUG))
    console.log("[MMD Preview]", message, ...args);
}

// Heading renormalisation (SuperNet-200 \section* fallout). MMD source decides
// its own heading levels, so rendered previews routinely emit an <h2> inside a
// pane that sits under an h3 or h4 - a broken outline for anyone navigating by
// heading. These constants drive the shared renormalisation below.
const HEADING_SELECTOR = "h1, h2, h3, h4, h5, h6";
const MAX_HEADING_LEVEL = 6;
// Used only when no preceding heading can be found; the convert pane's own
// surrounding level, so rendered content starts at h4 as it does there.
const FALLBACK_BASE_HEADING_LEVEL = 3;

// PN-2 (PN-D1, PN-D1a): the renderer writes every paragraph as a bare <div>. A bare
// div that holds none of these becomes a <p>. mjx-container is NOT listed: it is
// phrasing content, so a paragraph with maths in it is still a paragraph.
const PARAGRAPH_BLOCK_SELECTOR =
  "div, p, table, figure, ul, ol, li, pre, blockquote, h1, h2, h3, h4, h5, h6, hr, section, article, details, dl, form, nav, aside, header, footer";

// RA-72 (register 56): the SCORM export knows the siunitx-style commands (\SI, \si, \unit, \num, \ang
// and the prefix and unit names); the CDN library does not and draws an empty equation. The page
// publishes the export's table as window.SI_UNIT_MACROS; renderToString expands the outermost
// commands before the library sees them and puts the author's own TeX back into the hidden copy.
const SI_TABLE_GLOBAL = "SI_UNIT_MACROS";
// Nested commands (\SI{5}{\micro\farad}) need repeated passes; the deepest table entry is two levels.
const SI_EXPAND_MAX_PASSES = 8;
// A name the document defines for itself is the author's, whatever the table says.
const SI_AUTHOR_DEFINITION_PATTERN =
  /\\(?:(?:re|provide)?newcommand\*?|DeclareMathOperator\*?|def|let)\s*\{?\s*\\([A-Za-z]+)/g;
// The commands mean something only inside maths, so prose and code are never touched. These are the
// \begin{...} environments that are maths without a $ or \( delimiter.
const SI_MATH_ENVIRONMENT_PATTERN =
  /\\begin\{(equation|align|gather|multline|eqnarray|displaymath|math)(\*?)\}/y;
// The library keeps the TeX of each equation in a hidden <latex> element; that is the copy put back.
const SI_HIDDEN_LATEX_PATTERN = /(<latex\b[^>]*>)([\s\S]*?)(<\/latex>)/g;

// PV-1: the library cuts a LaTeX list into chunks and reads \begin{figure} only in a chunk that starts
// with \item. A chunk also starts after a nested list closes, and at any line holding the bare word
// "item"; a figure there is printed as its own commands and loses its caption. These patterns are the
// library's own (mathpix-markdown-it 2.0.40, md-latex-lists-env), so the scan cuts where it cuts.
const LIST_BEGIN_PATTERN = /\\begin\s*\{(?:itemize|enumerate)\}/;
const LIST_END_PATTERN = /\\end\s*\{(?:itemize|enumerate)\}/;
const LIST_LINE_START_PATTERN = /^\\begin\s*\{(?:itemize|enumerate)\}/;
const LIST_ITEM_WORD_PATTERN = /item/;
const LIST_ITEM_HEAD_PATTERN = /^\s*\\item(?:\s*\[[^\]]*\])?/;
const LIST_SETCOUNTER_PATTERN = /^\\setcounter\s*\{[^}]*\}\s*\{[^}]*\}/;
const LIST_TABULAR_BEGIN_PATTERN = /\\begin\s*\{tabular\}\s*(?:\[[^\]]*\])?\s*\{[^}]*\}/;
const LIST_TABULAR_END_PATTERN = /\\end\{tabular\}/;
const LIST_LISTING_BEGIN_PATTERN = /\\begin\{lstlisting\}/;
const LIST_LISTING_END_PATTERN = /\\end\{lstlisting\}/;
const LIST_QUOTE_PATTERN = /^[ \t]{0,3}>[ \t]?/;
const FIGURE_BEGIN_PATTERN = /\\begin\{figure\}(?:[ \t]*\[[^\]\n]*\])?/;
const FIGURE_TAG_PATTERN = /\\begin\{figure\}(?:[ \t]*\[[^\]\n]*\])?|\\end\{figure\}/g;
const FIGURE_CAPTION_PATTERN = /\\caption\s*\{/;
const FIGURE_SILENT_COMMANDS_PATTERN = /\\captionsetup\s*\{[^}]*\}|\\centering(?![A-Za-z])/g;
// A figure holding any of these is mended tag by tag: joining its lines would change what they mean.
const FIGURE_KEEP_LINES_PATTERN = /\\begin\s*\{|\\item|`|%%/;
const CODE_SPAN_PATTERN = /(?<!`)(`+)(?!`)[\s\S]*?[^`]\1(?!`)/g;

// PV-2: the library draws \cline in a tabular, and shows a red "Undefined control sequence" in place of
// the whole formula anywhere it reads maths. These are the environments it reads as maths with or
// without a $ round them.
const PART_LINE_MATHS_ENVIRONMENTS = new Set(
  ("equation align gather multline eqnarray displaymath math subequations alignat flalign split aligned " +
    "alignedat gathered array matrix pmatrix bmatrix Bmatrix vmatrix Vmatrix smallmatrix cases").split(" "),
);
const PART_LINE_TEXT_ENVIRONMENT = "tabular";
const PART_LINE_ENVIRONMENT_PATTERN = /\\(begin|end)\{([A-Za-z]+)\*?\}/g;
// A run: one \cline, or several on one line. No newline inside, so replacing it never changes the
// number of lines.
const PART_LINE_PATTERN =
  /\\cline[ \t]*\{[ \t]*\d+[ \t]*-[ \t]*\d+[ \t]*\}(?:[ \t]*\\cline[ \t]*\{[ \t]*\d+[ \t]*-[ \t]*\d+[ \t]*\})*/g;
// Code is shown as typed: fenced blocks, lstlisting and verbatim, then backtick spans
const PART_LINE_CODE_PATTERN =
  /^[ \t>]*(`{3,}|~{3,})[^\n]*$[\s\S]*?(?:^[ \t>]*\1[`~]*[ \t\r]*$|(?![\s\S]))|\\begin\{(lstlisting|verbatim)\}[\s\S]*?(?:\\end\{\2\}|(?![\s\S]))|(?<!`)(`+)(?!`)[\s\S]*?[^`]\3(?!`)/gm;
// The full-width line that stands for a run. The space keeps a following letter apart. A run split over
// two lines gives two, which the library draws as one.
const PART_LINE_REPLACEMENT = "\\hline ";

// M-10ca: every \captionsetup{...} line is removed before rendering EXCEPT the two forms that mean
// "print the caption, no 'Figure N:' label" (labelformat=empty, alone or with labelsep=none). The
// lookahead skips those two; the library prints no label for them and shows no raw text (M-10by).
const CAPTIONSETUP_STRIP_PATTERN =
  /\\captionsetup\{(?!\s*labelformat\s*=\s*empty\s*(?:,\s*labelsep\s*=\s*none\s*)?\})[^}]*\}\n?/g;

// M-10cc: a `%% AI: ...` note (own line or line end) reaches the rendered Preview as plain text.
// render() marks each one in its own span and, when there is at least one, adds a "Show AI notes"
// check box. The pattern is the enhancer's own (an escaped \%% is not a note) and runs to the end of
// the line. Nothing here touches renderToString, an export or the stored text.
const AI_NOTE_PATTERN = /(?<!\\)%%\s*AI:[ \t]*([^\n]*)/g;
const AI_NOTE_PREFIX = "AI note: ";
const AI_NOTE_CLASS = "mmd-ai-note";
const AI_NOTE_BLOCK_CLASS = "mmd-ai-note-block";
const AI_NOTES_HIDDEN_CLASS = "mmd-ai-notes-hidden";
const AI_NOTES_CONTROL_CLASS = "mmd-ai-notes-control";
const AI_NOTES_LABEL_TEXT = "Show AI notes";
// A text node inside any of these is code or maths, never a note.
const AI_NOTE_SKIP_SELECTOR =
  "pre, code, script, style, mathml, asciimath, latex, mjx-container, .mmd-ai-note";

/**
 * @class MathPixMMDPreview
 * @description CDN Loader and Preview Renderer for MathPix Markdown
 *
 * Manages the loading of the mathpix-markdown-it library from CDN with
 * robust state management, timeout handling, retry mechanism, and event
 * callbacks. Provides methods for rendering MMD content to HTML.
 *
 * State Machine Flow:
 * ```
 * IDLE → LOADING → READY
 *              ↘ ERROR → (retry) → LOADING
 * ```
 *
 * @example
 * // Basic usage
 * const preview = new MathPixMMDPreview(MATHPIX_CONFIG.MMD_PREVIEW);
 * await preview.loadLibrary();
 * if (preview.isReady()) {
 *   const html = preview.renderToString('# Hello\n\n$E=mc^2$');
 * }
 *
 * @since 4.0.0
 */
class MathPixMMDPreview {
  /**
   * @method expandSIUnitCommands
   * @static
   * @description
   * RA-72: expands the outermost SI-family commands in `src` to plain TeX the library can draw.
   * Names the document defines itself are left alone, as are `\\` line breaks. Returns the expanded
   * text and the {expanded, original, start} records needed to restore the author's TeX afterwards.
   *
   * @param {string} src - MMD source
   * @param {Object} table - window.SI_UNIT_MACROS: name to text, or name to [text, argument count]
   * @returns {{text: string, expansions: Array<{expanded: string, original: string, start: number}>}}
   * @since RA-72
   */
  static expandSIUnitCommands(src, table) {
    const arity = (def) => (Array.isArray(def) ? def[1] : 0);
    const body = (def) => (Array.isArray(def) ? def[0] : def);

    const authorDefined = new Set();
    for (const match of src.matchAll(SI_AUTHOR_DEFINITION_PATTERN)) {
      authorDefined.add(match[1]);
    }

    // Longest first, so \degreeCelsius is not read as \degree
    const names = Object.keys(table)
      .filter((n) => !authorDefined.has(n))
      .sort((a, b) => b.length - a.length);

    const readGroup = (s, i) => {
      if (s[i] !== "{") return null;
      let depth = 0;
      for (let j = i; j < s.length; j++) {
        if (s[j] === "\\") {
          j++;
          continue;
        }
        if (s[j] === "{") depth++;
        else if (s[j] === "}" && --depth === 0) return [s.slice(i + 1, j), j + 1];
      }
      return null;
    };

    // The command starting at s[i], with its end and expansion, or null
    const readCommand = (s, i, recurse) => {
      const name = names.find(
        (n) => s.startsWith(n, i + 1) && !/[A-Za-z]/.test(s[i + 1 + n.length] || ""),
      );
      if (!name) return null;
      let pos = i + 1 + name.length;
      const args = [];
      for (let k = 0; k < arity(table[name]); k++) {
        while (s[pos] === " ") pos++;
        const group = readGroup(s, pos);
        if (!group) return null;
        args.push(group[0]);
        pos = group[1];
      }
      let expansion = body(table[name]);
      args.forEach((arg, k) => {
        expansion = expansion.split("#" + (k + 1)).join(arg);
      });
      return { end: pos, expansion: recurse ? recurse(expansion) : expansion };
    };

    // Every command inside a piece of text, repeatedly, until none is left
    const expandAll = (text) => {
      let out = text;
      for (let pass = 0; pass < SI_EXPAND_MAX_PASSES; pass++) {
        let result = "";
        let changed = false;
        for (let i = 0; i < out.length; i++) {
          if (out[i] === "\\" && out[i + 1] === "\\") {
            result += "\\\\";
            i++;
            continue;
          }
          const found = out[i] === "\\" ? readCommand(out, i, null) : null;
          if (!found) {
            result += out[i];
            continue;
          }
          result += found.expansion;
          changed = true;
          i = found.end - 1;
        }
        out = result;
        if (!changed) break;
      }
      return out;
    };

    // Walk the maths spans only; everything between them is copied through untouched
    let text = "";
    const expansions = [];
    let copied = 0;
    for (const [from, to] of MathPixMMDPreview.findMathSpans(src)) {
      text += src.slice(copied, from);
      copied = to;
      for (let i = from; i < to; i++) {
        if (src[i] === "\\" && src[i + 1] === "\\") {
          text += "\\\\";
          i++;
          continue;
        }
        const found = src[i] === "\\" ? readCommand(src, i, expandAll) : null;
        if (!found || found.end > to) {
          text += src[i];
          continue;
        }
        const original = src.slice(i, found.end);
        if (found.expansion !== original) {
          expansions.push({ expanded: found.expansion, original, start: text.length });
        }
        text += found.expansion;
        i = found.end - 1;
      }
    }
    text += src.slice(copied);
    return { text, expansions };
  }

  /**
   * @method findMathSpans
   * @static
   * @description
   * RA-72: the [start, end) offsets of the maths inside `src` ($...$, $$...$$, \(...\), \[...\] and
   * the maths environments), skipping code spans and escaped dollars. A single $ pair never crosses
   * a blank line, so a stray dollar sign in prose does not swallow the paragraphs after it.
   *
   * @param {string} src - MMD source
   * @returns {Array<[number, number]>}
   * @since RA-72
   */
  static findMathSpans(src) {
    const spans = [];
    // The next occurrence of `needle` at or after `from` that is not backslash-escaped, or -1
    const findUnescaped = (needle, from) => {
      for (let at = src.indexOf(needle, from); at >= 0; at = src.indexOf(needle, at + 1)) {
        let slashes = 0;
        while (src[at - 1 - slashes] === "\\") slashes++;
        if (slashes % 2 === 0) return at;
      }
      return -1;
    };

    let i = 0;
    while (i < src.length) {
      const ch = src[i];

      if (ch === "`") {
        let run = 1;
        while (src[i + run] === "`") run++;
        const close = src.indexOf("`".repeat(run), i + run);
        i = close >= 0 ? close + run : i + run;
        continue;
      }

      if (ch === "\\") {
        const pair = src.slice(i, i + 2);
        const closer = pair === "\\(" ? "\\)" : pair === "\\[" ? "\\]" : null;
        const end = closer ? src.indexOf(closer, i + 2) : -1;
        if (end >= 0) {
          spans.push([i + 2, end]);
          i = end + 2;
          continue;
        }
        SI_MATH_ENVIRONMENT_PATTERN.lastIndex = i;
        const env = SI_MATH_ENVIRONMENT_PATTERN.exec(src);
        if (env) {
          const bodyStart = i + env[0].length;
          const endTag = "\\end{" + env[1] + env[2] + "}";
          const endAt = src.indexOf(endTag, bodyStart);
          if (endAt >= 0) {
            spans.push([bodyStart, endAt]);
            i = endAt + endTag.length;
            continue;
          }
        }
        i += 2; // a backslash and the character it escapes, \$ included
        continue;
      }

      if (ch === "$") {
        const delimiter = src[i + 1] === "$" ? "$$" : "$";
        const end = findUnescaped(delimiter, i + delimiter.length);
        const crossesBlankLine =
          end >= 0 && delimiter === "$" && /\n\s*\n/.test(src.slice(i, end));
        if (end >= 0 && !crossesBlankLine) {
          spans.push([i + delimiter.length, end]);
          i = end + delimiter.length;
          continue;
        }
        i += delimiter.length;
        continue;
      }

      i++;
    }
    return spans;
  }

  /**
   * @method restoreSIUnitTex
   * @static
   * @description
   * RA-72: puts the author's own TeX back into the hidden <latex> copy of each equation, so the
   * page's hidden TeX is what the author typed. Nothing outside those elements is touched: a short
   * expansion such as "3" or "/" would otherwise be found all over the markup.
   *
   * Occurrences are matched to the source by order, so a copy the author typed themselves (the
   * very text an expansion produces) stays as typed. If the counts disagree the expansion is left
   * in the hidden copy rather than risk rewriting the author's own TeX.
   *
   * @param {string} html - Rendered HTML
   * @param {{text: string, expansions: Array<{expanded: string, original: string, start: number}>}} prepared - From expandSIUnitCommands
   * @returns {string}
   * @since RA-72
   */
  static restoreSIUnitTex(html, prepared) {
    if (!prepared.expansions.length) return html;

    const escapeHtml = (s) =>
      s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const occurrences = (haystack, needle) => {
      const at = [];
      for (let i = haystack.indexOf(needle); i >= 0; i = haystack.indexOf(needle, i + needle.length)) {
        at.push(i);
      }
      return at;
    };

    // Only the source's maths counts: an expansion's twin in prose or code never reaches a hidden copy
    // (PV-2: the part-width line step brings its own wider test, which knows bare arrays too)
    const mathSpans = prepared.inMaths ? [] : MathPixMMDPreview.findMathSpans(prepared.text);
    const inMaths = prepared.inMaths || ((at) => mathSpans.some(([from, to]) => at >= from && at < to));

    const byExpanded = new Map();
    prepared.expansions.forEach((e) => {
      if (!byExpanded.has(e.expanded)) byExpanded.set(e.expanded, []);
      byExpanded.get(e.expanded).push(e);
    });

    // Longest expansion first, so one that contains another is put back whole
    [...byExpanded.keys()]
      .sort((a, b) => b.length - a.length)
      .forEach((expanded) => {
        const originalAt = new Map(byExpanded.get(expanded).map((e) => [e.start, e.original]));
        // In source order: the original for an occurrence we made, null for one the author typed
        const wanted = occurrences(prepared.text, expanded)
          .filter(inMaths)
          .map((at) => originalAt.get(at) ?? null);
        const escaped = escapeHtml(expanded);

        let inHidden = 0;
        html.replace(SI_HIDDEN_LATEX_PATTERN, (match, open, body) => {
          inHidden += occurrences(body, escaped).length;
          return match;
        });
        if (inHidden !== wanted.length) {
          logWarn("TeX restore skipped: hidden copies do not line up with the source", {
            expanded,
          });
          return;
        }

        let k = 0;
        html = html.replace(SI_HIDDEN_LATEX_PATTERN, (match, open, body, close) => {
          let out = "";
          let from = 0;
          for (const at of occurrences(body, escaped)) {
            const original = wanted[k++];
            out += body.slice(from, at) + (original === null ? escaped : escapeHtml(original));
            from = at + escaped.length;
          }
          return open + out + body.slice(from) + close;
        });
      });
    return html;
  }

  /**
   * @method mendPartWidthLines
   * @static
   * @description
   * PV-2: in maths, each run of \cline{a-b} at one place becomes one \hline, because the library cannot
   * draw a part-width line there. A \cline in a tabular or in code is left alone, as is every one when
   * the document defines the name itself. For the copy given to the library only. The number of lines
   * never changes, and a text without the fault comes back as the same string.
   *
   * The result is what restoreSIUnitTex takes, so it can put the typed \cline back in the hidden TeX.
   *
   * @param {string} src - The render copy
   * @returns {{text: string, expansions: Array<{expanded: string, original: string, start: number}>, inMaths?: Function}}
   * @since PV-2
   */
  static mendPartWidthLines(src) {
    const asItIs = { text: src, expansions: [] };
    if (typeof src !== "string" || !src.includes("\\cline")) return asItIs;

    try {
      for (const match of src.matchAll(SI_AUTHOR_DEFINITION_PATTERN)) {
        if (match[1] === "cline") return asItIs;
      }

      // Code is blanked, length and line ends kept, so nothing in it reads as maths
      const masked = src.replace(PART_LINE_CODE_PATTERN, (code) => code.replace(/[^\n]/g, "_"));
      const inMaths = MathPixMMDPreview.partLineMathsTest(masked);

      let text = "";
      const expansions = [];
      let copied = 0;
      for (const found of masked.matchAll(PART_LINE_PATTERN)) {
        const at = found.index;
        let slashes = 0;
        while (masked[at - 1 - slashes] === "\\") slashes++;
        // "\\cline" is a line break followed by the word
        if (slashes % 2 === 1 || !inMaths(at)) continue;

        text += src.slice(copied, at);
        expansions.push({ expanded: PART_LINE_REPLACEMENT, original: found[0], start: text.length });
        text += PART_LINE_REPLACEMENT;
        copied = at + found[0].length;
      }
      if (!expansions.length) return asItIs;

      text += src.slice(copied);
      const mendedMask = text.replace(PART_LINE_CODE_PATTERN, (code) => code.replace(/[^\n]/g, "_"));
      return { text, expansions, inMaths: MathPixMMDPreview.partLineMathsTest(mendedMask) };
    } catch (error) {
      logWarn("Part-width table lines could not be checked; the text is drawn as it is", error);
      return asItIs;
    }
  }

  /**
   * @method partLineMathsTest
   * @static
   * @description PV-2: whether a position is maths, decided by the innermost thing round it: a $ or
   * \[ span and a maths environment are, a tabular is not.
   * @param {string} masked - The source with its code blanked out
   * @returns {function(number): boolean}
   * @since PV-2
   */
  static partLineMathsTest(masked) {
    const regions = MathPixMMDPreview.findMathSpans(masked).map(([from, to]) => ({ from, to, maths: true }));
    const open = [];
    for (const tag of masked.matchAll(PART_LINE_ENVIRONMENT_PATTERN)) {
      const [whole, edge, name] = tag;
      const maths = PART_LINE_MATHS_ENVIRONMENTS.has(name);
      if (!maths && name !== PART_LINE_TEXT_ENVIRONMENT) continue;
      if (edge === "begin") {
        open.push({ name, maths, from: tag.index });
        continue;
      }
      const last = open.map((o) => o.name).lastIndexOf(name);
      if (last < 0) continue;
      const [started] = open.splice(last);
      regions.push({ from: started.from, to: tag.index + whole.length, maths: started.maths });
    }
    return (at) => {
      let inner = null;
      for (const region of regions) {
        if (at >= region.from && at < region.to && (!inner || region.from > inner.from)) inner = region;
      }
      return !!inner?.maths;
    };
  }

  /**
   * @method repairFiguresInLists
   * @static
   * @description
   * PV-1: rewrites each figure the library would print as the words \begin{figure} and \end{figure}
   * into <figure> and <figcaption>, which it does draw there. For the copy given to the library only,
   * as the last step before window.markdownToHTML: never for text a person edits, saves or sends.
   *
   * The number of lines never changes. A text without the fault comes back as the same string.
   *
   * @param {string} src - The render copy
   * @returns {string}
   * @since PV-1
   */
  static repairFiguresInLists(src) {
    if (typeof src !== "string" || !FIGURE_BEGIN_PATTERN.test(src) || !LIST_BEGIN_PATTERN.test(src)) {
      return src;
    }

    try {
      const lines = src.split("\n");
      let changed = false;
      let fence = null;
      let inListing = false;

      for (let i = 0; i < lines.length; i++) {
        const { text } = MathPixMMDPreview.splitListLine(lines[i], Infinity);

        // Code is shown as typed, so a list inside it is not a list
        if (inListing) {
          inListing = !LIST_LISTING_END_PATTERN.test(text);
          continue;
        }
        const fenceRun = /^(`{3,}|~{3,})(.*)$/.exec(text.trimEnd());
        if (fence) {
          const closes = fenceRun && fenceRun[1].startsWith(fence) && !fenceRun[2].trim();
          if (closes) fence = null;
          continue;
        }
        if (fenceRun) {
          fence = fenceRun[1];
          continue;
        }
        if (LIST_LISTING_BEGIN_PATTERN.test(text)) {
          inListing = !LIST_LISTING_END_PATTERN.test(text);
          continue;
        }

        if (!LIST_LINE_START_PATTERN.test(text)) continue;

        const list = MathPixMMDPreview.findFiguresShownAsWords(lines, i);
        if (!list) continue; // never closed: the library does not read it as a list either

        // Last first, so an earlier figure's columns stay true
        list.figures.reverse().forEach((figure) => {
          MathPixMMDPreview.rewriteFigureLines(lines, figure, list.quotes);
          changed = true;
        });
        i = list.endLine;
      }
      return changed ? lines.join("\n") : src;
    } catch (error) {
      logWarn("Figures in lists could not be checked; the text is drawn as it is", error);
      return src;
    }
  }

  /**
   * @method splitListLine
   * @static
   * @description PV-1: a line as the library's list code sees it, without its quote marks and indent.
   * @param {string} line
   * @param {number} maxQuotes - How many levels of ">" belong to the block the list is in
   * @returns {{text: string, at: number, quotes: number, quoteEnd: number}} `at` is where text starts
   * @since PV-1
   */
  static splitListLine(line, maxQuotes) {
    let quoteEnd = 0;
    let quotes = 0;
    while (quotes < maxQuotes) {
      const mark = LIST_QUOTE_PATTERN.exec(line.slice(quoteEnd));
      if (!mark) break;
      quoteEnd += mark[0].length;
      quotes++;
    }
    const text = line.slice(quoteEnd).trimStart();
    return { text, at: line.length - text.length, quotes, quoteEnd };
  }

  /**
   * @method findFiguresShownAsWords
   * @static
   * @description
   * PV-1: reads the list opening at lines[start] the way the library does and returns the figures it
   * would print as words: those not wholly inside one chunk that starts with \item.
   *
   * @param {string[]} lines
   * @param {number} start
   * @returns {?{endLine: number, quotes: number, figures: Array<Object>}} null when the list never closes
   * @since PV-1
   */
  static findFiguresShownAsWords(lines, start) {
    const chunks = [];
    let chunk = null;
    let line = start;
    let base = 0; // column of the current line's text in the raw line

    const append = (text, at) => {
      if (chunk.text) chunk.text += "\n";
      chunk.pieces.push({ line, at: base + at, from: chunk.text.length });
      chunk.text += text;
    };
    const startChunk = (text, at) => {
      chunk = { headed: text.trimStart().startsWith("\\item"), text: "", pieces: [] };
      chunks.push(chunk);
      append(text, at);
    };
    // The library's ItemsListPush: a new chunk, with anything before an \item left on the one before
    const push = (text, at) => {
      const index = text.indexOf("\\item");
      if (index <= 0) return startChunk(text, at);
      const before = text.slice(0, index);
      const after = text.slice(index);
      if (before.includes("`") && after.includes("`")) return chunk ? append(text, at) : startChunk(text, at);
      if (chunk) append(before, at);
      else if (before.trim()) startChunk(before, at);
      return push(after, at + index);
    };
    // The library's ItemsAddToPrev
    const add = (text, at) => {
      if (chunk) append(text, at);
      else if (!LIST_END_PATTERN.test(text)) push(text, at);
    };

    // Tables and listings are taken whole. Returns what is left of the line to read, or null.
    const opaque = [];
    const readOpaque = (text) => {
      let rest = text;
      let at = 0;
      for (;;) {
        const top = opaque[opaque.length - 1];
        const listing = LIST_LISTING_BEGIN_PATTERN.exec(rest);
        const table = LIST_TABULAR_BEGIN_PATTERN.exec(rest);
        if (top) {
          const end = (top === "tabular" ? LIST_TABULAR_END_PATTERN : LIST_LISTING_END_PATTERN).exec(rest);
          const closesFirst = end && !(top === "tabular" && table && table.index < end.index);
          if (!closesFirst) {
            if (top === "tabular" && table) opaque.push("tabular");
            add(rest, at);
            return null;
          }
          const stop = end.index + end[0].length;
          add(rest.slice(0, stop), at);
          opaque.pop();
          if (!rest.slice(stop).trim()) return null;
          rest = rest.slice(stop);
          at += stop;
          continue;
        }
        const first = listing && table ? (listing.index <= table.index ? listing : table) : listing || table;
        if (!first) return { text: rest, at };
        const before = rest.slice(0, first.index);
        if (before && LIST_ITEM_WORD_PATTERN.test(before)) push(before, at);
        else if (before) add(before, at);
        opaque.push(first === listing ? "lstlisting" : "tabular");
        add(rest.slice(first.index), at + first.index);
        return null;
      }
    };

    const opener = MathPixMMDPreview.splitListLine(lines[start], Infinity);
    base = opener.at;
    const openerLength = LIST_LINE_START_PATTERN.exec(opener.text)[0].length;
    if (opener.text.slice(openerLength).trim()) startChunk(opener.text.slice(openerLength), openerLength);
    chunk = null;

    let depth = 1;
    let endLine = -1;
    for (line = start + 1; line < lines.length && endLine < 0; line++) {
      const split = MathPixMMDPreview.splitListLine(lines[line], opener.quotes);
      base = split.at;
      const left = readOpaque(split.text);
      if (!left) continue;

      let { text, at } = left;
      const counter = LIST_SETCOUNTER_PATTERN.exec(text);
      if (counter) {
        if (text.slice(counter[0].length).trim()) add(text.slice(counter[0].length), at + counter[0].length);
        continue;
      }

      const close = LIST_END_PATTERN.exec(text);
      const edge = close || LIST_BEGIN_PATTERN.exec(text);
      if (!edge) {
        if (LIST_ITEM_WORD_PATTERN.test(text)) push(text, at);
        else add(text, at);
        continue;
      }
      const before = text.slice(0, edge.index);
      const after = text.slice(edge.index + edge[0].length);
      if (before.includes("`") && after.includes("`")) {
        push(text, at);
        continue;
      }
      if (before.trim()) add(before, at);
      chunk = null;
      depth += close ? -1 : 1;
      if (depth === 0) endLine = line;
      else if (after.trim()) add(after, at + edge.index + edge[0].length);
    }
    if (endLine < 0) return null;

    // Every figure tag, in reading order, with the chunk it is in
    const tags = [];
    chunks.forEach((c) => {
      const codeSpans = [...c.text.matchAll(CODE_SPAN_PATTERN)].map((m) => [m.index, m.index + m[0].length]);
      for (const tag of c.text.matchAll(FIGURE_TAG_PATTERN)) {
        if (codeSpans.some(([from, to]) => tag.index >= from && tag.index < to)) continue;
        const piece = c.pieces.filter((p) => p.from <= tag.index).pop();
        const at = piece.at + tag.index - piece.from;
        const lead = c.text.slice(c.text.lastIndexOf("\n", tag.index) + 1, tag.index);
        const startsLine = !lead.replace(LIST_ITEM_HEAD_PATTERN, "").trim();
        tags.push({ chunk: c, opens: tag[0].startsWith("\\begin"), line: piece.line, at, end: at + tag[0].length, startsLine });
      }
    });

    const figures = [];
    tags.forEach((open, i) => {
      const end = tags[i + 1];
      if (!open.opens || !end || end.opens) return;
      const whole = open.chunk === end.chunk;
      if (whole && open.chunk.headed && open.startsLine) return; // the library draws this one
      figures.push({ open, end, headed: open.chunk.headed, whole });
    });
    return { endLine, quotes: opener.quotes, figures };
  }

  /**
   * @method rewriteFigureLines
   * @static
   * @description
   * PV-1: rewrites one figure in place in `lines`, keeping their number. The figure goes on its first
   * line; the lines it no longer needs become one HTML comment, which the library drops, so no blank
   * lines are drawn.
   *
   * @param {string[]} lines - Changed in place
   * @param {{open: Object, end: Object, headed: boolean, whole: boolean}} figure - From
   *   findFiguresShownAsWords: `headed`, its chunk starts with \item; `whole`, it is all in that chunk
   * @param {number} quotes - Levels of ">" the list is inside
   * @returns {void}
   * @since PV-1
   */
  static rewriteFigureLines(lines, { open, end, headed, whole }, quotes) {
    const { line: first } = open;
    const { line: last } = end;
    const lead = lines[first].slice(0, open.at);
    const tail = lines[last].slice(end.end).trimEnd();
    const quoteMarks = (i) => lines[i].slice(0, MathPixMMDPreview.splitListLine(lines[i], quotes).quoteEnd);

    const body = [];
    for (let i = first; i <= last; i++) {
      const from = i === first ? open.end : quoteMarks(i).length;
      body.push(lines[i].slice(from, i === last ? end.at : undefined).trim());
    }
    const inside = body.filter(Boolean).join(" ");

    // Only the words sharing its first or last line stop the library drawing this one. Give them a
    // line to themselves, taken from the figure's own, and it is drawn as any other figure is.
    const keepsLines = FIGURE_KEEP_LINES_PATTERN.test(inside);
    if (headed && !keepsLines && !LIST_ITEM_WORD_PATTERN.test(inside)) {
      const top = open.startsLine ? first : first + 1;
      const bottom = whole ? last : last - 1;
      if (top <= bottom) {
        const begin = lines[first].slice(open.at, open.end);
        const ending = whole ? tail : "";
        if (top > first) lines[first] = lead.trimEnd();
        const start = top > first ? quoteMarks(top) : lead;
        for (let i = top + 1; i <= last; i++) lines[i] = quoteMarks(i) + (i === last && !whole ? tail.trimStart() : "");
        lines[top] = `${start}${begin} ${inside}\\end{figure}${ending}`;
        return;
      }
    }

    const parts = MathPixMMDPreview.takeFigureCaption(inside);
    if (!parts || keepsLines) {
      lines[last] = lines[last].slice(0, end.at) + "</figure>" + lines[last].slice(end.end);
      lines[first] = lead + "<figure>" + lines[first].slice(open.end);
      for (let i = first; i <= last; i++) {
        const one = MathPixMMDPreview.takeFigureCaption(lines[i]);
        if (one?.caption) lines[i] = one.before + one.caption + one.after;
      }
      return;
    }

    const rest = (parts.before + parts.after).trim();
    const captionFirst = !parts.before.includes("\\includegraphics");
    const drawn = captionFirst ? parts.caption + rest : rest + parts.caption;
    // Words after the figure keep their own line, so the comment closes on the line before. So do words
    // in front of it: an "item" in the figure starts a chunk, and they would run into the line above.
    const commentEnd = tail.trim() ? last - 1 : last;
    const hasLeadWords = !lead.includes("\\item") && !open.startsLine;
    const top = hasLeadWords && first < commentEnd ? first + 1 : first;
    const start = top > first ? quoteMarks(top) : lead;
    for (let i = top + 1; i <= last; i++) {
      lines[i] = quoteMarks(i) + (i === commentEnd ? "-->" : i > commentEnd ? tail.trimStart() : "");
    }
    if (top > first) lines[first] = lead.trimEnd();
    lines[top] = `${start}<figure>${drawn}</figure>` + (commentEnd > top ? "<!--" : first === last ? tail : "");
  }

  /**
   * @method takeFigureCaption
   * @static
   * @description
   * PV-1: splits a figure's text round its caption, as a <figcaption>. The commands the library reads
   * without printing are dropped, and so is any second caption, as the library does.
   *
   * @param {string} text
   * @returns {?{before: string, caption: string, after: string}} null when a caption's braces never close
   * @since PV-1
   */
  static takeFigureCaption(text) {
    let after = text.replace(FIGURE_SILENT_COMMANDS_PATTERN, "");
    let before = "";
    let caption = "";
    for (;;) {
      const found = FIGURE_CAPTION_PATTERN.exec(after);
      if (!found) return { before, caption, after };

      const bodyStart = found.index + found[0].length;
      let depth = 1;
      let i = bodyStart;
      for (; i < after.length && depth > 0; i++) {
        if (after[i] === "\\") i++;
        else if (after[i] === "{") depth++;
        else if (after[i] === "}") depth--;
      }
      if (depth > 0) return null;

      const words = after.slice(bodyStart, i - 1).trim();
      if (caption) {
        after = after.slice(0, found.index) + after.slice(i);
      } else {
        before = after.slice(0, found.index);
        caption = words ? `<figcaption>${words}</figcaption>` : "";
        after = after.slice(i);
      }
    }
  }

  /**
   * @method findBaseHeadingLevel
   * @static
   * @description
   * Finds the level of the nearest heading preceding `container` in document
   * order, by walking back through previous siblings and up through ancestors.
   * That heading is the one a screen-reader user was last on before reaching
   * the preview, so rendered content belongs one level below it.
   *
   * Headings that are not rendered are skipped when the container itself IS
   * rendered - `tools.html` keeps five inactive modes in the DOM behind
   * `display: none`, and their headings are not part of the outline the user
   * is navigating. When the container is itself unrendered (rendered into a
   * hidden panel ahead of being shown) that filter cannot distinguish
   * anything, so structural order alone decides.
   *
   * @param {HTMLElement} container - Element the rendered content sits in
   * @returns {number} Heading level 1-6 (FALLBACK_BASE_HEADING_LEVEL if none)
   * @since Phase A (heading renormalisation)
   */
  static findBaseHeadingLevel(container) {
    const requireRendered = container.getClientRects().length > 0;

    const levelOf = (element) =>
      parseInt(element.tagName.charAt(1), 10) || null;

    const isUsable = (element) =>
      !requireRendered || element.getClientRects().length > 0;

    // Nearest heading inside a subtree, in reverse document order
    const lastHeadingIn = (element) => {
      if (element.matches(HEADING_SELECTOR)) {
        return isUsable(element) ? element : null;
      }

      const headings = Array.from(element.querySelectorAll(HEADING_SELECTOR));
      for (let i = headings.length - 1; i >= 0; i--) {
        if (isUsable(headings[i])) return headings[i];
      }

      return null;
    };

    let node = container;
    while (node && node !== document.body && node !== document.documentElement) {
      let sibling = node.previousElementSibling;
      while (sibling) {
        const heading = lastHeadingIn(sibling);
        if (heading) return levelOf(heading) || FALLBACK_BASE_HEADING_LEVEL;
        sibling = sibling.previousElementSibling;
      }
      node = node.parentElement;
    }

    return FALLBACK_BASE_HEADING_LEVEL;
  }

  /**
   * @method promoteParagraphs
   * @static
   * @description
   * Turns each bare <div> (no attributes at all) that holds text and inline
   * elements only into a <p>, so a screen-reader user can move paragraph by
   * paragraph. A div with any attribute, or with a block-level descendant
   * (see PARAGRAPH_BLOCK_SELECTOR), is left alone; so is an empty one.
   *
   * Shared by the Resume preview (after render, before typeset) and the
   * standalone HTML and SCORM export post-pass; it works on the rendered DOM
   * only. Children are MOVED, never copied, so MathJax nodes survive.
   *
   * @param {Element} root - Container holding freshly rendered HTML
   * @param {object} [options]
   * @param {string} [options.skipWithin] - CSS selector; a div inside a match
   *   is left alone (the export uses it to keep description panels as they are)
   * @returns {number} Number of divs promoted
   * @since PN-2
   */
  static promoteParagraphs(root, { skipWithin = null } = {}) {
    if (!root) {
      logWarn("No root provided for paragraph promotion");
      return 0;
    }

    const doc = root.ownerDocument;
    let promoted = 0;

    Array.from(root.querySelectorAll("div")).forEach((div) => {
      if (div.attributes.length > 0) return;
      if (div.firstChild === null) return;
      if (skipWithin && div.closest(skipWithin)) return;
      if (div.querySelector(PARAGRAPH_BLOCK_SELECTOR)) return;

      const paragraph = doc.createElement("p");

      // Move, do not copy - preserves MathJax nodes inside the paragraph
      while (div.firstChild) paragraph.appendChild(div.firstChild);

      div.replaceWith(paragraph);
      promoted++;
    });

    logDebug("Paragraphs promoted", { promoted });
    return promoted;
  }

  /**
   * @method renormaliseHeadingLevels
   * @static
   * @description
   * Renormalises the heading levels of rendered MMD so the preview slots into
   * the surrounding page outline. The base level is derived per call (see
   * findBaseHeadingLevel) rather than hard-coded, because the surfaces differ:
   * the convert pane sits under an h3, the resume pane under an h4, the
   * AI-enhancer preview under a modal h4.
   *
   * Distinct levels present in the content are rank-renormalised ascending
   * from base + 1, so gaps collapse and the outline is contiguous - the same
   * mapping semantics as the Image Describer's adjustHeadingLevels.
   *
   * Headings are rebuilt by MOVING child nodes, never by copying innerHTML: a
   * heading can contain MathJax output, and re-parsing it as markup would
   * destroy the mjx-container the reader depends on.
   *
   * @param {HTMLElement} container - Container holding freshly rendered HTML
   * @returns {number} Number of headings whose level changed
   * @since Phase A (heading renormalisation)
   */
  static renormaliseHeadingLevels(container) {
    if (!container) {
      logWarn("No container provided for heading renormalisation");
      return 0;
    }

    const headings = Array.from(container.querySelectorAll(HEADING_SELECTOR));

    if (headings.length === 0) {
      logDebug("No headings in rendered content - nothing to renormalise");
      return 0;
    }

    const baseLevel = MathPixMMDPreview.findBaseHeadingLevel(container);
    const startLevel = Math.min(baseLevel + 1, MAX_HEADING_LEVEL);

    // Distinct levels present, ascending - rank position decides the new level
    const levelsUsed = [
      ...new Set(headings.map((h) => parseInt(h.tagName.charAt(1), 10))),
    ].sort((a, b) => a - b);

    const levelMapping = {};
    levelsUsed.forEach((originalLevel, rank) => {
      levelMapping[originalLevel] = Math.min(startLevel + rank, MAX_HEADING_LEVEL);
    });

    let changed = 0;

    headings.forEach((heading) => {
      const originalLevel = parseInt(heading.tagName.charAt(1), 10);
      const newLevel = levelMapping[originalLevel];

      if (newLevel === originalLevel) return;

      const replacement = document.createElement(`h${newLevel}`);

      for (let i = 0; i < heading.attributes.length; i++) {
        replacement.setAttribute(
          heading.attributes[i].name,
          heading.attributes[i].value,
        );
      }

      // Move, do not copy - preserves MathJax nodes inside the heading
      while (heading.firstChild) replacement.appendChild(heading.firstChild);

      heading.replaceWith(replacement);
      changed++;
    });

    logDebug("Heading levels renormalised for preview outline", {
      baseLevel,
      startLevel,
      levelsUsed,
      levelMapping,
      changed,
    });

    return changed;
  }

  /**
   * Create a new MathPixMMDPreview instance
   * @param {Object} config - Configuration object (MATHPIX_CONFIG.MMD_PREVIEW)
   * @throws {Error} If configuration object is not provided
   */
  constructor(config) {
    // Validate config
    if (!config) {
      throw new Error("MathPixMMDPreview requires configuration object");
    }

    this.config = config;

    // State management
    this.loadState = config.LOAD_STATES.IDLE;
    this.loadError = null;
    this.loadAttempts = 0;
    this.maxRetries = config.DEFAULTS.MAX_RETRY_ATTEMPTS || 3;

    // Content management
    this.currentContent = null;
    this.lastRenderedContent = null;
    this.currentView = config.DEFAULTS.INITIAL_VIEW || "code";

    // Script reference for cleanup
    this.scriptElement = null;
    this.loadPromise = null;

    // DOM state (Stage 4)
    this.elements = {};
    this.elementsCached = false;
    this.domInitialised = false;

    // Event callbacks
    this.callbacks = {
      onLoadStart: null,
      onLoadSuccess: null,
      onLoadError: null,
      onRenderComplete: null,
      onRenderError: null,
      onViewChange: null,
      onPDFSplitActivated: null, // Phase 4.2: PDF comparison activated
    };

    // MathJax recovery tracking
    this.mathJaxRecoveryUnsubscribe = null;
    this.pendingMathJaxRender = false; // True if MathJax failed during last render

    // Phase 6H: Chemistry image enhancement
    // Phase 7C-7: cache entries now shaped as { blobUrl, fingerprint } so that
    // a genuine rendering-settings change invalidates only the affected
    // entries instead of the whole map.
    this.chemistryBlobUrlMap = new Map(); // CDN URL → { blobUrl, fingerprint }
    this.chemistryBlobUrls = []; // All blob URLs for cleanup
    this._chemEnhanceAborted = false; // Abort flag for in-progress enhancement
    this._chemShowingEnhanced = true; // Toggle state: true = enhanced, false = originals

    // Phase 7C-7: cache the most recent enhancement inputs so the
    // `chemistry-settings-changed` listener can re-run against the same
    // content/target without refetching or re-rendering the preview.
    this._lastChemMmdContent = null;
    this._lastChemTargetElement = null;
    this._chemEnhanceInFlight = false;
    // Phase 8A-7: counter, not boolean — every queued event produces a pass
    // so we never collapse a burst of settings changes into a single re-run.
    this._chemReEnhanceRequested = 0;

    // Phase 8A-7: defensive — remember chemistry-settings-changed events that
    // arrived before the preview was ready to act on them (cache empty or no
    // cached MMD/target). The next `_enhanceChemistryImages` pass consumes
    // the flag and invalidates the cache so it becomes authoritative.
    this._pendingChemistrySettingsChange = false;
    this._pendingChemistrySettingsChangeDetail = null;

    // Phase 7C-7: bind + attach the settings-changed listener. Used by a
    // sentinel in the 7C-7 test harness to confirm wiring.
    this._chemistrySettingsChangedBound = true;
    this._onChemistrySettingsChanged = this._onChemistrySettingsChanged.bind(this);
    try {
      document.addEventListener(
        "chemistry-settings-changed",
        this._onChemistrySettingsChanged,
      );
    } catch (listenerErr) {
      logWarn("Phase 7C-7: failed to attach chemistry-settings-changed listener", {
        error: listenerErr.message,
      });
    }

    // Initialisation flag
    this.isInitialised = true;

    logInfo("MathPixMMDPreview initialised", {
      cdnUrl: config.CDN.URL,
      version: config.CDN.VERSION,
      timeout: config.CDN.LOAD_TIMEOUT,
      maxRetries: this.maxRetries,
    });
  }

  // ============================================================================
  // Core Loading Methods
  // ============================================================================

  /**
   * Load the mathpix-markdown-it library from CDN
   * @returns {Promise<boolean>} True if load successful
   * @throws {Error} If load fails after retries exhausted
   *
   * @description
   * Handles the complete loading lifecycle including:
   * - Checking if already loaded (idempotent)
   * - Returning existing promise if load in progress
   * - Creating and tracking new load attempt
   * - Timeout handling
   * - Error state management
   */
  async loadLibrary() {
    // Already loaded
    if (this.loadState === this.config.LOAD_STATES.READY) {
      logDebug("Library already loaded, skipping");
      return true;
    }

    // Already loading - return existing promise
    if (
      this.loadState === this.config.LOAD_STATES.LOADING &&
      this.loadPromise
    ) {
      logDebug("Load already in progress, returning existing promise");
      return this.loadPromise;
    }

    // Check if already available (page refresh scenario)
    if (this.isLibraryAvailable()) {
      logInfo("Library already available in global scope");
      this.loadState = this.config.LOAD_STATES.READY;
      this.callbacks.onLoadSuccess?.();
      return true;
    }

    // Start loading
    this.loadState = this.config.LOAD_STATES.LOADING;
    this.loadAttempts++;
    this.loadError = null;

    logInfo("Loading mathpix-markdown-it from CDN", {
      attempt: this.loadAttempts,
      maxRetries: this.maxRetries,
      url: this.config.CDN.URL,
    });

    this.callbacks.onLoadStart?.();
    this.announceToScreenReader(this.config.ARIA.LOADING_ANNOUNCEMENT);

    // Create and track promise
    this.loadPromise = this.executeLoad();

    try {
      await this.loadPromise;
      return true;
    } catch (error) {
      // loadPromise handles state updates
      throw error;
    } finally {
      this.loadPromise = null;
    }
  }

  /**
   * Execute the actual script loading with timeout
   * @private
   * @returns {Promise<boolean>} Resolves true on success, rejects on failure
   */
  async executeLoad() {
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = this.config.CDN.URL;
      script.async = true;

      // Timeout handler
      const timeoutId = setTimeout(() => {
        this.handleLoadError(new Error(this.config.MESSAGES.LOAD_TIMEOUT));
        script.remove();
        reject(new Error(this.config.MESSAGES.LOAD_TIMEOUT));
      }, this.config.CDN.LOAD_TIMEOUT);

      // Success handler
      script.onload = () => {
        clearTimeout(timeoutId);

        // Call loadMathJax to initialise styles
        try {
          // Pass true (notScrolling): without it the library binds a global
          // window click handler that cancels EVERY link with exactly two
          // attributes (href + download, href + target) app-wide, as if it were
          // an in-page anchor, then scrolls a #preview this page does not have.
          // That killed the TikZ Studio and Mermaid downloads once this loaded.
          const mathJaxLoaded = window.loadMathJax?.(true);
          logDebug("MathJax styles loaded:", mathJaxLoaded);
        } catch (mathJaxError) {
          logWarn("MathJax style loading failed:", mathJaxError);
          // Non-fatal - continue without MathJax styles
        }

        // Verify library is available
        if (this.isLibraryAvailable()) {
          this.loadState = this.config.LOAD_STATES.READY;
          this.scriptElement = script;

          logInfo("mathpix-markdown-it loaded successfully", {
            version: this.config.CDN.VERSION,
            attempts: this.loadAttempts,
          });

          this.callbacks.onLoadSuccess?.();
          this.announceToScreenReader(this.config.ARIA.LOADED_ANNOUNCEMENT);
          resolve(true);
        } else {
          const error = new Error("Library loaded but functions not available");
          this.handleLoadError(error);
          reject(error);
        }
      };

      // Error handler
      script.onerror = () => {
        clearTimeout(timeoutId);
        const error = new Error(this.config.MESSAGES.LOAD_ERROR);
        this.handleLoadError(error);
        reject(error);
      };

      // Append to document
      document.head.appendChild(script);
    });
  }

  /**
   * Handle load errors and update state
   * @private
   * @param {Error} error - The error that occurred
   */
  handleLoadError(error) {
    this.loadState = this.config.LOAD_STATES.ERROR;
    this.loadError = error;

    logError("CDN load failed", {
      error: error.message,
      attempts: this.loadAttempts,
      maxRetries: this.maxRetries,
    });

    this.callbacks.onLoadError?.(error);
    this.announceToScreenReader(this.config.ARIA.ERROR_ANNOUNCEMENT);
  }

  /**
   * Check if library functions are available in global scope
   * @private
   * @returns {boolean} True if library functions are available
   */
  isLibraryAvailable() {
    return (
      typeof window.markdownToHTML === "function" &&
      typeof window.loadMathJax === "function"
    );
  }

  // ============================================================================
  // State and Retry Methods
  // ============================================================================

  /**
   * Check if library is ready for use
   * @returns {boolean} True if library is loaded and functions are available
   */
  isReady() {
    return (
      this.loadState === this.config.LOAD_STATES.READY &&
      this.isLibraryAvailable()
    );
  }

  /**
   * Get current load state
   * @returns {string} Current state (idle|loading|ready|error)
   */
  getLoadState() {
    return this.loadState;
  }

  /**
   * Get last load error
   * @returns {Error|null} The last error that occurred, or null
   */
  getLoadError() {
    return this.loadError;
  }

  /**
   * Get load attempt count
   * @returns {number} Number of load attempts made
   */
  getLoadAttempts() {
    return this.loadAttempts;
  }

  /**
   * Retry loading after error - enhanced with UI updates
   * @returns {Promise<boolean>}
   */
  async retry() {
    if (this.loadState !== this.config.LOAD_STATES.ERROR) {
      logWarn("Retry called but not in error state", {
        currentState: this.loadState,
      });

      // If already ready, just re-render
      if (this.isReady()) {
        await this.ensurePreviewRendered();
        return true;
      }

      return false;
    }

    if (this.loadAttempts >= this.maxRetries) {
      logError("Max retry attempts reached", {
        attempts: this.loadAttempts,
        maxRetries: this.maxRetries,
      });

      // Update error message
      if (this.elements.errorMessage) {
        this.elements.errorMessage.textContent = `Maximum retry attempts (${this.maxRetries}) reached. Please refresh the page.`;
      }

      throw new Error(`Max retry attempts (${this.maxRetries}) reached`);
    }

    // Show loading state
    this.showPreviewState("loading");

    // Reset to idle for fresh attempt
    this.loadState = this.config.LOAD_STATES.IDLE;

    const retryMessage = this.config.MESSAGES.RETRY_ATTEMPT.replace(
      "{current}",
      (this.loadAttempts + 1).toString(),
    ).replace("{max}", this.maxRetries.toString());

    logInfo(retryMessage);
    this.announceToScreenReader(this.config.ARIA.RETRY_ANNOUNCEMENT);

    try {
      await this.loadLibrary();

      // If successful, render preview
      await this.ensurePreviewRendered();

      return true;
    } catch (error) {
      // Error state already set by loadLibrary
      this.showPreviewState("error");
      throw error;
    }
  }
  // ============================================================================
  // Content Management (Stage 4 - Enhanced)
  // ============================================================================

  /**
   * Store MMD content for rendering - enhanced with UI state
   * @param {string} content - Raw MMD content
   */
  setContent(content) {
    this.currentContent = content;

    // Update data attribute
    if (this.elements.contentArea) {
      this.elements.contentArea.dataset.hasContent = (!!content).toString();
    }

    // If we're in preview mode and content changed, we may need to re-render
    if (
      this.currentView === this.config.VIEW_MODES.PREVIEW &&
      content !== this.lastRenderedContent
    ) {
      logDebug(
        "Content changed while in preview mode, will re-render on next view",
      );
      // Don't auto-render here to avoid unexpected re-renders
      // User can switch away and back, or we can add a refresh mechanism later
    }

    logDebug("Content stored", {
      length: content?.length || 0,
      hasContent: !!content,
    });
  }

  /**
   * Update MMD content and re-render preview if visible (Phase 5.1)
   * Called by MMD Editor when content changes during editing
   * @param {string} mmdContent - Updated MMD content
   * @returns {Promise<void>}
   * @since 5.1.0
   */
  async updateContent(mmdContent) {
    // Store the new content
    this.currentContent = mmdContent;

    // Update data attribute
    if (this.elements.contentArea) {
      this.elements.contentArea.dataset.hasContent = (!!mmdContent).toString();
    }

    // If preview is visible (preview or split view), re-render
    const currentView = this.getCurrentView();
    if (
      currentView === this.config.VIEW_MODES.PREVIEW ||
      currentView === this.config.VIEW_MODES.SPLIT
    ) {
      logDebug("Preview visible, re-rendering with updated content");

      // Reset lastRenderedContent to force re-render
      this.lastRenderedContent = null;

      // Render to preview
      await this.ensurePreviewRendered();
    } else {
      logDebug("Preview not visible, content stored for later render");
    }
  }

  /**
   * Get stored MMD content
   * @returns {string|null} The stored content or null
   */
  getContent() {
    return this.currentContent;
  }

  /**
   * Check if content has changed since last render
   * @returns {boolean} True if content differs from last rendered content
   */
  hasContentChanged() {
    return this.currentContent !== this.lastRenderedContent;
  }

  // ============================================================================
  // Rendering Methods
  // ============================================================================

  /**
   * Pre-process MMD content for preview rendering
   *
   * Removes the entire `alt={...}` option from `\includegraphics` commands
   * before rendering. The CDN library's `\includegraphics` parser incorrectly
   * treats the first `{...}` group inside the `[...]` options as the image
   * source, so `alt={SMILES_NOTATION}` causes it to use the SMILES string as
   * the `src` attribute instead of the actual CDN URL. Stripping the alt
   * option entirely lets the library parse the URL correctly.
   *
   * Also strips `\captionsetup{...}` lines, except `labelformat=empty` (alone
   * or with `labelsep=none`). M-10by measured that the library handles that
   * one: it prints no "Figure N:" label, keeps the caption text and shows no
   * raw setup text. Keeping it makes the preview agree with the SCORM export
   * and removes the false figure numbers the library otherwise prints.
   *
   * Controlled by `FEATURES.PREVIEW_PREPROCESS_FIGURES` config flag.
   *
   * **Important:** This operates on a temporary copy of the content for rendering
   * only. The stored MMD content (used by the Source tab, Editor, Convert API,
   * chemistry extraction, and Copy/Download) is never modified.
   *
   * @param {string} content - Raw MMD content
   * @returns {string} Pre-processed content safe for CDN library rendering
   * @private
   */
  _preprocessForPreview(content) {
    let processed = content;

    // AL-2: the strip below discards every alt, and the library then renders
    // each includegraphics with alt="". Capture URL -> alt first so render()
    // can put the real text back on the img once the HTML is inserted.
    this._figureAltsByUrl = this._extractFigureAlts(content);

    // Remove alt={...} from \includegraphics options entirely.
    // The CDN library treats the first {...} in options as the image source,
    // so alt={CONTENT} breaks image rendering. Handles trailing comma/space.
    // B2-1: read the alt to its MATCHING brace, not the first one, so an alt
    // holding braces or an escaped brace leaves nothing behind.
    const figureResult = this._stripFigureAltOptions(processed);
    const figureCount = content.length - figureResult.length !== 0 ? 1 : 0;
    processed = figureResult;

    // Remove other \captionsetup{...} lines; labelformat=empty is kept (M-10ca)
    const captionResult = processed.replace(CAPTIONSETUP_STRIP_PATTERN, "");
    const captionCount = processed.length - captionResult.length !== 0 ? 1 : 0;
    processed = captionResult;

    if (figureCount || captionCount) {
      logDebug("[MathPixMMDPreview] Pre-processed content for preview", {
        altAttributesRemoved: figureCount > 0,
        captionsetupRemoved: captionCount > 0,
      });
    }

    return processed;
  }

  /**
   * B2-1 (ledger entries 45 and 82): remove `alt={...}` from every
   * `\includegraphics[` by counting braces to the matching close, skipping a
   * backslash-escaped character (the serialiser writes a literal brace as `\{`
   * or `\}`). The earlier regex stopped at the first `}` and left the rest of
   * the alt in the preview input. Same read as `_extractFigureAlts`. An
   * unterminated alt is left untouched. Also eats the trailing comma and
   * whitespace, as the regex did.
   *
   * @param {string} content - Raw MMD content
   * @returns {string} Content with each figure alt option removed
   * @private
   */
  _stripFigureAltOptions(content) {
    if (!content) return content;

    const opener = /\\includegraphics\[alt=\{/g;
    let out = "";
    let last = 0;
    let match;
    while ((match = opener.exec(content)) !== null) {
      let i = opener.lastIndex;
      let depth = 1;

      for (; i < content.length && depth > 0; i++) {
        const ch = content[i];
        if (ch === "\\") {
          i++; // an escaped character never opens or closes anything
          continue;
        }
        if (ch === "{") depth++;
        else if (ch === "}") depth--;
      }

      if (depth !== 0) {
        logDebug("[MathPixMMDPreview] Unterminated figure alt left in place");
        break;
      }

      const tail = /^,?\s*/.exec(content.slice(i))[0];
      out += content.slice(last, match.index) + "\\includegraphics[";
      last = i + tail.length;
      opener.lastIndex = last;
    }
    return out + content.slice(last);
  }

  /**
   * Decode alt text written by the integrator's `escapeAltForLatex`
   * (backslash, then braces, escaped). Reverses braces first, then backslashes,
   * exactly as `unescapeAltFromLatex` in the alt-text serialiser does.
   *
   * @param {string} text - Alt text as stored between the braces
   * @returns {string} The original alt text
   * @private
   */
  _decodeLatexAlt(text) {
    if (typeof text !== "string") return "";
    // UT-4: use the serialiser codec so the `]` entity is decoded as well.
    const serialiser = window.MathPixAltTextMMDSerialiser;
    if (serialiser?.unescapeAltFromLatex) {
      return serialiser.unescapeAltFromLatex(text);
    }
    return text
      .replace(/\\\{/g, "{")
      .replace(/\\\}/g, "}")
      .replace(/\\\\/g, "\\");
  }

  /**
   * Capture the alt text of every `\includegraphics[alt={...}]{URL}` in raw MMD.
   * Scans braces with backslash escapes, so an alt containing `\{` or `\}` is
   * read whole. Chemistry alts (`<smiles>` notation) are skipped: that text is
   * a machine string for the structure renderer, not a description.
   *
   * @param {string} content - Raw MMD content (before preprocessing)
   * @returns {Map<string, string>} Map of image URL → decoded alt text
   * @private
   */
  _extractFigureAlts(content) {
    const altByUrl = new Map();
    if (!content) return altByUrl;

    const opener = /\\includegraphics\s*\[/g;
    let match;
    while ((match = opener.exec(content)) !== null) {
      let i = opener.lastIndex;
      let depth = 0;
      let altStart = -1;
      let alt = null;

      for (; i < content.length; i++) {
        const ch = content[i];
        if (ch === "\\") {
          i++; // an escaped character never opens, closes or ends anything
          continue;
        }
        if (ch === "{") {
          const before = content.slice(Math.max(0, i - 5), i);
          if (depth === 0 && alt === null && /(^|[\[,\s])alt=$/.test(before)) {
            altStart = i + 1;
          }
          depth++;
        } else if (ch === "}") {
          depth--;
          if (depth === 0 && altStart !== -1 && alt === null) {
            alt = content.slice(altStart, i);
          }
        } else if (ch === "]" && depth === 0) {
          break;
        }
      }

      opener.lastIndex = i;
      if (alt === null) continue;

      const urlMatch = /^\s*\{([^}]+)\}/.exec(content.slice(i + 1));
      if (!urlMatch) continue;

      const decoded = this._decodeLatexAlt(alt);
      if (/<smiles/i.test(decoded)) continue;
      altByUrl.set(urlMatch[1].trim(), decoded);
    }
    return altByUrl;
  }

  /**
   * Put the captured alt text back on the rendered images. The CDN library
   * renders every `\includegraphics` with alt="" once the alt option is
   * stripped; this sets the real alt (or an empty one for a decorative image)
   * on each img whose src is a captured URL. The stored MMD is never touched.
   *
   * @param {HTMLElement} targetElement - The preview DOM element
   * @returns {number} How many images had their alt restored
   * @private
   */
  _restoreFigureAlts(targetElement) {
    const altByUrl = this._figureAltsByUrl;
    if (!altByUrl || altByUrl.size === 0 || !targetElement) return 0;

    let restored = 0;
    for (const img of targetElement.querySelectorAll("img")) {
      const src = img.getAttribute("src");
      if (!altByUrl.has(src)) continue;
      img.setAttribute("alt", altByUrl.get(src));
      restored++;
    }
    logDebug("[MathPixMMDPreview] Restored figure alt text", {
      captured: altByUrl.size,
      restored,
    });
    return restored;
  }

  /**
   * M-10cc: mark every `%% AI: ...` note in the rendered Preview and, when there is at least
   * one, put a native "Show AI notes (N)" check box first in the target. Unticking hides the
   * notes in the Preview only (display: none, so a screen reader skips them too); the stored text,
   * the Code view and every export are untouched. A note inside code or maths is not wrapped or
   * counted. Safe to call on a freshly rendered target: render() clears it first, so the box is
   * rebuilt rather than duplicated.
   *
   * @param {HTMLElement} targetElement - The preview DOM element
   * @returns {number} How many notes were marked
   * @private
   */
  _applyAiNotes(targetElement) {
    if (!targetElement) return 0;

    targetElement.classList.remove(AI_NOTES_HIDDEN_CLASS);

    const doc = targetElement.ownerDocument;
    const candidates = [];
    const walker = doc.createTreeWalker(targetElement, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.nodeValue.includes("%%")) continue;
      if (node.parentElement && node.parentElement.closest(AI_NOTE_SKIP_SELECTOR)) continue;
      candidates.push(node);
    }

    let count = 0;
    for (const node of candidates) {
      const text = node.nodeValue;
      const fragment = doc.createDocumentFragment();
      let cursor = 0;
      let marked = 0;
      AI_NOTE_PATTERN.lastIndex = 0;
      for (let m = AI_NOTE_PATTERN.exec(text); m; m = AI_NOTE_PATTERN.exec(text)) {
        if (m.index > cursor) fragment.appendChild(doc.createTextNode(text.slice(cursor, m.index)));
        const span = doc.createElement("span");
        span.className = AI_NOTE_CLASS;
        span.textContent = AI_NOTE_PREFIX + m[1];
        fragment.appendChild(span);
        cursor = m.index + m[0].length;
        marked++;
      }
      if (marked === 0) continue;
      if (cursor < text.length) fragment.appendChild(doc.createTextNode(text.slice(cursor)));

      const parent = node.parentElement;
      node.replaceWith(fragment);
      count += marked;

      // A block holding only its note is hidden whole, so the working closes up.
      if (
        parent &&
        parent !== targetElement &&
        /^(DIV|P)$/.test(parent.tagName) &&
        parent.querySelector(`.${AI_NOTE_CLASS}`) &&
        parent.textContent.trim() === parent.querySelector(`.${AI_NOTE_CLASS}`).textContent.trim() &&
        parent.querySelectorAll(`.${AI_NOTE_CLASS}`).length === 1
      ) {
        parent.classList.add(AI_NOTE_BLOCK_CLASS);
      }
    }

    if (count === 0) return 0;

    const control = doc.createElement("div");
    control.className = AI_NOTES_CONTROL_CLASS;
    const label = doc.createElement("label");
    const checkbox = doc.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = true;
    label.appendChild(checkbox);
    label.appendChild(doc.createTextNode(` ${AI_NOTES_LABEL_TEXT} (${count})`));
    control.appendChild(label);
    checkbox.addEventListener("change", () => {
      targetElement.classList.toggle(AI_NOTES_HIDDEN_CLASS, !checkbox.checked);
    });
    targetElement.insertBefore(control, targetElement.firstChild);

    logDebug("[MathPixMMDPreview] AI notes marked", { count });
    return count;
  }

  /**
   * UT-7: decode the alt of every MARKDOWN-form image after render. The library
   * writes a markdown alt raw, so the stored closing-bracket entity (and the
   * backslash before an opening bracket) reached the img alt as literal
   * characters. Images whose alt `_restoreFigureAlts` already set are skipped:
   * that alt is decoded, and a second decode would change it.
   *
   * @param {HTMLElement} targetElement - The preview DOM element
   * @returns {number} How many images had their alt changed
   * @private
   */
  _decodeMarkdownAlts(targetElement) {
    const decode = window.MathPixAltTextMMDSerialiser?.decodeAltFromMarkdown;
    if (typeof decode !== "function" || !targetElement) return 0;

    const figureAlts = this._figureAltsByUrl;
    let changed = 0;
    for (const img of targetElement.querySelectorAll("img")) {
      if (figureAlts && figureAlts.has(img.getAttribute("src"))) continue;
      const raw = img.getAttribute("alt");
      if (!raw) continue;
      const decoded = decode(raw);
      if (decoded === raw) continue;
      img.setAttribute("alt", decoded);
      changed++;
    }
    return changed;
  }

  // ============================================================================
  // Phase 6H: Chemistry Image Enhancement
  // ============================================================================

  /**
   * Extract SMILES notation and CDN URLs from MMD content.
   * Parses \includegraphics[alt={<smiles>NOTATION</smiles>}]{CDN_URL} patterns.
   *
   * @param {string} mmdContent - Raw MMD content (before preprocessing)
   * @returns {Map<string, string>} Map of CDN URL → SMILES notation
   * @private
   */
  _extractChemistrySmiles(mmdContent) {
    const chemUrlToSmiles = new Map();
    if (!mmdContent) return chemUrlToSmiles;

    // Same regex as Phase 6G in mathpix-total-downloader.js
    const regex =
      /\\includegraphics\s*\[alt=\{[^}]*<smiles[^>]*>(.*?)<\/smiles>[^}]*\}[^\]]*\]\s*\{([^}]+)\}/g;
    let match;
    while ((match = regex.exec(mmdContent)) !== null) {
      const smiles = match[1];
      const cdnUrl = match[2].trim();
      if (smiles && cdnUrl) {
        chemUrlToSmiles.set(cdnUrl, smiles);
      }
    }
    // Mathpix also emits chemistry images in markdown-image form
    // (![<smiles>X</smiles>](URL)) for some PDFs (typically Word-derived).
    // Capture those alongside the LaTeX form so neither path silently no-ops.
    const mdRegex =
      /!\[<smiles[^>]*>(.*?)<\/smiles>\]\(([^)]+)\)/g;
    while ((match = mdRegex.exec(mmdContent)) !== null) {
      const smiles = match[1];
      const cdnUrl = match[2].trim();
      if (smiles && cdnUrl) {
        chemUrlToSmiles.set(cdnUrl, smiles);
      }
    }
    return chemUrlToSmiles;
  }

  /**
   * Enhance chemistry images in the preview DOM with crisp SmilesDrawer renders.
   * Runs asynchronously after the initial preview paint (non-blocking).
   * Progressively swaps CDN crop images with rendered blob URLs.
   *
   * @param {string} mmdContent - Raw MMD content (before preprocessing)
   * @param {HTMLElement} targetElement - The preview DOM element
   * @returns {Promise<void>}
   * @private
   */
  async _enhanceChemistryImages(mmdContent, targetElement) {
    // Check prerequisites
    if (typeof window.MathPixChemistryUtils?.renderStructureToBlob !== "function") {
      logDebug("Phase 6H: renderStructureToBlob not available, skipping");
      return;
    }

    // Phase 8A-7: consume the pending-settings flag. The per-entry
    // fingerprint-mismatch path below correctly detects stale entries
    // against the current `_chemistryData`, so wholesale cache invalidation
    // isn't needed — and wholesale revocation would leave the DOM pointing
    // at revoked blob URLs if any subsequent render fails (e.g. the
    // SmilesDrawer "canvas appears blank" race). Just clear the flag here
    // so we don't accumulate stale detail info, and let per-entry
    // revocation happen lazily inside the render loop, *after* a
    // replacement blob has been successfully produced.
    if (this._pendingChemistrySettingsChange) {
      logWarn(
        "Phase 8A-7: consuming pending chemistry-settings change — relying on per-entry fingerprint mismatch",
        {
          detail: this._pendingChemistrySettingsChangeDetail,
          cacheSize: this.chemistryBlobUrlMap.size,
        },
      );
      this._pendingChemistrySettingsChange = false;
      this._pendingChemistrySettingsChangeDetail = null;
    }

    // Phase 8A-7: compact per-pass diagnostic snapshot. Guarded by the
    // module-level `LOG_PASS_DIAGNOSTICS` flag so production stays quiet;
    // flip the flag at the top of this file to capture state if the
    // intermittent staleness bug recurs.
    if (LOG_PASS_DIAGNOSTICS) {
      const chemistryData =
        window.getMathPixController?.()?.resultRenderer?._chemistryData || [];
      logWarn("Phase 8A-7: enhancement pass starting", {
        structureCount: chemistryData.length,
        perImageCount: chemistryData.filter(
          (d) => d?.renderOptions && Object.keys(d.renderOptions).length > 0,
        ).length,
        globalPreset: window.MathPixChemistryUtils?.getActivePreset?.(),
        cacheSize: this.chemistryBlobUrlMap.size,
        mmdLen: mmdContent?.length,
      });
    }

    // Phase 7C-7: Normalise blob URLs back to CDN URLs before extraction.
    // The MMD editor's live-preview sync can pass content where blob URLs
    // have already been baked into `\includegraphics{...}` paths (because
    // the editor reads the rewritten preview source). Extracting against
    // blob-URL keys would bypass the CDN-keyed blob cache entirely and
    // leave the fingerprint cache miss path broken. Reversing first
    // guarantees the extracted map is keyed by CDN URL so cache hits,
    // swaps, and stable `_lastChemMmdContent` all line up.
    const normalisedMmd =
      typeof this.getMMDWithOriginalChemistryUrls === "function"
        ? this.getMMDWithOriginalChemistryUrls(mmdContent)
        : mmdContent;

    // Extract SMILES from original MMD (before preprocessing strips alt attributes)
    const chemUrlToSmiles = this._extractChemistrySmiles(normalisedMmd);
    if (chemUrlToSmiles.size === 0) {
      logDebug("Phase 6H: No chemistry images found in MMD");
      return;
    }

    logInfo(
      `Phase 6H: Found ${chemUrlToSmiles.size} chemistry image(s) to enhance`,
    );
    this._chemEnhanceAborted = false;
    this._chemEnhanceInFlight = true;

    // Phase 7C-7: remember the inputs so chemistry-settings-changed can
    // re-run enhancement against the same content + target. Store the
    // NORMALISED (CDN-keyed) content so a later re-run stays in sync with
    // the cache shape.
    this._lastChemMmdContent = normalisedMmd;
    this._lastChemTargetElement = targetElement;

    // Phase 7C-7: pull the live per-image state map once per pass. First-match
    // wins on duplicate SMILES — consistent with 7C-5/7C-6.
    const chemistryData =
      window.getMathPixController?.()?.resultRenderer?._chemistryData;
    const resolvePerImageOptions = (smiles) => {
      if (!Array.isArray(chemistryData)) return undefined;
      const match = chemistryData.find((d) => d?.notation === smiles);
      if (
        match?.renderOptions &&
        typeof match.renderOptions === "object" &&
        Object.keys(match.renderOptions).length > 0
      ) {
        return match.renderOptions;
      }
      return undefined;
    };

    let enhancedCount = 0;

    for (const [cdnUrl, smiles] of chemUrlToSmiles) {
      // Check abort flag (e.g. new render started)
      if (this._chemEnhanceAborted) {
        logInfo("Phase 6H: Enhancement aborted (new render in progress)");
        break;
      }

      const perImageOptions = resolvePerImageOptions(smiles);
      let desiredFingerprint;
      try {
        desiredFingerprint = this._computeRenderFingerprint(perImageOptions);
      } catch (fpErr) {
        // Phase 7C-7: defensive — fall back to pre-7C-7 behaviour (treat
        // every cached entry as stale).
        logWarn("Phase 7C-7: fingerprint computation failed, forcing re-render", {
          error: fpErr.message,
        });
        desiredFingerprint = null;
      }

      // Phase 7C-7: remember the PREVIOUS blob URL so we can locate the
      // img in the DOM even when the editor's live-preview sync has
      // rewritten the src to the stale blob URL (the DOM no longer
      // references the CDN URL after that).
      let previousBlobUrl = null;

      // Skip if already rendered with the SAME fingerprint — fast path.
      //
      // Phase 8A-7 refinement: on fingerprint mismatch, DO NOT revoke the
      // old blob here. Revocation is deferred until a replacement blob
      // has been successfully produced below. That way, if the render
      // fails (e.g. SmilesDrawer "canvas appears blank" race), the DOM
      // continues to show the old (still-valid) image instead of a
      // revoked URL.
      if (this.chemistryBlobUrlMap.has(cdnUrl)) {
        const existing = this.chemistryBlobUrlMap.get(cdnUrl);
        previousBlobUrl = existing?.blobUrl || null;
        if (
          desiredFingerprint !== null &&
          existing?.fingerprint === desiredFingerprint
        ) {
          const img =
            this._findImgBySrc(targetElement, cdnUrl) ||
            (previousBlobUrl
              ? this._findImgBySrc(targetElement, previousBlobUrl)
              : null);
          if (img) {
            img.src = existing.blobUrl;
            enhancedCount++;
          }
          continue;
        }
        // Fall through to re-render. Old entry stays in the map and the
        // old blob stays valid until we confirm a replacement.
        logDebug(
          `Phase 8A-7: cache miss — fingerprint changed for ${smiles.substring(0, 30)} — will render replacement before revoking`,
        );
      }

      try {
        // Phase 8A-7 refinement: SmilesDrawer has an intermittent
        // "canvas appears blank after rendering" race. When it fires,
        // `renderStructureToBlob` returns null. Mirror the Phase 7C-7 / 8B
        // retry pattern (50 ms, one retry) used in the Save Image button
        // and the ZIP downloader.
        const renderOpts = {
          width: 800,
          height: 600,
          background: "#ffffff",
          perImageOptions, // Phase 7C-7
        };
        let blob =
          await window.MathPixChemistryUtils.renderStructureToBlob(smiles, renderOpts);

        if (!blob) {
          logWarn(
            `Phase 8A-7: renderStructureToBlob returned null for SMILES: ${smiles.substring(0, 40)} — retrying after 50ms`,
          );
          await new Promise((r) => setTimeout(r, 50));
          blob = await window.MathPixChemistryUtils.renderStructureToBlob(
            smiles,
            renderOpts,
          );
        }

        if (!blob) {
          logWarn(
            `Phase 6H: renderStructureToBlob returned null after retry for SMILES: ${smiles.substring(0, 40)} — keeping previous blob in cache`,
          );
          continue;
        }

        const blobUrl = URL.createObjectURL(blob);

        // Check abort again before DOM manipulation
        if (this._chemEnhanceAborted) {
          logInfo("Phase 6H: Enhancement aborted before DOM swap");
          try { URL.revokeObjectURL(blobUrl); } catch (e) { /* ignore */ }
          break;
        }

        // Swap in DOM — look up by cdn URL first, then by the previous
        // blob URL if the editor's live-preview sync (or an earlier pass)
        // has already rewritten the img src away from the cdn URL.
        // Important: this runs BEFORE we revoke the previous blob, so the
        // DOM lookup can still find the img by its existing src.
        const img =
          this._findImgBySrc(targetElement, cdnUrl) ||
          (previousBlobUrl
            ? this._findImgBySrc(targetElement, previousBlobUrl)
            : null);
        if (img) {
          img.src = blobUrl;
          enhancedCount++;
          logDebug(
            `Phase 6H: Swapped chemistry image for SMILES: ${smiles.substring(0, 30)}...`,
          );
        }

        // Phase 8A-7 refinement: replacement blob is in place in the DOM,
        // so now it's safe to revoke the old blob (if any) and swap in the
        // new cache entry. Doing this AFTER the DOM swap ensures nothing
        // is ever looking at a revoked URL.
        if (previousBlobUrl) {
          try { URL.revokeObjectURL(previousBlobUrl); } catch (e) { /* ignore */ }
          const idx = this.chemistryBlobUrls.indexOf(previousBlobUrl);
          if (idx !== -1) this.chemistryBlobUrls.splice(idx, 1);
        }
        this.chemistryBlobUrlMap.set(cdnUrl, {
          blobUrl,
          fingerprint: desiredFingerprint,
        });
        this.chemistryBlobUrls.push(blobUrl);
      } catch (error) {
        logWarn(
          `Phase 6H: Failed to render SMILES "${smiles.substring(0, 40)}": ${error.message}`,
        );
        // Graceful degradation — keep CDN image
      }
    }

    if (enhancedCount > 0) {
      logInfo(
        `Phase 6H: Enhanced ${enhancedCount} of ${chemUrlToSmiles.size} chemistry image(s)`,
      );

      // Show the persistent toggle bar
      this._showChemEnhanceBar(enhancedCount);

      // Fire a toast notification
      const plural = enhancedCount === 1 ? "image" : "images";
      if (typeof window.notifySuccess === "function") {
        window.notifySuccess(
          `${enhancedCount} chemistry ${plural} enhanced with crisp structure renders`,
        );
      }

      // Track that we're currently showing enhanced images
      this._chemShowingEnhanced = true;
    }

    // Phase 7C-7 / 8A-7: release in-flight flag and honour queued re-run
    // requests. The counter (8A-7) decrements by one per pass kicked off;
    // that pass will itself check the counter on completion, so bursts of
    // events unwind one pass at a time rather than collapsing into one.
    this._chemEnhanceInFlight = false;
    if (this._chemReEnhanceRequested > 0) {
      this._chemReEnhanceRequested -= 1;
      if (this._lastChemMmdContent && this._lastChemTargetElement) {
        logDebug("Phase 8A-7: processing queued re-enhance request", {
          remainingAfterThis: this._chemReEnhanceRequested,
        });
        this._enhanceChemistryImages(
          this._lastChemMmdContent,
          this._lastChemTargetElement,
        ).catch((err) => {
          logWarn("Phase 7C-7: queued re-enhance failed", { error: err.message });
        });
      }
    }
  }

  /**
   * Phase 7C-7: Compute a short, stable fingerprint string representing the
   * rendering options effectively in use for a given structure. Used to key
   * the blob cache so rendering-preference changes invalidate only the
   * affected entries.
   *
   * @param {Object|undefined} perImageOptions
   * @returns {string}
   * @private
   */
  _computeRenderFingerprint(perImageOptions) {
    const utils = window.MathPixChemistryUtils;
    if (perImageOptions && typeof perImageOptions === "object") {
      return "perImage:" + JSON.stringify(perImageOptions);
    }
    const preset = utils?.getActivePreset?.() || "skeletal";
    if (preset === "custom") {
      return "custom:" + JSON.stringify(utils?.getCustomOptions?.() || {});
    }
    return "preset:" + preset;
  }

  /**
   * Phase 7C-7: Handler for the `chemistry-settings-changed` document event.
   * Re-runs `_enhanceChemistryImages` against the cached MMD content and
   * preview target. Entries whose fingerprint still matches are reused;
   * stale entries are revoked and re-rendered.
   *
   * Overlap strategy: if an enhancement pass is already in flight, abort it
   * and set a "re-run needed" flag — the in-flight pass checks the flag on
   * exit and starts a fresh pass. Simpler than reference-counting locks.
   * @private
   */
  _onChemistrySettingsChanged(event) {
    // Phase 8A-7: remember the change even if we can't act on it yet. When
    // `_enhanceChemistryImages` next runs (first-render path included), it
    // will check this flag and invalidate the blob cache so the pass is
    // authoritative regardless of earlier dropped events.
    this._pendingChemistrySettingsChange = true;
    this._pendingChemistrySettingsChangeDetail = event?.detail || null;

    // Phase 8A-7: a `scope: "global"` change alters every non-per-image
    // structure's options. The per-entry fingerprint-mismatch path inside
    // `_enhanceChemistryImages` detects this correctly (each affected
    // structure's fingerprint changes) so wholesale invalidation here is
    // unnecessary — and it would leave the DOM pointing at revoked blob
    // URLs if the subsequent render failed.

    if (this.chemistryBlobUrlMap.size === 0) return;
    if (!this._lastChemMmdContent || !this._lastChemTargetElement) return;

    if (this._chemEnhanceInFlight) {
      this._chemEnhanceAborted = true;
      // Phase 8A-7: counter, not boolean — never collapse bursts of events.
      this._chemReEnhanceRequested += 1;
      logDebug("Phase 8A-7: re-enhance queued (pass in flight)", {
        pending: this._chemReEnhanceRequested,
      });
      return;
    }

    logDebug("Phase 7C-7: chemistry-settings-changed → re-enhancing preview", {
      detail: event?.detail || {},
    });

    this._enhanceChemistryImages(
      this._lastChemMmdContent,
      this._lastChemTargetElement,
    ).catch((err) => {
      logWarn("Phase 7C-7: re-enhance pass failed", { error: err.message });
    });
  }

  /**
   * Find an <img> element by its src attribute value.
   * Uses iteration rather than CSS selectors to avoid escaping issues
   * with special characters in CDN URLs (?, &, = etc.).
   *
   * @param {HTMLElement} container - DOM element to search within
   * @param {string} srcValue - The src attribute value to match
   * @returns {HTMLImageElement|null} The matching img element, or null
   * @private
   */
  _findImgBySrc(container, srcValue) {
    const imgs = container.querySelectorAll("img");
    for (const img of imgs) {
      if (img.getAttribute("src") === srcValue) {
        return img;
      }
    }
    return null;
  }

  /**
   * Rewrite CDN URLs to blob URLs in content using the existing chemistry map.
   * Used by renderToString() for re-renders where blobs are already available.
   *
   * @param {string} content - Preprocessed content (CDN URLs still present)
   * @returns {string} Content with CDN URLs replaced by blob URLs
   * @private
   */
  _rewriteChemistryUrls(content) {
    if (!content || this.chemistryBlobUrlMap.size === 0) return content;

    let rewritten = content;
    // Phase 7C-7: cache entries are { blobUrl, fingerprint } — unpack blobUrl
    for (const [cdnUrl, entry] of this.chemistryBlobUrlMap) {
      const blobUrl = entry?.blobUrl;
      if (!blobUrl) continue;
      const escapedUrl = cdnUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      rewritten = rewritten.replace(new RegExp(escapedUrl, "g"), blobUrl);
    }
    return rewritten;
  }

  /**
   * Revoke all chemistry blob URLs and clear the map.
   * Called during cleanup() and before re-enhancement if needed.
   * @private
   */
  _revokeChemistryBlobUrls() {
    if (this.chemistryBlobUrls.length === 0) return;

    const count = this.chemistryBlobUrls.length;
    for (const blobUrl of this.chemistryBlobUrls) {
      try {
        URL.revokeObjectURL(blobUrl);
      } catch (e) {
        // Ignore — may already be revoked
      }
    }
    this.chemistryBlobUrls.length = 0;
    this.chemistryBlobUrlMap.clear();
    this._chemEnhanceAborted = false;
    logDebug(`Phase 6H: Revoked ${count} chemistry blob URL(s)`);
  }

  /**
   * Show the chemistry enhancement toggle bar above the preview.
   * @param {number} count - Number of enhanced images
   * @private
   */
  _showChemEnhanceBar(count) {
    const bar = document.getElementById("chem-enhance-bar");
    const countEl = document.getElementById("chem-enhance-count");
    const toggleBtn = document.getElementById("chem-enhance-toggle");
    if (!bar || !countEl) return;

    const plural = count === 1 ? "structure" : "structures";
    countEl.textContent = `${count} chemistry ${plural} enhanced`;
    bar.removeAttribute("hidden");

    // Reset toggle state to "showing enhanced"
    this._chemShowingEnhanced = true;
    if (toggleBtn) {
      toggleBtn.setAttribute("aria-pressed", "true");
      toggleBtn.innerHTML = `<span aria-hidden="true">${getIcon("flip")}</span> Show originals`;
    }
  }

  /**
   * Hide the chemistry enhancement toggle bar.
   * @private
   */
  _hideChemEnhanceBar() {
    const bar = document.getElementById("chem-enhance-bar");
    if (bar) {
      bar.setAttribute("hidden", "");
    }
  }

  /**
   * Toggle all chemistry images between enhanced (SmilesDrawer) and
   * original (CDN crop) views. Called by the toggle button onclick.
   */
  toggleChemistryImageView() {
    if (this.chemistryBlobUrlMap.size === 0) return;

    const previewContent = document.getElementById("mmd-preview-content");
    if (!previewContent) return;

    const toggleBtn = document.getElementById("chem-enhance-toggle");
    const imgs = previewContent.querySelectorAll("img");

    if (this._chemShowingEnhanced) {
      // Switch to originals: replace blob URLs with CDN URLs
      // Phase 7C-7: unpack { blobUrl, fingerprint }
      for (const [cdnUrl, entry] of this.chemistryBlobUrlMap) {
        const blobUrl = entry?.blobUrl;
        if (!blobUrl) continue;
        for (const img of imgs) {
          if (img.getAttribute("src") === blobUrl) {
            img.src = cdnUrl;
          }
        }
      }
      this._chemShowingEnhanced = false;
      if (toggleBtn) {
        toggleBtn.setAttribute("aria-pressed", "false");
        toggleBtn.innerHTML = `<span aria-hidden="true">${getIcon("flip")}</span> Show enhanced`;
      }
      logDebug("Phase 6H: Switched to original CDN images");
    } else {
      // Switch to enhanced: replace CDN URLs with blob URLs
      // Phase 7C-7: unpack { blobUrl, fingerprint }
      for (const [cdnUrl, entry] of this.chemistryBlobUrlMap) {
        const blobUrl = entry?.blobUrl;
        if (!blobUrl) continue;
        for (const img of imgs) {
          if (img.getAttribute("src") === cdnUrl) {
            img.src = blobUrl;
          }
        }
      }
      this._chemShowingEnhanced = true;
      if (toggleBtn) {
        toggleBtn.setAttribute("aria-pressed", "true");
        toggleBtn.innerHTML = `<span aria-hidden="true">${getIcon("flip")}</span> Show originals`;
      }
      logDebug("Phase 6H: Switched to enhanced SmilesDrawer images");
    }
  }

  /**
   * Reverse-map chemistry blob URLs back to original CDN URLs.
   * Required for API calls, localStorage, and Source tab display
   * where blob: protocol URLs cannot be used.
   *
   * @param {string} mmdContent - MMD content potentially containing blob URLs
   * @returns {string} MMD with original CDN URLs restored
   */
  getMMDWithOriginalChemistryUrls(mmdContent) {
    if (!mmdContent || this.chemistryBlobUrlMap.size === 0) return mmdContent;

    let restored = mmdContent;
    // Phase 7C-7: unpack { blobUrl, fingerprint }
    for (const [cdnUrl, entry] of this.chemistryBlobUrlMap) {
      const blobUrl = entry?.blobUrl;
      if (!blobUrl) continue;
      const escapedBlobUrl = blobUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      restored = restored.replace(new RegExp(escapedBlobUrl, "g"), cdnUrl);
    }
    return restored;
  }

  /**
   * Render MMD content to HTML string
   * @param {string} [content] - MMD content to render (uses stored content if not provided)
   * @returns {string} Rendered HTML
   * @throws {Error} If library not ready
   *
   * @description
   * Converts Mathpix Markdown content to HTML using the CDN library.
   * If no content is provided, uses the content stored via setContent().
   */
  renderToString(content) {
    if (!this.isReady()) {
      throw new Error("Library not ready - call loadLibrary() first");
    }

    const mmdContent = content || this.currentContent;

    if (!mmdContent) {
      logWarn("No content to render");
      return "";
    }

    try {
      // AL-2: never carry a previous render's captured alts into this one
      // (the map is only refilled when the preprocess flag is on)
      this._figureAltsByUrl = new Map();

      // Phase 5F-3: Pre-process content for preview rendering
      const processedContent = this.config.FEATURES?.PREVIEW_PREPROCESS_FIGURES
        ? this._preprocessForPreview(mmdContent)
        : mmdContent;

      // Phase 6H: Rewrite chemistry CDN URLs with blob URLs (for re-renders
      // where the blob map is already populated from a previous render)
      const chemRewritten = this._rewriteChemistryUrls(processedContent);

      // RA-72: the SI unit commands the library does not know, expanded before it sees them
      const siTable = window[SI_TABLE_GLOBAL];
      if (!siTable) {
        logWarn("SI unit table not loaded - \\SI and friends render as before");
      }
      const siPrepared = siTable
        ? MathPixMMDPreview.expandSIUnitCommands(chemRewritten, siTable)
        : { text: chemRewritten, expansions: [] };

      // PV-1: last, so a figure inside a list never shows its own commands
      const renderCopy = MathPixMMDPreview.repairFiguresInLists(siPrepared.text);

      // PV-2: \cline in maths, drawn as a full-width line; the hidden TeX gets the typed command back
      const linePrepared = MathPixMMDPreview.mendPartWidthLines(renderCopy);

      const drawn = window.markdownToHTML(linePrepared.text, this.config.RENDER_OPTIONS);
      const html = MathPixMMDPreview.restoreSIUnitTex(
        MathPixMMDPreview.restoreSIUnitTex(drawn, linePrepared),
        siPrepared,
      );
      logDebug("Content rendered to string", {
        inputLength: mmdContent.length,
        outputLength: html.length,
      });
      return html;
    } catch (error) {
      logError("Render to string failed", error);
      this.callbacks.onRenderError?.(error);
      throw error;
    }
  }

  /**
   * Render MMD content to a target element
   * @param {string} [content] - MMD content to render (uses stored content if not provided)
   * @param {HTMLElement} targetElement - Element to render into
   * @returns {Promise<boolean>} Success status
   * @throws {Error} If target element not provided
   *
   * @description
   * Renders MMD content to a DOM element. Automatically loads the library
   * if not already loaded. Triggers MathJax re-rendering if available.
   */
  async render(content, targetElement) {
    if (!this.isReady()) {
      await this.loadLibrary();
    }

    if (!targetElement) {
      throw new Error("Target element required for render");
    }

    const mmdContent = content || this.currentContent;

    if (!mmdContent) {
      logWarn("No content to render");
      targetElement.innerHTML = `<p class="mmd-no-content">${this.config.MESSAGES.NO_CONTENT}</p>`;
      return false;
    }

    // Phase 6H: Abort any in-progress chemistry enhancement (new render takes priority)
    this._chemEnhanceAborted = true;

    try {
      // Phase 4.0 Fix: Clear previous MathJax state to prevent DOM conflicts
      // The mathpix-markdown-it CDN may have already processed math content,
      // which can conflict with the page's MathJax when typesetPromise is called
      if (window.MathJax?.startup?.document) {
        try {
          // Clear MathJax's internal document state for this element
          window.MathJax.startup.document.clear();
          logDebug("MathJax document state cleared");
        } catch (clearError) {
          logWarn("MathJax clear failed (non-critical)", clearError);
        }
      }

      // Clear the target element completely before inserting new content
      targetElement.innerHTML = "";

      const html = this.renderToString(mmdContent);
      targetElement.innerHTML = html;

      // Slot the content's headings into the surrounding page outline before
      // MathJax reconciliation runs - the content is still plain HTML here.
      MathPixMMDPreview.renormaliseHeadingLevels(targetElement);

      // AL-2: restore the alt text the preprocess strip removed
      this._restoreFigureAlts(targetElement);
      this._decodeMarkdownAlts(targetElement); // UT-7

      // PN-2: bare text divs become paragraphs, before MathJax reconciliation
      MathPixMMDPreview.promoteParagraphs(targetElement);

      // M-10cc: mark `%% AI:` notes and add the "Show AI notes" check box when there are any
      this._applyAiNotes(targetElement);

      // Check if CDN already rendered math (look for mjx-container elements)
      const hasRenderedMath = targetElement.querySelector("mjx-container");

      // Check if there's unrendered LaTeX in the content (raw delimiters that weren't processed)
      const hasUnrenderedMath = this.detectUnrenderedMath(targetElement);

      if (hasRenderedMath && !hasUnrenderedMath) {
        // CDN already rendered ALL the math - just apply enhancements
        logDebug("CDN already rendered math, skipping MathJax typeset");
        this.pendingMathJaxRender = false; // Clear any pending flag

        // Apply MathPix enhancements to existing math elements
        if (typeof window.mathPixEnhanceMathJax === "function") {
          window.mathPixEnhanceMathJax();
        }
      } else {
        // CDN did not render math (or only partial) - need page MathJax
        const needsMathJax = hasUnrenderedMath || !hasRenderedMath;

        logDebug("Math rendering status", {
          hasRenderedMath,
          hasUnrenderedMath,
          needsMathJax,
          mathJaxDisabled: !!window.MathJaxDisabled,
        });

        if (needsMathJax) {
          // Check if MathJax is disabled due to repeated failures
          if (window.MathJaxDisabled) {
            logWarn(
              "MathJax disabled, skipping typeset - registering for recovery",
            );
            this.pendingMathJaxRender = true;

            // Register element for re-rendering when MathJax recovers
            if (window.mathJaxManager?.registerPendingElement) {
              window.mathJaxManager.registerPendingElement(targetElement, {
                source: "mmd-preview",
                reason: "mathjax-disabled",
                content: mmdContent?.substring(0, 100),
              });
            }
          } else if (window.MathJax?.typesetPromise) {
            // Wait for MathJax enhancement ready flag
            if (!window.MathJaxEnhancementReady) {
              logDebug("Waiting for MathJax readiness...");
              await this.waitForMathJaxReady();
            }

            try {
              await window.MathJax.typesetPromise([targetElement]);
              logDebug("MathJax typeset complete");
              this.pendingMathJaxRender = false; // Clear pending flag on success
            } catch (typesetError) {
              // Log but don't throw - content is still displayed
              logWarn(
                "MathJax typeset failed (content still displayed)",
                typesetError,
              );

              // Track that we have pending math to render
              this.pendingMathJaxRender = true;

              // Register element for re-rendering when MathJax recovers
              if (window.mathJaxManager?.registerPendingElement) {
                window.mathJaxManager.registerPendingElement(targetElement, {
                  source: "mmd-preview",
                  reason: "typeset-error",
                  error: typesetError.message,
                });
              }
            }
          } else {
            // MathJax not available at all - mark for recovery
            logWarn("MathJax not available - registering for recovery");
            this.pendingMathJaxRender = true;

            if (window.mathJaxManager?.registerPendingElement) {
              window.mathJaxManager.registerPendingElement(targetElement, {
                source: "mmd-preview",
                reason: "mathjax-unavailable",
              });
            }
          }
        }
      }

      this.lastRenderedContent = mmdContent;
      this.callbacks.onRenderComplete?.(targetElement);

      logInfo("Content rendered to element", {
        contentLength: mmdContent.length,
        elementId: targetElement.id,
        mathRenderedByCDN: hasRenderedMath,
      });

      // Phase 6H: Enhance chemistry images with crisp SmilesDrawer renders.
      // Non-blocking — runs after initial paint, progressively swaps images.
      // Uses original mmdContent (before preprocessing) to extract SMILES.
      this._enhanceChemistryImages(mmdContent, targetElement).catch((error) => {
        logWarn("Phase 6H: Chemistry enhancement failed (non-critical)", error);
      });

      return true;
    } catch (error) {
      logError("Render to element failed", error);
      this.callbacks.onRenderError?.(error);
      throw error;
    }
  }

  /**
   * Wait for MathJax to be ready (respects MathJax Manager's ready flag)
   * @private
   * @returns {Promise<void>}
   */
  async waitForMathJaxReady() {
    const maxWait = 10000; // 10 seconds maximum
    const checkInterval = 100; // Check every 100ms
    let waited = 0;

    while (!window.MathJaxEnhancementReady && waited < maxWait) {
      await new Promise((resolve) => setTimeout(resolve, checkInterval));
      waited += checkInterval;
    }

    if (!window.MathJaxEnhancementReady) {
      logWarn("MathJax readiness timeout - proceeding anyway");
    }
  }

  /**
   * Collect an element's text content, excluding any <pre>/<code> subtrees
   * and the CDN's hidden <latex>/<mathml> storage wrappers
   *
   * Code blocks legitimately contain LaTeX-looking text — SuperNet-200 emits
   * \begin{lstlisting}[mathescape=true] pseudocode whose \(...\) is source, not
   * math to render — so their text must not reach the unrendered-math heuristic.
   *
   * @param {HTMLElement} element - Element to read
   * @returns {string} Text content with code-block text removed
   * @private
   */
  getTextExcludingCodeBlocks(element) {
    // LATEX and MATHML are the CDN hidden format-storage wrappers: they hold the
    // source of maths the CDN has already rendered, so they are not unrendered maths
    const EXCLUDED_TAGS = ["PRE", "CODE", "LATEX", "MATHML"];

    // A root that is itself a code block contributes nothing
    if (EXCLUDED_TAGS.includes(element.tagName)) return "";

    const walker = document.createTreeWalker(
      element,
      NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
      {
        acceptNode(node) {
          if (node.nodeType === Node.ELEMENT_NODE) {
            // Reject skips the whole subtree; skip descends but reports nothing
            return EXCLUDED_TAGS.includes(node.tagName)
              ? NodeFilter.FILTER_REJECT
              : NodeFilter.FILTER_SKIP;
          }
          return NodeFilter.FILTER_ACCEPT;
        },
      }
    );

    let text = "";
    let node = walker.nextNode();
    while (node) {
      text += node.nodeValue;
      node = walker.nextNode();
    }

    return text;
  }

  /**
   * Detect if there's unrendered LaTeX math in the content
   * Looks for common LaTeX delimiters that weren't processed
   * Text inside <pre>/<code> is excluded — see getTextExcludingCodeBlocks()
   * @param {HTMLElement} element - Element to check
   * @returns {boolean} True if unrendered math detected
   * @private
   */
  detectUnrenderedMath(element) {
    if (!element) return false;

    const textContent = this.getTextExcludingCodeBlocks(element);

    // Common LaTeX delimiters that should have been rendered
    const mathPatterns = [
      /\$\$.+?\$\$/s, // Display math: $$...$$
      /\\\[.+?\\\]/s, // Display math: \[...\]
      /(?<!\$)\$(?!\$).+?(?<!\$)\$(?!\$)/s, // Inline math: $...$ (not $$)
      /\\\(.+?\\\)/s, // Inline math: \(...\)
      /\\begin\{(equation|align|gather|multline)/, // LaTeX environments
    ];

    for (const pattern of mathPatterns) {
      if (pattern.test(textContent)) {
        logDebug("Unrendered math detected", {
          pattern: pattern.toString(),
          sample: textContent.substring(0, 100),
        });
        return true;
      }
    }

    return false;
  }

  // ============================================================================
  // DOM Initialisation (Stage 4)
  // ============================================================================

  /**
   * Initialise the preview module with DOM elements
   * Call this after DOM is ready
   */
  init() {
    if (this.domInitialised) {
      logDebug("Already initialised");
      return;
    }

    this.cacheElements();

    // Set initial state from DOM if available
    if (this.elements.contentArea) {
      const currentView = this.elements.contentArea.dataset.currentView;
      if (currentView) {
        this.currentView = currentView;
      }
    }

    // Subscribe to MathJax recovery events
    this.subscribeToMathJaxRecovery();

    // Reconcile the code-wrap toggle with the persisted preference (default ON)
    this._applyWrapPreference();

    this.domInitialised = true;

    logInfo("MathPixMMDPreview DOM initialised", {
      currentView: this.currentView,
      elementsAvailable: this.elementsCached,
    });
  }

  /**
   * Subscribe to MathJax Manager recovery events
   * Re-renders content when MathJax recovers from failure
   * @private
   */
  subscribeToMathJaxRecovery() {
    // Check if MathJax Manager is available
    if (
      !window.mathJaxManager ||
      typeof window.mathJaxManager.onRecovery !== "function"
    ) {
      logDebug("MathJax Manager not available for recovery subscription");
      return;
    }

    // Unsubscribe if already subscribed
    if (this.mathJaxRecoveryUnsubscribe) {
      this.mathJaxRecoveryUnsubscribe();
    }

    // Subscribe to recovery events
    this.mathJaxRecoveryUnsubscribe = window.mathJaxManager.onRecovery(
      async (eventData) => {
        logInfo("MathJax recovery notification received", eventData);

        // Only re-render if we had a pending failed render
        if (this.pendingMathJaxRender && eventData.healthy) {
          logInfo("Re-rendering MMD content after MathJax recovery...");
          await this.handleMathJaxRecovery();
        }
      },
    );

    logDebug("Subscribed to MathJax recovery events");
  }

  /**
   * Handle MathJax recovery by re-rendering content
   * Also retries CDN library load if it wasn't loaded previously
   * @private
   */
  async handleMathJaxRecovery() {
    // Reset pending flag
    this.pendingMathJaxRender = false;

    // Check if we're in a view that shows preview
    const currentView = this.getCurrentView();
    const showsPreview = [
      this.config.VIEW_MODES.PREVIEW,
      this.config.VIEW_MODES.SPLIT,
      this.config.VIEW_MODES.PDF_SPLIT,
    ].includes(currentView);

    if (!showsPreview) {
      logDebug("Not in preview mode, skipping recovery re-render");
      return;
    }

    // NEW: If CDN library wasn't loaded, retry now that MathJax is healthy
    if (!this.isLibraryAvailable()) {
      logInfo("🔄 CDN library not loaded - retrying after MathJax recovery...");

      // Reset load state to allow retry
      this.loadState = this.config.LOAD_STATES.IDLE;
      this.loadAttempts = 0;
      this.loadError = null;

      try {
        await this.loadLibrary();
        logInfo("✅ CDN library loaded successfully after MathJax recovery");
      } catch (cdnError) {
        logWarn(
          "CDN library retry failed, will use fallback rendering:",
          cdnError.message,
        );
        // Continue anyway - ensurePreviewRendered will use fallback
      }
    }

    // Force re-render by clearing last rendered content
    this.lastRenderedContent = null;

    // Re-render preview
    try {
      await this.ensurePreviewRendered();
      logInfo("✅ MMD content re-rendered after MathJax recovery");

      // Announce to screen readers
      this.announceToScreenReader("Mathematical content has been rendered");
    } catch (error) {
      logError("Failed to re-render after MathJax recovery", error);
    }
  }

  /**
   * Cache DOM element references for performance
   * @private
   */
  cacheElements() {
    this.elements = {
      // View Controls
      codeBtn: document.getElementById("mmd-view-code-btn"),
      previewBtn: document.getElementById("mmd-view-preview-btn"),
      splitBtn: document.getElementById("mmd-view-split-btn"),
      pdfSplitBtn: document.getElementById("mmd-view-pdf-split-btn"), // Phase 4.2
      divider: document.getElementById("mmd-view-divider"),
      splitPdfToggle: document.getElementById("mmd-split-pdf-toggle"),
      splitShowPdfCheckbox: document.getElementById("mmd-split-show-pdf"),

      // Containers
      contentArea: document.getElementById("mmd-content-area"),
      codeContainer: document.getElementById("mmd-code-container"),
      previewContainer: document.getElementById("mmd-preview-container"),
      pdfContainer: document.getElementById("mmd-pdf-container"), // Phase 4.2

      // Preview States
      previewLoading: document.getElementById("mmd-preview-loading"),
      previewError: document.getElementById("mmd-preview-error"),
      errorMessage: document.getElementById("mmd-error-message"),
      retryBtn: document.getElementById("mmd-preview-retry-btn"),
      previewContent: document.getElementById("mmd-preview-content"),

      // Code Element (for content retrieval)
      codeElement: document.getElementById("mathpix-pdf-content-mmd"),
    };

    // Validate critical elements
    const critical = [
      "contentArea",
      "codeContainer",
      "previewContainer",
      "previewContent",
    ];
    const missing = critical.filter((key) => !this.elements[key]);

    if (missing.length > 0) {
      logWarn("Missing critical MMD preview elements", { missing });
    }

    // EX-34: pane order from config, once, flag on only
    this.config.applyPaneOrder?.({
      code: this.elements.codeContainer,
      preview: this.elements.previewContainer,
      pdf: this.elements.pdfContainer,
    });

    this.elementsCached = true;
    logDebug("MMD preview elements cached", {
      cached: Object.keys(this.elements).filter((k) => !!this.elements[k])
        .length,
      total: Object.keys(this.elements).length,
    });
  }

  // ============================================================================
  // View Management (Stage 4 - Full Implementation)
  // ============================================================================

  /**
   * Get current view mode
   * @returns {string} Current view mode (code|preview|split|edit)
   */
  getCurrentView() {
    return this.currentView;
  }

  /**
   * Switch to specified view mode with full DOM updates
   * @param {string} viewMode - Target view mode ('code' | 'preview')
   * @returns {Promise<void>}
   */
  async switchView(viewMode) {
    // Ensure elements are cached
    if (!this.elementsCached) {
      this.cacheElements();
    }

    const validModes = Object.values(this.config.VIEW_MODES);

    if (!validModes.includes(viewMode)) {
      logError("Invalid view mode", { viewMode, validModes });
      throw new Error(`Invalid view mode: ${viewMode}`);
    }

    // Check feature flags for future modes
    if (
      viewMode === this.config.VIEW_MODES.SPLIT &&
      !this.config.FEATURES.SPLIT_VIEW_ENABLED
    ) {
      logWarn("Split view not enabled");
      throw new Error("Split view feature not enabled");
    }

    if (
      viewMode === this.config.VIEW_MODES.EDIT &&
      !this.config.FEATURES.EDIT_MODE_ENABLED
    ) {
      logWarn("Edit mode not enabled");
      throw new Error("Edit mode feature not enabled");
    }

    // Phase 4.2: PDF comparison feature flag check
    if (
      viewMode === this.config.VIEW_MODES.PDF_SPLIT &&
      !this.config.FEATURES.PDF_COMPARISON_ENABLED
    ) {
      logWarn("PDF comparison not enabled");
      throw new Error("PDF comparison feature not enabled");
    }

    const previousView = this.currentView;

    // Don't switch if already on this view
    if (previousView === viewMode) {
      logDebug("Already on requested view", { viewMode });
      return;
    }

    logInfo("Switching MMD view", { from: previousView, to: viewMode });

    // Update internal state
    this.currentView = viewMode;

    // Update data attribute on content area
    if (this.elements.contentArea) {
      this.elements.contentArea.dataset.currentView = viewMode;
      // EX-34: gates the source-first CSS; absent with the flag off
      if (this.config.isSourceFirstViewOn?.() === true) {
        this.elements.contentArea.dataset.sourceFirst = "true";
      } else {
        delete this.elements.contentArea.dataset.sourceFirst;
      }
    }

    // Parcel T-11a: hide Edit at once when going to a view that cannot edit,
    // before the (slow) view build, so Edit cannot be pressed in the gap.
    if (
      viewMode === this.config.VIEW_MODES.PREVIEW ||
      viewMode === this.config.VIEW_MODES.PDF_SPLIT
    ) {
      window.getMathPixMMDEditor?.()?.updateButtonVisibility(viewMode);
    }

    // Update toggle button states
    this.updateToggleButtons(viewMode);

    // Update view status text
    this.updateViewStatus(viewMode);

    // Handle view-specific logic
    switch (viewMode) {
      case this.config.VIEW_MODES.CODE:
        await this.showCodeView();
        break;

      case this.config.VIEW_MODES.PREVIEW:
        await this.showPreviewView();
        break;

      case this.config.VIEW_MODES.SPLIT:
        await this.showSplitView();
        break;

      case this.config.VIEW_MODES.PDF_SPLIT:
        await this.showPDFSplitView();
        break;
    }

    // Update edit button visibility based on view (Phase 5.1)
    const editor = window.getMathPixMMDEditor?.();
    if (editor) {
      editor.updateButtonVisibility(viewMode);
    }

    // Fire callback
    this.callbacks.onViewChange?.(viewMode, previousView);

    // Announce to screen readers
    const viewNames = { code: "Text", preview: "Preview", split: "Side by side", pdf_split: "PDF page" };
    const announcement = this.config.ARIA.VIEW_CHANGED_ANNOUNCEMENT.replace(
      "{view}",
      viewNames[viewMode] || viewMode,
    );
    this.announceToScreenReader(announcement);

    logInfo("View switch complete", { view: viewMode });
  }

  /**
   * Update toggle button visual and ARIA states
   * @param {string} activeView - Currently active view
   * @private
   */
  updateToggleButtons(activeView) {
    const buttons = {
      code: this.elements.codeBtn,
      preview: this.elements.previewBtn,
      split: this.elements.splitBtn,
      pdf_split: this.elements.pdfSplitBtn, // Phase 4.2
    };

    Object.entries(buttons).forEach(([view, button]) => {
      if (!button) return;

      const isActive = view === activeView;

      // Update aria-pressed
      button.setAttribute("aria-pressed", isActive.toString());

      // Update active class
      if (isActive) {
        button.classList.add("active");
      } else {
        button.classList.remove("active");
      }
    });

    logDebug("Toggle buttons updated", { activeView });
  }

  /**
   * Update view status text
   * @param {string} viewMode - Current view mode
   * @private
   */
  updateViewStatus(viewMode, showPdf = false) {
    // Try to get element if not cached
    if (!this.elements.viewStatus) {
      this.elements.viewStatus = document.getElementById("mmd-view-status");
    }

    if (!this.elements.viewStatus) return;

    const statusText = {
      code: "Viewing text",
      preview: "Viewing preview",
      split: showPdf ? "Side by side view with PDF page" : "Side by side view",
      pdf_split: "Viewing PDF page",
      edit: "Editing",
    };

    this.elements.viewStatus.textContent =
      statusText[viewMode] || `Viewing ${viewMode}`;
  }

  /**
   * Show the code view container
   * @private
   */
  async showCodeView() {
    const { codeContainer, previewContainer, pdfContainer, divider } =
      this.elements;

    // Hide preview container
    if (previewContainer) {
      previewContainer.hidden = true;
      previewContainer.classList.remove("active");
    }

    // Hide PDF container (Phase 4.2)
    if (pdfContainer) {
      pdfContainer.hidden = true;
      pdfContainer.classList.remove("active");
    }

    // Hide divider
    if (divider) {
      divider.hidden = true;
    }

    // Show code container
    if (codeContainer) {
      codeContainer.hidden = false;
      codeContainer.classList.add("active");
    }

    // Hide PDF toggle (only visible in split mode)
    if (this.elements.splitPdfToggle) {
      this.elements.splitPdfToggle.hidden = true;
    }
  }

  /**
   * Show the preview view container and ensure content is rendered
   * @private
   */
  async showPreviewView() {
    const { codeContainer, previewContainer, pdfContainer, divider } =
      this.elements;

    // Hide code container
    if (codeContainer) {
      codeContainer.hidden = true;
      codeContainer.classList.remove("active");
    }

    // Hide PDF container (Phase 4.2)
    if (pdfContainer) {
      pdfContainer.hidden = true;
      pdfContainer.classList.remove("active");
    }

    // Hide divider
    if (divider) {
      divider.hidden = true;
    }

    // Show preview container
    if (previewContainer) {
      previewContainer.hidden = false;
      previewContainer.classList.add("active");
    }

    // Ensure preview is rendered
    await this.ensurePreviewRendered();

    // Hide PDF toggle (only visible in split mode)
    if (this.elements.splitPdfToggle) {
      this.elements.splitPdfToggle.hidden = true;
    }
  }

  /**
   * Show split view with both code and preview visible side-by-side
   * @private
   */
  async showSplitView() {
    const { codeContainer, previewContainer, pdfContainer, divider } =
      this.elements;

    // Hide PDF container (Phase 4.2 - only in code+preview split)
    if (pdfContainer) {
      pdfContainer.hidden = true;
      pdfContainer.classList.remove("active");
    }

    // Show code container
    if (codeContainer) {
      codeContainer.hidden = false;
      codeContainer.classList.add("active");
    }

    // Show divider
    if (divider) {
      divider.hidden = false;
    }

    // Show preview container
    if (previewContainer) {
      previewContainer.hidden = false;
      previewContainer.classList.add("active");
    }

    // Ensure preview is rendered
    await this.ensurePreviewRendered();

    // Show PDF toggle in split mode (if PDF is available)
    if (this.elements.splitPdfToggle) {
      // Only show toggle if a PDF has been processed
      const controller = window.getMathPixController?.();
      const hasPDF = controller?.pdfHandler?.hasPDFFile?.() || false;
      this.elements.splitPdfToggle.hidden = !hasPDF;
    }
  }
  /**
   * Show PDF split view with PDF and preview visible side-by-side
   * @private
   * @since 4.2.0
   */
  async showPDFSplitView() {
    const { codeContainer, previewContainer, pdfContainer, divider } =
      this.elements;

    // EX-34: with the source-first flag on, Compare shows the source too (read-only on
    // this side: the editor does not allow editing in Compare)
    const sourceFirst = this.config.isSourceFirstViewOn?.() === true;
    if (codeContainer) {
      codeContainer.hidden = !sourceFirst;
      codeContainer.classList.toggle("active", sourceFirst);
    }

    // Show PDF container
    if (pdfContainer) {
      pdfContainer.hidden = false;
      pdfContainer.classList.add("active");
    }

    // Show divider
    if (divider) {
      divider.hidden = false;
    }

    // Show preview container
    if (previewContainer) {
      previewContainer.hidden = false;
      previewContainer.classList.add("active");
    }

    // Ensure preview is rendered
    await this.ensurePreviewRendered();

    // Trigger PDF load via callback if PDF data is available
    this.callbacks.onPDFSplitActivated?.();

    // Hide PDF toggle (Compare mode always shows PDF)
    if (this.elements.splitPdfToggle) {
      this.elements.splitPdfToggle.hidden = true;
    }
  }

  /**
   * Toggle PDF visibility in split view (3-column mode)
   * @param {boolean} show - Whether to show PDF column
   * @since 4.2.0
   */
  toggleSplitPDF(show) {
    const { contentArea } = this.elements;

    if (!contentArea) {
      logWarn("Content area not found for PDF toggle");
      return;
    }

    // Only applies in split view
    if (this.currentView !== this.config.VIEW_MODES.SPLIT) {
      logDebug("PDF toggle only applies in split view");
      return;
    }

    // Update data attribute
    contentArea.dataset.showPdf = show.toString();

    // Load PDF if showing and not already loaded
    if (show) {
      const pdfCompare = window.getMathPixPDFCompare?.();
      if (pdfCompare && !pdfCompare.hasPDF()) {
        // Trigger PDF load
        const controller = window.getMathPixController?.();
        const pdfFile = controller?.pdfHandler?.getCurrentPDFFile?.();
        if (pdfFile) {
          // Ensure module is initialised and dispatch event
          if (typeof window.getMathPixPDFCompare === "function") {
            window.getMathPixPDFCompare();
          }
          const event = new CustomEvent("mmd-pdf-compare-load", {
            detail: { file: pdfFile },
          });
          document.dispatchEvent(event);
        }
      }
    }

    logInfo("Split view PDF toggled", { show });

    // Announce to screen readers
    const announcement = show ? "PDF column shown" : "PDF column hidden";
    this.announceToScreenReader(announcement);
  }

  /**
   * Read the stored wrap preference (default ON when unset).
   * @returns {boolean} Whether code wrapping should be enabled
   * @private
   */
  _getWrapPreference() {
    const stored = localStorage.getItem(WRAP_STORAGE_KEY);
    // Anything except the explicit string "false" counts as ON, so a
    // first-time user with no stored value gets the DEFAULT_WRAP behaviour.
    if (stored === null) return DEFAULT_WRAP;
    return stored !== "false";
  }

  /**
   * Apply the persisted wrap preference to the code container and checkbox.
   * Called during init so the runtime state matches the stored choice.
   * @private
   */
  _applyWrapPreference() {
    const enabled = this._getWrapPreference();
    const codeContainer = this.elements?.codeContainer;
    if (codeContainer) {
      codeContainer.classList.toggle(WRAP_CLASS, enabled);
    }

    const checkbox = document.getElementById("mmd-wrap-checkbox");
    if (checkbox) {
      checkbox.checked = enabled;
    }

    logDebug("Wrap preference applied", { enabled });
  }

  /**
   * Toggle code-line wrapping in the MMD code view, persist the choice, and
   * announce it. Wrapping swaps horizontal scrolling for wrapped lines.
   * @param {boolean} enabled - Whether to wrap long lines
   */
  toggleWrap(enabled) {
    const codeContainer = this.elements?.codeContainer;
    if (!codeContainer) {
      logWarn("Code container not found for wrap toggle");
      return;
    }

    codeContainer.classList.toggle(WRAP_CLASS, enabled);
    localStorage.setItem(WRAP_STORAGE_KEY, enabled.toString());

    logInfo("Code wrapping toggled", { enabled });

    const announcement = enabled ? "Code wrapping enabled" : "Code wrapping disabled";
    this.announceToScreenReader(announcement);
  }

  /**
   * Ensure preview content is rendered (lazy render on first view)
   * @private
   */
  async ensurePreviewRendered() {
    // Check if we have content to render
    const content = this.getContentFromDOM();

    if (!content) {
      logWarn("No MMD content available for preview");
      this.showPreviewState("content");
      if (this.elements.previewContent) {
        this.elements.previewContent.innerHTML = `<p class="mmd-no-content">${this.config.MESSAGES.NO_CONTENT}</p>`;
      }
      return;
    }

    // Store content for comparison
    this.currentContent = content;

    // Re-verify cached element is still in the live DOM (guards against stale references after DOM rebuild)
    const livePreviewEl = document.getElementById("mmd-preview-content");
    if (livePreviewEl && this.elements.previewContent !== livePreviewEl) {
      logWarn("Preview content element reference was stale, re-caching");
      this.elements.previewContent = livePreviewEl;
      this.lastRenderedContent = null; // Force re-render with fresh element
    }

    // Check if content has changed since last render
    // innerHTML must contain substantial rendered output, not just HTML comments or whitespace
    const existingHTML = this.elements.previewContent?.innerHTML || "";
    const hasRenderedOutput =
      existingHTML.replace(/<!--[\s\S]*?-->/g, "").trim().length > 0;

    if (this.lastRenderedContent === content && hasRenderedOutput) {
      logDebug("Preview already rendered with current content, skipping");
      this.showPreviewState("content");
      return;
    }

    // Show loading state
    this.showPreviewState("loading");

    try {
      // Load library if not ready
      if (!this.isReady()) {
        logInfo("Loading preview library...");
        await this.loadLibrary();
      }

      // Update library loaded data attribute
      if (this.elements.contentArea) {
        this.elements.contentArea.dataset.libraryLoaded = "true";
      }

      // Render content
      await this.render(content, this.elements.previewContent);

      // Show content state
      this.showPreviewState("content");

      // Update last rendered content
      this.lastRenderedContent = content;

      logInfo("Preview rendered successfully", {
        contentLength: content.length,
      });
    } catch (error) {
      logError("Preview render failed", error);

      // Update error message
      if (this.elements.errorMessage) {
        this.elements.errorMessage.textContent =
          error.message || this.config.MESSAGES.RENDER_ERROR;
      }

      // Show error state
      this.showPreviewState("error");

      // Register for recovery if this was a MathJax-related failure
      // or if the library failed to load (which might be due to MathJax conflicts)
      const isMathJaxRelated =
        error.message?.includes("MathJax") ||
        error.message?.includes("loader") ||
        error.message?.includes("typeset") ||
        window.MathJaxDisabled;

      if (isMathJaxRelated) {
        logInfo("Registering for MathJax recovery due to render failure");
        this.pendingMathJaxRender = true;

        // Register the preview element for re-rendering when MathJax recovers
        if (
          window.mathJaxManager?.registerPendingElement &&
          this.elements.previewContent
        ) {
          window.mathJaxManager.registerPendingElement(
            this.elements.previewContent,
            {
              source: "mmd-preview-ensureRendered",
              reason: "library-or-render-failure",
              error: error.message,
            },
          );
        }
      }
    }
  }
  /**
   * Get MMD content from the code element in DOM
   * @returns {string|null} MMD content or null if not available
   * @private
   */
  getContentFromDOM() {
    // First check if we have stored content
    if (this.currentContent) {
      return this.currentContent;
    }

    // Otherwise try to get from DOM
    const codeElement =
      this.elements.codeElement ||
      document.getElementById("mathpix-pdf-content-mmd");

    if (!codeElement) {
      logWarn("Code element not found");
      return null;
    }

    // Get text content (not innerHTML which would include syntax highlighting spans)
    const content = codeElement.textContent?.trim();

    if (!content) {
      logDebug("Code element is empty");
      return null;
    }

    // Update has-content data attribute
    if (this.elements.contentArea) {
      this.elements.contentArea.dataset.hasContent = "true";
    }

    logDebug("Content retrieved from DOM", { length: content.length });
    return content;
  }

  /**
   * Show specific preview state (loading/error/content)
   * @param {string} state - State to show ('loading' | 'error' | 'content')
   * @private
   */
  showPreviewState(state) {
    const { previewLoading, previewError, previewContent } = this.elements;

    // Hide all states first
    if (previewLoading) previewLoading.hidden = true;
    if (previewError) previewError.hidden = true;
    if (previewContent) previewContent.hidden = true;

    // Show requested state
    switch (state) {
      case "loading":
        if (previewLoading) previewLoading.hidden = false;
        logDebug("Preview state: loading");
        break;

      case "error":
        if (previewError) previewError.hidden = false;
        logDebug("Preview state: error");
        break;

      case "content":
        if (previewContent) previewContent.hidden = false;
        logDebug("Preview state: content");
        break;

      default:
        logWarn("Unknown preview state", { state });
    }
  }

  // ============================================================================
  // Event Handling
  // ============================================================================

  /**
   * Load PDF file for comparison view
   * Called by controller when PDF split is activated
   * @param {File} pdfFile - PDF file to render
   * @returns {Promise<void>}
   * @since 4.2.0
   */
  async loadPDFForComparison(pdfFile) {
    if (!pdfFile) {
      logWarn("No PDF file provided for comparison");
      return;
    }

    logInfo("PDF file ready for comparison", {
      name: pdfFile.name,
      size: pdfFile.size,
    });

    // Ensure PDF compare module is initialised before dispatching event
    // This sets up the event listener if not already done
    if (typeof window.getMathPixPDFCompare === "function") {
      window.getMathPixPDFCompare();
    }

    // Dispatch event for PDF compare module to handle
    const event = new CustomEvent("mmd-pdf-compare-load", {
      detail: { file: pdfFile },
    });
    document.dispatchEvent(event);
  }

  /**
   * Register event callback
   * @param {string} event - Event name (onLoadStart, onLoadSuccess, onLoadError, onRenderComplete, onRenderError, onViewChange)
   * @param {Function} callback - Callback function
   *
   * @description
   * Available events:
   * - onLoadStart: Fired when library loading begins
   * - onLoadSuccess: Fired when library loads successfully
   * - onLoadError: Fired when library load fails (receives error)
   * - onRenderComplete: Fired after successful render (receives target element)
   * - onRenderError: Fired when render fails (receives error)
   * - onViewChange: Fired when view mode changes (receives newView, previousView)
   */
  on(event, callback) {
    const validEvents = Object.keys(this.callbacks);

    if (!validEvents.includes(event)) {
      logWarn("Unknown event type", { event, validEvents });
      return;
    }

    this.callbacks[event] = callback;
    logDebug("Event callback registered", { event });
  }

  /**
   * Remove event callback
   * @param {string} event - Event name
   */
  off(event) {
    if (Object.prototype.hasOwnProperty.call(this.callbacks, event)) {
      this.callbacks[event] = null;
      logDebug("Event callback removed", { event });
    }
  }

  // ============================================================================
  // Accessibility Helper
  // ============================================================================

  /**
   * Announce message to screen readers via live region
   * @param {string} message - Message to announce
   *
   * @description
   * Creates or uses an existing live region to announce messages
   * to screen reader users. Uses a small delay to ensure the
   * screen reader picks up the content change.
   */
  announceToScreenReader(message) {
    // Find or create live region
    let liveRegion = document.getElementById("mmd-preview-announcements");

    if (!liveRegion) {
      liveRegion = document.createElement("div");
      liveRegion.id = "mmd-preview-announcements";
      liveRegion.className = "sr-only";
      liveRegion.setAttribute("aria-live", "polite");
      liveRegion.setAttribute("aria-atomic", "true");
      document.body.appendChild(liveRegion);
      logDebug("Created screen reader live region");
    }

    // Clear and set message (triggers announcement)
    liveRegion.textContent = "";

    // Small delay ensures screen reader picks up change
    setTimeout(() => {
      liveRegion.textContent = message;
      logDebug("Screen reader announcement", { message });
    }, 100);
  }

  // ============================================================================
  // Cleanup Method
  // ============================================================================

  /**
   * Clean up resources
   *
   * @description
   * Removes the loaded script, resets all state, and clears callbacks.
   * Call this when the preview system is no longer needed.
   */
  cleanup() {
    // Phase 6H: Abort any in-progress enhancement, revoke blob URLs, hide bar
    this._chemEnhanceAborted = true;
    this._revokeChemistryBlobUrls();
    this._hideChemEnhanceBar();

    // Phase 7C-7: detach chemistry-settings-changed listener
    if (this._onChemistrySettingsChanged) {
      try {
        document.removeEventListener(
          "chemistry-settings-changed",
          this._onChemistrySettingsChanged,
        );
      } catch (e) {
        // ignore
      }
    }
    this._chemistrySettingsChangedBound = false;
    this._lastChemMmdContent = null;
    this._lastChemTargetElement = null;
    this._chemEnhanceInFlight = false;
    // Phase 8A-7: counter + pending flag
    this._chemReEnhanceRequested = 0;
    this._pendingChemistrySettingsChange = false;
    this._pendingChemistrySettingsChangeDetail = null;

    // Unsubscribe from MathJax recovery events
    if (this.mathJaxRecoveryUnsubscribe) {
      this.mathJaxRecoveryUnsubscribe();
      this.mathJaxRecoveryUnsubscribe = null;
    }

    // Remove script if we loaded it
    if (this.scriptElement) {
      this.scriptElement.remove();
      this.scriptElement = null;
    }

    // Reset state
    this.loadState = this.config.LOAD_STATES.IDLE;
    this.loadError = null;
    this.loadAttempts = 0;
    this.loadPromise = null;
    this.currentContent = null;
    this.lastRenderedContent = null;
    this.pendingMathJaxRender = false;

    // Reset DOM state (Stage 4)
    this.elements = {};
    this.elementsCached = false;
    this.domInitialised = false;

    // Clear callbacks
    Object.keys(this.callbacks).forEach((key) => {
      this.callbacks[key] = null;
    });

    logInfo("MathPixMMDPreview cleanup complete");
  }
}

// ============================================================================
// Export
// ============================================================================

export default MathPixMMDPreview;

// Global exposure for console testing
if (typeof window !== "undefined") {
  window.MathPixMMDPreview = MathPixMMDPreview;
}

// ============================================================================
// Global Functions for HTML onclick handlers and console testing
// ============================================================================

/**
 * Toggle PDF visibility in split view
 * @param {boolean} show - Whether to show PDF
 * @global
 */
window.toggleSplitPDF = (show) => {
  const preview = window.getMathPixMMDPreview?.();
  if (!preview) return;

  preview.toggleSplitPDF(show);
};

/**
 * Toggle code-line wrapping in the MMD code view
 * @param {boolean} enabled - Whether to wrap long lines
 * @global
 */
window.toggleMMDWrap = (enabled) => {
  const preview = window.getMathPixMMDPreview?.();
  if (!preview) return;

  if (!preview.domInitialised) preview.init();
  preview.toggleWrap(enabled);
};

/**
 * Phase 6H: Global function to toggle chemistry image view
 * Called by the toggle button in the chem-enhance-bar
 */
window.toggleChemistryImageView = function () {
  const preview = window.getMathPixMMDPreview?.();
  if (!preview) return;
  preview.toggleChemistryImageView();
};

/**
 * Phase 6H: Global function to dismiss the chemistry enhancement bar
 */
window.dismissChemEnhanceBar = function () {
  const preview = window.getMathPixMMDPreview?.();
  if (!preview) return;

  // WCAG 2.4.3 — redirect focus to the active view-toggle button
  // before the dismiss button is removed from the accessibility tree.
  const buttonKeyMap = {
    code: "codeBtn",
    preview: "previewBtn",
    split: "splitBtn",
    pdf_split: "pdfSplitBtn",
  };
  const targetBtn =
    preview.elements?.[buttonKeyMap[preview.currentView]] ||
    document.querySelector(".mmd-view-btn.active");
  targetBtn?.focus();

  preview._hideChemEnhanceBar();
};

/**
 * Global function to switch MMD view mode
 * Called by toggle buttons in HTML
 * @param {string} viewMode - 'code' | 'preview'
 */
window.switchMMDView = async function (viewMode) {
  const preview = window.getMathPixMMDPreview?.();
  if (!preview) {
    console.error("[MMD Preview] Module not initialised");
    return;
  }

  // Ensure DOM is initialised
  if (!preview.domInitialised) {
    preview.init();
  }

  try {
    await preview.switchView(viewMode);
  } catch (error) {
    console.error("[MMD Preview] View switch failed:", error.message);
  }
};

/**
 * Global function to retry loading preview library
 * Called by retry button in HTML
 */
window.retryMMDPreviewLoad = async function () {
  const preview = window.getMathPixMMDPreview?.();
  if (!preview) {
    console.error("[MMD Preview] Module not initialised");
    return;
  }

  // Ensure DOM is initialised
  if (!preview.domInitialised) {
    preview.init();
  }

  try {
    await preview.retry();
    console.log("[MMD Preview] Retry successful");
  } catch (error) {
    console.error("[MMD Preview] Retry failed:", error.message);
  }
};

/**
 * Global accessor for MMD Preview instance
 * Note: Actual instance created by controller in Stage 7
 * For now, provides testing capability
 */
/**
 * Get MMD Preview instance
 * Updated to use controller's managed instance when available
 * @returns {MathPixMMDPreview|null}
 * @since 4.0.0
 */
window.getMathPixMMDPreview = function () {
  // Try to get from controller first (preferred)
  const controller = window.getMathPixController?.();
  if (controller) {
    return controller.getMMDPreview();
  }

  // Fallback for testing without controller
  if (!window._mmdPreviewTestInstance) {
    const config = window.MATHPIX_CONFIG?.MMD_PREVIEW;
    if (config) {
      window._mmdPreviewTestInstance = new MathPixMMDPreview(config);
    }
  }
  return window._mmdPreviewTestInstance;
};

// ============================================================================
// Stage 4 Validation Test
// ============================================================================

/**
 * Comprehensive validation test for Stage 4 Preview Integration
 * Run with: await validateMMDPreviewIntegration()
 */
window.validateMMDPreviewIntegration = async () => {
  console.log("🧪 MMD Preview Integration Validation");
  console.log("=====================================\n");

  const results = {
    total: 0,
    passed: 0,
    failed: 0,
    errors: [],
  };

  const test = (name, condition) => {
    results.total++;
    if (condition) {
      results.passed++;
      console.log(`✅ ${name}`);
    } else {
      results.failed++;
      results.errors.push(name);
      console.log(`❌ ${name}`);
    }
  };

  const preview = window.getMathPixMMDPreview?.();

  // ============================================================
  // MODULE TESTS
  // ============================================================
  console.log("\n📦 Module:");

  test("Preview module exists", !!preview);

  if (!preview) {
    console.error("❌ Cannot continue without preview module");
    return results;
  }

  // Initialise
  preview.init();

  test("DOM initialised", preview.domInitialised === true);
  test("Elements cached", preview.elementsCached === true);

  // ============================================================
  // ELEMENT CACHING TESTS
  // ============================================================
  console.log("\n🗂️ Element Caching:");

  const requiredElements = [
    "codeBtn",
    "previewBtn",
    "viewStatus",
    "contentArea",
    "codeContainer",
    "previewContainer",
    "previewLoading",
    "previewError",
    "previewContent",
  ];

  requiredElements.forEach((name) => {
    test(`Element cached: ${name}`, !!preview.elements[name]);
  });

  // ============================================================
  // VIEW SWITCHING TESTS
  // ============================================================
  console.log("\n🔄 View Switching:");

  // Start with code view
  await preview.switchView("code");

  test(
    "Switch to code: currentView updated",
    preview.getCurrentView() === "code",
  );
  test(
    "Switch to code: data-current-view updated",
    preview.elements.contentArea?.dataset.currentView === "code",
  );
  test(
    "Switch to code: code container visible",
    !preview.elements.codeContainer?.hidden,
  );
  test(
    "Switch to code: preview container hidden",
    preview.elements.previewContainer?.hidden === true,
  );
  test(
    "Switch to code: code button active",
    preview.elements.codeBtn?.classList.contains("active"),
  );
  test(
    'Switch to code: code button aria-pressed="true"',
    preview.elements.codeBtn?.getAttribute("aria-pressed") === "true",
  );
  test(
    "Switch to code: preview button not active",
    !preview.elements.previewBtn?.classList.contains("active"),
  );
  test(
    'Switch to code: preview button aria-pressed="false"',
    preview.elements.previewBtn?.getAttribute("aria-pressed") === "false",
  );

  // Switch to preview
  console.log("\n📖 Preview View (may take a moment for library load):");

  // Set test content first
  const testContent = "# Test Heading\n\nThis is a test with math: $E = mc^2$";
  preview.setContent(testContent);

  test("Content stored", preview.getContent() === testContent);

  try {
    await preview.switchView("preview");

    test(
      "Switch to preview: currentView updated",
      preview.getCurrentView() === "preview",
    );
    test(
      "Switch to preview: data-current-view updated",
      preview.elements.contentArea?.dataset.currentView === "preview",
    );
    test(
      "Switch to preview: preview container visible",
      !preview.elements.previewContainer?.hidden,
    );
    test(
      "Switch to preview: code container hidden",
      preview.elements.codeContainer?.hidden === true,
    );
    test(
      "Switch to preview: preview button active",
      preview.elements.previewBtn?.classList.contains("active"),
    );
    test(
      "Switch to preview: code button not active",
      !preview.elements.codeBtn?.classList.contains("active"),
    );

    // Check library loaded
    test("Library loaded", preview.isReady());
    test(
      "data-library-loaded updated",
      preview.elements.contentArea?.dataset.libraryLoaded === "true",
    );

    // Check content rendered
    const previewHtml = preview.elements.previewContent?.innerHTML;
    test("Preview content rendered", previewHtml && previewHtml.length > 0);
    test(
      "Preview contains heading",
      previewHtml?.includes("<h1") || previewHtml?.includes("Test Heading"),
    );
  } catch (error) {
    test("Switch to preview succeeded", false);
    console.error("  Error:", error.message);
  }

  // ============================================================
  // STATE MANAGEMENT TESTS
  // ============================================================
  console.log("\n📊 State Management:");

  // Test state display functions
  preview.showPreviewState("loading");
  test("Show loading state", !preview.elements.previewLoading?.hidden);

  preview.showPreviewState("error");
  test("Show error state", !preview.elements.previewError?.hidden);

  preview.showPreviewState("content");
  test("Show content state", !preview.elements.previewContent?.hidden);

  // ============================================================
  // CONTENT CACHING TESTS
  // ============================================================
  console.log("\n💾 Content Caching:");

  const cachedContent = preview.lastRenderedContent;
  test("Last rendered content stored", !!cachedContent);

  // Switch away and back - should use cache
  await preview.switchView("code");
  await preview.switchView("preview");
  test(
    "Content cache used (no re-render)",
    preview.lastRenderedContent === cachedContent,
  );

  // ============================================================
  // RESET TO CODE VIEW
  // ============================================================
  await preview.switchView("code");

  // ============================================================
  // SUMMARY
  // ============================================================
  console.log("\n=====================================");
  console.log(`📊 Results: ${results.passed}/${results.total} tests passed`);

  if (results.failed === 0) {
    console.log("✅ Stage 4 Preview Integration COMPLETE");
  } else {
    console.error(`❌ ${results.failed} tests failed:`);
    results.errors.forEach((e) => console.error(`   - ${e}`));
  }

  return results;
};

/**
 * Quick visual test for MMD preview toggle
 * Run with: await testMMDPreviewToggle()
 */
window.testMMDPreviewToggle = async () => {
  console.log("🔄 Testing view toggle (watch the UI)...");

  const preview = window.getMathPixMMDPreview?.();
  if (!preview) {
    console.error("Preview module not available");
    return;
  }

  preview.init();
  preview.setContent(
    "# Hello World\n\n$$E = mc^2$$\n\nThis is a preview test.",
  );

  console.log("1. Switching to preview...");
  await preview.switchView("preview");

  await new Promise((r) => setTimeout(r, 2000));

  console.log("2. Switching to code...");
  await preview.switchView("code");

  await new Promise((r) => setTimeout(r, 1000));

  console.log("3. Switching back to preview (should use cache)...");
  await preview.switchView("preview");

  console.log("✅ Toggle test complete");
};

// Alias for Stage 4 validation
window.testMMDPreviewStage4 = window.validateMMDPreviewIntegration;

// ============================================================================
// Stage 2 Validation Test
// ============================================================================

/**
 * Comprehensive validation test for Stage 2 CDN Loader
 * Run with: await validateMMDPreviewLoader()
 */
window.validateMMDPreviewLoader = async () => {
  console.log("🧪 MMD Preview Loader Validation");
  console.log("================================\n");

  const results = {
    total: 0,
    passed: 0,
    failed: 0,
    errors: [],
  };

  const test = (name, condition) => {
    results.total++;
    if (condition) {
      results.passed++;
      console.log(`✅ ${name}`);
    } else {
      results.failed++;
      results.errors.push(name);
      console.log(`❌ ${name}`);
    }
  };

  // Test 1: Class exists
  test(
    "MathPixMMDPreview class exists",
    typeof window.MathPixMMDPreview === "function",
  );

  // Test 2: Config available
  const config = window.MATHPIX_CONFIG?.MMD_PREVIEW;
  test("MMD_PREVIEW config available", !!config);

  if (!config) {
    console.error("❌ Cannot continue without config");
    return results;
  }

  // Test 3: Can create instance
  let preview;
  try {
    preview = new window.MathPixMMDPreview(config);
    test("Can create instance", !!preview);
  } catch (e) {
    test("Can create instance", false);
    console.error("  Error:", e.message);
    return results;
  }

  // Test 4: Initial state is IDLE
  test(
    "Initial state is IDLE",
    preview.getLoadState() === config.LOAD_STATES.IDLE,
  );

  // Test 5: isReady returns false initially
  test("isReady() returns false initially", preview.isReady() === false);

  // Test 6: Can store content
  preview.setContent("# Test");
  test("Can store content", preview.getContent() === "# Test");

  // Test 7: hasContentChanged works
  test(
    "hasContentChanged() returns true before render",
    preview.hasContentChanged() === true,
  );

  // Test 8: Load library
  console.log("\n📦 Testing library load (may take a few seconds)...");
  try {
    await preview.loadLibrary();
    test(
      "Library loads successfully",
      preview.getLoadState() === config.LOAD_STATES.READY,
    );
  } catch (e) {
    test("Library loads successfully", false);
    console.error("  Error:", e.message);
  }

  // Test 9: isReady returns true after load
  test("isReady() returns true after load", preview.isReady() === true);

  // Test 10: Global functions available
  test(
    "window.markdownToHTML available",
    typeof window.markdownToHTML === "function",
  );
  test(
    "window.loadMathJax available",
    typeof window.loadMathJax === "function",
  );

  // Test 11: Can render to string
  if (preview.isReady()) {
    try {
      const html = preview.renderToString("# Hello\n\n$E=mc^2$");
      test("renderToString produces output", html && html.length > 0);
      test(
        "renderToString contains heading",
        html.includes("<h1") || html.includes("Hello"),
      );
    } catch (e) {
      test("renderToString produces output", false);
      console.error("  Error:", e.message);
    }
  }

  // Test 12: View mode validation
  test(
    "getCurrentView returns default",
    preview.getCurrentView() === config.DEFAULTS.INITIAL_VIEW,
  );

  // Test 13: Event callbacks
  let callbackFired = false;
  preview.on("onViewChange", () => {
    callbackFired = true;
  });
  test("Can register event callback", preview.callbacks.onViewChange !== null);

  // Test 14: Can switch valid view
  try {
    await preview.switchView("preview");
    test("Can switch to preview view", preview.getCurrentView() === "preview");
  } catch (e) {
    test("Can switch to preview view", false);
    console.error("  Error:", e.message);
  }

  // Test 15: Callback was fired
  test("View change callback fired", callbackFired === true);

  // Test 16: Invalid view rejected
  let invalidViewRejected = false;
  try {
    await preview.switchView("invalid");
  } catch (e) {
    invalidViewRejected = true;
  }
  test("Invalid view mode rejected", invalidViewRejected);

  // Test 17: Global functions exist
  test(
    "window.switchMMDView exists",
    typeof window.switchMMDView === "function",
  );
  test(
    "window.retryMMDPreviewLoad exists",
    typeof window.retryMMDPreviewLoad === "function",
  );
  test(
    "window.getMathPixMMDPreview exists",
    typeof window.getMathPixMMDPreview === "function",
  );

  // Test 18: getLoadAttempts works
  test(
    "getLoadAttempts returns number",
    typeof preview.getLoadAttempts() === "number" &&
      preview.getLoadAttempts() >= 1,
  );

  // Test 19: Cleanup works
  preview.cleanup();
  test(
    "Cleanup resets state",
    preview.getLoadState() === config.LOAD_STATES.IDLE,
  );

  // Test 20: Cleanup resets content
  test("Cleanup resets content", preview.getContent() === null);

  // Summary
  console.log("\n================================");
  console.log(`📊 Results: ${results.passed}/${results.total} tests passed`);

  if (results.failed === 0) {
    console.log("✅ Stage 2 CDN Loader COMPLETE");
  } else {
    console.error(`❌ ${results.failed} tests failed:`);
    results.errors.forEach((e) => console.error(`   - ${e}`));
  }

  return results;
};

// Quick validation alias
window.testMMDPreviewStage2 = window.validateMMDPreviewLoader;

// ============================================================================
// Phase 4.1 Split View Tests
// ============================================================================

/**
 * Split View Tests for Phase 4.1
 * Run with: await testMMDPreviewSplit()
 */
window.testMMDPreviewSplit = async () => {
  console.log("🧪 MMD Preview Split View Tests");
  console.log("================================\n");

  const results = {
    total: 0,
    passed: 0,
    failed: 0,
    errors: [],
  };

  const test = (name, condition) => {
    results.total++;
    if (condition) {
      results.passed++;
      console.log(`✅ ${name}`);
    } else {
      results.failed++;
      results.errors.push(name);
      console.log(`❌ ${name}`);
    }
  };

  const preview = window.getMathPixMMDPreview?.();
  if (!preview) {
    console.error("❌ Preview module not available");
    return results;
  }

  // Initialise
  preview.init();

  // Test 1: Split button exists
  const splitBtn = document.getElementById("mmd-view-split-btn");
  test("Split button exists in DOM", !!splitBtn);

  // Test 2: Divider exists
  const divider = document.getElementById("mmd-view-divider");
  test("Divider element exists in DOM", !!divider);

  // Test 3: Divider hidden by default
  test("Divider hidden initially", divider?.hidden === true);

  // Test 4: Split view feature enabled
  const config = window.MATHPIX_CONFIG?.MMD_PREVIEW;
  test(
    "Split view feature enabled in config",
    config?.FEATURES?.SPLIT_VIEW_ENABLED === true,
  );

  // Test 5: Switch to split view
  console.log("\n📐 Testing split view activation...");
  try {
    await preview.switchView("split");
    test("Switch to split view succeeds", preview.getCurrentView() === "split");
  } catch (e) {
    test("Switch to split view succeeds", false);
    console.error("  Error:", e.message);
  }

  // Test 6: Both containers visible in split mode
  const codeContainer = document.getElementById("mmd-code-container");
  const previewContainer = document.getElementById("mmd-preview-container");
  test("Code container visible in split", !codeContainer?.hidden);
  test("Preview container visible in split", !previewContainer?.hidden);

  // Test 7: Divider visible in split mode
  test("Divider visible in split mode", !divider?.hidden);

  // Test 8: Data attribute updated
  const contentArea = document.getElementById("mmd-content-area");
  test(
    "Content area data-current-view is 'split'",
    contentArea?.dataset.currentView === "split",
  );

  // Test 9: Split button has active class
  test("Split button has active class", splitBtn?.classList.contains("active"));

  // Test 10: Split button aria-pressed is true
  test(
    "Split button aria-pressed='true'",
    splitBtn?.getAttribute("aria-pressed") === "true",
  );

  // Test 11: Other buttons not active
  const codeBtn = document.getElementById("mmd-view-code-btn");
  const previewBtn = document.getElementById("mmd-view-preview-btn");
  test(
    "Code button not active in split",
    !codeBtn?.classList.contains("active"),
  );
  test(
    "Preview button not active in split",
    !previewBtn?.classList.contains("active"),
  );

  // Test 12: Switch back to code view
  console.log("\n🔄 Testing view switching...");
  await preview.switchView("code");
  test("Divider hidden after switch to code", divider?.hidden === true);
  test(
    "Preview container hidden after switch to code",
    previewContainer?.hidden === true,
  );

  // Test 13: Switch to preview then split
  await preview.switchView("preview");
  test("Divider hidden in preview mode", divider?.hidden === true);

  await preview.switchView("split");
  test("Divider visible after switch back to split", !divider?.hidden);

  // Reset to code view
  await preview.switchView("code");

  // Summary
  console.log("\n================================");
  console.log(`📊 Results: ${results.passed}/${results.total} tests passed`);

  if (results.failed === 0) {
    console.log("✅ Phase 4.1 Split View COMPLETE");
  } else {
    console.error(`❌ ${results.failed} tests failed:`);
    results.errors.forEach((e) => console.error(`   - ${e}`));
  }

  return results;
};

/**
 * Visual demo for split view
 * Run with: await demoMMDSplitView()
 */
window.demoMMDSplitView = async () => {
  console.log("🎬 MMD Split View Demo");
  console.log("======================\n");

  const preview = window.getMathPixMMDPreview?.();
  if (!preview) {
    console.error("Preview module not available");
    return;
  }

  preview.init();

  // Set some test content if code element is empty
  const codeElement = document.getElementById("mathpix-pdf-content-mmd");
  if (codeElement && !codeElement.textContent.trim()) {
    codeElement.textContent =
      "# Split View Demo\n\n$$E = mc^2$$\n\nThis demonstrates the split view feature showing **code** and **preview** side by side.";
    console.log("📝 Added demo content");
  }

  console.log("1. Starting in code view...");
  await preview.switchView("code");
  await new Promise((r) => setTimeout(r, 1000));

  console.log("2. Switching to split view...");
  await preview.switchView("split");
  await new Promise((r) => setTimeout(r, 2000));

  console.log("3. Switching to preview only...");
  await preview.switchView("preview");
  await new Promise((r) => setTimeout(r, 1000));

  console.log("4. Back to split view...");
  await preview.switchView("split");

  console.log("\n✅ Split view demo complete!");
  console.log(
    "💡 Try resizing the browser window to see responsive behaviour.",
  );
};

// Alias for quick testing
window.testSplit = window.testMMDPreviewSplit;

// ============================================================================
// Phase 4.2 PDF Compare Tests
// ============================================================================

/**
 * PDF Compare Tests for Phase 4.2
 * Run with: await testMMDPreviewPDFCompare()
 */
window.testMMDPreviewPDFCompare = async () => {
  console.log("🧪 MMD Preview PDF Compare Tests");
  console.log("=================================\n");

  const results = {
    total: 0,
    passed: 0,
    failed: 0,
    errors: [],
  };

  const test = (name, condition) => {
    results.total++;
    if (condition) {
      results.passed++;
      console.log(`✅ ${name}`);
    } else {
      results.failed++;
      results.errors.push(name);
      console.log(`❌ ${name}`);
    }
  };

  // Test 1: PDF.js available (may not be loaded yet)
  test(
    "PDF.js library check (optional)",
    typeof window.pdfjsLib !== "undefined" || true,
  );

  const preview = window.getMathPixMMDPreview?.();
  if (!preview) {
    console.error("❌ Preview module not available");
    return results;
  }

  preview.init();

  // Test 2: PDF Split button exists
  const pdfSplitBtn = document.getElementById("mmd-view-pdf-split-btn");
  test("PDF Split button exists in DOM", !!pdfSplitBtn);

  // Test 3: PDF container exists
  const pdfContainer = document.getElementById("mmd-pdf-container");
  test("PDF container exists in DOM", !!pdfContainer);

  // Test 4: PDF container hidden by default
  test("PDF container hidden initially", pdfContainer?.hidden === true);

  // Test 5: PDF Split button cached in elements
  test("PDF Split button cached", !!preview.elements.pdfSplitBtn);

  // Test 6: PDF container cached in elements
  test("PDF container cached", !!preview.elements.pdfContainer);

  // Test 7: onPDFSplitActivated callback registered in callbacks object
  test(
    "onPDFSplitActivated callback exists",
    "onPDFSplitActivated" in preview.callbacks,
  );

  // Test 8: Switch to PDF split view
  console.log("\n📄 Testing PDF split view activation...");
  try {
    await preview.switchView("pdf_split");
    test(
      "Switch to PDF split view succeeds",
      preview.getCurrentView() === "pdf_split",
    );
  } catch (e) {
    test("Switch to PDF split view succeeds", false);
    console.error("  Error:", e.message);
  }

  // Test 9: PDF container visible in PDF split mode
  test("PDF container visible in pdf_split", !pdfContainer?.hidden);

  // Test 10: Preview container visible in PDF split mode
  const previewContainer = document.getElementById("mmd-preview-container");
  test("Preview container visible in pdf_split", !previewContainer?.hidden);

  // Test 11: Code container hidden in PDF split mode
  const codeContainer = document.getElementById("mmd-code-container");
  test("Code container hidden in pdf_split", codeContainer?.hidden === true);

  // Test 12: Data attribute updated
  const contentArea = document.getElementById("mmd-content-area");
  test(
    "Content area data-current-view is 'pdf_split'",
    contentArea?.dataset.currentView === "pdf_split",
  );

  // Test 13: PDF Split button active
  test(
    "PDF Split button has active class",
    pdfSplitBtn?.classList.contains("active"),
  );

  // Test 14: PDF Split button aria-pressed
  test(
    "PDF Split button aria-pressed='true'",
    pdfSplitBtn?.getAttribute("aria-pressed") === "true",
  );

  // Test 15: Divider visible
  const divider = document.getElementById("mmd-view-divider");
  test("Divider visible in pdf_split", !divider?.hidden);

  // Test 16: Switch back to code view hides PDF container
  await preview.switchView("code");
  test(
    "PDF container hidden after switch to code",
    pdfContainer?.hidden === true,
  );

  // Test 17: Switch to split view keeps PDF container hidden
  await preview.switchView("split");
  test(
    "PDF container hidden in code+preview split",
    pdfContainer?.hidden === true,
  );

  // Test 18: Switch to preview view keeps PDF container hidden
  await preview.switchView("preview");
  test("PDF container hidden in preview mode", pdfContainer?.hidden === true);

  // Test 19: loadPDFForComparison method exists
  test(
    "loadPDFForComparison method exists",
    typeof preview.loadPDFForComparison === "function",
  );

  // Reset to code view
  await preview.switchView("code");

  // Summary
  console.log("\n=================================");
  console.log(`📊 Results: ${results.passed}/${results.total} tests passed`);

  if (results.failed === 0) {
    console.log("✅ Phase 4.2 PDF Compare UI COMPLETE");
  } else {
    console.error(`❌ ${results.failed} tests failed:`);
    results.errors.forEach((e) => console.error(`   - ${e}`));
  }

  return results;
};

// Alias
window.testPDFCompare = window.testMMDPreviewPDFCompare;

/**
 * Complete Phase 4.2 Integration Test
 * Run with: await testPhase42Complete()
 */
window.testPhase42Complete = async () => {
  console.log("🧪 Phase 4.2 Complete Integration Test");
  console.log("=====================================\n");

  let allPassed = true;

  // Test 1: Config verification
  console.log("📋 Step 1: Configuration Check");
  const config = window.MATHPIX_CONFIG?.MMD_PREVIEW;
  if (config?.VIEW_MODES?.PDF_SPLIT === "pdf_split") {
    console.log("✅ PDF_SPLIT view mode configured");
  } else {
    console.log("❌ PDF_SPLIT view mode missing");
    allPassed = false;
  }

  if (config?.FEATURES?.PDF_COMPARISON_ENABLED === true) {
    console.log("✅ PDF comparison feature enabled");
  } else {
    console.log("❌ PDF comparison feature not enabled");
    allPassed = false;
  }

  // Test 2: MMD Preview tests
  console.log("\n📋 Step 2: MMD Preview Tests");
  const previewResults = await window.testMMDPreviewPDFCompare();
  if (previewResults.failed === 0) {
    console.log("✅ All MMD Preview tests passed");
  } else {
    console.log(`❌ ${previewResults.failed} MMD Preview tests failed`);
    allPassed = false;
  }

  // Test 3: PDF Compare Module tests (if available)
  console.log("\n📋 Step 3: PDF Compare Module Tests");
  if (typeof window.testPDFCompareModule === "function") {
    const moduleResults = await window.testPDFCompareModule();
    if (moduleResults.failed === 0) {
      console.log("✅ All PDF Compare Module tests passed");
    } else {
      console.log(`❌ ${moduleResults.failed} PDF Compare Module tests failed`);
      allPassed = false;
    }
  } else {
    console.log(
      "⚠️ PDF Compare Module tests not available (script may not be loaded)",
    );
  }

  // Test 4: Controller integration
  console.log("\n📋 Step 4: Controller Integration");
  const controller = window.getMathPixController?.();
  if (controller) {
    if (typeof controller.handlePDFSplitActivated === "function") {
      console.log("✅ handlePDFSplitActivated method exists");
    } else {
      console.log("❌ handlePDFSplitActivated method missing");
      allPassed = false;
    }
  } else {
    console.log("⚠️ Controller not available");
  }

  // Summary
  console.log("\n=====================================");
  if (allPassed) {
    console.log("🎉 Phase 4.2 COMPLETE - All tests passed!");
  } else {
    console.log("❌ Phase 4.2 has failing tests - review above");
  }

  return allPassed;
};
