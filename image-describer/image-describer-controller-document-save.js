/**
 * ═══════════════════════════════════════════════════════════════
 * IMAGE DESCRIBER CONTROLLER — DOCUMENT SAVE AND RELOAD (OA-4d, split at OA-5c)
 * ═══════════════════════════════════════════════════════════════
 *
 * Saving a document panel's work into a new "-described" file, and putting
 * earlier work back when that file is opened again. Split out of
 * image-describer-controller-document.js so neither file nears 2,000 lines.
 *
 * Mixed into window.ImageDescriberController via Object.assign.
 * Must load AFTER image-describer-controller-document.js.
 *
 * VERSION: 1.0.0
 * DATE: 8 December 2026
 * PHASE: OA-5c
 * ═══════════════════════════════════════════════════════════════
 */

(function () {
  "use strict";

  // ============================================================================
  // LOGGING CONFIGURATION
  // ============================================================================

  const LOG_LEVELS = {
    ERROR: 0,
    WARN: 1,
    INFO: 2,
    DEBUG: 3,
  };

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
      console.error(`[IDC-DocumentSave] ${message}`, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[IDC-DocumentSave] ${message}`, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[IDC-DocumentSave] ${message}`, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[IDC-DocumentSave] ${message}`, ...args);
  }

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  const SAVED_SUFFIX = "-described";
  const DOCUMENT_EXTENSION = /\.(docx|pptx)$/i;
  const PPTX_EXTENSION = /\.pptx$/i;
  const KIND = Object.freeze({ DOCX: "docx", PPTX: "pptx" });
  const SAVED_EXTENSION = Object.freeze({ docx: ".docx", pptx: ".pptx" });
  const SAVED_MIME = Object.freeze({
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  });
  const REBUILD_NOTE = Object.freeze({
    docx: "The long descriptions section is rebuilt each time you save; edits made to it in Word are not kept.",
    pptx: "The long description slides are rebuilt each time you save; edits made to them in PowerPoint are not kept.",
  });
  // OA-25b: the whole button label, so changing it never leaves words behind.
  const SAVE_LABEL = Object.freeze({ docx: "Save Word file", pptx: "Save PowerPoint file" });
  const SAVE_LABEL_WITH_DOCUMENT = "Save PowerPoint file and Word document";
  const LONG_DESCRIPTIONS_PLACE = Object.freeze({ docx: "in a section at the end", pptx: "on slides at the end" });
  /** OA-25b: where a deck's long descriptions go. The values are the writer's own `appendix.place`. */
  const PLACE = Object.freeze({ SLIDES: "slides", DOCUMENT: "document", NOTES: "notes" });
  const PLACE_DOCUMENT_WORDS = "in a separate Word document";
  /** OA-25d: what the summary says for the two places that are not the slides (which use LONG_DESCRIPTIONS_PLACE). */
  const PLACE_WORDS = Object.freeze({ document: PLACE_DOCUMENT_WORDS, notes: "in the speaker notes" });
  const PLACE_ID = Object.freeze({
    GROUP: "imgdesc-doc-place",
    SLIDES: "imgdesc-doc-place-slides",
    DOCUMENT: "imgdesc-doc-place-document",
    NOTES: "imgdesc-doc-place-notes",
    MATHS: "imgdesc-doc-place-maths",
    AGAIN: "imgdesc-doc-again",
  });
  const PLACE_RADIO = Object.freeze({ slides: PLACE_ID.SLIDES, document: PLACE_ID.DOCUMENT, notes: PLACE_ID.NOTES });
  const DOCUMENT_REBUILD_NOTE = "The Word document is made again each time you save here, so edits made to it are not kept.";
  // OA-25d: the line about rebuilding on a reopened deck follows the file and the choice. These are the four lines that are new.
  const NOTES_REBUILD_NOTE = "The descriptions in the speaker notes are written again each time you save here. Any that were edited in PowerPoint are kept as they are.";
  /** What saving will do to the long descriptions the file has, when another place is chosen. Keyed by where the file has them. */
  const REBUILD_MOVING = Object.freeze({
    slides: "This file has long descriptions on slides at the end. Saving takes those slides out.",
    document: "The alt text in this file points to a separate Word document. Saving changes it to point to the new place.",
    notes: "This file has long descriptions in its speaker notes. Saving takes them out, except any that were edited in PowerPoint.",
  });
  const COMPANION_SUFFIX = "-long-descriptions.docx";
  const DOWNLOAD_REVOKE_DELAY_MS = 4000;
  /** OA-55: "Slide 4", "Slides 4 and 9", "Slides 4, 9 and 12". */
  const slideList = (numbers) =>
    numbers.length === 1 ? `Slide ${numbers[0]}` : `Slides ${numbers.slice(0, -1).join(", ")} and ${numbers[numbers.length - 1]}`;
  /** The module's `fix` and `reason` codes for slide titles. */
  const SLIDE_TITLES_FIX = "slideTitles";
  const HARMFUL_REASON = "CHANGES_ANOTHER_CHECK";
  /** OA-11: how long a Word save waits for the page's MathJax before it keeps maths as text. */
  const MATHJAX_READY_TIMEOUT_MS = 5000;
  /**
   * OA-6g § 6: how long the warning's announcement waits after "Saved …". The announcer blanks its one polite region on every call and
   * writes in the next frame, so two calls in one tick leave only the last one. 1500 ms is long enough for a screen reader to start
   * and finish a short "Saved name.pptx." line, and short enough that the warning still reads as part of the same save.
   */
  const SAVE_WARNING_ANNOUNCE_DELAY_MS = 1500;
  /** What the record stores for a picture's state, and what a reload turns it back into. */
  const RECORD_STATUS = Object.freeze({ NONE: "none", DESCRIBED: "described", EDITED: "edited", DECORATIVE: "decorative", KEPT: "kept" });
  /** The record's context object uses these short names for the six page fields. */
  const CONTEXT_RECORD_KEYS = Object.freeze({
    "imgdesc-subject": "subject",
    "imgdesc-topic": "topic",
    "imgdesc-objective": "objective",
    "imgdesc-module": "module",
    "imgdesc-audience": "audience",
    "imgdesc-context": "context",
  });
  /** The six Image Describer context fields, in page order (the same list as the main document file). */
  const CONTEXT_FIELD_IDS = Object.freeze([
    "imgdesc-subject",
    "imgdesc-topic",
    "imgdesc-objective",
    "imgdesc-module",
    "imgdesc-audience",
    "imgdesc-context",
  ]);
  /** What the status line of a card can say (the same words as the main document file). */
  const STATUS = Object.freeze({
    NONE: "No alt text",
    HAS: "Has alt text",
    DESCRIBED: "Described",
    UNCHECKED: "Described, not checked yet",
    EDITED: "Edited",
    DECORATIVE: "Decorative",
  });

  // OA-22w: where a person fixes what this page cannot.
  const APP_NAME = Object.freeze({ docx: "Word", pptx: "PowerPoint" });
  const WORDS = Object.freeze({
    BAR_CHECKS_FAILED: "The checks could not run.",
    BAR_NO_PROBLEMS: "No problems found.",
    BAR_NOT_SAVED: "Not saved yet.",
    BAR_SAVED: "Saved.",
    BAR_CHANGES_NOT_SAVED: "Changes not saved yet.",
    SAVE_REFUSED:"This file could not be saved, so nothing was downloaded. Your work is still here.",
    SAVE_APPENDIX_UNSAFE:
      "Your alt text was saved, but the long descriptions could not be added. The file has a section that this tool cannot replace safely. Open it in Word, remove the Long descriptions section, and save here again.",
    // OA-6a, ruling 40: a deck names PowerPoint and its slides, not Word and a section.
    SAVE_APPENDIX_UNSAFE_DECK:
      "Your alt text was saved, but the long descriptions could not be added. The file has description slides that this tool cannot replace safely. Open it in PowerPoint, delete the Long descriptions slides and the Description slides after them, and save here again.",
    // OA-14: the empty-heading fix that Save applies when the person has left the checks screen's tick box ticked.
    FIX_COULD_NOT: "The empty headings could not be fixed, so they were left as they were. Everything else was saved.",
    // OA-20: the colour fix refused (its own read-back, or a choice the file no longer holds); the file was saved without it.
    COLOUR_FIX_COULD_NOT: "The text colours could not be changed, so they were left as they were. Everything else was saved.",
    // OA-48: the typed title could not be written; the file was saved without it.
    TITLE_COULD_NOT: "The title could not be added, so it was left as it was. Everything else was saved.",
    // OA-49: the same, for the chosen language.
    LANGUAGE_COULD_NOT: "The language could not be set, so it was left as it was. Everything else was saved.",
    // OA-54: ticked tables that could not be marked; the file was saved without them.
    TABLES_COULD_NOT: (n) =>
      `${n} ${n === 1 ? "table" : "tables"} could not be given a header row, so ${n === 1 ? "it was left as it was" : "they were left as they were"}. Everything else was saved.`,
    // OA-55: a slide title not added, by why. `slides` is the slide numbers.
    SLIDE_TITLES_HARMFUL: (slides) =>
      `${slideList(slides)} ${slides.length === 1 ? "was not given its title" : "were not given their titles"}, because that would cause another problem. Everything else was saved.`,
    SLIDE_TITLES_COULD_NOT: (slides) =>
      `${slideList(slides)} could not be given ${slides.length === 1 ? "its title, so it was left as it was" : "their titles, so they were left as they were"}. Everything else was saved.`,
    RELOAD_FOUND: "Your earlier work was found in this file and restored.",
    RELOAD_UNREADABLE: "Your earlier work in this file could not be read, so it has opened as a fresh file.",
    // OA-47: the two short lists at Save.
    // OA-49: a colon, so the Save button's description does not run a heading into the next words.
    HEAD_WRITE: "Saving will write:",
    HEAD_WROTE: "In the saved file",
    HEAD_TODO: "Still to do:",
    WRITE_NOTHING: "Saving will write nothing new to the pictures.",
    CARRY_ON: "To carry on another day, open the saved file, not the one you started with.",
    LIST_COPIED: "List copied.",
    LIST_NOT_COPIED: "The list could not be copied. The problems are listed under Part 1.",
  });

  /** OA-47: the containers inside #imgdesc-doc-save-summary, in reading order. An empty one has no words. */
  const SAVE_PARTS = Object.freeze({
    SAVED: "imgdesc-doc-saved",
    WRITE: "imgdesc-doc-write",
    WROTE: "imgdesc-doc-wrote",
    TODO: "imgdesc-doc-todo",
    IN_APP: "imgdesc-doc-inapp",
    CARRY: "imgdesc-doc-carry",
  });
  const SAVE_TIME_FORMAT = Object.freeze({ hour: "2-digit", minute: "2-digit" });

  /** OA-48: the icon beside each fact in the two lists (names in icon-library.js). The words carry the meaning. */
  const FACT_ICON = Object.freeze({
    ALT: "pencil",
    LONG: "document",
    DECORATIVE: "eyeOff",
    HEADINGS: "hash",
    COLOUR: "pieHalf",
    TITLE: "tag",
    LANGUAGE: "translate",
    TABLES: "tableHeader",
    SLIDE_TITLES: "projector",
    UNCHECKED: "eye",
    NO_ALT: "missingAlt",
    OWN_ALT: "eye",
    OPEN_FIX: "wrench",
  });
  /** One fact: its icon and its words, as plain and bold pieces. */
  const fact = (icon, ...pieces) => ({ icon, pieces });

  // OA-52: which files this browser has saved a described copy of. A fingerprint of the file's name and size, and the day: nothing else.
  const NOTE_KEY = "imgdesc-saved-copies";
  const NOTE_LIMIT = 50;
  const NOTE_ID = /^[0-9a-f]{64}$/;
  const NOTE_DAY = /^\d{4}-\d{2}-\d{2}$/;

  // ============================================================================
  // SMALL HELPERS
  // ============================================================================

  const byId = (id) => document.getElementById(id);

  let noteWarned = false;

  /** OA-52: one warning a page load, and never with a file's name in it. */
  function warnNote(error) {
    if (noteWarned) return;
    noteWarned = true;
    logWarn("The note of saved copies could not be used:", error && error.name);
  }

  /** The list in storage, newest first. Anything that is not a list of the right shape is empty. Throws when storage refuses. */
  function readNotes() {
    const raw = window.localStorage.getItem(NOTE_KEY);
    let list = null;
    try {
      list = JSON.parse(raw);
    } catch (e) {
      warnNote(e);
    }
    const isNote = (n) => !!n && NOTE_ID.test(n.id) && NOTE_DAY.test(n.on);
    return Array.isArray(list) && list.every(isNote) ? list : [];
  }

  /** "2026-12-28", in the person's own time zone. */
  function noteDay(date) {
    const two = (n) => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
  }

  /** "You saved a described copy of this file here on 28 December.", with the year when it is not this one. */
  function copySentence(day) {
    const [year, month, date] = day.split("-").map(Number);
    const words = { day: "numeric", month: "long" };
    if (year !== new Date().getFullYear()) words.year = "numeric";
    return `You saved a described copy of this file here on ${new Date(year, month - 1, date).toLocaleDateString("en-GB", words)}.`;
  }

  /** Takes the pointer sentence off a picture's description with the module that wrote it. A deck uses its own module when it is loaded. */
  function stripPointerFor(kind, text) {
    const OF = window.OfficeFiles;
    const module = kind === KIND.PPTX && OF && OF.appendixPptx ? OF.appendixPptx : OF && OF.appendixDocx;
    return module ? module.stripPointer(text || "") : text || "";
  }

  /** OA-25d: "3", "3 and 5", "3, 5 and 7". */
  function listNumbers(numbers) {
    const last = numbers[numbers.length - 1];
    return numbers.length === 1 ? String(last) : `${numbers.slice(0, -1).join(", ")} and ${last}`;
  }

  function notify(kind, message, options) {
    const fn = window[kind];
    if (typeof fn === "function") return fn(message, options);
    logWarn(`${kind} is not available; message not shown:`, message);
    return undefined;
  }

  function setBusy(button, busy) {
    if (!button) return;
    if (busy) button.setAttribute("aria-busy", "true");
    else button.removeAttribute("aria-busy");
  }

  function el(tag, attrs, text) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === false || v === null || v === undefined) continue;
        if (k === "class") node.className = v;
        else node.setAttribute(k, v === true ? "" : String(v));
      }
    }
    if (text !== undefined) node.textContent = text;
    return node;
  }

  // ============================================================================
  // METHODS MIXED INTO THE CONTROLLER
  // ============================================================================

  const methods = {
    // ------------------------------------------------------------------------
    // Reload (OA-4d): earlier work found in the file
    // ------------------------------------------------------------------------

    /**
     * Matches the file's record to the listed pictures and puts each matched picture's work back (design section 6).
     * Rules C and D mean the alt text was changed in Word: the file's text wins and the card says so (ruling 16).
     * @returns {{ found: boolean, unreadable: boolean, restored: number, fresh: number, gone: object[], changed: number }}
     */
    _docRestore(entries, pictures, record, kind) {
      const none = { found: false, unreadable: false, restored: 0, fresh: 0, gone: [], changed: 0 };
      if (!record) return none;
      if (!record.data) return { ...none, unreadable: !!record.reason && record.reason !== "none" };

      const OF = window.OfficeFiles;
      const result = OF.registry.match(record.data.pictures, pictures);
      let changed = 0;
      for (const m of result.matched) {
        const e = entries.get(m.picture.key);
        const rec = m.entry;
        const source = rec.source === "ai" || rec.source === "hand" ? rec.source : null;
        const str = (v) => (typeof v === "string" ? v : "");
        e.originalDescr = typeof rec.originalDescr === "string" ? rec.originalDescr : e.originalDescr;
        // The file is the truth for the decorative mark: a mark changed in Word alone does not move the description.
        e.decorative = !!m.picture.decorative;
        e.title = str(rec.title);
        e.longDescription = str(rec.longDescription);
        e.textInImage = str(rec.textInImage);
        e.model = str(rec.model);
        e.cutOff = !!rec.cutOff;

        const plainFile = stripPointerFor(kind, m.picture.descr || "");
        if (m.changedInWord && plainFile) {
          e.source = "hand";
          e.alt = plainFile;
          e.changedInWord = true;
          e.kept = false;
          e.incomplete = false;
          changed += 1;
          continue;
        }
        e.source = source;
        e.alt = str(rec.alt);
        e.kept = rec.status === RECORD_STATUS.KEPT;
        e.incomplete = source === "ai" && !e.alt;
        // OA-22u: only an explicit false means unchecked; a record without the field is checked.
        if (source === "ai" && rec.checked === false) e.checked = false;
        else delete e.checked;
      }
      // An entry with nothing in it (a picture that was never worked on) is not worth showing as lost.
      const gone = result.gone.map((x) => x.entry).filter((x) => x && (x.alt || x.longDescription));
      return { found: true, unreadable: false, restored: result.matched.length, fresh: result.fresh.length, gone, changed };
    },

    /** The six context fields, put back from the record. A field the record leaves empty is left as it is. */
    _docRestoreContext(data) {
      const context = data && data.context && typeof data.context === "object" ? data.context : {};
      for (const id of CONTEXT_FIELD_IDS) {
        const value = context[CONTEXT_RECORD_KEYS[id]];
        const node = byId(id);
        if (!node || typeof value !== "string" || value === "") continue;
        if (node.tagName === "SELECT" && !Array.from(node.options).some((o) => o.value === value)) continue;
        this._docContextSet(node, value);
      }
      const link = byId("imgdesc-doc-link");
      if (link && data && data.options && typeof data.options.linkFromPicture === "boolean") link.checked = data.options.linkFromPicture;
    },

    // ------------------------------------------------------------------------
    // OA-52: the first file opened again
    // ------------------------------------------------------------------------

    /** The SHA-256 of the file's name and size, in hex, or null when this browser cannot work it out. Never throws. */
    async _docCopyFingerprint(file) {
      try {
        const bytes = new TextEncoder().encode(JSON.stringify([file.name, file.size]));
        const digest = await window.crypto.subtle.digest("SHA-256", bytes);
        return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
      } catch (e) {
        warnNote(e);
        return null;
      }
    },

    /** The day a described copy of this file was saved here, or null. Never throws. */
    _docCopyFind(id) {
      try {
        const note = id ? readNotes().find((n) => n.id === id) : null;
        return note ? note.on : null;
      } catch (e) {
        warnNote(e);
        return null;
      }
    },

    /**
     * Notes that a described copy of the open file was saved today. No note for a file that already holds this tool's record,
     * or for one that saves under its own name. Never throws: a save is never lost to the note.
     */
    _docCopyNote(d, savedName) {
      if (!d.copyId || d.reload.found || d.reload.unreadable) return;
      if (savedName.toLowerCase() === d.fileName.toLowerCase()) return;
      try {
        const day = noteDay(new Date());
        const all = readNotes();
        const others = all.filter((n) => n.id !== d.copyId);
        const list = [{ id: d.copyId, on: day }, ...others].slice(0, NOTE_LIMIT);
        window.localStorage.setItem(NOTE_KEY, JSON.stringify(list));
      } catch (e) {
        warnNote(e);
      }
    },

    /** The sentence the bar shows and the opened line ends with, or "" when this file has no note. */
    _docCopySentence() {
      return this._doc && this._doc.copyOn ? copySentence(this._doc.copyOn) : "";
    },

    /** Empties the saved-copy line. */
    _docClearCopyLine() {
      const copy = byId("imgdesc-doc-reload-copy");
      if (copy) copy.hidden = true;
      for (const id of ["imgdesc-doc-reload-copy-head", "imgdesc-doc-reload-copy-name"]) {
        const node = byId(id);
        if (node) node.textContent = "";
      }
    },

    /**
     * Fills the saved-copy line and puts the block it sits in: above the parts list when the line shows, so that it is read
     * before the picture counts, and in its own place under the list for every other file.
     */
    _docShowCopyLine(box) {
      const d = this._doc;
      const copy = byId("imgdesc-doc-reload-copy");
      const parts = byId("imgdesc-doc-parts");
      const after = byId("imgdesc-fix-describe");
      const sentence = this._docCopySentence();
      this._docClearCopyLine();
      if (!copy || !parts || !after) return false;
      box.parentNode.insertBefore(box, sentence ? parts : after);
      if (!sentence) return false;
      byId("imgdesc-doc-reload-copy-head").textContent = sentence;
      byId("imgdesc-doc-reload-copy-name").textContent = this._docSavedName(d.fileName);
      copy.hidden = false;
      if (window.IconLibrary && typeof window.IconLibrary.populateIcons === "function") window.IconLibrary.populateIcons(copy);
      return true;
    },

    /** The plain lines in the bar about what was found. Not a live region; the open line is the one spoken. */
    _docShowReload() {
      const d = this._doc;
      const box = byId("imgdesc-doc-reload");
      const line = byId("imgdesc-doc-reload-line");
      const rebuild = byId("imgdesc-doc-reload-rebuild");
      if (!box || !line || !rebuild) return;
      const r = d && d.reload;
      const copyShown = this._docShowCopyLine(box);
      box.hidden = !(copyShown || (r && (r.found || r.unreadable)));
      line.hidden = !(r && (r.found || r.unreadable));
      rebuild.hidden = !(r && r.found);
      this._docShowRebuild();
      if (!r || !(r.found || r.unreadable)) {
        line.textContent = "";
        return;
      }
      if (r.unreadable) {
        line.textContent = WORDS.RELOAD_UNREADABLE;
        return;
      }
      const parts = [WORDS.RELOAD_FOUND];
      if (r.fresh) parts.push(`${r.fresh} ${r.fresh === 1 ? "picture is" : "pictures are"} new.`);
      if (r.gone.length) parts.push(`${r.gone.length} ${r.gone.length === 1 ? "picture is" : "pictures are"} no longer in the file.`);
      line.textContent = parts.join(" ");
    },

    /** A closed group at the end of the list for earlier work whose picture is gone. Text can be copied; it is not saved again (ruling 17). */
    _docRenderGone() {
      const d = this._doc;
      const details = byId("imgdesc-doc-gone");
      const summary = byId("imgdesc-doc-gone-summary");
      const body = byId("imgdesc-doc-gone-body");
      if (!details || !summary || !body) return;
      body.textContent = "";
      const gone = d && d.reload ? d.reload.gone : [];
      details.hidden = !gone.length;
      details.open = false;
      if (!gone.length) return;
      summary.textContent = `No longer in the file (${gone.length})`;
      body.appendChild(el("p", null, "These pictures are not in the file now. Copy any text you want to keep; it is not saved again."));
      const list = el("ul", { class: "imgdesc-doc-others-list" });
      gone.forEach((rec, i) => {
        const li = el("li");
        li.appendChild(el("strong", null, rec.title ? `${rec.title}` : `Earlier picture ${i + 1}`));
        if (rec.alt) li.appendChild(el("p", null, `Alt text: ${rec.alt}`));
        if (rec.longDescription) li.appendChild(el("p", null, `Long description: ${rec.longDescription}`));
        list.appendChild(li);
      });
      body.appendChild(list);
    },

    // ------------------------------------------------------------------------
    // OA-25b: where a deck's long descriptions go
    // ------------------------------------------------------------------------

    _docRecordPlace(data) {
      const place = data && data.appendix && data.appendix.place;
      return place === PLACE.DOCUMENT || place === PLACE.NOTES ? place : PLACE.SLIDES;
    },

    /** Whether the file's record says it holds any long description (in the notes, an edited one counts). */
    _docRecordHasLong(data) {
      const appendix = data && data.appendix;
      return !!appendix && (appendix.entries > 0 || (Array.isArray(appendix.notes) && appendix.notes.length > 0));
    },

    /** OA-25d: the line about rebuilding on a reopened file. Plain text, not a live region; it follows the file and the choice. */
    _docShowRebuild() {
      const d = this._doc;
      const rebuild = byId("imgdesc-doc-reload-rebuild");
      if (!d || !rebuild) return;
      // The Word wording is what the page carries; a deck says slides and PowerPoint.
      if (d.kind !== KIND.PPTX) {
        rebuild.textContent = REBUILD_NOTE[d.kind];
        return;
      }
      const inFile = this._docRecordPlace(d.record);
      const chosen = this._docPlaceChosen();
      const usual = inFile === PLACE.DOCUMENT ? DOCUMENT_REBUILD_NOTE : REBUILD_NOTE.pptx;
      // A file whose record has no long descriptions keeps the usual line, whatever is chosen.
      if (!this._docRecordHasLong(d.record)) rebuild.textContent = usual;
      else if (chosen !== inFile) rebuild.textContent = REBUILD_MOVING[inFile];
      else rebuild.textContent = inFile === PLACE.NOTES ? NOTES_REBUILD_NOTE : usual;
    },

    /** Called on every open: a deck whose record says "document" or "notes" chooses it, and anything else chooses slides. */
    _docResetPlace(data) {
      const radio = byId(PLACE_RADIO[this._docRecordPlace(data)]);
      if (radio) radio.checked = true;
    },

    /** The place the next save will use. Always slides for a Word file. */
    _docPlaceChosen() {
      if (!this._doc || this._doc.kind !== KIND.PPTX) return PLACE.SLIDES;
      const chosen = [PLACE.DOCUMENT, PLACE.NOTES].find((place) => {
        const radio = byId(PLACE_RADIO[place]);
        return radio && radio.checked;
      });
      return chosen || PLACE.SLIDES;
    },

    /** Whether any of these pictures' long descriptions holds maths, found the way the Word document finds it. */
    _docHasMaths(keys) {
      const A = window.OfficeFiles && window.OfficeFiles.appendixDocx;
      if (!A || !this._doc) return false;
      return keys.some((key) => {
        const text = A.stripAiNotice(this._doc.entries.get(key).longDescription).text;
        return A.parseBlocks(text).some((block) => {
          const texts = block.type === "table" ? [...block.header, ...block.rows.flat()] : block.type === "list" ? block.items.map((item) => item.text) : [block.text];
          return texts.some((line) => {
            const stats = { mathSpans: 0 };
            A.inlineSegments(line, stats);
            return stats.mathSpans > 0;
          });
        });
      });
    },

    /** Shows the choice for a deck only, with its maths line when a description that will be saved holds maths. */
    _docRefreshPlace(plan) {
      const d = this._doc;
      const group = byId(PLACE_ID.GROUP);
      const maths = byId(PLACE_ID.MATHS);
      const radio = byId(PLACE_ID.DOCUMENT);
      const isDeck = !!d && d.kind === KIND.PPTX;
      if (group) group.hidden = !isDeck;
      if (!maths || !radio) return;
      maths.hidden = !(isDeck && this._docHasMaths(plan.long));
      if (maths.hidden) radio.removeAttribute("aria-describedby");
      else radio.setAttribute("aria-describedby", PLACE_ID.MATHS);
    },

    /** Lets the Word document of the last save go and hides its button. Focus is never left on a hidden button. */
    _docDropCompanion() {
      if (this._doc) this._doc.companion = null;
      const again = byId(PLACE_ID.AGAIN);
      if (!again) return;
      if (document.activeElement === again) {
        const save = byId("imgdesc-doc-save");
        if (save) save.focus();
      }
      again.hidden = true;
    },

    _docPlaceChanged() {
      if (this._docPlaceChosen() !== PLACE.DOCUMENT) this._docDropCompanion();
      this._docRefreshSave();
      this._docShowRebuild();
    },

    /** OA-25d: what a save that went through could not do, about the Word document and the speaker notes. */
    _docPlaceWarnings(result) {
      const d = this._doc;
      const numbers = (keys) =>
        keys
          .map((key) => d.byKey.get(key))
          .filter(Boolean)
          .map((pic) => pic.number)
          .sort((a, b) => a - b);
      const lines = [];
      const left = numbers(((result.companion && result.companion.skipped) || []).map((s) => s.key));
      if (left.length === 1) lines.push(`Picture ${left[0]} could not be shown in the Word document. Its description is there.`);
      else if (left.length) lines.push(`Pictures ${listNumbers(left)} could not be shown in the Word document. Their descriptions are there.`);
      const kept = numbers((result.notes && result.notes.kept) || []);
      if (kept.length === 1) lines.push(`The description of picture ${kept[0]} in the speaker notes had been edited, so it was left as it is.`);
      else if (kept.length) lines.push(`The descriptions of pictures ${listNumbers(kept)} in the speaker notes had been edited, so they were left as they are.`);
      return lines;
    },

    /** "Download the Word document again": the same bytes, for a browser that stopped the second download. */
    downloadCompanionAgain() {
      const companion = this._doc && this._doc.companion;
      if (!companion) return false;
      this._docDownload(companion.bytes, companion.name, SAVED_MIME.docx);
      notify("notifySuccess", `Downloaded ${companion.name} again.`);
      return true;
    },

    /** The deck's name without its extension and without "-described". */
    _docDeckName(fileName) {
      const base = String(fileName || "document").replace(DOCUMENT_EXTENSION, "");
      return base.replace(new RegExp(`${SAVED_SUFFIX}$`, "i"), "");
    },

    // ------------------------------------------------------------------------
    // Save (OA-4d): Word files only
    // ------------------------------------------------------------------------

    _docPlainAlt(pic, e) {
      const fromFile = stripPointerFor(this._doc && this._doc.kind, pic.descr || "");
      return e.source && e.alt ? e.alt : fromFile;
    },

    /** What a save would write, counted from the cards as they are now. */
    _docSavePlan() {
      const d = this._doc;
      const plan = { alt: [], long: [], decorative: 0, decorativeKeys: [], none: 0 };
      for (const pic of d.pictures) {
        const e = d.entries.get(pic.key);
        if (e.decorative) {
          if (!pic.decorative) {
            plan.decorative += 1;
            plan.decorativeKeys.push(pic.key);
          }
          continue;
        }
        if (this._docStatusOf(pic, e) === STATUS.NONE) plan.none += 1;
        if (e.source && e.alt) plan.alt.push(pic.key);
        if (e.source && e.longDescription.trim() && this._docPlainAlt(pic, e)) plan.long.push(pic.key);
      }
      return plan;
    },

    /**
     * OA-47: what Part 3 says, as data: items of plain and bold pieces. A fact that is 0 has no item.
     * @returns {{ write: Array, wrote: Array, todo: Array, saved: object|null, inApp: object|null }}
     */
    _docSaveModel() {
      const d = this._doc;
      const plan = this._docSavePlan();
      const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
      const b = (text) => ({ b: text });
      const panel = window.ImageDescriberChecksPanel;
      const root = byId("imgdesc-checks");
      const pictures = d.pictures.map((p) => ({ status: this._docStatusOf(p, d.entries.get(p.key)), kept: d.entries.get(p.key).kept }));

      const facts = this._docSaveFacts(plan);
      const write = this._docSaveItems(facts, false);

      // OA-22u: descriptions nobody has opened yet are still written; the list only says how many.
      const unchecked = pictures.filter((p) => p.status === STATUS.UNCHECKED).length;
      const uncheckedLine = unchecked ? fact(FACT_ICON.UNCHECKED, b(plural(unchecked, "description", "descriptions")), ` ${unchecked === 1 ? "has" : "have"} not been checked yet.`) : null;
      const noneLine = plan.none ? fact(FACT_ICON.NO_ALT, b(plural(plan.none, "picture", "pictures")), ` ${plan.none === 1 ? "still has" : "still have"} no alt text.`) : null;
      const own = pictures.filter((p) => p.status === STATUS.HAS && !p.kept).length;
      const ownLine = own ? fact(FACT_ICON.OWN_ALT, b(plural(own, "picture", "pictures")), ` ${own === 1 ? "has its" : "have their"} own alt text, which you have not checked.`) : null;
      const s = panel && typeof panel.summary === "function" ? panel.summary(root) : null;
      const open = s && s.phase === "done" ? s.fixes - s.chosen : 0;
      const openLine = open ? fact(FACT_ICON.OPEN_FIX, b(plural(open, "fix", "fixes")), ` in Part 1 ${open === 1 ? "is" : "are"} not chosen.`) : null;
      const todo = [uncheckedLine, noneLine, ownLine, openLine].filter(Boolean);

      // OA-49: the lists follow the bar, except that a save whose only unsaved work is an answer it could not write still says what it saved.
      const onlyUnwritten = !!d.unwritten && d.unwritten === this._docSavedState();
      const saved = d.savedFacts && (this._docPartThreeParts()[0] === WORDS.BAR_SAVED || onlyUnwritten) ? d.savedFacts : null;
      const problems = saved && panel && typeof panel.ownProblems === "function" ? panel.ownProblems(root) : [];
      return {
        write: saved ? [] : write,
        wrote: saved ? this._docSaveItems(saved, true) : [],
        todo,
        saved: saved ? { time: saved.time, name: saved.name, companionName: saved.companionName } : null,
        inApp: problems.length ? { app: APP_NAME[d.kind], problems } : null,
      };
    },

    /** The numbers a save would write now (OA-14, OA-20 and OA-21: the checks screen's choices, as the panel counts them). */
    _docSaveFacts(plan) {
      const d = this._doc;
      const panel = window.ImageDescriberChecksPanel;
      const empties = panel && d.kind === KIND.DOCX ? panel.fixCount(byId("imgdesc-checks")) : 0;
      // OA-21: a deck's colour boxes are counted the same way (a deck has no heading fix, so `empties` above stays Word only).
      const painted = panel && typeof panel.colourCount === "function" ? panel.colourCount(byId("imgdesc-checks")) : { colours: 0, places: 0 };
      return {
        alt: plan.alt.length,
        long: plan.long.length,
        decorative: plan.decorative,
        headings: empties,
        colours: painted.colours ? painted.places : 0,
        title: this._docTitleAnswer(),
        language: this._docLanguageAnswer(),
        slideTitles: Object.keys(this._docSlideAnswers()).length,
        tables: this._docTableAnswers().length,
        placeWords: PLACE_WORDS[this._docPlaceChosen()] || LONG_DESCRIPTIONS_PLACE[d.kind],
      };
    },

    /** OA-48: the accepted title in Part 1, or "". */
    _docTitleAnswer() {
      const panel = window.ImageDescriberChecksPanel;
      return panel && typeof panel.titleAnswer === "function" ? panel.titleAnswer(byId("imgdesc-checks")) : "";
    },

    /** OA-49: the chosen language's code in Part 1, or "". */
    _docLanguageAnswer() {
      const panel = window.ImageDescriberChecksPanel;
      return panel && typeof panel.languageAnswer === "function" ? panel.languageAnswer(byId("imgdesc-checks")) : "";
    },

    /** OA-54: the ticked tables in Part 1, or []. */
    _docTableAnswers() {
      const panel = window.ImageDescriberChecksPanel;
      return panel && typeof panel.tableAnswers === "function" ? panel.tableAnswers(byId("imgdesc-checks")) : [];
    },

    /** OA-55: the accepted slide titles in Part 1, by slide number, or {}. */
    _docSlideAnswers() {
      const panel = window.ImageDescriberChecksPanel;
      return panel && typeof panel.slideAnswers === "function" ? panel.slideAnswers(byId("imgdesc-checks")) : {};
    },

    /** OA-55: the slide-title line of the two lists. */
    _docSlideTitleLine(count, past) {
      if (!count) return null;
      const one = count === 1;
      const shows = past ? `${one ? "It shows on its slide" : "They show on their slides"}.` : `${one ? "It will show on its slide" : "They will show on their slides"}.`;
      return fact(FACT_ICON.SLIDE_TITLES, { b: `${count} slide ${one ? "title" : "titles"}` }, `. ${shows}`);
    },

    /**
     * OA-55: writes the typed slide titles into the file as it now stands, in a call of their own. A language goes with them
     * only when these bytes need one for a title: the one this save has just written, else the deck's own. Given a language at
     * any other time the module would set it on the whole deck, which nobody asked for.
     * @returns {Promise<{ bytes: Uint8Array|null, added: number, harmful: number[], other: number[] }>} never throws
     */
    async _docAddSlideTitles(bytes, date, slideTitles, written) {
      let language = null;
      try {
        const OF = window.OfficeFiles;
        const plan = await OF.answerFixes.plan(await OF.open(bytes));
        const part = plan && plan.slideTitles;
        if (part && part.needsLanguage) language = written || part.deckLanguage;
      } catch (e) {
        logWarn("The slide titles could not be planned:", e && e.code, e && e.message);
      }
      const done = await this._docApplyAnswer(bytes, date, language ? { slideTitles, language } : { slideTitles });
      const added = done && done.bytes ? done.fixed.filter((f) => f.fix === SLIDE_TITLES_FIX).map((f) => f.slide) : [];
      const harmful = done ? done.kept.filter((k) => k.fix === SLIDE_TITLES_FIX && k.reason === HARMFUL_REASON).map((k) => k.slide) : [];
      const other = Object.keys(slideTitles).map(Number).filter((n) => !added.includes(n) && !harmful.includes(n));
      return { bytes: added.length ? done.bytes : null, added: added.length, harmful, other };
    },

    /** OA-54: the header-row line of the two lists. A slide's table may look different once its first row is a header row. */
    _docTableLine(count, past) {
      if (!count) return null;
      const one = count === 1;
      const words = [{ b: `${count} header ${one ? "row" : "rows"}` }, ` in ${one ? "a table" : "tables"}.`];
      if (this._doc.kind === KIND.PPTX) {
        // OA-55: a table with no style does not change at all, so this is the same before and after a save.
        words.push(` ${one ? "It" : "They"} may look different on ${one ? "its slide" : "their slides"}.`);
      }
      return fact(FACT_ICON.TABLES, ...words);
    },

    /** The same facts as list items, in the future tense or, after a save, the past. */
    _docSaveItems(facts, past) {
      const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
      const b = (text) => ({ b: text });
      const altLine = facts.alt ? fact(FACT_ICON.ALT, "Alt text on ", b(plural(facts.alt, "picture", "pictures")), ".") : null;
      const longLine = facts.long ? fact(FACT_ICON.LONG, b(plural(facts.long, "long description", "long descriptions")), ` ${facts.placeWords}.`) : null;
      const decorativeLine = facts.decorative ? fact(FACT_ICON.DECORATIVE, b(plural(facts.decorative, "picture", "pictures")), " marked decorative.") : null;
      const headings = b(plural(facts.headings, "empty heading", "empty headings"));
      const headingLine = facts.headings ? fact(FACT_ICON.HEADINGS, headings, past ? " fixed." : ` ${facts.headings === 1 ? "loses" : "lose"} the heading style.`) : null;
      const text = b(plural(facts.colours, "piece of text", "pieces of text"));
      const colourLine = facts.colours ? (past ? fact(FACT_ICON.COLOUR, text, " given a new colour.") : fact(FACT_ICON.COLOUR, "A new colour on ", text, ".")) : null;
      // OA-48: the same words before and after a save.
      const titleLine = facts.title ? fact(FACT_ICON.TITLE, "The title ", b(facts.title), ".") : null;
      // OA-49: by the name the list shows.
      const languageLine = facts.language ? fact(FACT_ICON.LANGUAGE, "The language ", b(window.ImageDescriberChecksPanel.languageName(facts.language)), ".") : null;
      return [altLine, longLine, decorativeLine, headingLine, colourLine, titleLine, languageLine, this._docSlideTitleLine(facts.slideTitles, past), this._docTableLine(facts.tables, past)].filter(Boolean);
    },

    /** OA-47: writes the lists, only when they say something new, so a focused "Copy the list" button keeps its focus. */
    _docRefreshSaveSummary() {
      const wrap = byId("imgdesc-doc-save-summary");
      if (!wrap) return;
      if (!this._doc) return this._docClearSaveSummary();
      const model = this._docSaveModel();
      const key = JSON.stringify(model);
      if (wrap.dataset.key === key) return;
      this._docClearSaveSummary();
      wrap.dataset.key = key;

      const add = (parent, tag, text, className) => {
        const node = parent.appendChild(document.createElement(tag));
        if (text) node.textContent = text;
        if (className) node.className = className;
        return node;
      };
      const list = (parent, items) => {
        const ul = add(parent, "ul", "", "imgdesc-doc-save-list");
        ul.setAttribute("role", "list");
        items.forEach(({ icon, pieces }) => {
          const li = add(ul, "li");
          if (icon) {
            const mark = add(li, "span");
            mark.setAttribute("aria-hidden", "true");
            mark.setAttribute("data-icon", icon);
          }
          // The words sit in one box of their own, so a long one wraps under itself and not under the icon.
          const words = add(li, "span");
          pieces.forEach((piece) => words.appendChild(typeof piece === "string" ? document.createTextNode(piece) : Object.assign(document.createElement("b"), { textContent: piece.b })));
        });
        if (window.IconLibrary && typeof window.IconLibrary.populateIcons === "function") window.IconLibrary.populateIcons(ul);
      };
      const part = (id) => byId(id);
      const headed = (id, level, heading, items) => {
        if (!items.length) return;
        add(part(id), level, heading, "imgdesc-doc-save-head");
        list(part(id), items);
      };

      if (model.saved) {
        const line = add(part(SAVE_PARTS.SAVED), "p", "", "imgdesc-doc-saved-line");
        const icon = add(line, "span");
        icon.setAttribute("aria-hidden", "true");
        icon.setAttribute("data-icon", "check");
        const names = model.saved.companionName ? `${model.saved.name} and ${model.saved.companionName}` : model.saved.name;
        const words = add(line, "span");
        add(words, "b", `Saved at ${model.saved.time}`);
        words.appendChild(document.createTextNode(` as ${names}. Look in your Downloads folder.`));
        if (window.IconLibrary && typeof window.IconLibrary.populateIcons === "function") window.IconLibrary.populateIcons(line);
        headed(SAVE_PARTS.WROTE, "h3", WORDS.HEAD_WROTE, model.wrote);
        add(part(SAVE_PARTS.CARRY), "p", WORDS.CARRY_ON);
      } else if (model.write.length && this._docSaveWritesPictures(model.write)) {
        headed(SAVE_PARTS.WRITE, "h3", WORDS.HEAD_WRITE, model.write);
      } else {
        add(part(SAVE_PARTS.WRITE), "p", WORDS.WRITE_NOTHING);
        if (model.write.length) list(part(SAVE_PARTS.WRITE), model.write);
      }
      headed(SAVE_PARTS.TODO, "h3", WORDS.HEAD_TODO, model.todo);
      if (model.inApp) this._docWriteInApp(model, add, list);
    },

    /** True when a list has a fact about the pictures; Part 1's heading and colour fixes alone are not. */
    _docSaveWritesPictures() {
      const plan = this._docSavePlan();
      return plan.alt.length > 0 || plan.long.length > 0 || plan.decorative > 0;
    },

    /** OA-47: under "Still to do", the problems only the person can fix in the file's own program, with a button that copies them. */
    _docWriteInApp(model, add, list) {
      const box = byId(SAVE_PARTS.IN_APP);
      if (!box) return;
      if (!model.todo.length) add(box, "h3", WORDS.HEAD_TODO, "imgdesc-doc-save-head");
      add(box, "h4", `In ${model.inApp.app}`, "imgdesc-doc-save-subhead");
      const types = (window.ImageDescriberChecksPanel && window.ImageDescriberChecksPanel.types) || {};
      list(
        box,
        model.inApp.problems.map((p) => {
          const icon = types[p.ruleId] ? types[p.ruleId].icon : "";
          // OA-48: a problem about the whole file has no places to count.
          return p.whole ? fact(icon, { b: p.title }, ".") : fact(icon, `${p.title}: `, { b: `${p.count} ${p.count === 1 ? "place" : "places"}` }, ".");
        }),
      );
      const button = add(add(box, "p"), "button", `Copy the list for ${model.inApp.app}`);
      button.type = "button";
      button.id = "imgdesc-doc-copy-list";
      button.addEventListener("click", () => this._docCopyList());
    },

    /** The file's name, then one line per problem with its places as Part 1 shows them. One toast, and nothing else speaks. */
    async _docCopyList() {
      const d = this._doc;
      const panel = window.ImageDescriberChecksPanel;
      if (!d || !d.savedFacts || !panel) return false;
      const lines = panel.ownProblems(byId("imgdesc-checks")).map((p) => (p.places.length ? `${p.title}: ${p.places.join("; ")}` : p.title));
      try {
        await navigator.clipboard.writeText([d.savedFacts.name, ...lines].join("\n"));
      } catch (e) {
        logWarn("The list could not be copied:", e && e.message);
        notify("notifyError", WORDS.LIST_NOT_COPIED);
        return false;
      }
      notify("notifySuccess", WORDS.LIST_COPIED);
      return true;
    },

    _docClearSaveSummary() {
      const wrap = byId("imgdesc-doc-save-summary");
      if (!wrap) return;
      delete wrap.dataset.key;
      for (const id of Object.values(SAVE_PARTS)) {
        const node = byId(id);
        if (node) node.textContent = "";
      }
    },

    /**
     * OA-14: opens the saved bytes and removes the heading style from empty headings. Never throws: a failure gives
     * bytes null, so the caller downloads the file as it was written. Word only.
     */
    async _docFixEmptyHeadings(bytes, date) {
      try {
        const OF = window.OfficeFiles;
        const pkg = await OF.open(bytes);
        const out = await OF.fixes.emptyHeadings(pkg, { date });
        const kept = out && Array.isArray(out.kept) ? out.kept : [];
        if (!out || !out.bytes) return { bytes: null, fixed: 0, kept };
        return { bytes: out.bytes, fixed: out.fixed.length, kept };
      } catch (e) {
        logWarn("The empty headings could not be fixed:", e && e.code, e && e.message);
        return { bytes: null, fixed: 0, kept: [] };
      }
    },

    /**
     * OA-20: opens the saved bytes and gives the chosen pairs of faint text their new colours (and, where ticked, their style). Never throws:
     * a refusal gives bytes null, so the caller downloads the file as it was written. A Word file or (OA-21) a deck.
     */
    async _docFixTextColour(bytes, date, choices) {
      try {
        const OF = window.OfficeFiles;
        const pkg = await OF.open(bytes);
        const out = await OF.fixes.textColour(pkg, { choices, date });
        const kept = out && Array.isArray(out.kept) ? out.kept : [];
        if (!out || !out.bytes) return { bytes: null, fixed: 0, kept };
        return { bytes: out.bytes, fixed: out.fixed.length, kept };
      } catch (e) {
        logWarn("The text colours could not be fixed:", e && e.code, e && e.message);
        return { bytes: null, fixed: 0, kept: [] };
      }
    },

    /**
     * OA-48, OA-49, OA-54: writes one typed, chosen or ticked answer into the file as it now stands, and gives back the module's
     * whole result ({ bytes, fixed, kept }). null on any failure, so a save is never lost to it. One kind of answer a call: given
     * two, a throw on the second would lose the first.
     */
    async _docApplyAnswer(bytes, date, answer) {
      try {
        const OF = window.OfficeFiles;
        const pkg = await OF.open(bytes);
        return (await OF.answerFixes.apply(pkg, answer, { date })) || null;
      } catch (e) {
        logWarn("An answer could not be written:", Object.keys(answer)[0], e && e.code, e && e.message);
        return null;
      }
    },

    /** The bytes of _docApplyAnswer, or null when nothing was written. */
    async _docAddAnswer(bytes, date, answer) {
      const out = await this._docApplyAnswer(bytes, date, answer);
      return (out && out.bytes) || null;
    },

    /** Shows the Save button and its summary for a Word file or a deck, hides them with no document, and keeps the line current. */
    _docRefreshSave() {
      const d = this._doc;
      const save = byId("imgdesc-doc-save");
      const area = byId("imgdesc-doc-save-area");
      const link = byId("imgdesc-doc-link");
      const open = !!d;
      if (save) {
        save.hidden = !open;
        // The label is the button's last text node, so the markup around it is as it was.
        if (open) {
          const text = Array.from(save.childNodes).filter((n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim()).pop();
          const withDocument = this._docPlaceChosen() === PLACE.DOCUMENT && this._docSavePlan().long.length > 0;
          const label = withDocument ? SAVE_LABEL_WITH_DOCUMENT : SAVE_LABEL[d.kind];
          if (text) text.textContent = text.textContent.replace(/\S(?:[\s\S]*\S)?/, label);
        }
      }
      if (area) area.hidden = !open;
      // No link under a deck's pictures (ruling 14), so the tick box is not offered.
      if (link && link.parentElement) link.parentElement.hidden = open && d.kind === KIND.PPTX;
      this._docRefreshPlace(open ? this._docSavePlan() : null);
      this._docRefreshBar();
    },

    // ------------------------------------------------------------------------
    // OA-22w: how far Parts 1 and 3 have got, after their links in the bar
    // ------------------------------------------------------------------------

    /** Writes one state line, its first sentence bold, and only when the words change. Never a live region. */
    _docWriteState(node, first, rest) {
      if (!node) return;
      const words = [first, rest].filter(Boolean).join(" ");
      if (node.textContent === words) return;
      node.textContent = "";
      if (first) node.appendChild(document.createElement("strong")).textContent = first;
      if (rest) node.appendChild(document.createTextNode(first ? ` ${rest}` : rest));
    },

    /** Part 1's words, from the panel's numbers. Nothing while the checks run. */
    _docPartOneParts() {
      const panel = window.ImageDescriberChecksPanel;
      const d = this._doc;
      if (!d || !panel || typeof panel.summary !== "function") return ["", ""];
      const s = panel.summary(byId("imgdesc-checks"));
      if (s.phase === "failed") return [WORDS.BAR_CHECKS_FAILED, ""];
      if (s.phase !== "done") return ["", ""];
      if (!s.problems) return [WORDS.BAR_NO_PROBLEMS, ""];
      const first = `${s.problems} ${s.problems === 1 ? "problem" : "problems"}.`;
      if (!s.fixes) return [first, `Fix ${s.problems === 1 ? "it" : "them"} in ${APP_NAME[d.kind]}.`];
      if (!s.chosen) return [first, "No fix chosen yet."];
      return [first, `${s.chosen} of ${s.fixes} ${s.fixes === 1 ? "fix" : "fixes"} chosen.`];
    },

    /** Everything Part 3's next save would take from Part 1 and the save controls, for comparing with the last save. */
    _docSaveSignature() {
      const panel = window.ImageDescriberChecksPanel;
      const root = byId("imgdesc-checks");
      const link = byId("imgdesc-doc-link");
      return JSON.stringify({
        heading: !!(panel && root && panel.fixWanted(root)),
        colours: panel && root && typeof panel.colourChoices === "function" ? panel.colourChoices(root) : [],
        slideTitles: this._docSlideAnswers(),
        tables: this._docTableAnswers(),
        language: this._docLanguageAnswer(),
        title: this._docTitleAnswer(),
        link: this._doc && this._doc.kind === KIND.DOCX && link ? link.checked : null,
        place: this._docPlaceChosen(),
      });
    },

    /** OA-49: everything a save takes from the page, the pictures' work included, for telling whether anything changed since a save. */
    _docSavedState() {
      return JSON.stringify([this._docSaveSignature(), this._docRecordData()]);
    },

    // ------------------------------------------------------------------------
    // OA-49: the Save button's description, off while a save rewrites it
    // ------------------------------------------------------------------------

    /** A description that changes under focus is read again after "Saved", naming the file twice. */
    _docHoldDescription(button) {
      if (!button) return;
      this._docDropDescriptionWait(button);
      const value = button.getAttribute("aria-describedby");
      if (value !== null) this._docHeldDescription = value;
      button.removeAttribute("aria-describedby");
    },

    _docDropDescriptionWait(button) {
      if (button && this._docDescriptionBlur) button.removeEventListener("blur", this._docDescriptionBlur);
      this._docDescriptionBlur = null;
      if (this._docCancelDescription) this._docCancelDescription();
      this._docCancelDescription = null;
    },

    _docReturnDescription(button) {
      this._docDropDescriptionWait(button);
      if (button && this._docHeldDescription) button.setAttribute("aria-describedby", this._docHeldDescription);
      this._docHeldDescription = null;
    },

    /** After a save: back at once when it failed or focus is elsewhere, and otherwise 1 second after focus leaves (OA-50). */
    _docDescriptionAfterSave(button, saved) {
      if (!button) return;
      if (!saved || document.activeElement !== button) {
        this._docReturnDescription(button);
        return;
      }
      const back = () => this._docReturnDescription(button);
      // OA-50: the checks panel's helper gives the same 1 second wait as the title field. Without the panel, as before.
      const panel = window.ImageDescriberChecksPanel;
      if (panel && typeof panel.afterLeaving === "function") {
        this._docCancelDescription = panel.afterLeaving(button, back);
        return;
      }
      this._docDescriptionBlur = back;
      button.addEventListener("blur", this._docDescriptionBlur);
    },

    /** Part 3's words. d.unsaved, the close question and the leave-page warning are not touched by this. */
    _docPartThreeParts() {
      const d = this._doc;
      if (!d) return ["", ""];
      if (!d.savedSignature) return [WORDS.BAR_NOT_SAVED, ""];
      const changed = d.unsaved || d.savedSignature !== this._docSaveSignature();
      return [changed ? WORDS.BAR_CHANGES_NOT_SAVED : WORDS.BAR_SAVED, ""];
    },

    _docRefreshBar() {
      this._docWriteState(byId("imgdesc-doc-part1-state"), ...this._docPartOneParts());
      this._docWriteState(byId("imgdesc-doc-part3-state"), ...this._docPartThreeParts());
      this._docRefreshSaveSummary(); // OA-47: the lists follow the same test as the bar
    },

    _docSavedName(fileName) {
      const base = String(fileName || "document").replace(DOCUMENT_EXTENSION, "");
      const kind = PPTX_EXTENSION.test(String(fileName || "")) ? KIND.PPTX : KIND.DOCX;
      return (new RegExp(`${SAVED_SUFFIX}$`, "i").test(base) ? base : base + SAVED_SUFFIX) + SAVED_EXTENSION[kind];
    },

    /** Puts every picture's wanted state in the file's write queue. One setter per picture, so an older queued value never lingers. */
    _docQueueEdits() {
      const d = this._doc;
      const OF = window.OfficeFiles;
      for (const pic of d.pictures) {
        const e = d.entries.get(pic.key);
        if (e.decorative) {
          OF.setDecorative(d.pkg, pic.key, true);
          d.queuedKeys.add(pic.key);
        } else if (e.source && e.alt) {
          OF.setAlt(d.pkg, pic.key, e.alt);
          d.queuedKeys.add(pic.key);
        } else if (d.queuedKeys.has(pic.key) || e.decorative !== !!pic.decorative) {
          OF.setDecorative(d.pkg, pic.key, false);
        }
      }
    },

    _docRecordStatus(e) {
      if (e.decorative) return RECORD_STATUS.DECORATIVE;
      if (e.source === "ai") return RECORD_STATUS.DESCRIBED;
      if (e.source === "hand") return RECORD_STATUS.EDITED;
      return e.kept ? RECORD_STATUS.KEPT : RECORD_STATUS.NONE;
    },

    /** The record's data: the context, and one entry per listed picture. write() adds the rest (key positions, hashes, dates). */
    _docRecordData() {
      const d = this._doc;
      const context = {};
      for (const id of CONTEXT_FIELD_IDS) {
        const node = byId(id);
        context[CONTEXT_RECORD_KEYS[id]] = node ? node.value : "";
      }
      const pictures = d.pictures.map((pic) => {
        const e = d.entries.get(pic.key);
        // OA-22u: the field exists only on an unchecked description, so every other record is what it was before.
        const unchecked = e.source === "ai" && e.checked === false && !e.decorative ? { checked: false } : {};
        return {
          ...unchecked,
          key: pic.key,
          status: this._docRecordStatus(e),
          source: e.source || "",
          model: e.model,
          alt: e.alt,
          title: e.title,
          longDescription: e.longDescription,
          textInImage: e.textInImage,
          decorative: e.decorative,
          cutOff: e.cutOff,
          originalDescr: e.originalDescr,
        };
      });
      const earlier = d.record || {};
      return { ...earlier, context, options: { ...(earlier.options || {}) }, pictures };
    },

    _docAppendixEntries() {
      const d = this._doc;
      return this._docSavePlan().long.map((key) => {
        const e = d.entries.get(key);
        return { key, longDescription: e.longDescription, textInImage: e.textInImage, title: e.title || undefined, decorative: false };
      });
    },

    /**
     * OA-11: the page's own MathJax as a function for a Word save: (tex, { display }) => Promise of MathML, or null when this page has no usable
     * MathJax (maths then stays the text the model wrote). It uses the page's startup document stopped at COMPILED, before the semantic-enrichment
     * step, because the enriched MathML tex2mmlPromise gives (data-semantic attributes, invisible operators, regrouped fences) converted to a different
     * Word equation on 543 of OA-10's 1,451 spans, and the unenriched route gave the exact MathML OA-10's converter was proved on (.claude/measurements/oa-11-word-equations/arm3-page-mathml.json).
     */
    async _docMathmlFunction() {
      const M = window.MathJax;
      if (!M || !M.startup || !M.startup.promise) return null;
      let timer = null;
      try {
        await Promise.race([
          M.startup.promise,
          new Promise((resolve, reject) => {
            timer = setTimeout(() => reject(new Error("MathJax was not ready")), MATHJAX_READY_TIMEOUT_MS);
          }),
        ]);
      } catch (e) {
        logWarn("MathJax is not usable for a save; maths stays text:", e && e.message);
        return null;
      } finally {
        clearTimeout(timer);
      }
      const internals = M._ || {};
      const state = internals.core && internals.core.MathItem && internals.core.MathItem.STATE;
      const Visitor = internals.core && internals.core.MmlTree && internals.core.MmlTree.SerializedMmlVisitor && internals.core.MmlTree.SerializedMmlVisitor.SerializedMmlVisitor;
      const withRetries = internals.mathjax && internals.mathjax.mathjax && internals.mathjax.mathjax.handleRetriesFor;
      const mathDocument = M.startup.document;
      if (!state || typeof state.COMPILED !== "number" || typeof Visitor !== "function" || typeof withRetries !== "function" || !mathDocument || typeof mathDocument.convert !== "function") {
        logWarn("This MathJax does not offer what a save needs; maths stays text.");
        return null;
      }
      const visitor = new Visitor();
      return (tex, { display }) => withRetries(() => visitor.visitTree(mathDocument.convert(tex, { display, end: state.COMPILED })));
    },

    /** Hands the bytes to the browser as a download. A seam of its own so a test can catch it. The type is the open file's unless given. */
    _docDownload(bytes, name, type) {
      const url = URL.createObjectURL(new Blob([bytes], { type: type || SAVED_MIME[this._doc && this._doc.kind ? this._doc.kind : KIND.DOCX] }));
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_REVOKE_DELAY_MS);
    },

    /** OA-47: the save as it really went: a picture that could not be written, and a description that was not added, are not counted. */
    _docSavedFacts(result, plan, planned, { date, name, companionName, place, headingsFixed, slideTitlesAdded, languageAdded, coloursFixed, titleAdded, tablesMarked }) {
      const skipped = new Set((result.skipped || []).map((x) => x.key));
      let long = 0;
      if (place === PLACE.DOCUMENT) long = result.companion ? result.companion.counts.longDescriptions : 0;
      else if (place === PLACE.NOTES) long = result.notes ? result.notes.entries : 0;
      else if (result.appendix && result.appendix.ok) long = result.appendix.counts.entries;
      return {
        time: date.toLocaleTimeString("en-GB", SAVE_TIME_FORMAT),
        name,
        companionName,
        alt: plan.alt.filter((k) => !skipped.has(k)).length,
        long,
        decorative: plan.decorativeKeys.filter((k) => !skipped.has(k)).length,
        headings: headingsFixed,
        colours: coloursFixed,
        title: titleAdded,
        language: languageAdded,
        slideTitles: slideTitlesAdded,
        tables: tablesMarked,
        placeWords: planned.placeWords,
      };
    },

    /** "Save Word file". Word only; the same save as saveDocumentFile. */
    saveWordFile() {
      return this._doc && this._doc.kind === KIND.DOCX ? this.saveDocumentFile() : Promise.resolve(false);
    },

    /** "Save PowerPoint file". A deck only; the same save as saveDocumentFile. */
    savePowerPointFile() {
      return this._doc && this._doc.kind === KIND.PPTX ? this.saveDocumentFile() : Promise.resolve(false);
    },

    /**
     * OA-6g, ruling 43: what a save could not do is a plain line under the Save button, not a toast (a toast covered the focused
     * button at 320 wide, OA-6d). The line is not a live region, so it is spoken here, once, as one line, through the shared announcer.
     */
    _docShowSaveWarning(sentences) {
      const box = byId("imgdesc-doc-save-warning");
      const text = byId("imgdesc-doc-save-warning-text");
      if (!box || !text || !sentences.length) return;
      const line = sentences.join(" ");
      text.textContent = line;
      box.hidden = false;
      if (window.IconLibrary && typeof window.IconLibrary.populateIcons === "function") window.IconLibrary.populateIcons(box);
      // The line shows at once; only its spoken announcement waits, so "Saved …" is heard first. The sequence number, the open document
      // and the line's own text must all be unchanged when the timer fires, or nothing is spoken (a close or a new save moves the number).
      this._docWarnSeq = (this._docWarnSeq || 0) + 1;
      const seq = this._docWarnSeq;
      const d = this._doc;
      setTimeout(() => {
        if (this._docWarnSeq !== seq || this._doc !== d) return;
        const current = byId("imgdesc-doc-save-warning-text");
        if (!current || current.textContent !== line) return;
        const announcer = window.accessibilityHelpers;
        if (announcer && typeof announcer.announce === "function") announcer.announce(line, "polite");
      }, SAVE_WARNING_ANNOUNCE_DELAY_MS);
    },

    /** Hides the warning line and empties it. Called when the next save starts and when the document closes. */
    _docClearSaveWarning() {
      this._docWarnSeq = (this._docWarnSeq || 0) + 1; // cancels a warning announcement still waiting
      const box = byId("imgdesc-doc-save-warning");
      const text = byId("imgdesc-doc-save-warning-text");
      if (box) box.hidden = true;
      if (text) text.textContent = "";
      // OA-49: with no document, a held description goes back to the Save button.
      if (!this._doc) this._docReturnDescription(byId("imgdesc-doc-save"));
    },

    /** "Save Word file" or "Save PowerPoint file". The original is never changed: a new file named -described downloads. */
    async saveDocumentFile() {
      const d = this._doc;
      if (!d || d.saving) return false;
      const button = byId("imgdesc-doc-save");
      d.saving = true;
      setBusy(button, true);
      this._docClearSaveWarning();
      this._docDropCompanion();
      this._docHoldDescription(button); // OA-49: off before anything it points at changes
      let downloaded = false;
      try {
        const OF = window.OfficeFiles;
        this._docQueueEdits();
        const link = byId("imgdesc-doc-link");
        // A deck gets no link under its pictures (ruling 14), so it passes no linkFromPicture.
        const appendix = { entries: this._docAppendixEntries() };
        if (d.kind === KIND.DOCX) {
          appendix.linkFromPicture = link ? link.checked : true;
          // OA-11: Word only. A deck keeps its maths as text (stage 3), and a page with no MathJax keeps it as text too.
          const toMathml = await this._docMathmlFunction();
          if (toMathml) appendix.toMathml = toMathml;
        } else if (this._docPlaceChosen() === PLACE.DOCUMENT) {
          // OA-25b: a deck with a separate Word document. With slides chosen nothing here is added, so the write is as it was.
          appendix.place = PLACE.DOCUMENT;
          appendix.deckName = this._docDeckName(d.fileName);
          const toMathml = await this._docMathmlFunction();
          if (toMathml) appendix.toMathml = toMathml;
        } else if (this._docPlaceChosen() === PLACE.NOTES) {
          // OA-25d: each long description goes into the speaker notes of its picture's slide, as typed text.
          appendix.place = PLACE.NOTES;
        }
        const options = {
          date: new Date(),
          appendix,
          registry: { data: this._docRecordData() },
        };
        this._docLastWriteOptions = options;
        const signature = this._docSaveSignature(); // OA-22w: what this save holds, taken before anything waits
        const stateTaken = this._docSavedState(); // OA-49: for a save that leaves an answer unwritten
        const plan = this._docSavePlan(); // OA-47: the same, for the "In the saved file" list
        const planned = this._docSaveFacts(plan);
        const title = planned.title; // OA-48: the title this press saves, whatever is typed while it writes
        const language = planned.language; // OA-49: the same for the language
        const tables = this._docTableAnswers(); // OA-54: the same for the ticked tables
        const slideTitles = this._docSlideAnswers(); // OA-55: and for the slide titles
        let result;
        try {
          result = await OF.write(d.pkg, options);
        } catch (e) {
          logWarn("The file could not be written:", e && e.code, e && e.message);
          notify("notifyError", WORDS.SAVE_REFUSED);
          return false;
        }
        if (this._doc !== d) return false;

        // OA-6g: every warning goes into one plain line under the Save button, spoken once as one line (no toast).
        const warnings = [];

        // OA-14: Word only, when the checks screen's tick box is shown and ticked. The file is written as usual, then the
        // empty headings lose their style in a second pass. Any failure downloads the file as written: a save is never lost to the fix.
        let download = result.bytes;
        let fixedLine = "";
        let headingsFixed = 0; // OA-47: what the two fixes really did
        let coloursFixed = 0;
        const panel = window.ImageDescriberChecksPanel;
        if (d.kind === KIND.DOCX && panel && panel.fixWanted(byId("imgdesc-checks"))) {
          const fix = await this._docFixEmptyHeadings(result.bytes, options.date);
          if (this._doc !== d) return false;
          if (fix.bytes) {
            download = fix.bytes;
            headingsFixed = fix.fixed;
            fixedLine = ` ${fix.fixed} empty ${fix.fixed === 1 ? "heading" : "headings"} fixed.`;
            // OA-14b: the same sentence the checks screen showed, with the real reasons.
            const left = panel.keptLine(fix.kept);
            if (left) warnings.push(left);
          } else {
            warnings.push(WORDS.FIX_COULD_NOT);
          }
        }

        // OA-20: the colour boxes' choices, after the empty-heading fix, on the bytes it left. Nothing is chosen unless the person chose it,
        // and a refusal downloads the file as it stood: a save is never lost to the fix.
        const colourChoices = d.kind === KIND.DOCX && panel && typeof panel.colourChoices === "function" ? panel.colourChoices(byId("imgdesc-checks")) : [];
        // OA-21: a deck's choices are applied the same way, after the description slides are in. (The line above is left as OA-20 wrote it.)
        if (d.kind === KIND.PPTX && panel && typeof panel.colourChoices === "function") colourChoices.push(...panel.colourChoices(byId("imgdesc-checks")));
        if (colourChoices.length) {
          const recoloured = await this._docFixTextColour(download, options.date, colourChoices);
          if (this._doc !== d) return false;
          if (recoloured.bytes) {
            download = recoloured.bytes;
            coloursFixed = recoloured.fixed;
            fixedLine += ` ${recoloured.fixed} ${recoloured.fixed === 1 ? "piece" : "pieces"} of text recoloured.`;
            if (d.kind === KIND.PPTX && recoloured.kept.length) warnings.push(`${recoloured.kept.length} ${recoloured.kept.length === 1 ? "link" : "links"} with faint text ${recoloured.kept.length === 1 ? "was" : "were"} left as ${recoloured.kept.length === 1 ? "it was" : "they were"}. Change the link colour in PowerPoint.`);
            else if (recoloured.kept.length) warnings.push(`${recoloured.kept.length} ${recoloured.kept.length === 1 ? "piece" : "pieces"} of faint text in a tracked change or a field ${recoloured.kept.length === 1 ? "was" : "were"} left as ${recoloured.kept.length === 1 ? "it was" : "they were"}.`);
          } else {
            warnings.push(WORDS.COLOUR_FIX_COULD_NOT);
          }
        }

        // OA-48: the typed title, last of all, on the bytes the other fixes left. A failure downloads the file as it stood.
        let titleAdded = "";
        if (title) {
          const titled = await this._docAddAnswer(download, options.date, { title });
          if (this._doc !== d) return false;
          if (titled) {
            download = titled;
            titleAdded = title;
            fixedLine += " Title added.";
          } else {
            warnings.push(WORDS.TITLE_COULD_NOT);
          }
        }

        // OA-49: the chosen language after it, in a call of its own, so that either can fail and the other is still saved.
        let languageAdded = "";
        if (language) {
          const marked = await this._docAddAnswer(download, options.date, { language });
          if (this._doc !== d) return false;
          if (marked) {
            download = marked;
            languageAdded = language;
            fixedLine += " Language set.";
          } else {
            warnings.push(WORDS.LANGUAGE_COULD_NOT);
          }
        }

        // OA-55: the typed slide titles, after the language and before the tables. The module may keep one back and add the others.
        let slideTitlesAdded = 0;
        const slidesAsked = Object.keys(slideTitles).length;
        if (slidesAsked) {
          const titles = await this._docAddSlideTitles(download, options.date, slideTitles, languageAdded);
          if (this._doc !== d) return false;
          if (titles.bytes) download = titles.bytes;
          slideTitlesAdded = titles.added;
          if (slideTitlesAdded) fixedLine += ` ${slideTitlesAdded} slide ${slideTitlesAdded === 1 ? "title" : "titles"} added.`;
          if (titles.harmful.length) warnings.push(WORDS.SLIDE_TITLES_HARMFUL(titles.harmful));
          if (titles.other.length) warnings.push(WORDS.SLIDE_TITLES_COULD_NOT(titles.other));
        }

        // OA-54: the ticked tables, last of all, in a call of their own. The module may refuse one and mark the others.
        let tablesMarked = 0;
        if (tables.length) {
          const done = await this._docApplyAnswer(download, options.date, { tables });
          if (this._doc !== d) return false;
          if (done && done.bytes) {
            download = done.bytes;
            tablesMarked = done.fixed.filter((f) => f.fix === "tables").length;
          }
          if (tablesMarked) fixedLine += ` ${tablesMarked} header ${tablesMarked === 1 ? "row" : "rows"} marked.`;
          if (tablesMarked < tables.length) warnings.push(WORDS.TABLES_COULD_NOT(tables.length - tablesMarked));
        }

        const name = this._docSavedName(d.fileName);
        this._docDownload(download, name);
        this._docCopyNote(d, name); // OA-52: only once the file has been handed over
        // OA-25b: the Word document follows the deck, from the same press, and one toast names both.
        const companion = result.companion || null;
        const companionName = companion ? this._docDeckName(d.fileName) + COMPANION_SUFFIX : "";
        if (companion) this._docDownload(companion.bytes, companionName, SAVED_MIME.docx);
        // OA-48: a title changed while the file was being written is still not in any file.
        // OA-49: nor is a language changed then, nor an answer this save could not write.
        const unwritten = (!!title && !titleAdded) || (!!language && !languageAdded) || tablesMarked < tables.length;
        const slidesUnwritten = slideTitlesAdded < slidesAsked; // OA-55
        d.unwritten = unwritten || slidesUnwritten ? stateTaken : null;
        d.unsaved = this._docTitleAnswer() !== title || this._docLanguageAnswer() !== language || JSON.stringify(this._docTableAnswers()) !== JSON.stringify(tables) || unwritten;
        d.savedSignature = signature;
        d.unsaved = d.unsaved || slidesUnwritten || JSON.stringify(this._docSlideAnswers()) !== JSON.stringify(slideTitles); // OA-55
        d.savedFacts = this._docSavedFacts(result, plan, planned, { date: options.date, name, companionName, place: appendix.place, headingsFixed, slideTitlesAdded, languageAdded, coloursFixed, titleAdded, tablesMarked });
        this._docRefreshBar();
        notify("notifySuccess", companion ? `Saved ${name} and ${companionName}.${fixedLine}` : `Saved ${name}.${fixedLine}`);
        // Kept for "download again", unless slides were chosen while the file was being written.
        const again = byId(PLACE_ID.AGAIN);
        if (companion && again && this._docPlaceChosen() === PLACE.DOCUMENT) {
          d.companion = { bytes: companion.bytes, name: companionName };
          again.hidden = false;
        }

        if (result.skipped && result.skipped.length) {
          const named = result.skipped.map((s) => {
            const pic = d.byKey.get(s.key);
            return pic ? `picture ${pic.number}` : "a picture";
          });
          warnings.push(`These pictures could not be written and were left as they were in the file: ${named.join(", ")}. Everything else was saved.`);
        }
        if (result.appendix && result.appendix.ok === false) {
          warnings.push(d.kind === KIND.PPTX ? WORDS.SAVE_APPENDIX_UNSAFE_DECK : WORDS.SAVE_APPENDIX_UNSAFE);
        }
        warnings.push(...this._docPlaceWarnings(result));
        this._docShowSaveWarning(warnings);
        downloaded = true;
        return true;
      } finally {
        d.saving = false;
        setBusy(button, false);
        this._docDescriptionAfterSave(button, downloaded);
      }
    },
  };

  // ============================================================================
  // MIX INTO CONTROLLER
  // ============================================================================

  if (window.ImageDescriberController) {
    Object.assign(window.ImageDescriberController, methods);
    // OA-25b: this file loads after the document controller has wired its own controls, so it wires the two it adds.
    for (const id of Object.values(PLACE_RADIO)) {
      const radio = byId(id);
      if (radio) radio.addEventListener("change", () => window.ImageDescriberController._docPlaceChanged());
    }
    const again = byId(PLACE_ID.AGAIN);
    if (again) again.addEventListener("click", () => window.ImageDescriberController.downloadCompanionAgain());
    // OA-22w: the link tick box changes what a save writes, so Part 3's state follows it.
    const link = byId("imgdesc-doc-link");
    if (link) link.addEventListener("change", () => window.ImageDescriberController._docRefreshSave());
    logInfo("Document save and reload methods loaded");
  } else {
    logError("ImageDescriberController not found — document save methods not loaded");
  }
})();
