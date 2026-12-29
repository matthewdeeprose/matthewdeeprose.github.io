/**
 * ═══════════════════════════════════════════════════════════════════════════
 * LATEX PDF TOOL — a tex.zip in, a tagged PDF out (window.LatexPdfTexZip), roadmap 8.3
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * The one module every tool calls to turn a converter's tex.zip (MathPix first) into an accessible PDF.
 * Two layers:
 *   prepare(files, options)          pure: no network, no DOM. Mends what stops the converter's LaTeX
 *                                    building, and says each change in `notes`.
 *   buildFromTexZip(zipBlob, options) unpack, prepare, check, add the tagging block, build.
 *
 * It shows nothing and announces nothing: the caller owns wording, focus and announcements.
 * It never invents alt text: a picture with no description is listed in `undescribed`.
 * Resolved at call time (never captured): window.JSZip, LatexPdfApi, LatexPdfDrafts, LatexPdfFixes, LatexPdfUtils.
 *
 * Architecture: IIFE with a window global, no import/export.
 * ═══════════════════════════════════════════════════════════════════════════
 */

window.LatexPdfTexZip = (function () {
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
    if (shouldLog(LOG_LEVELS.ERROR)) console.error("[LatexPdfTexZip]", message, ...args);
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) console.warn("[LatexPdfTexZip]", message, ...args);
  }
  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) console.log("[LatexPdfTexZip]", message, ...args);
  }
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) console.log("[LatexPdfTexZip]", message, ...args);
  }

  // ── Constants ─────────────────────────────────────────────────────────────
  const REASON = Object.freeze({
    NO_MAIN: "no-main-tex",
    NO_DOCUMENT: "no-document-body",
    PICTURES_NOT_SENT: "pictures-not-sent",
    NO_JSZIP: "no-jszip",
    NO_DRAFTS: "no-drafts",
    BAD_ZIP: "bad-zip",
    UNSAFE_PATH: "unsafe-path",
    CHECK_FAILED: "check-failed",
    BUILD_FAILED: "build-failed",
  });

  /** The converter's stand-in for a picture it did not receive (8.1). */
  const PLACEHOLDER_PICTURE = "image-not-found";
  /** Rule number of the check's "put \DocumentMetadata first" finding (tagging-rules.md rule 1). */
  const METADATA_RULE = 1;
  /** Files read as text; everything else is bytes. */
  const TEXT_EXTENSION = /\.(tex|sty|cls|clo|def|cfg|bib|bst|bbx|cbx|lbx|ltx)$/i;
  /** The block the template carries (template.tex lines 2 to 8); a test reads the file and compares. */
  const TAGGING_BLOCK = [
    "\\DocumentMetadata{",
    "  lang          = en-GB,",
    "  pdfstandard   = ua-2,",
    "  tagging       = on,",
    "  tagging-setup = {math/setup={mathml-SE,mathml-AF}, title=H1},",
    "  check-tagging-status",
    "}",
  ].join("\n");
  /** LuaLaTeX has no \DeclareUnicodeCharacter. This keeps the converter's mapping: an empty stub left U+21D2 as a .notdef glyph (PDF/UA-2 8.4.5.9-1). */
  const UNICODE_STUB = [
    "\\usepackage{newunicodechar}",
    "\\providecommand{\\DeclareUnicodeCharacter}[2]{\\begingroup\\catcode`\\~=\\active\\lccode`\\~=\"#1 \\lowercase{\\endgroup\\newunicodechar{~}}{#2}}",
  ].join("\n");

  /** The full-width forms are the ASCII characters 0x21 to 0x7E plus this much; Latin Modern has no glyph for them (8.3b). */
  const FULL_WIDTH_RANGE = "\uff01-\uff5e";
  const FULL_WIDTH_OFFSET = 0xfee0;
  /** Twins that are LaTeX specials, so a bare one would act as syntax: the command that prints each (a twin not listed prints bare). */
  const TWIN_COMMAND = Object.freeze({ "#": "\\#", $: "\\$", "%": "\\%", "&": "\\&", _: "\\_", "{": "\\{", "}": "\\}" });
  /** Twins whose command works in text only (a bare " prints curly): in maths they warn, so maths gets it inside an \mbox (measured, 8.3b). */
  const TEXT_ONLY_COMMAND = Object.freeze({ '"': "\\textquotedbl{}", "\\": "\\textbackslash{}", "^": "\\textasciicircum{}", "~": "\\textasciitilde{}" });
  const NEWUNICODECHAR_PACKAGE = /\\usepackage\s*(?:\[[^\]]*\])?\s*\{[^}]*\bnewunicodechar\b[^}]*\}/;
  const ENCODING_LINE = /^\s*\\usepackage\s*(?:\[[^\]]*\])?\s*\{(?:inputenc|fontenc)\}\s*$/;
  const CLASS_PATTERN = /\\documentclass\s*(?:\[[^\]]*\])?\s*\{[^}]*\}/;

  // ── Small helpers ─────────────────────────────────────────────────────────

  function drafts() {
    return window.LatexPdfDrafts || null;
  }

  /** The line without a trailing comment (an unescaped %). */
  function codeOf(line) {
    for (let i = 0; i < line.length; i += 1) {
      if (line[i] === "\\") i += 1;
      else if (line[i] === "%") return line.slice(0, i);
    }
    return line;
  }

  /** The source with every comment blanked, so offsets still match. */
  function blankComments(text) {
    return text
      .split("\n")
      .map(function (line) {
        const code = codeOf(line);
        return code + " ".repeat(line.length - code.length);
      })
      .join("\n");
  }

  /** Index of the } closing the { at openIndex, or -1. */
  function matchBrace(text, openIndex) {
    let depth = 0;
    for (let i = openIndex; i < text.length; i += 1) {
      if (text[i] === "\\") i += 1;
      else if (text[i] === "{") depth += 1;
      else if (text[i] === "}") {
        depth -= 1;
        if (depth === 0) return i;
      }
    }
    return -1;
  }

  function plural(count, one, many) {
    return count + " " + (count === 1 ? one : many);
  }

  function fileBase(path) {
    const last = String(path).split("/").pop();
    return last.replace(/\.[^.]*$/, "");
  }

  function textOf(value) {
    return typeof value === "string" ? value : new TextDecoder("utf-8").decode(value);
  }

  /** The main .tex: the shallowest file that holds \documentclass (the converter nests it in a folder named by a UUID). */
  function findMain(files) {
    const found = Object.keys(files)
      .filter(function (path) {
        return /\.tex$/i.test(path) && /\\documentclass/.test(blankComments(textOf(files[path])));
      })
      .sort(function (a, b) {
        return a.split("/").length - b.split("/").length || a.localeCompare(b);
      });
    return found.length > 0 ? found[0] : null;
  }

  // ── The mends, each pure: text in, { text, note } out ─────────────────────

  function dropInputEncoding(text) {
    // A line that is only the statement goes; a commented-out one has no code left, so it stays.
    const kept = text.split("\n").filter(function (line) {
      return !ENCODING_LINE.test(codeOf(line));
    });
    const out = kept.join("\n");
    if (out === text) return { text: text, note: null };
    return { text: out, note: "Removed the old character-encoding lines (inputenc and fontenc). LuaLaTeX has its own Unicode fonts, which carry the dashes and curly quotes." };
  }

  function addUnicodeStub(text) {
    const code = blankComments(text);
    if (!/\\DeclareUnicodeCharacter/.test(code) || /\\providecommand\s*\{\\DeclareUnicodeCharacter\}/.test(code)) return { text: text, note: null };
    const match = CLASS_PATTERN.exec(code);
    if (!match) return { text: text, note: null };
    const at = match.index + match[0].length;
    return {
      text: text.slice(0, at) + "\n" + UNICODE_STUB + text.slice(at),
      note: "Added a line that lets LuaLaTeX read the converter's character definitions (\\DeclareUnicodeCharacter), which it does not have.",
    };
  }

  /** Prints each full-width form the source holds as its ordinary twin, through \newunicodechar; the file's text is left alone. A form it already defines (itself, or by \DeclareUnicodeCharacter) is left to that. */
  function addFullWidthTwins(text) {
    const code = blankComments(text);
    const wanted = Array.from(new Set(code.match(new RegExp("[" + FULL_WIDTH_RANGE + "]", "g")) || []))
      .filter(function (form) {
        return !code.includes("\\newunicodechar{" + form + "}") && !new RegExp("\\\\DeclareUnicodeCharacter\\s*\\{0*" + form.codePointAt(0).toString(16) + "\\}", "i").test(code);
      })
      .sort();
    const loaded = NEWUNICODECHAR_PACKAGE.exec(code) || CLASS_PATTERN.exec(code);
    if (wanted.length === 0 || !loaded) return { text: text, note: null };
    const lines = wanted.map(function (form) {
      const twin = String.fromCodePoint(form.codePointAt(0) - FULL_WIDTH_OFFSET);
      const command = TEXT_ONLY_COMMAND[twin] || TWIN_COMMAND[twin] || twin;
      return "\\newunicodechar{" + form + "}{" + (TEXT_ONLY_COMMAND[twin] ? "\\TextOrMath{" + command + "}{\\mbox{" + command + "}}" : command) + "}";
    });
    if (!NEWUNICODECHAR_PACKAGE.test(loaded[0])) lines.unshift("\\usepackage{newunicodechar}");
    return {
      text: text.slice(0, loaded.index + loaded[0].length) + "\n" + lines.join("\n") + text.slice(loaded.index + loaded[0].length),
      note: "Printed " + plural(wanted.length, "wide punctuation character", "wide punctuation characters") + " (such as " + wanted[0] + ") as their ordinary forms, because the font has no shapes for the wide ones.",
    };
  }

  /** $$ ... $$ inside \title{...} becomes $ ... $, which is the only place it stops the tagged build. */
  function flattenTitleMaths(text) {
    const code = blankComments(text);
    const pattern = /\\title\s*(?:\[[^\]]*\])?\s*\{/g;
    let out = text;
    let shift = 0;
    let count = 0;
    let match = pattern.exec(code);
    while (match !== null) {
      const open = match.index + match[0].length - 1;
      const close = matchBrace(code, open);
      if (close !== -1) {
        const inner = out.slice(open + 1 + shift, close + shift);
        const flat = inner.replace(/\$\$/g, "$");
        if (flat !== inner) {
          out = out.slice(0, open + 1 + shift) + flat + out.slice(close + shift);
          shift += flat.length - inner.length;
          count += 1;
        }
      }
      match = pattern.exec(code);
    }
    return { text: out, note: count === 0 ? null : "Changed display maths in the title ($$ ... $$) to inline maths ($ ... $), because display maths in a title stops the tagged build." };
  }

  /** A \title when there is none, so the PDF has a title (PDF/UA-2 rule 8.11.1-1). No \maketitle: measured to give the same result. */
  function addTitle(text, titleText, mainPath) {
    const code = blankComments(text);
    if (/\\title\s*[[{]/.test(code)) return { text: text, note: null };
    const begin = /\\begin\s*\{document\}/.exec(code);
    if (!begin) return { text: text, note: null, missing: true };
    const supplied = String(titleText == null ? "" : titleText).replace(/\s+/g, " ").trim();
    const title = supplied || fileBase(mainPath);
    const escape = drafts() && drafts().escapeAlt ? drafts().escapeAlt : String;
    return {
      text: text.slice(0, begin.index) + "\\title{" + escape(title) + "}\n" + text.slice(begin.index),
      note: "Added the title \"" + title + "\" to the PDF, because the file had none and an accessible PDF needs one.",
    };
  }

  /** Index of the ] that closes the [ at openIndex (braces inside are skipped), or -1. */
  function matchBracket(text, openIndex) {
    let depth = 0;
    for (let i = openIndex + 1; i < text.length; i += 1) {
      if (text[i] === "\\") i += 1;
      else if (text[i] === "{") depth += 1;
      else if (text[i] === "}") depth -= 1;
      else if (text[i] === "]" && depth === 0) return i;
    }
    return -1;
  }

  /** What one line's first \includegraphics holds: its file name, whether its alt is empty, and how many pictures the line has. */
  function readPicture(line) {
    const code = codeOf(line);
    const count = (code.match(/\\includegraphics/g) || []).length;
    if (count === 0) return null;
    const first = /\\includegraphics\*?\s*/.exec(code);
    let at = first.index + first[0].length;
    let options = "";
    if (code[at] === "[") {
      const close = matchBracket(code, at);
      if (close === -1) return null;
      options = code.slice(at + 1, close);
      at = close + 1;
    }
    const nameMatch = /^\s*\{([^{}]*)\}/.exec(code.slice(at));
    if (!nameMatch) return null;
    const altMatch = /(^|,)\s*alt\s*=\s*\{/.exec(options);
    let altText = null;
    if (altMatch) {
      const open = altMatch.index + altMatch[0].length - 1;
      const close = matchBrace(options, open);
      altText = close === -1 ? null : options.slice(open + 1, close).trim();
    }
    return { count: count, name: nameMatch[1].trim(), altEmpty: altText === null || altText === "", options: options };
  }

  // ── The layout and build mends (8.16) ─────────────────────────────────────

  /** Runs a global pattern over the code (comments blanked) and edits the text at the same places. replace returns a string, or null to leave that match. */
  function editCode(text, pattern, replace) {
    const code = blankComments(text);
    let out = "";
    let from = 0;
    let count = 0;
    for (const match of code.matchAll(pattern)) {
      const next = match.index < from ? null : replace(match, code);
      if (next === null) continue;
      out += text.slice(from, match.index) + next;
      from = match.index + match[0].length;
      count += 1;
    }
    return { text: out + text.slice(from), count: count };
  }

  function hasPackage(code, name) {
    const loads = Array.from(code.matchAll(/\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/g));
    return loads.some((match) => match[1].split(",").some((entry) => entry.trim() === name));
  }

  /** The text with the line put before \begin{document}; unchanged when there is none. */
  function beforeDocument(text, line) {
    const begin = /\\begin\s*\{document\}/.exec(blankComments(text));
    return begin ? text.slice(0, begin.index) + line + "\n" + text.slice(begin.index) : text;
  }

  function loadPackage(text, name) {
    return hasPackage(blankComments(text), name) ? text : beforeDocument(text, "\\usepackage{" + name + "}");
  }

  /** A [h] figure floats away from the text around it; [H] (the float package) keeps it where it is written. */
  function pinPictures(text) {
    const done = editCode(text, /\\begin\s*\{figure\}\[h\]/g, () => "\\begin{figure}[H]");
    if (done.count === 0) return { text: text, note: null };
    return { text: loadPackage(done.text, "float"), note: "Kept " + plural(done.count, "picture where it was written, instead of letting it move.", "pictures where they were written, instead of letting them move.") };
  }

  /** The tagging layer prints ": " before a caption whose label is emptied; emptying the label's sockets stops it. */
  const NO_LABEL_SOCKETS = "\\AssignSocketPlug{caption/label}{noop}\\AssignTaggingSocketPlug{caption/label/begin}{noop}\\AssignTaggingSocketPlug{caption/label/end}{noop}";
  /** Straight after each empty label format, so the change lasts as long as it does: inside a figure, that figure only. */
  function dropCaptionColon(text) {
    const begin = /\\begin\s*\{document\}/.exec(blankComments(text));
    const done = editCode(text, /\\captionsetup\s*\{\s*labelformat\s*=\s*empty\s*\}/g, function (match, code) {
      if (/^\s*(\}\s*)?\\AssignSocketPlug\{caption\/label\}\{noop\}/.test(code.slice(match.index + match[0].length))) return null;
      // In the preamble the sockets do not exist yet.
      return match[0] + (begin && match.index < begin.index ? "\\AtBeginDocument{" + NO_LABEL_SOCKETS + "}" : NO_LABEL_SOCKETS);
    });
    if (done.count === 0) return { text: text, note: null };
    return { text: done.text, note: "Removed the stray colon that would have printed in front of captions with no number." };
  }

  /**
   * Lines that keep a crossed-out term readable (8.18; MathPix EX-52, widened D-350; \cancelto 8.18b). The term is saved
   * under a label inside cancel's own box and put back inside menclose; pict2e draws a line, not font characters. It runs
   * at begin document, when luamml's names exist, and only if they all do. \cancelto's value size is asked of the package.
   */
  const CROSSING_LINES = String.raw`% Crossed-out terms a screen reader can read (roadmap 8.18; MathPix EX-52).
\usepackage{pict2e}
\makeatletter\ExplSyntaxOn
\int_new:N \g__crossing_int \int_new:N \l__crossing_flag_int \tl_new:N \l__crossing_style_tl
\tl_new:N \l__crossing_value_tl \tl_new:N \g__crossing_value_tl
% The current math style: 0 display to 3 scriptscript, and as a command.
\cs_new:Npn \__crossing_level: { \int_div_truncate:nn { \tex_mathstyle:D } { 2 } }
\cs_new:Npn \__crossing_style:
  {
    \if_case:w \int_eval:n { \__crossing_level: } \exp_stop_f:
      \exp_after:wN \displaystyle
    \or: \exp_after:wN \textstyle
    \or: \exp_after:wN \scriptstyle
    \else: \exp_after:wN \scriptscriptstyle
    \fi:
  }
\cs_new_protected:Npn \__crossing_save:n #1 { \int_set_eq:NN \l__luamml_flag_int \l__crossing_flag_int \luamml_save:n {#1} }
% #1 the MathML, #2 what draws it
\cs_new_protected:Npn \__crossing_annotate:nn #1#2
  {
    \int_set_eq:NN \l__crossing_flag_int \l__luamml_flag_int
    \tl_set:Ne \l__crossing_style_tl { \__crossing_style: }
    \luamml_annotate:nen { 1 } { nucleus = true, mathml = {#1} } { \luamml_ignore: #2 }
  }
% #1 label, #2 notation, #3 cancel's own drawing commands, #4 term
\cs_new_protected:Npn \__crossing_math:nnnn #1#2#3#4
  {
    \__crossing_annotate:nn { [0] = 'menclose', notation = '#2', consume_label '#1' }
      { \@cancel {#3} { \l__crossing_style_tl \__crossing_save:n {#1} } {#4} }
  }
% #1 label, #2 value, #3 term. The package picks the value's size (its samesize and Smaller options), so ask it.
\cs_new_protected:Npn \__crossing_to:nnn #1#2#3
  {
    \group_begin:
      \cs_set:Npn \mathchoice ##1##2##3##4 { \int_case:nn { \__crossing_level: } { {0} {##1} {1} {##2} {2} {##3} {3} {##4} } }
      \cs_set:Npn \@cancelto ##1##2##3##4 { \tl_gset:Nn \g__crossing_value_tl {##1} }
      \__crossing_plain_to:nn { } { }
    \group_end:
    \tl_set_eq:NN \l__crossing_value_tl \g__crossing_value_tl
    \__crossing_annotate:nn { [0] = 'msup', { [0] = 'menclose', notation = 'updiagonalarrow', consume_label '#1t' }, consume_label '#1v' }
      { \@cancelto { \l__crossing_value_tl \__crossing_save:n {#1v} } {#2} { \l__crossing_style_tl \__crossing_save:n {#1t} } {#3} }
  }
\cs_new_protected:Npn \__crossing_to_install:
  {
    \NewCommandCopy \__crossing_plain_to:nn \cancelto
    \RenewDocumentCommand \cancelto { m m }
      {
        \mode_if_math:TF
          { \int_gincr:N \g__crossing_int \exp_args:Ne \__crossing_to:nnn { crossing \int_use:N \g__crossing_int } {##1} {##2} }
          { \__crossing_plain_to:nn {##1} {##2} }
      }
  }
\cs_new_protected:Npn \__crossing_new:Nnn #1#2#3
  {
    \exp_args:Nc \NewCommandCopy { __crossing_plain_ \cs_to_str:N #1 :n } #1
    \RenewDocumentCommand #1 { m }
      {
        \mode_if_math:TF
          { \int_gincr:N \g__crossing_int \exp_args:Ne \__crossing_math:nnnn { crossing \int_use:N \g__crossing_int } {#2} {#3} {##1} }
          { \use:c { __crossing_plain_ \cs_to_str:N #1 :n } {##1} }
      }
  }
\AtBeginDocument { \bool_lazy_all:nT
  { { \cs_if_exist_p:N \@cancel } { \cs_if_exist_p:N \@cancelto } { \cs_if_exist_p:N \@can@slash } { \cs_if_exist_p:N \l__luamml_flag_int }
    { \cs_if_exist_p:N \luamml_annotate:nen } { \cs_if_exist_p:N \luamml_save:n } { \cs_if_exist_p:N \luamml_ignore: } }
  {
    \__crossing_new:Nnn \cancel { updiagonalstrike } { \@can@slash { } }
    \__crossing_new:Nnn \bcancel { downdiagonalstrike } { \@can@slash { - } }
    \__crossing_new:Nnn \xcancel { updiagonalstrike \c_space_tl downdiagonalstrike } { \@can@slash { + } \@can@slash { - } }
    \__crossing_to_install:
  } }
\ExplSyntaxOff\makeatother`;
  /** A definition of the file's own: it is left alone. */
  const OWN_CROSSING = /\\(?:(?:re)?newcommand|providecommand|[egx]?def|let|DeclareRobustCommand|(?:New|Renew|Provide|Declare)DocumentCommand)\s*\*?\s*\{?\s*\\(?:[bx]?cancel|cancelto)(?![A-Za-z])/;

  /** \cancel, \bcancel, \xcancel and \cancelto: the packages, and lines so that a screen reader can read the term. */
  function loadCancel(text) {
    const code = blankComments(text);
    const count = (code.match(/\\(?:[bx]?cancel|cancelto)\s*[{[]/g) || []).length;
    if (count === 0 || OWN_CROSSING.test(code) || code.includes("\\__crossing_new:Nnn")) return { text: text, note: null };
    const out = beforeDocument(loadPackage(text, "cancel"), CROSSING_LINES);
    if (out.indexOf("\\__crossing_new:Nnn") === -1) return { text: text, note: null };
    return { text: out, note: "Marked " + plural(count, "crossed-out term", "crossed-out terms") + " so that a screen reader can read " + (count === 1 ? "it." : "them.") };
  }

  // ── A space where a line is broken by hand (8.19) ─────────────────────────

  /** Act only while LaTeX's own \@gnewline is the known one. The nopar forms matter: a long command never equals it. */
  const BREAK_LINES = String.raw`\ExplSyntaxOn\makeatletter
\cs_new_nopar:Npn \__latexpdf_break:n #1 { \ifvmode \@nolnerr \else \unskip \reserved@e { \reserved@f #1 } \nobreak \hfil \break \fi }
\cs_if_eq:NNT \@gnewline \__latexpdf_break:n
  { \cs_set_nopar:Npn \@gnewline #1 { \ifvmode \@nolnerr \else \unskip \reserved@e { \reserved@f #1 } \nobreak \pdffakespace \hfil \break \fi } }
\makeatother\ExplSyntaxOff`;
  /** A definition of \@gnewline: the file's own, or these lines already there. */
  const OWN_GNEWLINE = /\\(?:(?:re)?newcommand|providecommand|[egx]?def|let|(?:New|Renew|Provide|Declare)DocumentCommand|cs_g?(?:set|new)\w*:\w+)\s*\*?\s*\{?\s*\\@gnewline(?![A-Za-z])/;

  /** The breaks in running text: every \newline, and each \\ outside maths and row environments; none from a comment, verbatim or a title block. */
  function countBreaks(body) {
    const tokens = /%[^\n]*|\\verb\*?([^A-Za-z\s*])[^\n]*?\1|\\(?:url|path|href)\s*\{[^{}\n]*\}|\\(begin|end)\s*\{([^{}]*)\}|\\[A-Za-z]+|\\[\s\S]|\$\$?/g;
    const rowOrMaths = new RegExp(ROW_ENVIRONMENT.source + "|\\{(?:math|displaymath|equation|alignat|flalign)\\*?\\}");
    let depth = 0;
    let dollar = false;
    let count = 0;
    for (let match = tokens.exec(body); match; match = tokens.exec(body)) {
      const [token, , side, name] = match;
      if (side === "begin" && /^(?:verbatim\*?|Verbatim|lstlisting|minted|comment)$/.test(name)) {
        const end = body.indexOf("\\end{" + name + "}", tokens.lastIndex);
        tokens.lastIndex = end === -1 ? body.length : end + name.length + 6;
      } else if (side) {
        if (rowOrMaths.test("\\begin{" + name + "}")) depth += side === "begin" ? 1 : -1;
      } else if (token === "\\title" || token === "\\author" || token === "\\date") {
        const open = body.indexOf("{", tokens.lastIndex);
        const close = open === -1 ? -1 : matchBrace(body, open);
        if (close !== -1) tokens.lastIndex = close + 1;
      } else if (token === "$" || token === "$$") dollar = !dollar;
      else if (token === "\\(" || token === "\\[") depth += 1;
      else if (token === "\\)" || token === "\\]") depth -= 1;
      else if (token === "\\newline" || (token === "\\\\" && depth === 0 && !dollar)) count += 1;
    }
    return count;
  }

  /** A line broken by hand is stored with its two words joined; the lines keep a space there. Run after every other mend. */
  function spaceAtBreaks(text) {
    const code = blankComments(text);
    const begin = /\\begin\s*\{document\}/.exec(code);
    const count = begin ? countBreaks(text.slice(begin.index)) : 0;
    if (count === 0 || OWN_GNEWLINE.test(code)) return { text: text, note: null };
    return { text: beforeDocument(text, BREAK_LINES), note: "Kept a space between words at " + plural(count, "line break", "line breaks") + ", so that a screen reader does not join them." };
  }

  /** The converter writes a line break typed in the title as \textbackslash, which prints. */
  function cleanTitle(text) {
    const code = blankComments(text);
    const match = /\\title\s*(?:\[[^\]]*\])?\s*\{/.exec(code);
    const open = match ? match.index + match[0].length - 1 : -1;
    const close = match ? matchBrace(code, open) : -1;
    if (close === -1) return { text: text, note: null };
    let count = 0;
    const inner = text.slice(open + 1, close).replace(/\\textbackslash(?![A-Za-z])(\{\})?[ \t]*/g, () => ((count += 1), ""));
    if (count === 0 || inner.trim() === "") return { text: text, note: null };
    return { text: text.slice(0, open + 1) + inner + text.slice(close), note: "Removed " + plural(count, "printed backslash", "printed backslashes") + " from the title, left by a line break typed into it." };
  }

  /** Environments in which a line holding only \\ is part of the layout. */
  const ROW_ENVIRONMENT = /\\(begin|end)\s*\{(?:tabular\*?|tabularx|longtable|array|aligned|align\*?|gathered|gather\*?|split|cases|[pbvBV]?matrix|multline\*?|eqnarray\*?|center|flushleft|flushright|verbatim)\}/g;

  /** A line holding only \\ straight after a closing $$ stops the build ("There's no line here to end"): the converter's blank line. */
  function dropBreakAfterDisplay(text) {
    const lines = text.split("\n");
    let dollars = 0;
    let depth = 0;
    let previous = "";
    const kept = blankComments(text)
      .split("\n")
      .reduce((out, line, i) => {
        if (line.trim() === "\\\\" && depth === 0 && dollars % 2 === 0 && /\$\$\s*$/.test(previous)) return out;
        previous = line;
        dollars += (line.replace(/\\./g, "").match(/\$\$/g) || []).length;
        for (const match of line.matchAll(ROW_ENVIRONMENT)) depth += match[1] === "begin" ? 1 : -1;
        return out.concat([lines[i]]);
      }, []);
    const count = lines.length - kept.length;
    if (count === 0) return { text: text, note: null };
    return { text: kept.join("\n"), note: "Removed " + plural(count, "stray line break", "stray line breaks") + " after displayed maths, which would have stopped the build." };
  }

  /** A numbered item that starts with a picture prints its number at the picture's foot, so it gets a first line of its own. */
  function raiseItemNumber(text) {
    const done = editCode(text, /(\\item\[[^\]\n]+\])[ \t]*(?=\n?[ \t]*\\begin\s*\{figure\})/g, (match, code) => match[1] + " \\mbox{}\\par\\nobreak" + (code[match.index + match[0].length] === "\n" ? "" : "\n"));
    if (done.count === 0) return { text: text, note: null };
    return { text: done.text, note: "Put " + plural(done.count, "question number above its picture", "question numbers above their pictures") + " instead of at the bottom." };
  }

  /** Width, height (pixels) and dots per inch (72 if unsaid; JFIF units 1 per inch, 2 per cm) of a PNG or JPEG, or null. */
  function imageSize(bytes) {
    if (!bytes || typeof bytes === "string" || bytes.length < 24) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const size = view.getUint32(0) === 0x89504e47 ? pngSize(view) : view.getUint16(0) === 0xffd8 ? jpegSize(view) : null;
    return size && size.width > 0 && size.height > 0 ? size : null;
  }

  function pngSize(view) {
    const size = { width: view.getUint32(16), height: view.getUint32(20), dpi: 72 };
    for (let at = 8; at + 17 <= view.byteLength; at += view.getUint32(at) + 12) {
      const type = view.getUint32(at + 4);
      if (type === 0x49444154) break;
      if (type === 0x70485973 && view.getUint8(at + 16) === 1 && view.getUint32(at + 8) > 0) size.dpi = view.getUint32(at + 8) * 0.0254;
    }
    return size;
  }

  function jpegSize(view) {
    let dpi = 72;
    for (let at = 2; at + 9 < view.byteLength; ) {
      if (view.getUint8(at) !== 0xff) break;
      const marker = view.getUint8(at + 1);
      if (marker >= 0xc0 && marker <= 0xcf && [0xc4, 0xc8, 0xcc].indexOf(marker) === -1) return { width: view.getUint16(at + 7), height: view.getUint16(at + 5), dpi: dpi };
      const length = marker === 0xff ? -1 : view.getUint16(at + 2); // a fill byte is skipped alone
      const jfif = marker === 0xe0 && length >= 14 && view.getUint32(at + 4) === 0x4a464946 && view.getUint16(at + 12) > 0 ? view.getUint8(at + 11) : 0;
      if (jfif === 1 || jfif === 2) dpi = view.getUint16(at + 12) * (jfif === 2 ? 2.54 : 1);
      at += 2 + length;
    }
    return null;
  }

  /** Asks \Needspace* (which measures the page) for the picture's height at the smaller of its max and own width, plus 80pt for label, caption and spacing; nothing if that is over a page. */
  const KEEP_PICTURE = [
    "\\providecommand{\\LatexPdfKeepPicture}[4]{\\begingroup\\dimen0=\\dimexpr#1\\textwidth\\relax\\ifdim\\dimen0>#2bp \\dimen0=#2bp \\fi",
    "  \\dimen0=\\dimexpr\\dimen0*#4/#3+80pt\\relax\\ifdim\\dimen0>\\textheight \\dimen0=0pt \\fi",
    "  \\edef\\next{\\endgroup\\noexpand\\Needspace*{\\the\\dimen0}}\\next}",
  ].join("\n");
  const HEADING =/^\s*\\(?:sub)*section\*?\s*[[{]/;

  /** A short plain line that only introduces what follows it, such as "GRAPH:". */
  function isLabel(line) {
    const rest = line.replace(/^\s*(?:\\item(?:\[[^\]]*\])?)?\s*/, "").trim();
    return rest.length <= 40 && /[A-Za-z]{3}/.test(rest) && !/[$\\&{}]/.test(rest);
  }

  /** The line above, past blank lines, \end{...} and empty \item[]. */
  function contentAbove(code, index) {
    let at = index - 1;
    while (at >= 0 && /^\s*(\\end\{[a-z]+\*?\}|\\item\[\])?\s*$/.test(code[at])) at -= 1;
    return at;
  }

  /** Where the label or heading of the figure on line index starts, or -1. */
  function labelAbove(code, index) {
    let at = contentAbove(code, index);
    if (at < 0) return -1;
    if (HEADING.test(code[at])) {
      while (contentAbove(code, at) >= 0 && HEADING.test(code[contentAbove(code, at)])) at = contentAbove(code, at);
      return at;
    }
    if (!isLabel(code[at])) return -1;
    // A line that starts its own paragraph, or follows $$ and reads as a new start (not a sentence carrying on); never a paragraph's last line.
    const above = at > 0 ? code[at - 1] : "";
    return /^\s*\\item/.test(code[at]) || above.trim() === "" || HEADING.test(above) || /^\s*\\(begin|end)\{[^}]*\}\s*$/.test(above) || (/\$\$\s*$/.test(above) && /^\s*[A-Z0-9(].*[^.,;\s]\s*$/.test(code[at])) ? at : -1;
  }

  /** A label or heading just before a pinned picture moves to the next page with it. Run after pinPictures. */
  function keepLabelWithPicture(text, files) {
    const lines = text.split("\n");
    const code = blankComments(text).split("\n");
    const inserts = [];
    code.forEach(function (line, i) {
      if (!/\\begin\s*\{figure\}\[H\]/.test(line)) return;
      const at = labelAbove(code, i);
      if (at < 0 || (at > 0 && code[at - 1].indexOf("\\LatexPdfKeepPicture{") !== -1)) return;
      let picture = null;
      for (let j = i; j < lines.length && !picture && !/\\end\{figure\}/.test(code[j]); j += 1) picture = readPicture(lines[j]);
      if (!picture || /(^|,)\s*(width|height|scale|max height)\s*=/.test(picture.options)) return;
      const max = /(^|,)\s*max width\s*=\s*([\d.]*)\s*\\textwidth/.exec(picture.options);
      const file = Object.keys(files).find((path) => /\.(png|jpe?g)$/i.test(path) && fileBase(path) === fileBase(picture.name));
      const size = max && file ? imageSize(files[file]) : null;
      if (!size) return;
      inserts.push({ at: at, line: "\\LatexPdfKeepPicture{" + (max[2] || "1") + "}{" + ((size.width * 72) / size.dpi).toFixed(2) + "}{" + size.width + "}{" + size.height + "}" });
    });
    if (inserts.length === 0) return { text: text, note: null };
    for (let k = inserts.length - 1; k >= 0; k -= 1) lines.splice(inserts[k].at, 0, inserts[k].line);
    let out = loadPackage(lines.join("\n"), "needspace");
    if (out.indexOf("\\providecommand{\\LatexPdfKeepPicture}") === -1) out = beforeDocument(out, KEEP_PICTURE);
    return { text: out, note: "Kept " + plural(inserts.length, "label or heading", "labels or headings") + " on the same page as the picture underneath." };
  }

  /** The LaTeX message of a tagged build that two roots with degrees in one display CAN stop. */
  const STACKED_ROOTS_ERROR = /delete an attribute reference/;
  const DISPLAY_MATHS = /(?<!\\)\$\$[\s\S]*?\$\$|(?<!\\)\\\[[\s\S]*?\\\]|\\begin\{(equation|align|gather|multline|displaymath)(\*?)\}[\s\S]*?\\end\{\1\2\}/g;

  /** Puts each root with a degree into \text{$...$} where one display holds two or more. Used only to retry a failed build. */
  function boxStackedRoots(text) {
    let boxed = 0;
    const done = editCode(text, DISPLAY_MATHS, function (match) {
      const display = text.slice(match.index, match.index + match[0].length);
      const roots = Array.from(blankComments(display).matchAll(/\\sqrt\s*\[[^\]]*\]\s*\{/g));
      if (roots.length < 2) return null;
      let out = "";
      let from = 0;
      for (const root of roots) {
        const close = matchBrace(display, root.index + root[0].length - 1);
        if (root.index < from || close === -1 || /\\text\{\$$/.test(display.slice(0, root.index))) continue;
        out += display.slice(from, root.index) + "\\text{$" + display.slice(root.index, close + 1) + "$}";
        from = close + 1;
        boxed += 1;
      }
      return from === 0 ? null : out + display.slice(from);
    });
    if (done.count === 0) return { text: text, note: null };
    return { text: loadPackage(done.text, "amsmath"), note: "Wrote " + plural(boxed, "root", "roots") + " in a slightly different way, because LaTeX could not tag two of them in one formula." };
  }

  // ── The maths font (8.17) ─────────────────────────────────────────────────

  const MATHS = /\$|\\\(|\\\[|\\ce\s*\{|\\begin\s*\{(?:math|displaymath|equation|align|alignat|flalign|gather|multline|eqnarray)\*?\}/;
  /** The package's default font has no shape for many symbols, so the font is named. */
  const MATHS_FONT = "\\usepackage{unicode-math}\n\\AtBeginDocument{\\setmathfont{NewCMMath-Regular.otf}}";
  /** Marks the package draws from the maths font, so in ordinary text they are lost unless put into maths (D-352). */
  const TEXT_MARKS = ["checkmark", "maltese"];
  /** The package stores a typed colon as the ratio sign (U+2236); this keeps a colon, with the same spacing. */
  const PLAIN_COLON = "\\AtBeginDocument{\\Umathcode\"3A=\"3 \"0 \"3A }";
  /** amssymb names the package leaves in the old fonts, stored as other characters even with it: the character each one is, put into maths so ordinary text keeps it (8.18b). */
  const OLD_SYMBOLS = Object.freeze(Object.fromEntries(
    ("square:□ blacksquare:■ centerdot:⋅ lozenge:◊ blacklozenge:⧫ circlearrowright:↻ circlearrowleft:↺ doteqdot:≑ varpropto:∝ smallsmile:⌣ smallfrown:⌢ " +
      "circledR:® circledS:Ⓢ lvertneqq:≨ gvertneqq:≩ nleqslant:≰ ngeqslant:≱ npreceq:⋠ nsucceq:⋡ nleqq:≰ ngeqq:≱ varsubsetneq:⊊ varsupsetneq:⊋ " +
      "nsubseteqq:⊈ nsupseteqq:⊉ varsubsetneqq:⫋ varsupsetneqq:⫌ nshortmid:∤ nshortparallel:∦ ntriangleleft:⋪ ntriangleright:⋫ shortmid:∣ shortparallel:∥ " +
      "thicksim:∼ thickapprox:≈ yen:¥ dashrightarrow:⇢ dashleftarrow:⇠ rhd:⊳ lhd:⊲ unrhd:⊵ unlhd:⊴ leadsto:⇝ Box:□ Diamond:◇ smallsetminus:∖")
      .split(" ")
      .map((pair) => pair.split(":")),
  ));
  /** A command the file defines itself. \providecommand is left out: it never replaces an existing one. */
  const OWN_DEFINITION = /\\(?:(?:re)?newcommand|[egx]?def|DeclareRobustCommand|DeclareMathOperator)\s*\*?\s*\{?\s*\\([A-Za-z]+)/g;

  /** With unicode-math, a Greek letter in a heading stops a hyperref build (unicode-math 532). Passed even when no hyperref is seen: a package or a .sty in the zip can load it. */
  const PSDEXTRA_LINE = "\\PassOptionsToPackage{psdextra}{hyperref}";
  const OWN_PSDEXTRA = /\\(?:usepackage|RequirePackage|PassOptionsToPackage)\s*[[{][^\\]*?\bpsdextra\b[^\\]*?[\]}]\s*\{[^}]*\bhyperref\b/;
  function passPsdextra(text) {
    const code = blankComments(text);
    const match = CLASS_PATTERN.exec(code);
    if (!match || OWN_PSDEXTRA.test(code)) return text;
    return text.slice(0, match.index) + (/[^\n]$/.test(text.slice(0, match.index)) ? "\n" : "") + PSDEXTRA_LINE + "\n" + text.slice(match.index);
  }

  /** Loads unicode-math in a file that holds maths: without it, symbols are stored as other characters and accents lose the equation. */
  function loadMathsFont(text) {
    const code = blankComments(text);
    const written = code.replace(/^.*\\(?:DeclareUnicodeCharacter|newunicodechar)\b.*$/gm, "").replace(/\\[\\$]/g, "");
    const begin = /\\begin\s*\{document\}/.exec(code);
    if (!begin || !MATHS.test(written) || hasPackage(code, "unicode-math") || hasPackage(code, "lua-unicode-math")) return { text: text, note: null };
    const negations = joinNegations(text);
    if (negations.left) return { text: text, note: "Left out the maths font package, because a \\not in this file would lose its line. Some symbols and accents may be read wrongly." };
    const uses = (name) => new RegExp("\\\\" + name + "(?![A-Za-z])").test(code);
    const own = Array.from(new Set(Array.from(code.slice(0, begin.index).matchAll(OWN_DEFINITION), (match) => match[1])));
    const lines = [MATHS_FONT, PLAIN_COLON];
    Object.keys(OLD_SYMBOLS)
      .filter(uses)
      .forEach((name) => lines.push("\\AtBeginDocument{\\def\\" + name + "{\\ensuremath{" + OLD_SYMBOLS[name] + "}}}"));
    TEXT_MARKS.filter((name) => uses(name) && !own.includes(name)).forEach((name) => lines.push("\\AtBeginDocument{\\let\\LatexPdfMaths" + name + "\\" + name + "\\def\\" + name + "{\\ensuremath{\\LatexPdfMaths" + name + "}}}"));
    if (hasPackage(code, "bm")) lines.push("\\AtBeginDocument{\\renewcommand{\\bm}[1]{\\symbfit{#1}}}");
    // The package redefines commands at \begin{document}; a copy taken before it loads puts the file's own back.
    const keep = own.map((name) => "\\ifdefined\\" + name + "\\NewCommandCopy\\LatexPdfKept" + name + "\\" + name + "\\fi");
    own.forEach((name) => lines.push("\\AtBeginDocument{\\ifdefined\\LatexPdfKept" + name + "\\RenewCommandCopy\\" + name + "\\LatexPdfKept" + name + "\\fi}"));
    return { text: passPsdextra(beforeDocument(negations.text, keep.concat(lines).join("\n"))), note: "Loaded a maths font package, so that screen readers get the right symbols, roots and accents." };
  }

  // With the package, a typed \not can lose its slash in what a screen reader gets (\not\to, \not\leqslant); the single character keeps it.
  const NEGATED = Object.freeze({
    "=": "≠", "<": "≮", ">": "≯", "\\equiv": "≢", "\\sim": "≁", "\\simeq": "≄", "\\approx": "≉", "\\cong": "≇", "\\in": "∉", "\\ni": "∌",
    "\\subset": "⊄", "\\supset": "⊅", "\\subseteq": "⊈", "\\supseteq": "⊉", "\\le": "≰", "\\leq": "≰", "\\leqslant": "≰", "\\ge": "≱", "\\geq": "≱", "\\geqslant": "≱",
    "\\to": "↛", "\\rightarrow": "↛", "\\leftarrow": "↚", "\\leftrightarrow": "↮", "\\Rightarrow": "⇏", "\\Leftarrow": "⇍", "\\Leftrightarrow": "⇎",
    "\\prec": "⊀", "\\succ": "⊁", "\\exists": "∄", "\\mid": "∤", "\\parallel": "∦", "\\vdash": "⊬", "\\models": "⊭",
  });
  const TYPED_NOT = /\\not(?![A-Za-z])\s*(?:\{\s*(\\[A-Za-z]+|[=<>])\s*\}|(\\[A-Za-z]+|[^\s\\{}]))?/g;

  function joinNegations(text) {
    let left = false; // one with no single character
    const done = editCode(text, TYPED_NOT, (match) => {
      const joined = NEGATED[match[1] || match[2]];
      if (!joined) left = true;
      return joined || null;
    });
    return { text: done.text, left: left };
  }

  // ── prepare ───────────────────────────────────────────────────────────────

  /**
   * Mends an unpacked tex.zip so it builds and can be tagged. Pure.
   *
   * @param {Object<string,(string|Uint8Array)>} files - path -> text or bytes
   * @param {{descriptions?:Object<string,string>, title?:string}} [options]
   *   descriptions: picture file name without folder or extension (the converter's "image-<hash>") -> alt text
   * @returns {{ok:boolean, mainPath:string|null, source:string, files:Object, notes:string[], undescribed:string[], reason:string|null}}
   */
  function prepare(files, options) {
    const opts = options || {};
    const result = { ok: false, mainPath: null, source: "", files: files || {}, notes: [], undescribed: [], reason: null };
    const mainPath = findMain(result.files);
    if (!mainPath) return Object.assign(result, { reason: REASON.NO_MAIN });
    result.mainPath = mainPath;
    let text = textOf(result.files[mainPath]);
    const eol = text.indexOf("\r\n") !== -1 ? "\r\n" : "\n";
    text = text.replace(/\r\n/g, "\n");
    result.source = text;

    const lines = text.split("\n");
    const placeholder = lines.some(function (line) {
      return /\\includegraphics/.test(codeOf(line)) && codeOf(line).indexOf(PLACEHOLDER_PICTURE) !== -1;
    });
    if (placeholder && !opts._measureOnlyAllowPlaceholders) return Object.assign(result, { reason: REASON.PICTURES_NOT_SENT });

    const steps = [dropInputEncoding(text)];
    steps.push(addUnicodeStub(steps[0].text));
    steps.push(addFullWidthTwins(steps[1].text));
    steps.push(flattenTitleMaths(steps[2].text));
    const titled = addTitle(steps[3].text, opts.title, mainPath);
    if (titled.missing) return Object.assign(result, { reason: REASON.NO_DOCUMENT });
    steps.push(titled);
    text = titled.text;

    const described = describePictures(text, opts.descriptions || {});
    if (described.failed) return Object.assign(result, { reason: REASON.NO_DRAFTS });
    text = described.text;
    result.undescribed = described.undescribed;

    // The label mend runs after the pin: it looks for [H].
    // loadCancel runs after the maths font, so its lines are not read as the file's own maths; spaceAtBreaks runs last (its block is the last one).
    for (const mend of [cleanTitle, pinPictures, dropCaptionColon, dropBreakAfterDisplay, raiseItemNumber, (source) => keepLabelWithPicture(source, result.files), loadMathsFont, loadCancel, spaceAtBreaks]) {
      const step = mend(text);
      text = step.text;
      steps.push(step);
    }

    result.notes = steps
      .map(function (step) {
        return step.note;
      })
      .filter(Boolean);
    if (described.added > 0) result.notes.push("Put your description into " + plural(described.added, "picture", "pictures") + ".");
    if (described.shared > 0) result.notes.push(plural(described.shared, "picture was", "pictures were") + " left as it was, because another picture is on the same line.");

    result.source = text.replace(/\n/g, eol);
    result.files = Object.assign({}, result.files);
    result.files[mainPath] = result.source;
    result.ok = true;
    return result;
  }

  /** Puts each description into its picture's empty alt, through the page's own alt builder. Never invents one. */
  function describePictures(text, descriptions) {
    const out = { text: text, undescribed: [], added: 0, shared: 0, failed: false };
    const lines = text.split("\n");
    for (let i = 0; i < lines.length; i += 1) {
      const picture = readPicture(lines[i]);
      if (!picture || !picture.altEmpty) continue;
      const key = fileBase(picture.name);
      const wanted = Object.prototype.hasOwnProperty.call(descriptions, key) ? String(descriptions[key]).trim() : "";
      if (wanted === "") {
        out.undescribed.push(picture.name);
        continue;
      }
      if (picture.count !== 1) {
        out.shared += 1;
        out.undescribed.push(picture.name);
        continue;
      }
      if (!drafts() || !drafts().altDraft) {
        out.failed = true;
        return out;
      }
      const draft = drafts().altDraft(lines[i], wanted);
      if (draft.status !== "line") {
        out.undescribed.push(picture.name);
        continue;
      }
      lines[i] = draft.line;
      out.added += 1;
    }
    out.text = lines.join("\n");
    return out;
  }

  // ── The tagging block ─────────────────────────────────────────────────────

  /**
   * Puts the tagging block first. The check's rule-1 edit is applied through the page's own fix applier when the service
   * offers one; since 4.35 it never does, so the module adds its own copy of the template's block. Nothing is added when
   * the source already has \DocumentMetadata.
   */
  function addTaggingBlock(source, findings) {
    if (/\\DocumentMetadata(?![A-Za-z])/.test(blankComments(source))) return { source: source, note: null };
    const edits = (Array.isArray(findings) ? findings : [])
      .filter(function (finding) {
        return finding && finding.rule === METADATA_RULE && finding.edit;
      })
      .map(function (finding) {
        return finding.edit;
      });
    if (edits.length > 0 && window.LatexPdfFixes) {
      const applied = window.LatexPdfFixes.applyEdits(source, edits);
      if (applied.applied.length > 0) return { source: applied.source, note: "Added the settings that make the PDF tagged." };
    }
    const eol = source.indexOf("\r\n") !== -1 ? "\r\n" : "\n";
    return { source: TAGGING_BLOCK.replace(/\n/g, eol) + eol + source, note: "Added the settings that make the PDF tagged." };
  }

  // ── buildFromTexZip ───────────────────────────────────────────────────────

  async function unpack(zipBlob) {
    const JSZipLib = window.JSZip; // resolved at call time, never captured
    if (!JSZipLib) return { failure: REASON.NO_JSZIP };
    let zip;
    try {
      zip = await JSZipLib.loadAsync(zipBlob);
    } catch (error) {
      logWarn("The zip could not be read", error);
      return { failure: REASON.BAD_ZIP };
    }
    const files = {};
    const names = Object.keys(zip.files).filter(function (name) {
      return !zip.files[name].dir;
    });
    for (const name of names) {
      if (name.startsWith("/") || name.split("/").indexOf("..") !== -1) return { failure: REASON.UNSAFE_PATH };
      files[name] = await zip.files[name].async(TEXT_EXTENSION.test(name) ? "string" : "uint8array");
    }
    return { files: files };
  }

  /** The files to send, as paths under the main file's folder (where \graphicspath looks), in base64. */
  function sendableFiles(prepared) {
    const folder = prepared.mainPath.indexOf("/") === -1 ? "" : prepared.mainPath.slice(0, prepared.mainPath.lastIndexOf("/") + 1);
    const utils = window.LatexPdfUtils;
    const all = {};
    const textOnly = {};
    Object.keys(prepared.files).forEach(function (path) {
      if (path === prepared.mainPath || !path.startsWith(folder)) return;
      const value = prepared.files[path];
      const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value;
      const encoded = utils.bytesToBase64(bytes);
      all[path.slice(folder.length)] = encoded;
      if (TEXT_EXTENSION.test(path)) textOnly[path.slice(folder.length)] = encoded;
    });
    return { all: all, textOnly: textOnly };
  }

  /**
   * A tex.zip to a PDF. Order: unpack, prepare, POST /check, add the tagging block, build (the page's own route:
   * buildWithRetry, which runs a job and falls back to /build).
   *
   * @param {Blob|ArrayBuffer|Uint8Array} zipBlob
   * @param {{descriptions?:Object<string,string>, title?:string, hooks?:Object}} [options] hooks go to buildWithRetry
   * @returns {Promise<{ok:boolean, pdf:Object|null, validation:Object|null, notes:string[], undescribed:string[], reason:string|null}>}
   */
  async function buildFromTexZip(zipBlob, options) {
    const opts = options || {};
    const fail = function (reason, extra) {
      return Object.assign({ ok: false, pdf: null, validation: null, notes: [], undescribed: [], reason: reason }, extra || {});
    };
    const unpacked = await unpack(zipBlob);
    if (unpacked.failure) return fail(unpacked.failure);
    const prepared = prepare(unpacked.files, opts);
    if (!prepared.ok) return fail(prepared.reason, { notes: prepared.notes, undescribed: prepared.undescribed });

    const api = window.LatexPdfApi;
    const send = sendableFiles(prepared);
    const checked = await api.checkWithFiles(prepared.source, send.textOnly);
    if (!checked.ok) return fail(REASON.CHECK_FAILED, { notes: prepared.notes, undescribed: prepared.undescribed, failure: checked.failure, status: checked.status });

    const tagged = addTaggingBlock(prepared.source, checked.body && checked.body.findings);
    const notes = prepared.notes.concat(tagged.note ? [tagged.note] : []);
    const hooks = opts.hooks || {};
    let outcome = await api.buildWithRetry(tagged.source, send.all, hooks);
    let built = outcome.result;
    // One retry, only for the root fault: boxing is not applied otherwise, since not every such display stops.
    const cancelled = outcome.stopped || built.failure === "cancelled" || Boolean(hooks.shouldStop && hooks.shouldStop());
    const boxed = !built.ok && !cancelled && STACKED_ROOTS_ERROR.test(JSON.stringify((built.body && built.body.error) || "")) ? boxStackedRoots(tagged.source) : null;
    if (boxed && boxed.note) {
      notes.push(boxed.note);
      outcome = await api.buildWithRetry(boxed.text, send.all, hooks);
      built = outcome.result;
    }
    if (!built.ok || !built.body) {
      return fail(REASON.BUILD_FAILED, { notes: notes, undescribed: prepared.undescribed, failure: built.failure, status: built.status, error: built.body && built.body.error, outcome: outcome });
    }
    logInfo("Built " + prepared.mainPath);
    return { ok: true, pdf: built.body.pdf || null, validation: built.body.validation || null, notes: notes, undescribed: prepared.undescribed, reason: null, findings: built.body.findings || [] };
  }

  logDebug("TexZip loaded");

  return {
    REASON: REASON,
    TAGGING_BLOCK: TAGGING_BLOCK,
    prepare: prepare,
    addTaggingBlock: addTaggingBlock,
    boxStackedRoots: boxStackedRoots,
    buildFromTexZip: buildFromTexZip,
  };
})();
