/**
 * ═══════════════════════════════════════════════════════════════════════════
 * LaTeX PDF tool: "Build tagged PDF" (roadmap 2.13, D-374)
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * A file with no \DocumentMetadata line gives a PDF with no tags. The page adds
 * that line, in the copy it sends, on ONE line joined to the person's first
 * line, so no line number moves. The person's own text is never changed.
 *
 * NOT ADDED when the file already has the line (tagging on or off: the person
 * has decided), when it is beamer slides (the converter writes its own), or when
 * the main file has no \documentclass of its own (a wrapper that \input s a
 * file holding it).
 *
 * THE CHECK IS SENT THE SAME COPY, so a ready-made change that needs the line is
 * offered. Line numbers do not move. A finding on line 1 is the one exception:
 * its change would hold the added block, so the page also checks the person's
 * own file and takes line 1's change from that reply.
 *
 * The language in the line is the file's own (babel, polyglossia or a class
 * option), else en-GB, and the person can change it in step 4.
 *
 * ANNOUNCEMENTS. Nothing here speaks. The button's name changes only when the
 * page is drawn again, never while it has focus, and is not spoken.
 *
 * Architecture: IIFE with a window global, no import/export. Load it before
 * latex-pdf-ui.js. latex-pdf-ui.js calls init(context) once.
 * ═══════════════════════════════════════════════════════════════════════════
 */

window.LatexPdfTaggingUI = (function () {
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
    if (shouldLog(LOG_LEVELS.ERROR)) console.error("[LatexPdfTaggingUI]", message, ...args);
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) console.warn("[LatexPdfTaggingUI]", message, ...args);
  }
  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) console.log("[LatexPdfTaggingUI]", message, ...args);
  }
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) console.log("[LatexPdfTaggingUI]", message, ...args);
  }

  // ── Constants ─────────────────────────────────────────────────────────────
  const DEFAULT_LANGUAGE = "en-GB";
  const BOM = "﻿";
  const BUTTON_TAGGED = "Build tagged PDF";
  const BUTTON_PLAIN = "Build PDF";
  const METADATA_RULE = 1;

  /** Why the line is or is not added. */
  const WHY = Object.freeze({ ADD: "add", HAS_LINE: "has-line", BEAMER: "beamer", WRAPPER: "wrapper" });

  const IDS = Object.freeze({
    BLOCK: "latex-pdf-tagline",
    ADDED: "latex-pdf-tagline-added",
    NOT_ADDED: "latex-pdf-tagline-wrapper",
    LANGUAGE_LINE: "latex-pdf-lang-line",
    CHOOSER: "latex-pdf-lang-row",
    SELECT: "latex-pdf-lang",
  });

  // What babel, polyglossia and class options call each language (the names convert-slides.mjs knows).
  const LANGUAGE_NAMES = Object.freeze({
    english: "en-GB",
    british: "en-GB",
    ukenglish: "en-GB",
    american: "en-US",
    usenglish: "en-US",
    australian: "en-AU",
    canadian: "en-CA",
    german: "de-DE",
    ngerman: "de-DE",
    germanb: "de-DE",
    austrian: "de-AT",
    naustrian: "de-AT",
    swissgerman: "de-CH",
    nswissgerman: "de-CH",
    french: "fr-FR",
    francais: "fr-FR",
    spanish: "es-ES",
    italian: "it-IT",
    dutch: "nl-NL",
    portuguese: "pt-PT",
    brazilian: "pt-BR",
    brazil: "pt-BR",
    swedish: "sv-SE",
    danish: "da-DK",
    finnish: "fi-FI",
    polish: "pl-PL",
    russian: "ru-RU",
    greek: "el-GR",
    welsh: "cy-GB",
  });

  // polyglossia writes English variants as options of \setmainlanguage{english}.
  const POLYGLOSSIA_VARIANTS = Object.freeze({
    british: "en-GB",
    uk: "en-GB",
    american: "en-US",
    us: "en-US",
    usmax: "en-US",
    australian: "en-AU",
    canadian: "en-CA",
  });

  // ── Reading the source (pure) ─────────────────────────────────────────────
  /** The source with its comments taken off, line for line. An escaped % stays, and so does every line ending. */
  function code(text) {
    // [line, ending, line, ...]: a "\r" left on a line would stop the pattern from matching (2.20).
    return String(text)
      .split(/(\r\n|\r|\n)/)
      .map(function (part, i) {
        return i % 2 ? part : part.replace(/(^|[^\\])(\\\\)*%.*$/, "$1$2");
      })
      .join("");
  }

  function documentClassOf(text) {
    const match = /\\documentclass(?![A-Za-z@])\s*(?:\[([^\]]*)\])?\s*\{([^}]*)\}/.exec(code(text));
    return match ? { options: match[1] || "", name: match[2].trim() } : null;
  }

  /** Why the line would or would not be added to this source. */
  function decide(text) {
    if (window.LatexPdfUtils.findMetadata(text)) return WHY.HAS_LINE;
    const found = documentClassOf(text);
    if (!found) return WHY.WRAPPER;
    return found.name === "beamer" ? WHY.BEAMER : WHY.ADD;
  }

  function block(language) {
    return "\\DocumentMetadata{lang=" + (language || DEFAULT_LANGUAGE) + ",pdfstandard=ua-2,tagging=on,tagging-setup={math/setup={mathml-SE,mathml-AF},title=H1},check-tagging-status}";
  }

  /** The block joined to the first line, after a byte-order mark. Nothing else moves. */
  function join(text, language) {
    const source = String(text);
    return source.startsWith(BOM) ? BOM + block(language) + source.slice(1) : block(language) + source;
  }

  function options(list) {
    return String(list)
      .split(",")
      .map(function (item) {
        return item.trim().toLowerCase();
      })
      .filter(Boolean);
  }

  /** babel: main=x wins, else the last language option of \usepackage[...]{babel}, else the last of the class options. */
  function babelNames(source) {
    let names = [];
    const pattern = /\\usepackage\s*(?:\[([^\]]*)\])?\s*\{([^}]*)\}/g;
    let match;
    let loaded = false;
    while ((match = pattern.exec(source)) !== null) {
      if (options(match[2]).indexOf("babel") === -1) continue;
      loaded = true;
      names = names.concat(options(match[1] || ""));
    }
    return { loaded: loaded, names: names };
  }

  function lastKnown(names) {
    for (let i = names.length - 1; i >= 0; i -= 1) {
      if (LANGUAGE_NAMES[names[i]]) return names[i];
    }
    return null;
  }

  /**
   * The file's main language.
   * @returns {{tag:string, from:"file"|"unknown"|"none"}} unknown: the file names a language this list has not got.
   */
  function detectLanguage(text) {
    const source = code(text);
    const poly = /\\set(?:main|default)language\s*(?:\[([^\]]*)\])?\s*\{([^}]*)\}/.exec(source);
    if (poly) {
      const name = poly[2].trim().toLowerCase();
      const variant = /variant\s*=\s*([a-z]+)/i.exec(poly[1] || "");
      const tag = (name === "english" && variant && POLYGLOSSIA_VARIANTS[variant[1].toLowerCase()]) || (name === "english" ? "en-US" : LANGUAGE_NAMES[name]);
      return tag ? { tag: tag, from: "file" } : { tag: DEFAULT_LANGUAGE, from: "unknown" };
    }
    const babel = babelNames(source);
    const main = babel.names
      .map(function (item) {
        const found = /^main\s*=\s*(.+)$/.exec(item);
        return found ? found[1].trim() : null;
      })
      .filter(Boolean)
      .pop();
    const found = documentClassOf(text);
    const named = main || lastKnown(babel.names) || lastKnown(found ? options(found.options) : []);
    if (named && LANGUAGE_NAMES[named]) return { tag: LANGUAGE_NAMES[named], from: "file" };
    if (babel.loaded && (main || babel.names.some(function (n) { return n.indexOf("=") === -1; }))) return { tag: DEFAULT_LANGUAGE, from: "unknown" };
    return { tag: DEFAULT_LANGUAGE, from: "none" };
  }

  /**
   * The copy to send, with the line when it is wanted.
   * @returns {{source:string, added:boolean, why:string, language:string}}
   */
  function addLine(text, choice) {
    const why = decide(text);
    const language = choice || detectLanguage(text).tag;
    if (why !== WHY.ADD) return { source: String(text), added: false, why: why, language: language };
    return { source: join(text, language), added: true, why: why, language: language };
  }

  /** "paper.tex" gives "paper-tagged.tex". */
  function taggedTexName(texName) {
    const last = String(texName || "").split(/[\\/]/).pop();
    return (last.replace(/\.tex$/i, "") || "document") + "-tagged.tex";
  }

  /**
   * The check of the copy the build would get.
   *
   * @param {string} text - the person's source
   * @param {string|null} choice - the language they chose, or null
   * @param {function(string):Promise<object>} send - one check of a source (with whatever files go with it)
   */
  async function check(text, choice, send) {
    const copy = addLine(text, choice);
    const result = await send(copy.source);
    if (!copy.added || !result.ok || !result.body) return result;
    const body = result.body;
    // The line is being added, so a finding that it is missing is not a thing for the person to fix.
    body.findings = (body.findings || []).filter(function (f) {
      return f.rule !== METADATA_RULE || Boolean(f.file);
    });
    const onFirst = function (f) {
      return !f.file && Boolean(f.edit) && f.edit.line === 1;
    };
    const mine = body.findings.filter(function (f) {
      return !f.file && (f.line === 1 || onFirst(f));
    });
    if (mine.length === 0) return result;
    const own = await send(String(text));
    mine.forEach(function (f) {
      const same = own.ok && own.body ? (own.body.findings || []).filter(function (o) { return !o.file && o.rule === f.rule && o.line === f.line; })[0] : null;
      if (same && same.edit) f.edit = same.edit;
      else delete f.edit;
    });
    return result;
  }

  // ── Step 4 ────────────────────────────────────────────────────────────────
  let ctx = null;
  let pendingName = ""; // a new name waiting for the button to lose focus

  function byId(id) {
    return document.getElementById(id);
  }

  function init(context) {
    ctx = context;
    if (window.LatexPdfTitleUI) window.LatexPdfTitleUI.init(context); // 2.19: the title box uses the same state and changed()
    const select = byId(IDS.SELECT);
    if (select && !select.dataset.taggingWired) {
      select.dataset.taggingWired = "true";
      select.addEventListener("change", onLanguage);
    }
    const button = byId(ctx.IDS.BUILD_BTN);
    if (button && !button.dataset.taggingWired) {
      button.dataset.taggingWired = "true";
      button.addEventListener("blur", function () {
        if (pendingName) button.textContent = pendingName;
        pendingName = "";
      });
    }
  }

  function onLanguage() {
    const select = byId(IDS.SELECT);
    if (!select || !ctx.state.tex) return;
    ctx.state.lang = select.value;
    render();
    ctx.changed();
  }

  /** Whether the copy the next press builds from will be tagged. */
  function willBeTagged() {
    if (!ctx || !ctx.state.tex || ctx.state.beamer) return false;
    return window.LatexPdfUtils.tagsSwitchedOn(ctx.sourceToBuild());
  }

  /** The main button's name, as it is at this moment. */
  function buttonName() {
    return willBeTagged() ? BUTTON_TAGGED : BUTTON_PLAIN;
  }

  function nameOfLanguage(select, tag) {
    const option = Array.prototype.filter.call(select.options, function (o) {
      return o.value === tag;
    })[0];
    return option ? option.textContent.trim() : tag;
  }

  /** The line under the words: which language goes in, and where it came from. */
  function languageWords(select, found, choice) {
    if (choice) return "Language: " + nameOfLanguage(select, choice) + " (your choice).";
    const name = nameOfLanguage(select, found.tag);
    if (found.from === "file") return "Language: " + name + " (from your file).";
    if (found.from === "unknown") return "Language: " + name + ". The page does not know the language your file names.";
    return "Language: " + name + ". Your file does not say.";
  }

  function renderButton() {
    const button = byId(ctx.IDS.BUILD_BTN);
    if (!button) return;
    const name = buttonName();
    if (button.textContent.trim() === name) {
      pendingName = "";
      return;
    }
    // A name never changes under a person's focus.
    if (document.activeElement === button) pendingName = name;
    else button.textContent = name;
  }

  /** Draws the step 4 words, the language and the button's name from the state now. */
  function render() {
    if (!ctx) return;
    const block = byId(IDS.BLOCK);
    const tex = ctx.state.tex;
    renderButton();
    if (!block) return;
    const why = tex ? decide(tex.text) : null;
    const added = why === WHY.ADD;
    // A wrapper whose other file has the line builds tagged, and is told nothing; so is a file with no line of any kind.
    const wrapper = why === WHY.WRAPPER && /\\(?:input|include)\b/.test(code(tex.text));
    block.hidden = !added && !wrapper;
    const addedPart = byId(IDS.ADDED);
    const wrapperPart = byId(IDS.NOT_ADDED);
    const chooser = byId(IDS.CHOOSER);
    if (addedPart) addedPart.hidden = !added;
    if (wrapperPart) wrapperPart.hidden = !wrapper;
    if (chooser) chooser.hidden = !added;
    const line = byId(IDS.LANGUAGE_LINE);
    const select = byId(IDS.SELECT);
    if (line) line.hidden = !added;
    if (!added || !select || !line) return;
    const found = detectLanguage(tex.text);
    const value = ctx.state.lang || found.tag;
    if (select.value !== value) select.value = value;
    const words = languageWords(select, found, ctx.state.lang);
    if (line.textContent !== words) line.textContent = words;
  }

  // ── Words and the .tex download ───────────────────────────────────────────
  /** One fact on a line: a library icon, then its words, the first of them in bold when given. */
  function factLine(icon, bold, rest) {
    const parts = [ctx.el("span", { "aria-hidden": "true", "data-icon": icon }), " "];
    if (bold) parts.push(ctx.el("strong", { text: bold }));
    if (rest) parts.push(rest);
    return ctx.el("li", {}, parts);
  }

  let noteDrawn = ""; // what the note holds now, so an unchanged one is left alone

  /**
   * The note under the download (4.28, as a list since 2.18): what the copy holds, one fact a line. After "Build without
   * tags" the PDF on screen was built with tagging off, so the note does not say it was built from this copy.
   */
  function renderCopyNote(copy, untagged) {
    const note = byId(ctx.IDS.ALT_COPY_NOTE);
    if (!note) return;
    const fixCount = copy.fixes ? copy.fixes.applied.length : 0;
    const signature = JSON.stringify([untagged, copy.added, copy.altCount, fixCount, Boolean(copy.title)]);
    if (signature === noteDrawn && note.children.length) return;
    noteDrawn = signature;

    const holds = [];
    if (copy.added) holds.push(factLine("tag", "", "the line that switches tagging on"));
    if (copy.title) holds.push(factLine("pencil", "", "the title you typed")); // 2.19
    if (copy.altCount > 0) holds.push(factLine("image", "", "alt text for " + ctx.plural(copy.altCount, "picture", "pictures")));
    if (fixCount > 0) holds.push(factLine("wrench", "", ctx.plural(fixCount, "automatic fix", "automatic fixes")));

    const lead = untagged ? "The .tex to download is a copy of your file." : "Your PDF was built from a copy of your file.";
    const after = [];
    if (untagged) after.push(factLine("warning", "", "The PDF you just built has tagging off."));
    else if (copy.added) after.push(factLine("download", "", "The .tex to download is that copy."));
    after.push(factLine("check", "", "Your own file was not changed."));
    if (copy.altCount > 0) after.push(factLine("infoCircle", "", "To keep your alt text for another day, keep the .tex."));

    note.replaceChildren(
      ctx.el("p", {}, [ctx.el("strong", { text: lead }), " The copy holds:"]),
      ctx.el("ul", { class: "latex-pdf-needs-list", role: "list" }, holds),
      ctx.el("ul", { class: "latex-pdf-needs-list", role: "list" }, after),
    );
    if (window.IconLibrary && typeof window.IconLibrary.populateIcons === "function") window.IconLibrary.populateIcons(note);
  }

  /** The offer beside the PDF download: the copy the build used, when it holds something the person's file does not (D-60). */
  function renderAltCopy() {
    const state = ctx.state;
    const copy = state.builtCopy;
    const has = Boolean(copy) && (copy.applied.length > 0 || copy.added) && Boolean(state.tex) && Boolean(window.LatexPdfDrafts);
    ctx.show(ctx.IDS.ALT_COPY, has);
    ctx.show(ctx.IDS.DOWNLOAD_TEX_BTN, has);
    if (!has) return;
    renderCopyNote(copy, state.builtUntagged && copy.added);
    const label = byId(ctx.IDS.DOWNLOAD_TEX_LABEL);
    if (label) label.textContent = copy.altCount > 0 ? "Download the .tex with your alt text" : "Download the .tex";
  }

  function downloadTex() {
    const state = ctx.state;
    const copy = state.builtCopy;
    if (!copy || !(copy.applied.length || copy.added) || !state.tex || !window.LatexPdfDrafts) return;
    const hasFixes = copy.fixes && copy.fixes.applied.length > 0 && window.LatexPdfFixes;
    let name = window.LatexPdfDrafts.correctedTexName(state.tex.name);
    if (hasFixes) name = window.LatexPdfFixes.fixedTexName(state.tex.name);
    else if (!copy.altCount) name = taggedTexName(state.tex.name);
    ctx.saveBlob(new Blob([copy.source], { type: "text/plain;charset=utf-8" }), name);
  }

  logDebug("Tagging loaded");

  return {
    WHY: WHY,
    decide: decide,
    addLine: addLine,
    block: block,
    detectLanguage: detectLanguage,
    documentClassOf: documentClassOf,
    taggedTexName: taggedTexName,
    check: check,
    init: init,
    render: render,
    buttonName: buttonName,
    willBeTagged: willBeTagged,
    renderAltCopy: renderAltCopy,
    downloadTex: downloadTex,
  };
})();
