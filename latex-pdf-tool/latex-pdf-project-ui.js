/**
 * ═══════════════════════════════════════════════════════════════════════════
 * LaTeX PDF tool: a whole paper as a ZIP (roadmap 5.4, parcel B2c2, D-155)
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * The main chooser takes a .tex file or a .zip of the paper. This file opens the ZIP in the browser, finds the
 * main file, asks which one when there are several, makes every path relative to the main file's folder (LaTeX
 * reads from there), and keeps every file the service takes in ONE ZIP STORE. The service needs no change: it
 * already takes files by path, with folders.
 *
 *   - The main file is a .tex whose text has \documentclass at the start of a line, not after a %. One: it is
 *     the main file. None: a warning that stays, nothing loaded. Several: a question written in tools.html (a
 *     fieldset, its radios filled here, and a "Use this main file" button). A \documentclass{standalone} file
 *     is listed last, because it is almost always a figure.
 *   - Pictures in the ZIP also join the pictures pool (from = the ZIP's name), so matching and alt text work as
 *     they do for a ZIP added under Add pictures. .bib, .bbl and .bst files are offered to the bibliography panel
 *     (latex-pdf-bib-ui.js asks bibliographyFiles()).
 *   - THE ONE MERGE POINT is remainder(claimed): the ZIP's files whose path a panel is not already sending. The
 *     build, the re-check and the limits all read it (latex-pdf-pictures-ui.js bibFiles(), latex-pdf-ui.js). A
 *     file the person adds in a panel wins over the ZIP's copy at the same path. That is how a file nothing names
 *     (a class that reads logo.png) is sent.
 *   - A file the page will not send is listed, with its plain reason, in a <details> in tools.html. It is not
 *     announced line by line.
 *
 * ANNOUNCEMENTS. One sentence for each event, and it REPLACES the sentence that event had before:
 *   - a ZIP with one main file   says what was opened, in latex-pdf-ui.js's place of "<name> chosen."
 *   - a ZIP with several         says one sentence and focus goes to the first radio
 *   - "Use this main file"       says the one-main sentence, and focus goes to Check
 *   - a refused ZIP              is its own warning toast (it stays and announces once), so nothing is said here
 * No live region is created here, and none is written into: every list is a plain element.
 *
 * Architecture: IIFE with a window global, no import/export. Load it after latex-pdf-files-ui.js and before
 * latex-pdf-ui.js.
 * ═══════════════════════════════════════════════════════════════════════════
 */

window.LatexPdfProjectUI = (function () {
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
    if (shouldLog(LOG_LEVELS.ERROR)) console.error("[LatexPdfProjectUI]", message, ...args);
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) console.warn("[LatexPdfProjectUI]", message, ...args);
  }
  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) console.log("[LatexPdfProjectUI]", message, ...args);
  }
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) console.log("[LatexPdfProjectUI]", message, ...args);
  }

  const IDS = Object.freeze({
    FILE_NAME: "latex-pdf-file-name",
    CHOOSE: "latex-pdf-choose",
    ASK: "latex-pdf-main-ask",
    ASK_LIST: "latex-pdf-main-list",
    ASK_BUTTON: "latex-pdf-main-btn",
    SECTION: "latex-pdf-project",
    HEADING: "latex-pdf-project-heading",
    SUMMARY: "latex-pdf-project-summary",
    NOTE: "latex-pdf-project-note",
    NOT_SENT: "latex-pdf-project-notsent",
    NOT_SENT_SUMMARY: "latex-pdf-project-notsent-summary",
    NOT_SENT_LIST: "latex-pdf-project-notsent-list",
  });

  const RADIO_NAME = "latex-pdf-main-choice";
  const BYTES_CAP_FACTOR = 3; // the ZIP is read up to three times the files limit, as readZip reads a pictures ZIP
  const TEXT_DECODER = "utf-8";
  const STANDALONE_CLASS = "standalone";
  const SLIDE_CLASSES = Object.freeze(["beamer", "ltx-talk"]);
  const TALK_CLASS = "ltx-talk";
  const TALK_CLASS_FILE = "ltx-talk.cls";
  const TEX_EXTENSION = ".tex";
  const BIB_EXTENSIONS = Object.freeze([".bib", ".bbl", ".bst"]);
  const PICTURE_EXTENSIONS = Object.freeze([".png", ".jpg", ".jpeg", ".pdf"]);
  // The names of the files that are never part of a paper, whatever their type (the junk rules readZip uses, widened to every type).
  const JUNK_FOLDERS = Object.freeze(["__macosx"]);
  const JUNK_FILES = Object.freeze([".ds_store", "thumbs.db", "desktop.ini"]);
  // What the service accepts in one part of a path: letters, digits, ".", "-", "_" and "+", not starting with a dot or a plus.
  // Read from SAFE_PATH_PART in tools/latex-pdf/references.mjs (the service's own rule); a copy here is the page's, so check it when that changes.
  const SAFE_PATH_PART = /^[A-Za-z0-9_-][A-Za-z0-9._+-]*$/;
  const LARGEST_LISTED = 3; // the limits box names this many of the biggest files nothing in the paper names

  const REASON = Object.freeze({
    OUTSIDE: "outside the main file's folder",
    TYPE: "the service does not take this type",
    NAME: "its name has a space or a character the service does not take",
    ENCODING: "it is not saved as UTF-8, so the service would refuse it",
    JUNK: "hidden files and the litter macOS and Windows leave in a ZIP",
  });

  const state = {
    zipName: "",
    zipSize: 0,
    mainPath: "", // the main file's path inside the ZIP
    files: [], // the ZIP store: [{ path, bytes, text? }] under the paths to send them as, relative to the main file's folder
    notSent: [], // [{ path, reason }]; the hidden and system files are one entry with a `count`
    pending: null, // { zipName, zipSize, candidates, entries } while the question is shown
    host: null, // what latex-pdf-ui.js gives this file (init)
    unsupportedNote: false, // the last check came from a service that cannot take a paper in several files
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

  function plural(n, one, many) {
    return n + " " + (n === 1 ? one : many);
  }

  function utils() {
    return window.LatexPdfUtils;
  }

  function lowerExtension(path) {
    const last = String(path).split("/").pop();
    const dot = last.lastIndexOf(".");
    return dot > 0 ? last.slice(dot).toLowerCase() : "";
  }

  function baseName(path) {
    return String(path).split("/").pop();
  }

  function folderOf(path) {
    const at = String(path).lastIndexOf("/");
    return at === -1 ? "" : String(path).slice(0, at + 1);
  }

  // ── Pure steps (no page, no ZIP): the rows in latex-pdf-tests.js read these ───────────────────────────────────────
  /** The class a source names, from its first \documentclass at the start of a line; "" when it names none. */
  function documentClassOf(text) {
    const match = /^[ \t]*\\documentclass\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/m.exec(String(text));
    return match ? match[1].trim() : "";
  }

  /** True when a source has \documentclass at the start of a line (leading spaces allowed), never after a %. */
  function hasDocumentClass(text) {
    return /^[ \t]*\\documentclass(?![A-Za-z])/m.test(String(text));
  }

  /** The source is an ltx-talk deck (6.18b): the class the converter writes, which the service builds as ONE file. */
  function isTalkDeck(text) {
    return documentClassOf(text).toLowerCase() === TALK_CLASS;
  }

  /**
   * What a build or a re-check of `text` may send (6.18b). The service refuses any .tex file, and ltx-talk.cls, sent beside an
   * ltx-talk deck (checkSlideFiles in tools/latex-pdf/server/images.mjs), and once a deck is converted its other .tex files are
   * folded in. So for a talk deck both go; every other source, beamer included, gets `files` back as it came.
   */
  function forDeck(files, text) {
    if (!isTalkDeck(text)) return files;
    return files.filter(function (f) {
      return lowerExtension(f.path) !== TEX_EXTENSION && String(f.path).toLowerCase() !== TALK_CLASS_FILE;
    });
  }

  /** The class is beamer or ltx-talk: slides, which the service takes as one file. */
  function isSlideClass(className) {
    return SLIDE_CLASSES.indexOf(String(className).toLowerCase()) !== -1;
  }

  /**
   * The files that could be the paper's main file, in the order the question lists them: shallower folders first,
   * then by path; a \documentclass{standalone} file last, because it is nearly always a figure.
   * @param {Array<{path:string, text:string}>} texts - every .tex file of the ZIP
   * @returns {Array<{path:string, standalone:boolean, className:string}>}
   */
  function findMainFiles(texts) {
    const found = [];
    texts.forEach(function (t) {
      if (!hasDocumentClass(t.text)) return;
      const className = documentClassOf(t.text);
      found.push({ path: t.path, className: className, standalone: className.toLowerCase() === STANDALONE_CLASS });
    });
    found.sort(function (a, b) {
      if (a.standalone !== b.standalone) return a.standalone ? 1 : -1;
      const depth = a.path.split("/").length - b.path.split("/").length;
      if (depth !== 0) return depth;
      return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
    });
    return found;
  }

  /**
   * An entry's path relative to the main file's folder, or null when it is outside that folder. "paper/figs/a.png"
   * with the main file in "paper/" gives "figs/a.png". A backslash is read as a slash, and a path with a "..", a
   * "." or an empty part is outside by this rule too.
   */
  function rerootPath(entryPath, mainFolder) {
    const clean = String(entryPath).replace(/\\/g, "/");
    if (clean.indexOf(mainFolder) !== 0) return null;
    const relative = clean.slice(mainFolder.length);
    if (relative === "") return null;
    const parts = relative.split("/");
    const bad = parts.some(function (part) {
      return part === "" || part === "." || part === "..";
    });
    return bad ? null : relative;
  }

  /** True for hidden files, resource forks and the litter macOS and Windows leave in a ZIP, whatever their type. */
  function isJunk(entryPath) {
    const segments = String(entryPath).replace(/\\/g, "/").split("/");
    const name = segments[segments.length - 1];
    if (!name || name.charAt(0) === ".") return true;
    if (JUNK_FILES.indexOf(name.toLowerCase()) !== -1) return true;
    return segments.slice(0, -1).some(function (s) {
      return JUNK_FOLDERS.indexOf(s.toLowerCase()) !== -1;
    });
  }

  /** The types the service takes: text files and pictures. The list is the page config's, read from the service. */
  function isServiceType(path) {
    const extension = lowerExtension(path);
    const config = window.LatexPdfConfig && window.LatexPdfConfig.CONFIG;
    const text = (config && config.TEXT_FILE_EXTENSIONS) || [];
    return text.indexOf(extension) !== -1 || PICTURE_EXTENSIONS.indexOf(extension) !== -1;
  }

  /** True for a text type (the service reads it as UTF-8 text), not a picture. */
  function isTextType(path) {
    return !PICTURE_EXTENSIONS.includes(lowerExtension(path));
  }

  function isUtf8(bytes) {
    try {
      new TextDecoder(TEXT_DECODER, { fatal: true }).decode(bytes);
      return true;
    } catch (error) {
      return false;
    }
  }

  function isNameAllowed(relative) {
    return relative.split("/").every(function (part) {
      return SAFE_PATH_PART.test(part);
    });
  }

  /**
   * Sorts the ZIP's files into what is sent and what is not, once the main file is known.
   * @param {Array<{path:string, bytes:Uint8Array}>} entries - every file of the ZIP, by its path in the ZIP
   * @param {string} mainPath - the main file's path in the ZIP
   * @returns {{sent: Array<{path:string, bytes:Uint8Array}>, notSent: Array<{path:string, reason:string, count?:number}>}}
   */
  function classify(entries, mainPath) {
    const folder = folderOf(String(mainPath).replace(/\\/g, "/"));
    const sent = [];
    const notSent = [];
    let junk = 0;
    entries.forEach(function (entry) {
      if (isJunk(entry.path)) {
        junk += 1;
        return;
      }
      const relative = rerootPath(entry.path, folder);
      if (relative === null) {
        notSent.push({ path: entry.path, reason: REASON.OUTSIDE });
        return;
      }
      if (!isServiceType(relative)) {
        notSent.push({ path: entry.path, reason: REASON.TYPE });
        return;
      }
      if (!isNameAllowed(relative)) {
        notSent.push({ path: entry.path, reason: REASON.NAME });
        return;
      }
      if (entry.path.replace(/\\/g, "/") === String(mainPath).replace(/\\/g, "/")) return; // the main file is sent as the source, not as a file
      if (isTextType(relative) && !isUtf8(entry.bytes)) {
        notSent.push({ path: entry.path, reason: REASON.ENCODING });
        return;
      }
      sent.push({ path: relative, bytes: entry.bytes });
    });
    if (junk > 0) notSent.push({ path: plural(junk, "hidden or system file", "hidden or system files"), reason: REASON.JUNK, count: junk });
    return { sent: sent, notSent: notSent };
  }

  /**
   * THE MERGE POINT. The ZIP's files whose path is not already in `claimed` (a list of paths the panels send).
   * A file the person added in a panel wins over the ZIP's copy at the same path.
   * @param {Array<{path:string, bytes:Uint8Array}>} files
   * @param {string[]} claimed
   */
  function unclaimed(files, claimed) {
    const taken = new Set(claimed);
    return files.filter(function (f) {
      return !taken.has(f.path);
    });
  }

  // ── Reading the ZIP ───────────────────────────────────────────────────────
  function decode(bytes) {
    return new TextDecoder(TEXT_DECODER).decode(bytes);
  }

  /** Every file of a ZIP as { path, bytes }, up to a cap on the bytes read. Returns { entries } or { failure } ("jszip", "read" or "big"). */
  async function readEntries(file, capBytes) {
    const JSZipLib = window.JSZip; // resolved at call time, never captured
    if (!JSZipLib) return { failure: "jszip" };
    try {
      const zip = await JSZipLib.loadAsync(file);
      const names = Object.keys(zip.files).filter(function (name) {
        return !zip.files[name].dir && !/[\\/]$/.test(name);
      });
      const entries = [];
      let total = 0;
      for (const name of names) {
        const bytes = await zip.files[name].async("uint8array");
        total += bytes.length;
        if (total > capBytes) return { failure: "big" };
        entries.push({ path: name.replace(/\\/g, "/"), bytes: bytes });
      }
      return { entries: entries };
    } catch (error) {
      logError("ZIP could not be read", error);
      return { failure: "read" };
    }
  }

  // ── What the page keeps ───────────────────────────────────────────────────
  function hasZip() {
    return state.zipName !== "" && state.mainPath !== "";
  }

  function isAsking() {
    return state.pending !== null;
  }

  function zipName() {
    return state.zipName;
  }

  /** The main file's own name, without its folder. */
  function mainName() {
    return baseName(state.mainPath);
  }

  /** Forgets the ZIP: a different .tex file or ZIP is chosen. Hides the question and the not-sent list. */
  function clear() {
    state.zipName = "";
    state.zipSize = 0;
    state.mainPath = "";
    state.files = [];
    state.notSent = [];
    state.pending = null;
    state.unsupportedNote = false;
    renderAsk();
    renderSection();
  }

  /** Every file the service takes, under the path to send it as. */
  function storeFiles() {
    return state.files;
  }

  /** The ZIP's source files /check reads (.tex, .sty, .cls and the like). Pictures and bibliography files are never sent to /check. */
  function checkFiles() {
    return state.files.filter(function (f) {
      return isTextType(f.path) && !BIB_EXTENSIONS.includes(lowerExtension(f.path));
    });
  }

  function hasTextFiles() {
    return checkFiles().length > 0;
  }

  /**
   * THE MERGE POINT for a build and for the limits: the ZIP's files whose path a panel is not already sending.
   * `includeText` is false when the service cannot take a paper in several files (its /check had no `loads`):
   * the ZIP's text files are then left out, and its pictures still go. A .bbl is never sent from here, because the
   * bibliography panel sends one as bibliography.bbl.
   */
  function remainder(claimedPaths, includeText) {
    const wanted = state.files.filter(function (f) {
      if (lowerExtension(f.path) === ".bbl") return false;
      return includeText || !isTextType(f.path);
    });
    return unclaimed(wanted, claimedPaths);
  }

  /** The ZIP's source files not in `claimedPaths`: what a re-check reads. */
  function textRemainder(claimedPaths) {
    return unclaimed(checkFiles(), claimedPaths);
  }

  /** Where a path came from: the ZIP's name when the ZIP holds it, else "". */
  function sourceOf(path) {
    return state.files.some(function (f) {
      return f.path === path;
    })
      ? state.zipName
      : "";
  }

  /** The ZIP's pictures, for the pictures pool: [{ name, bytes, from }], named by their last part as readZip names them. */
  function pictures() {
    return state.files
      .filter(function (f) {
        return PICTURE_EXTENSIONS.includes(lowerExtension(f.path));
      })
      .map(function (f) {
        return { name: baseName(f.path), bytes: f.bytes, from: state.zipName, fromZip: true };
      });
  }

  /** The ZIP's .bib, .bbl and .bst files, for the bibliography panel to take as if they had been added there. */
  function bibliographyFiles() {
    return state.files
      .filter(function (f) {
        return BIB_EXTENSIONS.includes(lowerExtension(f.path));
      })
      .map(function (f) {
        return { path: f.path, name: baseName(f.path), bytes: f.bytes, from: state.zipName };
      });
  }

  /** The text of a ZIP file that is a .tex, for a finding's own line. "" when unknown. */
  function textOf(path) {
    const found = state.files.filter(function (f) {
      return f.path === path;
    })[0];
    return found ? decode(found.bytes) : "";
  }

  /** The three biggest files nothing in the paper names: [{ path, bytes }], largest first. `namedPaths` is what the paper names. */
  function largestUnnamed(namedPaths) {
    const named = new Set(namedPaths);
    return state.files
      .filter(function (f) {
        return !named.has(f.path);
      })
      .sort(function (a, b) {
        return b.bytes.length - a.bytes.length;
      })
      .slice(0, LARGEST_LISTED)
      .map(function (f) {
        return { path: f.path, bytes: f.bytes.length };
      });
  }

  // ── The question: which file is the main one? ─────────────────────────────
  function renderAsk() {
    const box = byId(IDS.ASK);
    if (!box) return;
    box.hidden = state.pending === null;
    const list = byId(IDS.ASK_LIST);
    if (!list) return;
    list.replaceChildren();
    if (state.pending === null) return;
    state.pending.candidates.forEach(function (c, index) {
      const id = "latex-pdf-main-radio-" + index;
      const input = el("input", { type: "radio", name: RADIO_NAME, id: id, value: c.path });
      const text = c.path + (c.standalone ? " (a standalone figure)" : "");
      list.appendChild(el("div", { class: "latex-pdf-main-choice" }, [input, el("label", { for: id, text: text })]));
    });
  }

  function chosenRadioPath() {
    const checked = document.querySelector("#" + IDS.ASK_LIST + ' input[name="' + RADIO_NAME + '"]:checked');
    return checked ? checked.value : "";
  }

  /** "Use this main file": loads the radio the person chose. Nothing is loaded by choosing a radio. */
  async function onUseMain() {
    if (!state.pending) return;
    const path = chosenRadioPath();
    if (!path) {
      state.host.toastWarning("Choose one of the files first, then press Use this main file.");
      const first = document.querySelector("#" + IDS.ASK_LIST + " input");
      if (first) first.focus();
      return;
    }
    const pending = state.pending;
    state.pending = null;
    renderAsk();
    await finishMain(pending, path, false);
  }

  // ── Opening a ZIP ─────────────────────────────────────────────────────────
  /** A refusal: the warning toast is the one voice. The page is reset as for any file it refuses. */
  async function refuse(message) {
    clear();
    await state.host.refuse(message);
  }

  function isTarName(name) {
    return /\.(tar\.gz|tgz)$/i.test(String(name));
  }

  /** True for a name this file handles: a ZIP, or a .tar.gz or .tgz that it refuses with a plain reason. */
  function handles(name) {
    return utils().isZipName(name) || isTarName(name);
  }

  /**
   * Takes the ZIP the person chose or dropped. Opens it, finds the main file, and either loads it, asks which one,
   * or refuses with one warning. Returns after the page has loaded the main file (or asked).
   */
  async function open(file) {
    if (isTarName(file.name)) {
      await refuse(file.name + " is a .tar.gz file, which this page cannot open. Make a ZIP of your paper's folder and send that instead.");
      return;
    }
    const limits = state.host.limits();
    const read = await readEntries(file, limits.FILES_TOTAL_BYTES * BYTES_CAP_FACTOR);
    if (read.failure === "jszip") {
      await refuse("The ZIP reader did not load, so a ZIP cannot be opened. Choose your paper's main .tex file instead.");
      return;
    }
    if (read.failure === "big") {
      await refuse(file.name + " holds far more than the service accepts, so it was not read further.");
      return;
    }
    if (read.failure) {
      await refuse(file.name + " could not be opened. Check it is a ZIP file.");
      return;
    }
    const texts = read.entries
      .filter(function (e) {
        return lowerExtension(e.path) === TEX_EXTENSION && !isJunk(e.path);
      })
      .map(function (e) {
        return { path: e.path, text: decode(e.bytes) };
      });
    const candidates = findMainFiles(texts);
    if (candidates.length === 0) {
      await refuse(file.name + " has no main file: no .tex file in it has \\documentclass at the start of a line. Choose the main .tex file by itself, or check the ZIP holds your paper.");
      return;
    }
    const pending = { zipName: file.name, zipSize: file.size, candidates: candidates, entries: read.entries, texts: texts };
    if (candidates.length === 1) {
      await finishMain(pending, candidates[0].path, true);
      return;
    }
    await ask(pending);
  }

  /** Several files could be the main one: the page is reset, the question shows, and focus goes to its first radio. */
  async function ask(pending) {
    await state.host.reset(pending.zipName + " (" + utils().formatBytes(pending.zipSize) + ")");
    clear();
    state.pending = pending;
    renderAsk();
    const first = document.querySelector("#" + IDS.ASK_LIST + " input");
    if (first) first.focus();
    state.host.say(pending.zipName + " has " + pending.candidates.length + " files that could be the main one. Choose one.");
  }

  /**
   * The main file is known: sorts the files, keeps them in the store, and gives the page the main file as a chosen
   * .tex. `alone` is true when there was no question. The page says the one sentence in the place of "<name> chosen."
   */
  async function finishMain(pending, mainPath, alone) {
    const mainText = (pending.texts.filter(function (t) {
      return t.path === mainPath;
    })[0] || { text: "" }).text;
    // 6.17: a ZIP whose main file is a slide class loads like a paper's ZIP. Convert sends its other text files (6.15).
    const sorted = classify(pending.entries, mainPath);
    clear();
    state.zipName = pending.zipName;
    state.zipSize = pending.zipSize;
    state.mainPath = mainPath;
    state.files = sorted.sent;
    state.notSent = sorted.notSent;
    const sentCount = sorted.sent.length;
    const notSentCount = state.notSent.reduce(function (sum, item) {
      return sum + (item.count || 1);
    }, 0);
    const name = baseName(mainPath);
    const sentence =
      pending.zipName + " opened. Main file " + mainPath + ". " + plural(sentCount, "other file", "other files") + " ready" + (notSentCount > 0 ? "; " + notSentCount + " not sent" : "") + ".";
    renderSection();
    await state.host.loadMain({
      name: name,
      size: new TextEncoder().encode(mainText).length,
      text: function () {
        return Promise.resolve(mainText);
      },
      label: pending.zipName + ": " + mainPath,
      shownAs: pending.zipName + ": " + mainPath + " (" + utils().formatBytes(pending.zipSize) + ")",
      identity: pending.zipName + ":" + mainPath,
      announce: sentence,
      fromZip: true,
      alone: alone,
    });
    // loadMain resets the panels, which may have asked this file to forget: put the store back if it did.
    if (state.mainPath !== mainPath) {
      state.zipName = pending.zipName;
      state.zipSize = pending.zipSize;
      state.mainPath = mainPath;
      state.files = sorted.sent;
      state.notSent = sorted.notSent;
      renderSection();
    }
  }

  // ── The not-sent list and the old-service line ────────────────────────────
  function renderSection() {
    const section = byId(IDS.SECTION);
    if (!section) return;
    const any = hasZip();
    section.hidden = !any;
    if (!any) return;
    const summary = byId(IDS.SUMMARY);
    if (summary) {
      summary.textContent =
        state.zipName + ": main file " + state.mainPath + ", " + plural(state.files.length, "other file", "other files") + " ready to send, from " + utils().formatBytes(state.zipSize) + ".";
    }
    const note = byId(IDS.NOTE);
    if (note) {
      note.hidden = !state.unsupportedNote;
      note.textContent = state.unsupportedNote
        ? "This service cannot yet take a paper in several files, so the files in " + state.zipName + " are not sent. Your pictures and bibliography files still are."
        : "";
    }
    const details = byId(IDS.NOT_SENT);
    const list = byId(IDS.NOT_SENT_LIST);
    const total = state.notSent.reduce(function (sum, item) {
      return sum + (item.count || 1);
    }, 0);
    if (details) details.hidden = total === 0;
    const label = byId(IDS.NOT_SENT_SUMMARY);
    if (label) label.textContent = "Not sent from " + state.zipName + " (" + total + ")";
    if (list) {
      list.replaceChildren();
      state.notSent.forEach(function (item) {
        list.appendChild(el("li", { text: item.path + ": " + item.reason }));
      });
    }
  }

  /** The last check came from a service that cannot take several files: the files are not sent, and the page says so once. */
  function setUnsupported(unsupported) {
    state.unsupportedNote = Boolean(unsupported);
    renderSection();
  }

  function isUnsupported() {
    return state.unsupportedNote;
  }

  // ── Wiring ────────────────────────────────────────────────────────────────
  /** Called once by latex-pdf-ui.js. host: { say, toastWarning, limits, reset(shownAs), refuse(message), loadMain(file) }. */
  function init(host) {
    state.host = host;
    const button = byId(IDS.ASK_BUTTON);
    if (button && !button.getAttribute("data-wired")) {
      button.setAttribute("data-wired", "true");
      button.addEventListener("click", onUseMain);
    }
  }

  logDebug("ZIP project loaded");

  return {
    init: init,
    open: open,
    handles: handles,
    clear: clear,
    hasZip: hasZip,
    isAsking: isAsking,
    zipName: zipName,
    mainName: mainName,
    storeFiles: storeFiles,
    checkFiles: checkFiles,
    hasTextFiles: hasTextFiles,
    remainder: remainder,
    textRemainder: textRemainder,
    sourceOf: sourceOf,
    pictures: pictures,
    bibliographyFiles: bibliographyFiles,
    textOf: textOf,
    largestUnnamed: largestUnnamed,
    setUnsupported: setUnsupported,
    isUnsupported: isUnsupported,
    // The pure steps, for latex-pdf-tests.js
    documentClassOf: documentClassOf,
    hasDocumentClass: hasDocumentClass,
    isSlideClass: isSlideClass,
    isTalkDeck: isTalkDeck,
    forDeck: forDeck,
    findMainFiles: findMainFiles,
    rerootPath: rerootPath,
    isJunk: isJunk,
    classify: classify,
    unclaimed: unclaimed,
    getState: function () {
      return state;
    },
  };
})();
