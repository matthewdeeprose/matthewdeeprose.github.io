/**
 * ═══════════════════════════════════════════════════════════════════════════
 * LaTeX PDF tool: the bibliography panel (roadmap 5.4b, D-121)
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Asks for the files a paper's bibliography needs, sends them with the build and
 * says what BibTeX did. It follows the pictures step: a card for each file, a chip
 * (a word and an icon), and a compact chooser whose visible label names the file.
 *
 *   - one card for each .bib the source names (from /check's `bibliography` list);
 *   - a .bbl is offered as the alternative: "or the .bbl your editor made";
 *   - a .bst is NOT asked for (a standard style is always listed by /check and needs
 *     no file); a custom style can be added in a closed fold-away;
 *   - an \addbibresource that needs Biber gets a plain paragraph, not a toast. The
 *     service cannot run Biber.
 *
 * ANNOUNCEMENTS. This file announces a file being added or replaced, once, through
 * the shared announcer. It never announces a check or a build: latex-pdf-ui.js owns
 * those, and asks this file for a sentence (needsSentence, resultSentence) to add to
 * its one announcement. A refusal goes through notifyWarning with { duration: 0 },
 * which announces itself and stays on screen, so it is NOT announced again here.
 * Nothing here is a live region. A file that is not UTF-8 is refused at the page,
 * because the service would refuse it (5.4a, Finding 4) and the fix is in the editor.
 *
 * FOCUS. A card is drawn again when a file is added; focus goes back to that card's
 * chooser, which stays where it was and becomes "Replace".
 *
 * Architecture: IIFE with a window global, no import/export.
 * ═══════════════════════════════════════════════════════════════════════════
 */

window.LatexPdfBibUI = (function () {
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
    if (shouldLog(LOG_LEVELS.ERROR)) console.error("[LatexPdfBibUI]", message, ...args);
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) console.warn("[LatexPdfBibUI]", message, ...args);
  }
  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) console.log("[LatexPdfBibUI]", message, ...args);
  }
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) console.log("[LatexPdfBibUI]", message, ...args);
  }

  const IDS = Object.freeze({
    SECTION: "latex-pdf-bib",
    HEADING: "latex-pdf-bib-heading",
    INTRO: "latex-pdf-bib-intro",
    LIST: "latex-pdf-bib-list",
    BBL: "latex-pdf-bib-bbl",
    STYLE: "latex-pdf-bib-style",
    BIBER: "latex-pdf-bib-biber",
    UNRESOLVED: "latex-pdf-bib-unresolved",
    RESULT: "latex-pdf-bib-result",
  });

  // What /check's `bibliography` list calls each kind of entry, and the notes it attaches (API.md).
  const KIND = Object.freeze({ BIB: "bib", BST: "bst", RESOURCE: "resource" });
  const NOTE = Object.freeze({ BIBER: "needs Biber" });

  const EXT = Object.freeze({ BIB: ".bib", BBL: ".bbl", BST: ".bst" });
  const BBL_SEND_NAME = "bibliography.bbl"; // the service reads any name; this one always passes its path rules
  const FILE_ACCEPT = Object.freeze({ bib: ".bib", bbl: ".bbl", bst: ".bst" });

  const state = {
    entries: [], // one for each distinct .bib to ask for: { line, target, file }
    styles: [], // one for each distinct .bst the source names: { line, target, file }
    biberResources: [], // \addbibresource entries that need Biber
    unresolved: [], // entries the checker could not work out
    uploads: {}, // path -> { name, bytes }: what the person chose for each .bib or .bst
    bbl: null, // { name, bytes } or null
    onChange: null, // called after a file is added, so the page redraws limits and the stale line
  };

  // ── Small helpers ─────────────────────────────────────────────────────────
  function byId(id) {
    return document.getElementById(id);
  }

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (key) {
      if (key === "text") node.textContent = attrs[key];
      else if (key === "class") node.className = attrs[key];
      else node.setAttribute(key, attrs[key]);
    });
    (children || []).forEach(function (child) {
      if (child) node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
    });
    return node;
  }

  function iconSpan(name) {
    const span = el("span", { "aria-hidden": "true" });
    if (typeof window.getIcon === "function") span.innerHTML = window.getIcon(name);
    return span;
  }

  function show(id, visible) {
    const node = byId(id);
    if (node) node.hidden = !visible;
  }

  function clear(id) {
    const node = byId(id);
    if (node) node.replaceChildren();
    return node;
  }

  function say(message) {
    const announcer = window.accessibilityHelpers;
    if (announcer && typeof announcer.announce === "function") announcer.announce(message, "polite");
  }

  function toastWarning(message) {
    if (typeof window.notifyWarning === "function") return window.notifyWarning(message, { duration: 0 });
    logWarn(message);
    return null;
  }

  function plural(n, one, many) {
    return n + " " + (n === 1 ? one : many);
  }

  function utils() {
    return window.LatexPdfUtils;
  }

  function endsWith(name, extension) {
    return String(name).toLowerCase().endsWith(extension);
  }

  function isUtf8(bytes) {
    try {
      new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      return true;
    } catch (error) {
      return false;
    }
  }

  function distinctByFile(list) {
    const seen = {};
    return list.filter(function (entry) {
      if (seen[entry.file]) return false;
      seen[entry.file] = true;
      return true;
    });
  }

  // ── What /check said ──────────────────────────────────────────────────────
  /** A resolvable \bibliography name, or an \addbibresource that BibTeX reads, is a .bib to ask for. */
  function isBibToAskFor(entry) {
    if (!entry.resolvable) return false;
    if (entry.kind === KIND.BIB) return true;
    return entry.kind === KIND.RESOURCE && entry.note !== NOTE.BIBER;
  }

  /**
   * Reads the `bibliography` list of a /check body and draws the panel. Files the person chose earlier
   * are kept (a re-check of the same file keeps them); clearFiles() drops them.
   */
  function setCheck(body) {
    const list = (body && body.bibliography) || [];
    state.entries = distinctByFile(list.filter(isBibToAskFor));
    state.styles = distinctByFile(list.filter(function (e) { return e.kind === KIND.BST && e.resolvable; }));
    state.biberResources = list.filter(function (e) { return e.kind === KIND.RESOURCE && e.note === NOTE.BIBER; });
    state.unresolved = list.filter(function (e) { return !e.resolvable; });
    takeFromZip();
    render();
  }

  /**
   * B2c2: the paper's ZIP offers its .bib, .bst and .bbl files, and each takes the place of one the person would have added:
   * a .bib or .bst whose path is the one the paper names (or the only file of that name), and a .bbl made for the main file
   * when the ZIP holds none of the .bib files the paper names. A file the person added is never replaced.
   */
  function takeFromZip() {
    const project = window.LatexPdfProjectUI;
    if (!project || !project.hasZip()) return;
    const offered = project.bibliographyFiles();
    let supplied = 0;
    state.entries.concat(state.styles).forEach(function (entry) {
      if (state.uploads[entry.file]) return;
      const exact = offered.filter(function (o) { return o.path === entry.file; });
      const sameName = offered.filter(function (o) { return o.name === String(entry.file).split("/").pop(); });
      const hit = exact[0] || (sameName.length === 1 ? sameName[0] : null);
      if (!hit) return;
      state.uploads[entry.file] = { name: hit.name, bytes: hit.bytes, from: hit.from };
      if (state.entries.indexOf(entry) !== -1) supplied += 1;
    });
    if (state.bbl || supplied > 0 || state.entries.length === 0) return;
    const mainBase = String(project.mainName()).replace(/\.tex$/i, "") + EXT.BBL; // paths in the ZIP store are relative to the main file's folder
    const bbl = offered.filter(function (o) { return o.path === mainBase; })[0];
    if (bbl) state.bbl = { name: bbl.name, bytes: bbl.bytes, from: bbl.from };
  }

  /** Forgets what /check said (a new file is being checked). The files the person chose stay. */
  function reset() {
    state.entries = [];
    state.styles = [];
    state.biberResources = [];
    state.unresolved = [];
    show(IDS.SECTION, false);
  }

  /** Forgets the files too: a different .tex file, or Start again. */
  function clearFiles() {
    state.uploads = {};
    state.bbl = null;
  }

  function hasBibliography() {
    return state.entries.length + state.styles.length + state.biberResources.length + state.unresolved.length > 0;
  }

  function needsBiber() {
    return state.biberResources.length > 0 && !state.bbl;
  }

  function addedCount() {
    return state.entries.filter(function (e) { return state.uploads[e.file]; }).length;
  }

  /** How many .bib files are still to add. A .bbl covers them all, so it counts as none. */
  function missingCount() {
    if (state.bbl) return 0;
    return state.entries.length - addedCount();
  }

  /** What a build would send: each file the source names, and the .bbl. [{ path, bytes }] with bytes a Uint8Array. */
  function sendFiles() {
    const out = [];
    state.entries.concat(state.styles).forEach(function (entry) {
      if (state.uploads[entry.file]) out.push({ path: entry.file, bytes: state.uploads[entry.file].bytes });
    });
    if (state.bbl) out.push({ path: BBL_SEND_NAME, bytes: state.bbl.bytes });
    return out;
  }

  // ── The panel ─────────────────────────────────────────────────────────────
  function chipFor(added) {
    return added ? { label: "Added", icon: "checkCircle", done: true } : { label: "Needs its file", icon: "upload", done: false };
  }

  function chipNode(chip) {
    return el("span", { class: "latex-pdf-chip " + (chip.done ? "latex-pdf-chip-done" : "latex-pdf-chip-todo") }, [iconSpan(chip.icon), chip.label]);
  }

  /** A compact chooser whose visible label names the file it wants. The native input is hidden, as on a picture card. */
  function chooser(id, labelText, accept, describedBy, onFile) {
    const input = el("input", { type: "file", id: id, class: "visually-hidden", accept: accept, "aria-describedby": describedBy });
    input.addEventListener("change", function () {
      const file = input.files && input.files[0];
      if (!file) return;
      onFile(file, input);
    });
    const label = el("label", { for: id, class: "latex-pdf-upload-label" }, [iconSpan("fileUpload"), el("span", { class: "latex-pdf-upload-text", text: labelText })]);
    return el("div", { class: "latex-pdf-upload-area latex-pdf-upload-compact" }, [label, input]);
  }

  function addedLine(upload, sentAs) {
    const sent = sentAs && sentAs !== upload.name ? ", sent as " + sentAs : "";
    const from = upload.from ? ", from " + upload.from : ""; // a file the paper's ZIP supplied (B2c2)
    return el("p", { class: "latex-pdf-help" }, [el("strong", { text: upload.name }), ", " + utils().formatBytes(upload.bytes.length) + sent + from]);
  }

  function renderCard(entry, index) {
    const upload = state.uploads[entry.file];
    const headId = "latex-pdf-bib-head-" + index;
    const card = el("li", { class: "latex-pdf-ref latex-pdf-card", id: "latex-pdf-bib-card-" + index });
    const head = el("div", { class: "latex-pdf-card-head" });
    head.appendChild(el("h3", { class: "latex-pdf-card-title", id: headId }, [entry.file + " ", el("span", { class: "latex-pdf-help", text: "line " + entry.line })]));
    head.appendChild(chipNode(chipFor(Boolean(upload))));
    card.appendChild(head);
    const body = el("div", { class: "latex-pdf-bib-card-body" });
    if (upload) body.appendChild(addedLine(upload, entry.file));
    body.appendChild(
      chooser("latex-pdf-bib-input-" + index, (upload ? "Replace " : "Choose ") + entry.file, FILE_ACCEPT.bib, headId, function (file, input) {
        onTextFile(file, input, { kind: "bib", path: entry.file, label: entry.file, inputId: "latex-pdf-bib-input-" + index });
      }),
    );
    card.appendChild(body);
    return card;
  }

  function renderBblRow() {
    const host = clear(IDS.BBL);
    if (!host) return;
    host.appendChild(el("h3", { id: "latex-pdf-bib-bbl-heading", text: "Or use the .bbl your editor made" }));
    host.appendChild(
      el("p", {
        class: "latex-pdf-help",
        text: state.bbl
          ? "The service will use this .bbl file and will not run BibTeX."
          : "A .bbl file holds the finished reference list. If you add one, the service uses it as it is and does not run BibTeX.",
      }),
    );
    if (state.bbl) host.appendChild(addedLine(state.bbl, BBL_SEND_NAME));
    host.appendChild(
      chooser("latex-pdf-bib-bbl-input", state.bbl ? "Replace the .bbl file" : "Choose a .bbl file", FILE_ACCEPT.bbl, "latex-pdf-bib-bbl-heading", function (file, input) {
        onTextFile(file, input, { kind: "bbl", path: BBL_SEND_NAME, label: "the .bbl file", inputId: "latex-pdf-bib-bbl-input" });
      }),
    );
  }

  function renderStyles() {
    const host = clear(IDS.STYLE);
    show(IDS.STYLE, state.styles.length > 0);
    if (!host || state.styles.length === 0) return;
    const names = state.styles.map(function (s) { return s.target; }).join(", ");
    const anyAdded = state.styles.some(function (s) { return state.uploads[s.file]; });
    const wasOpen = Boolean(host.querySelector("details[open]"));
    const fold = el("details", { class: "latex-pdf-fold", id: "latex-pdf-bib-style-fold" }, [
      el("summary", { text: "Your own reference style (only if you use one)" }),
      el("p", { text: "Your file uses the style " + names + ". Standard styles, such as plain, are built into LaTeX and need no file. If it is a style of your own, choose its .bst file here." }),
    ]);
    state.styles.forEach(function (style, index) {
      const upload = state.uploads[style.file];
      const inputId = "latex-pdf-bib-style-input-" + index;
      const row = el("div", { class: "latex-pdf-bib-style-row" });
      if (upload) row.appendChild(addedLine(upload, style.file));
      row.appendChild(
        chooser(inputId, (upload ? "Replace your own " : "Choose your own ") + style.file, FILE_ACCEPT.bst, "latex-pdf-bib-style-fold", function (file, input) {
          onTextFile(file, input, { kind: "bst", path: style.file, label: style.file, inputId: inputId });
        }),
      );
      fold.appendChild(row);
    });
    if (wasOpen || anyAdded) fold.open = true;
    host.appendChild(fold);
  }

  function renderBiber() {
    const node = clear(IDS.BIBER);
    show(IDS.BIBER, needsBiber());
    if (!node || !needsBiber()) return;
    node.appendChild(iconSpan("warning"));
    node.appendChild(
      el("p", {}, [
        el("strong", { text: "This paper needs Biber. " }),
        "This tool cannot run Biber yet, so the PDF would build with the citations missing. To build it now, run Biber in your editor and choose the .bbl file it makes.",
      ]),
    );
  }

  function renderUnresolved() {
    const host = clear(IDS.UNRESOLVED);
    show(IDS.UNRESOLVED, state.unresolved.length > 0);
    if (!host || state.unresolved.length === 0) return;
    const wasOpen = Boolean(host.querySelector("details[open]"));
    const ul = el("ul");
    state.unresolved.forEach(function (r) {
      ul.appendChild(el("li", { text: "Line " + r.line + ": " + (r.target || "(no name)") + ". " + unresolvedReason(r.reason) }));
    });
    const fold = el("details", { class: "latex-pdf-fold", id: "latex-pdf-bib-unresolved-fold" }, [
      el("summary", { text: "Bibliography files this page cannot ask for (" + state.unresolved.length + ")" }),
      el("p", { text: "For these the page cannot work out which file is wanted. The build carries on, and LaTeX will say if one is missing." }),
      ul,
    ]);
    if (wasOpen) fold.open = true;
    host.appendChild(fold);
  }

  function unresolvedReason(reason) {
    switch (reason) {
      case "macro":
        return "The name uses a LaTeX command or a placeholder.";
      case "name-not-allowed":
        return "The name has a space or a character the service does not accept in a file path.";
      case "outside-folder":
        return "The name points outside the project folder.";
      case "remote":
        return "This is a web address, and the service cannot fetch it.";
      case "no-target":
        return "No file name follows the command.";
      default:
        return "The page cannot work out the file.";
    }
  }

  /** The sentence above the cards: how many files, and how many are added. A plain paragraph, never live. */
  function introSentence() {
    const total = state.entries.length;
    if (total === 0 && state.biberResources.length > 0) return "Your file uses biblatex with Biber.";
    if (total === 0 && state.unresolved.length > 0) return "Your file names bibliography files this page cannot ask for.";
    if (total === 0) return "Your file names no .bib file to add.";
    const added = addedCount();
    return "Your file reads " + plural(total, "bibliography file", "bibliography files") + ". " + added + " of " + total + " added.";
  }

  function render() {
    show(IDS.SECTION, hasBibliography());
    if (!hasBibliography()) return;
    const activeId = document.activeElement && document.activeElement.id;
    const intro = byId(IDS.INTRO);
    if (intro) intro.textContent = introSentence();
    const list = clear(IDS.LIST);
    show(IDS.LIST, state.entries.length > 0);
    state.entries.forEach(function (entry, index) {
      list.appendChild(renderCard(entry, index));
    });
    renderBblRow();
    renderStyles();
    renderBiber();
    renderUnresolved();
    if (window.IconLibrary && typeof window.IconLibrary.populateIcons === "function") window.IconLibrary.populateIcons(byId(IDS.SECTION));
    if (activeId && byId(activeId)) byId(activeId).focus();
  }

  // ── Choosing a file ───────────────────────────────────────────────────────
  async function onTextFile(file, input, target) {
    const wanted = FILE_ACCEPT[target.kind];
    if (!endsWith(file.name, wanted)) {
      toastWarning(file.name + " cannot be used for " + target.label + ". Choose a " + wanted + " file.");
      input.value = "";
      return;
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!isUtf8(bytes)) {
      toastWarning(file.name + " is not saved as UTF-8, so the service would refuse it. Save it as UTF-8 in your editor, then choose it again.");
      input.value = "";
      return;
    }
    const upload = { name: file.name, bytes: bytes };
    if (target.kind === "bbl") state.bbl = upload;
    else state.uploads[target.path] = upload;
    render();
    if (typeof state.onChange === "function") state.onChange();
    const button = byId(target.inputId);
    if (button) button.focus();
    say(file.name + " added for " + target.label + ". " + progressSentence());
  }

  function progressSentence() {
    if (state.bbl) return "The .bbl file will be used, so BibTeX will not run.";
    if (state.entries.length === 0) return "";
    const added = addedCount();
    return added === state.entries.length ? "All bibliography files added." : added + " of " + state.entries.length + " bibliography files added.";
  }

  /** The sentence the check's own announcement adds when the paper has a bibliography. "" when there is nothing to say. */
  function needsSentence() {
    const parts = [];
    // B2c2: only the files still to add (a file the paper's ZIP supplied is added already).
    if (missingCount() > 0) parts.push("It names " + plural(missingCount(), "bibliography file", "bibliography files") + " to add.");
    if (state.biberResources.length > 0) parts.push("It needs Biber, which this tool cannot run yet.");
    return parts.join(" ");
  }

  // ── After a build ─────────────────────────────────────────────────────────
  function resultLines(bib) {
    if (!bib) return [];
    if (bib.needsBiber) {
      return [{ warn: true, lead: "This paper needs Biber.", rest: "This tool cannot run Biber, so the PDF built with its citations missing. Run Biber in your editor, add the .bbl file it makes, and build again." }];
    }
    if (bib.error) {
      return [{ warn: true, lead: "BibTeX could not finish.", rest: "The PDF built, but its references may be missing or marked as undefined. " + bib.error }];
    }
    if (bib.usedBbl) return [{ warn: false, lead: "Your .bbl file was used.", rest: "BibTeX did not run." }];
    if (bib.ran) {
      const warnings = bib.warnings > 0 ? " It gave " + plural(bib.warnings, "warning", "warnings") + "." : "";
      return [{ warn: false, lead: "BibTeX ran.", rest: "Your reference list was made from your .bib files." + warnings }];
    }
    return [];
  }

  /** Draws what BibTeX did, straight under the outcome box. A plain paragraph: it stays until the next build. */
  function renderResult(body) {
    const host = clear(IDS.RESULT);
    const lines = resultLines(body && body.bibliography);
    show(IDS.RESULT, lines.length > 0);
    if (!host) return;
    lines.forEach(function (line) {
      // The icon and the words sit in separate flex items, so the words wrap together at 320 px.
      host.appendChild(
        el("div", { class: "latex-pdf-bib-note" + (line.warn ? " latex-pdf-bib-note-warn" : "") }, [
          iconSpan(line.warn ? "warning" : "checkCircle"),
          el("p", {}, [el("strong", { text: line.lead }), " " + line.rest]),
        ]),
      );
    });
    if (window.IconLibrary && typeof window.IconLibrary.populateIcons === "function") window.IconLibrary.populateIcons(host);
  }

  function hideResult() {
    clear(IDS.RESULT);
    show(IDS.RESULT, false);
  }

  /** The sentence the build's own announcement adds when BibTeX or Biber left the references wrong. "" otherwise. */
  function resultSentence(body) {
    const bib = body && body.bibliography;
    if (!bib) return "";
    if (bib.needsBiber) return "This paper needs Biber, so its citations are missing.";
    if (bib.error) return "BibTeX could not finish, so the references may be missing.";
    return "";
  }

  function focusHeading() {
    const node = byId(IDS.HEADING);
    if (node) node.focus();
  }

  /** The files the service said are missing, in the same plain words as a missing picture. */
  function missingMessage(missing) {
    return "The service needs " + plural((missing || []).length, "bibliography file", "bibliography files") + " you have not added. They are listed under Add your bibliography files.";
  }

  function init(options) {
    state.onChange = (options && options.onChange) || null;
  }

  /** Cleanup: forget everything and hide the panel. */
  function cleanup() {
    reset();
    clearFiles();
    hideResult();
    state.onChange = null;
  }

  logDebug("Bibliography panel loaded");

  return {
    init: init,
    setCheck: setCheck,
    reset: reset,
    clearFiles: clearFiles,
    cleanup: cleanup,
    hasBibliography: hasBibliography,
    needsBiber: needsBiber,
    missingCount: missingCount,
    sendFiles: sendFiles,
    needsSentence: needsSentence,
    renderResult: renderResult,
    hideResult: hideResult,
    resultSentence: resultSentence,
    missingMessage: missingMessage,
    focusHeading: focusHeading,
    getState: function () {
      return state;
    },
  };
})();
