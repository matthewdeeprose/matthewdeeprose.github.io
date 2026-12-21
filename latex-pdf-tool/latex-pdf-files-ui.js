/**
 * ═══════════════════════════════════════════════════════════════════════════
 * LaTeX PDF tool: the other-files panel (roadmap 5.4, parcel B2c, D-151)
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Asks for the files a paper in several files needs besides its main .tex file:
 *   - one card for each file the paper loads that the service does not have
 *     (from /check's `loads`, status "missing"), labelled with the name to send;
 *   - one card for each class or package the paper names that the service does
 *     not have (from /check's `needs`): "add its .cls or .sty file";
 *   - one plain line for each load or name the tool cannot follow.
 * It follows the bibliography panel: a card for each file, a chip (a word and an
 * icon), and a compact chooser whose visible label names the file.
 *
 * A SERVICE WITHOUT `loads`. The live image before B2f2 sends no `loads` list at
 * all. Then isSupported() is false, the panel stays hidden, and the page behaves
 * exactly as it did before this file existed.
 *
 * THE LISTS ARE WHAT THE PAPER NAMES, never everything LaTeX will load: a package
 * can load another that is not listed (D-148). The panel says so in its intro.
 *
 * ANNOUNCEMENTS. This file announces a file being added or replaced, once, through
 * the shared announcer, AFTER the page has checked again, so the one sentence can
 * say what the new check found. It never announces a check or a build: latex-pdf-ui.js
 * owns those and asks needsSentence() for a sentence to add to its one announcement.
 * A refusal goes through notifyWarning with { duration: 0 }, which announces itself
 * and stays on screen, so it is NOT announced again here. Nothing here is a live
 * region. A file that is not UTF-8 is refused at the page, because the service
 * would refuse it (API.md § Request bodies) and the fix is in the editor.
 *
 * FOCUS. A card is drawn again when a file is added or the page checks again;
 * focus goes back to that card's chooser, which stays where it was and becomes
 * "Replace". If the card that held focus is gone after a redraw, focus goes to the
 * panel's heading. The panel is only hidden by reset(), when a new check starts.
 *
 * MARKUP. tools.html carries only this file's <script> tag (the parcel's brief),
 * so the panel's section is built here, once, and inserted before the bibliography
 * panel.
 *
 * Architecture: IIFE with a window global, no import/export.
 * ═══════════════════════════════════════════════════════════════════════════
 */

window.LatexPdfFilesUI = (function () {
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
    if (shouldLog(LOG_LEVELS.ERROR)) console.error("[LatexPdfFilesUI]", message, ...args);
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) console.warn("[LatexPdfFilesUI]", message, ...args);
  }
  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) console.log("[LatexPdfFilesUI]", message, ...args);
  }
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) console.log("[LatexPdfFilesUI]", message, ...args);
  }

  const IDS = Object.freeze({
    SECTION: "latex-pdf-files",
    HEADING: "latex-pdf-files-heading",
    INTRO: "latex-pdf-files-intro",
    LIST: "latex-pdf-files-list",
    NOTES: "latex-pdf-files-notes",
    BEFORE: "latex-pdf-bib", // the panel sits straight before the bibliography panel
    BEFORE_ZIP: "latex-pdf-project", // ... or before the ZIP's section, which itself sits before the bibliography panel (B2c2)
  });

  // The text types the service takes in `files` besides .bib, .bbl and .bst (API.md § Request bodies).
  const TEXT_EXTENSIONS = Object.freeze([".tex", ".sty", ".cls", ".clo", ".cfg", ".def", ".pgf"]);
  const ACCEPT_ALL = TEXT_EXTENSIONS.join(",");

  const KIND = Object.freeze({ LOAD: "load", CLASS: "class", PACKAGE: "package" });
  const STATUS = Object.freeze({ MISSING: "missing", SENT: "sent", UNRESOLVED: "unresolved", UNSUPPORTED: "unsupported" });
  const NEEDS_EXTENSION = Object.freeze({ class: ".cls", package: ".sty" });
  const BEAMER_CLASS = "beamer";

  const state = {
    supported: false, // the last check's reply carried a `loads` list
    mainName: "your file", // the main .tex file's name, for "line 6 of main.tex"
    asked: [], // one for each file to ask for: { key, kind, name, file, line, from, wanted }
    notes: [], // one plain line each, for what the tool cannot follow: { text }
    uploads: {}, // sent path -> { name, bytes, text }: what the person chose for each card
    onAdded: null, // async: the page checks again with the files; resolves { failed, announce } (see addFile)
    onChange: null, // called after a file is added, so the page redraws limits and the stale line
    zipSource: null, // B2c2: (path) -> the ZIP's name when the paper's ZIP supplies that file, else ""
    deckTex: [], // 6.18b: the .tex files a converted (ltx-talk) deck still names and nobody folded in; never a card, see freshEntries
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

  /** A file name as nodes that may break after each slash or dot (a <wbr> has no text, so the name is read as written). */
  function breakable(name) {
    const nodes = [];
    const parts = String(name).match(/[^/.]*[/.]|[^/.]+/g) || [];
    parts.forEach(function (part, index) {
      nodes.push(document.createTextNode(part));
      if (index < parts.length - 1) nodes.push(document.createElement("wbr"));
    });
    return nodes;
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

  function extensionOf(name) {
    const at = String(name).lastIndexOf(".");
    return at === -1 ? "" : String(name).slice(at).toLowerCase();
  }

  function isUtf8(bytes) {
    try {
      new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      return true;
    } catch (error) {
      return false;
    }
  }

  function decode(bytes) {
    return new TextDecoder("utf-8").decode(bytes);
  }

  /** The ZIP's name when the paper's ZIP supplies this path and the person has not added a file of their own for it. */
  function zipFrom(path) {
    if (state.uploads[path] || typeof state.zipSource !== "function") return "";
    return state.zipSource(path) || "";
  }

  /** A card is done when the person added a file for it, or the paper's ZIP supplies one. */
  function isAdded(entry) {
    return Boolean(state.uploads[entry.file]) || Boolean(zipFrom(entry.file));
  }

  /** Where a line is, in the person's words: "line 6 of main.tex", or of the sent file it is in. */
  function whereSentence(line, from) {
    return "line " + line + " of " + (from || state.mainName);
  }

  // ── The panel's own markup, built once ────────────────────────────────────
  function ensurePanel() {
    let section = byId(IDS.SECTION);
    if (section) return section;
    // B2c2: the ZIP's own section (tools.html) comes after this panel, before the bibliography panel.
    const before = byId(IDS.BEFORE_ZIP) || byId(IDS.BEFORE);
    if (!before || !before.parentNode) return null;
    section = el("section", { id: IDS.SECTION, class: "latex-pdf-step", "aria-labelledby": IDS.HEADING, hidden: "" }, [
      el("h2", { id: IDS.HEADING, tabindex: "-1", text: "Add your paper's other files" }),
      el("p", { id: IDS.INTRO }),
      el("ul", { id: IDS.LIST, class: "latex-pdf-ref-list" }),
      el("div", { id: IDS.NOTES }),
    ]);
    before.parentNode.insertBefore(section, before);
    return section;
  }

  function show(visible) {
    const section = ensurePanel();
    if (section) section.hidden = !visible;
  }

  // ── What /check said ──────────────────────────────────────────────────────
  function askedKey(kind, file) {
    return kind + ":" + file;
  }

  /** True for the check's need for the beamer class itself (6.18c). A package or any other class is not it. */
  function isBeamerClassNeed(need) {
    return need.kind === KIND.CLASS && String(need.name).toLowerCase() === BEAMER_CLASS;
  }

  /** The entries a check asks for, one for each file to send, in reading order. */
  function freshEntries(body, isDeck, isBeamer) {
    const out = [];
    const seen = {};
    const add = function (entry) {
      if (seen[entry.key]) return;
      seen[entry.key] = true;
      out.push(entry);
    };
    state.deckTex = [];
    (body.loads || []).forEach(function (l) {
      // 6.18b: a converted deck cannot be sent a .tex file, so a .tex it still names is never asked for. The page tells the person what to do instead.
      if (isDeck && l.file && extensionOf(l.file) === ".tex") {
        if (l.status === STATUS.MISSING && state.deckTex.indexOf(l.file) === -1) state.deckTex.push(l.file);
        return;
      }
      // A file the paper's ZIP supplies is listed too, as added (B2c2), so the person can see where it came from.
      const suppliedByZip = l.status === STATUS.SENT && Boolean(l.file) && Boolean(zipFrom(l.file));
      if ((l.status !== STATUS.MISSING && !suppliedByZip) || !l.file) return;
      add({ key: askedKey(KIND.LOAD, l.file), kind: KIND.LOAD, name: l.file, file: l.file, line: l.line, from: l.from || "", wanted: [extensionOf(l.file)] });
    });
    (body.needs || []).forEach(function (n) {
      const extension = NEEDS_EXTENSION[n.kind];
      if (!extension || !n.name) return;
      // 6.18c: Convert and build PDF swaps beamer for ltx-talk, which the service has, so a beamer deck is never asked for beamer.cls.
      if (isBeamer && isBeamerClassNeed(n)) return;
      const file = n.name + extension;
      add({ key: askedKey(n.kind, file), kind: n.kind, name: n.name, file: file, line: n.line, from: n.from || "", wanted: [extension] });
    });
    return out;
  }

  /**
   * Cards already shown stay, in their order, when they have a file or the new check still asks; new ones come
   * after. A card with a file stays even when the new check no longer lists it, because its file is now sent
   * and its chooser (now "Replace") must not move under the person.
   */
  function mergeAsked(previous, fresh) {
    const freshKeys = {};
    fresh.forEach(function (e) {
      freshKeys[e.key] = e;
    });
    const out = [];
    const used = {};
    previous.forEach(function (e) {
      if (!isAdded(e) && !freshKeys[e.key]) return;
      out.push(freshKeys[e.key] || e);
      used[e.key] = true;
    });
    fresh.forEach(function (e) {
      if (!used[e.key]) out.push(e);
    });
    return out;
  }

  /** One plain line for each load or name the tool cannot follow. */
  function noteLines(body) {
    const out = [];
    (body.loads || []).forEach(function (l) {
      if (l.status === STATUS.UNRESOLVED) {
        out.push("Line " + l.line + " of " + (l.from || state.mainName) + " loads " + (l.target || "a file") + ". " + unresolvedReason(l.reason));
      } else if (l.status === STATUS.UNSUPPORTED) {
        out.push("Line " + l.line + " of " + (l.from || state.mainName) + " uses a command this tool cannot follow, for " + (l.target || "a file") + ". If it is a .tex file, load it with \\input instead.");
      }
    });
    (body.needsUnresolved || []).forEach(function (n) {
      out.push("Line " + n.line + " of " + (n.from || state.mainName) + " names " + (n.name || "a class or package") + ". " + unresolvedReason(n.reason));
    });
    return out;
  }

  function unresolvedReason(reason) {
    switch (reason) {
      case "macro":
        return "The tool cannot follow it, because the name uses a LaTeX command.";
      case "unusual-name":
        return "The tool cannot follow it, because the name has a character the service does not accept in a file name.";
      case "tex-live-not-checked":
        return "The tool could not check whether the service has it.";
      case "too-many-to-look-up":
        return "The tool could not check it, because the paper names too many files to look up.";
      default:
        return "The tool cannot follow it.";
    }
  }

  /**
   * Reads /check's reply and draws the panel. A reply with no `loads` list is a service that does not give one:
   * nothing is drawn, so the page behaves as it did before. Files the person chose earlier are kept.
   */
  function setCheck(body, mainName, source) {
    state.mainName = mainName || state.mainName;
    state.supported = Boolean(body) && Array.isArray(body.loads);
    state.deckTex = [];
    if (!state.supported) {
      state.asked = [];
      state.notes = [];
      show(false);
      return;
    }
    // 6.18b: for a converted deck, a card for a .tex from the beamer stage goes too (its file is folded in or cannot be sent).
    const project = window.LatexPdfProjectUI;
    const isDeck = Boolean(project && typeof project.isTalkDeck === "function" && project.isTalkDeck(source || ""));
    if (isDeck) {
      state.asked = state.asked.filter(function (entry) {
        return extensionOf(entry.file) !== ".tex";
      });
    }
    // 6.18c: a beamer deck is converted before it builds, so a beamer.cls card from an earlier check goes too, unless a file was added for it.
    const isBeamer = Boolean(project && typeof project.documentClassOf === "function" && project.documentClassOf(source || "").toLowerCase() === BEAMER_CLASS);
    if (isBeamer) {
      state.asked = state.asked.filter(function (entry) {
        return !(isBeamerClassNeed(entry) && !isAdded(entry));
      });
    }
    state.asked = mergeAsked(state.asked, freshEntries(body, isDeck, isBeamer));
    state.notes = noteLines(body);
    render();
  }

  /**
   * Forgets what /check said (a new check is starting). The files the person chose stay, and so do their cards, so that
   * checking the same file again brings its added files back as "Added" rather than asking for them again.
   */
  function reset() {
    state.supported = false;
    state.notes = [];
    state.deckTex = [];
    if (byId(IDS.SECTION)) show(false);
  }

  /** Forgets the files too: a different .tex file. */
  function clearFiles() {
    state.uploads = {};
    state.asked = [];
  }

  function hasUploads() {
    return Object.keys(state.uploads).length > 0;
  }

  function isSupported() {
    return state.supported;
  }

  function hasPanel() {
    return state.asked.length + state.notes.length > 0;
  }

  /** True when a build should send JSON: the check asked for files, or files were added. */
  function isAsking() {
    return state.asked.length > 0 || Object.keys(state.uploads).length > 0;
  }

  function addedCount() {
    return state.asked.filter(isAdded).length;
  }

  function missingCount() {
    return state.supported ? state.asked.length - addedCount() : 0;
  }

  /** 6.18b: the .tex files a converted deck still names that nobody folded in, e.g. ["part-two.tex"]. They are not asked for as files. */
  function deckTexNames() {
    return state.supported ? state.deckTex.slice() : [];
  }

  function totalCount() {
    return state.supported ? state.asked.length : 0;
  }

  /** What a build or a re-check would send: each file the person added, under the name to send it as. [{ path, bytes }] with bytes a Uint8Array. */
  function sendFiles() {
    if (!state.supported) return [];
    return Object.keys(state.uploads).map(function (path) {
      return { path: path, bytes: state.uploads[path].bytes };
    });
  }

  /** The text of line `line` of an added file, for a finding in it. "" when the file or line is not known. */
  function lineOf(path, line) {
    const upload = state.uploads[path];
    if (!upload) return "";
    return String(upload.text.split(/\r\n|\r|\n/)[line - 1] || "");
  }

  // ── The panel ─────────────────────────────────────────────────────────────
  function chipNode(added) {
    const label = added ? "Added" : "Needs its file";
    const icon = added ? "checkCircle" : "upload";
    return el("span", { class: "latex-pdf-chip " + (added ? "latex-pdf-chip-done" : "latex-pdf-chip-todo") }, [iconSpan(icon), label]);
  }

  /** A compact chooser whose visible label names the file it wants. The native input is hidden, as on a picture card. */
  function chooser(id, labelText, accept, describedBy, onFile) {
    const input = el("input", { type: "file", id: id, class: "visually-hidden", accept: accept, "aria-describedby": describedBy });
    input.addEventListener("change", function () {
      const file = input.files && input.files[0];
      if (!file) return;
      onFile(file, input);
    });
    // B2c2: the input now keeps its file after an add, so choosing the very same file again (an edited copy) would raise no
    // `change`. Clearing it as the person opens the chooser means any file they pick is a change, and the name still shows afterwards.
    input.addEventListener("click", function () {
      input.value = "";
    });
    const label = el("label", { for: id, class: "latex-pdf-upload-label" }, [iconSpan("fileUpload"), el("span", { class: "latex-pdf-upload-text" }, breakable(labelText))]);
    return el("div", { class: "latex-pdf-upload-area latex-pdf-upload-compact" }, [label, input]);
  }

  function addedLine(upload, sentAs) {
    const sent = sentAs && sentAs !== upload.name ? ", sent as " + sentAs : "";
    return el("p", { class: "latex-pdf-help" }, [el("strong", { text: upload.name }), ", " + utils().formatBytes(upload.bytes.length) + sent]);
  }

  /** What a card says the paper does: what it names, where, and that the service does not have it. */
  function explanation(entry, added, zipName) {
    const where = whereSentence(entry.line, entry.from);
    const who = zipName ? "It came from " + zipName + "." : "You added it.";
    if (entry.kind === KIND.LOAD) {
      return added ? "Your paper loads this file (" + where + "). " + who : "Your paper loads this file (" + where + "), and the service does not have it. Add it here.";
    }
    const what = entry.kind === KIND.CLASS ? "the class" : "the package";
    const extension = NEEDS_EXTENSION[entry.kind];
    if (added) return "Your paper uses " + what + " " + entry.name + " (" + where + "). " + (zipName ? who : "You added its " + extension + " file.");
    return "Your paper uses " + what + " " + entry.name + " (" + where + "), and the service does not have it. If you have its " + extension + " file, add it here.";
  }

  function cardTitle(entry) {
    if (entry.kind === KIND.LOAD) return entry.file;
    return (entry.kind === KIND.CLASS ? "Class " : "Package ") + entry.name;
  }

  /** The line under a card's sentence for a file the paper's ZIP supplies. */
  function zipLine(path, zipName) {
    return el("p", { class: "latex-pdf-help" }, [el("strong", { text: path }), ", from " + zipName]);
  }

  /** The words that fit the card's file: what the person added, else what the ZIP supplies, else nothing. */
  function addedNode(entry) {
    const upload = state.uploads[entry.file];
    if (upload) return addedLine(upload, entry.file);
    const zip = zipFrom(entry.file);
    return zip ? zipLine(entry.file, zip) : null;
  }

  /**
   * One card. B2c2: a card that is already on the page is UPDATED IN PLACE (its chip, its sentence, its added line
   * and its chooser's label), never drawn again, so the chooser is the same <input type="file"> and the browser
   * still names the file chosen in it ("Replace" no longer sits beside "No file chosen"). A new card is built once.
   */
  function renderCard(entry, index, existing) {
    const added = isAdded(entry);
    const headId = "latex-pdf-files-head-" + index;
    const textId = "latex-pdf-files-text-" + index;
    const inputId = "latex-pdf-files-input-" + index;
    const label = (added ? "Replace " : "Choose ") + entry.file;
    if (existing) {
      const chip = existing.querySelector(".latex-pdf-chip");
      if (chip) chip.replaceWith(chipNode(added));
      const body = existing.querySelector(".latex-pdf-bib-card-body");
      const text = body.querySelector("p.latex-pdf-help:not([data-added-line])"); // found by shape: a card's index may have moved up
      if (text) text.textContent = explanation(entry, added, zipFrom(entry.file));
      const old = body.querySelector("[data-added-line]");
      if (old) old.remove();
      const line = addedNode(entry);
      if (line && text) {
        line.setAttribute("data-added-line", "true");
        text.after(line);
      }
      const labelText = existing.querySelector(".latex-pdf-upload-text");
      if (labelText) labelText.replaceChildren.apply(labelText, breakable(label));
      return existing;
    }
    const card = el("li", { class: "latex-pdf-ref latex-pdf-card", id: "latex-pdf-files-card-" + index, "data-key": entry.key });
    const head = el("div", { class: "latex-pdf-card-head" });
    head.appendChild(el("h3", { class: "latex-pdf-card-title", id: headId }, breakable(cardTitle(entry))));
    head.appendChild(chipNode(added));
    card.appendChild(head);
    const body = el("div", { class: "latex-pdf-bib-card-body" });
    body.appendChild(el("p", { class: "latex-pdf-help", id: textId, text: explanation(entry, added, zipFrom(entry.file)) }));
    const line = addedNode(entry);
    if (line) {
      line.setAttribute("data-added-line", "true");
      body.appendChild(line);
    }
    const accept = entry.wanted.filter(Boolean).length ? entry.wanted.join(",") : ACCEPT_ALL;
    body.appendChild(
      chooser(inputId, label, accept, headId + " " + textId, function (file, input) {
        addFile(entry, inputId, file, input);
      }),
    );
    card.appendChild(body);
    return card;
  }

  /** The sentence above the cards: how many files, how many added, and that the list is what the paper names. */
  function introSentence() {
    const total = state.asked.length;
    const lead = total === 0 ? "This tool cannot follow some of what your paper loads." : plural(total, "file", "files") + " your paper names " + (total === 1 ? "is" : "are") + " not in the service. " + addedCount() + " of " + total + " added.";
    return lead + " This is what your paper names. A package can load another that is not listed, so the build may still ask for more.";
  }

  function render() {
    const section = ensurePanel();
    if (!section) return;
    show(hasPanel());
    if (!hasPanel()) return;
    const active = document.activeElement;
    const activeId = active && active.id;
    const hadFocusInside = Boolean(active && section.contains(active));
    byId(IDS.INTRO).textContent = introSentence();
    const list = byId(IDS.LIST);
    list.hidden = state.asked.length === 0;
    // B2c2: cards are reconciled by key, so a card that stays keeps its element (and its chooser, with the file chosen in it).
    const keep = {};
    state.asked.forEach(function (entry) {
      keep[entry.key] = true;
    });
    Array.prototype.slice.call(list.children).forEach(function (li) {
      if (!keep[li.getAttribute("data-key")]) li.remove();
    });
    state.asked.forEach(function (entry, index) {
      const existing = list.querySelector('[data-key="' + entry.key.replace(/"/g, '\\"') + '"]');
      const card = renderCard(entry, index, existing);
      const here = list.children[index];
      if (card !== here) list.insertBefore(card, here || null); // only a new card or a changed order moves anything
    });
    const notes = byId(IDS.NOTES);
    notes.replaceChildren();
    notes.hidden = state.notes.length === 0;
    if (state.notes.length > 0) {
      const ul = el("ul");
      state.notes.forEach(function (line) {
        ul.appendChild(el("li", { text: line }));
      });
      notes.appendChild(el("h3", { text: "What this tool cannot follow" }));
      notes.appendChild(ul);
    }
    if (window.IconLibrary && typeof window.IconLibrary.populateIcons === "function") window.IconLibrary.populateIcons(section);
    if (!hadFocusInside) return;
    // Focus was in the panel: it goes back to the same chooser, or, if that card is gone, to the panel's heading.
    const back = activeId && byId(activeId);
    if (back) back.focus();
    else byId(IDS.HEADING).focus();
  }

  // ── Choosing a file ───────────────────────────────────────────────────────
  async function addFile(entry, inputId, file, input) {
    const extension = extensionOf(file.name);
    if (entry.wanted.indexOf(extension) === -1) {
      toastWarning(file.name + " cannot be used for " + entry.file + ". Choose a " + entry.wanted.join(" or ") + " file.");
      input.value = "";
      return;
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!isUtf8(bytes)) {
      toastWarning(file.name + " is not saved as UTF-8, so the service would refuse it. Save it as UTF-8 in your editor, then choose it again.");
      input.value = "";
      return;
    }
    state.uploads[entry.file] = { name: file.name, bytes: bytes, text: decode(bytes) };
    render();
    if (typeof state.onChange === "function") state.onChange();
    const button = byId(inputId);
    if (button) button.focus();
    // The page checks again with the files; it never announces. This file says the one sentence, after the redraw.
    const askedBefore = state.asked.length;
    let outcome = { failed: false, morePictures: 0 };
    if (typeof state.onAdded === "function") outcome = (await state.onAdded()) || outcome;
    // A refused re-check is its own error toast, the one voice; do not add a second.
    if (outcome.failed) return;
    const more = Math.max(0, state.asked.length - askedBefore) + (outcome.morePictures || 0);
    const found = more > 0 ? " The check found " + plural(more, "more file", "more files") + " to add." : "";
    say(addedSentence(file.name, entry.file) + " " + progressSentence() + found);
  }

  function addedSentence(name, sentAs) {
    return name === sentAs ? name + " added." : name + " added for " + sentAs + ".";
  }

  function progressSentence() {
    const total = state.asked.length;
    if (total === 0) return "";
    const added = addedCount();
    if (added === total) return "All files added.";
    return added + " of " + total + " files added.";
  }

  /** The sentence the check's own announcement adds when the paper names files to add. "" when there is nothing to say. */
  function needsSentence() {
    const missing = missingCount();
    if (!state.supported || missing === 0) return "";
    return "It names " + plural(missing, "other file", "other files") + " to add.";
  }

  /** The sentence the build's refusal uses when the service says files are missing. */
  function missingMessage(missing) {
    // 6.18b: a .tex a converted deck still names has no card to point at, so the sentence says what to do instead.
    const project = window.LatexPdfProjectUI;
    const advice = utils().deckTexAdvice(state.deckTex, Boolean(project && project.hasZip()));
    const cards = (missing || []).length - state.deckTex.length;
    if (advice) return (cards > 0 ? "The service needs " + plural(cards, "other file", "other files") + " you have not added. They are listed under Add your paper's other files. " : "The service needs a file that cannot be sent beside a converted deck. ") + advice;
    return "The service needs " + plural((missing || []).length, "other file", "other files") + " you have not added. They are listed under Add your paper's other files.";
  }

  function focusHeading() {
    ensurePanel();
    const node = byId(IDS.HEADING);
    if (node) node.focus();
  }

  function init(options) {
    state.onChange = (options && options.onChange) || null;
    state.onAdded = (options && options.onAdded) || null;
    state.zipSource = (options && options.zipSource) || null;
  }

  /** Cleanup: forget everything and hide the panel. */
  function cleanup() {
    reset();
    clearFiles();
    state.onChange = null;
    state.onAdded = null;
  }

  logDebug("Other-files panel loaded");

  return {
    init: init,
    setCheck: setCheck,
    reset: reset,
    clearFiles: clearFiles,
    cleanup: cleanup,
    isSupported: isSupported,
    isAsking: isAsking,
    hasUploads: hasUploads,
    missingCount: missingCount,
    deckTexNames: deckTexNames,
    totalCount: totalCount,
    sendFiles: sendFiles,
    lineOf: lineOf,
    needsSentence: needsSentence,
    missingMessage: missingMessage,
    focusHeading: focusHeading,
    getState: function () {
      return state;
    },
  };
})();
