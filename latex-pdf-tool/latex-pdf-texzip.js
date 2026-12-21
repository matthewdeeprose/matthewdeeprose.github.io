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
    return { count: count, name: nameMatch[1].trim(), altEmpty: altText === null || altText === "" };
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
    const outcome = await api.buildWithRetry(tagged.source, send.all, opts.hooks || {});
    const built = outcome.result;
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
    buildFromTexZip: buildFromTexZip,
  };
})();
